/** What the assistant remembers about the user between chats: the app's side. */

export type SavedMemory = {
  id: string;
  /** One fact, e.g. "Is vegetarian". */
  text: string;
  /** ms since epoch. */
  createdAt: number;
};

export type MemoryClient = {
  /** Everything the assistant remembers about this user, newest first. */
  list(): Promise<SavedMemory[]>;
  remove(id: string): Promise<void>;
  /** Forget everything. */
  clear(): Promise<void>;
};

export type MemoryClientOptions = {
  /** Your chat endpoint: the server handler answers on the same URL when `userMemory` is on. */
  url: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
};

export function isSavedMemory(value: unknown): value is SavedMemory {
  const m = value as SavedMemory | null;
  return !!m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string' && typeof m.createdAt === 'number';
}

/**
 * Lets the user see and delete what the assistant remembers. Pass it to `<MemoryList>`:
 *
 *   const memories = createMemoryClient({ url: CHAT_URL, headers });
 */
export function createMemoryClient(options: MemoryClientOptions): MemoryClient {
  const ask = async (memories: Record<string, unknown>) => {
    const headers = typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
    const res = await fetch(options.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ memories }),
    });
    const body = (await res.json().catch(() => null)) as { error?: unknown; memories?: unknown } | null;
    if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`);
    return body;
  };
  return {
    async list() {
      const body = await ask({ op: 'list' });
      return (Array.isArray(body?.memories) ? body.memories : []).filter(isSavedMemory);
    },
    async remove(id) {
      await ask({ op: 'delete', id });
    },
    async clear() {
      await ask({ op: 'clear' });
    },
  };
}
