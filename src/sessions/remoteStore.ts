import { isNetworkError } from '../adapters/network';
import type { ChatMessage } from '../types';
import { byTime, mergeSessions, restoreFiles, toBase, withMessages, withoutFiles, type SyncBase } from './merge';
import { createKeyValueStore, type ChatSession, type ChatStore, type KeyValueStorage } from './store';
import { SYNC_BATCH, type SyncEntry, type SyncRecord, type SyncRequest } from './syncProtocol';

export type RemoteStoreOptions = {
  /** The endpoint running `createSyncHandler`. */
  url: string;
  /** Usually the user's session token, which tells the server whose chats these are. */
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /**
   * Keeps a copy on the device (AsyncStorage, MMKV…), so chats open instantly and offline, and unsent changes
   * survive a restart. Without it the copy is only in memory.
   */
  storage?: KeyValueStorage;
  /**
   * Whose chats these are, e.g. your user id. Keeps the copies of different accounts on one phone apart.
   * Create a new store when another user signs in.
   */
  account?: string;
  /** Wait this long after a change before sending it, so a streaming reply is sent once. Default 2000 ms. */
  delayMs?: number;
  /** Problems worth knowing about (signed out, chat too large…). Being offline isn't one: changes are sent later. */
  onError?: (error: Error) => void;
};

export type RemoteStore = ChatStore & {
  /** Send local changes and fetch those of other devices. Never rejects; problems go to `onError`. */
  sync(): Promise<void>;
  subscribe(listener: (changedIds: string[]) => void): () => void;
};

/** Per chat: the server version we have, and whether there is something to send. */
type Entry = { rev: string | null; dirty?: true; deleted?: true };

const RETRY_MS = 30_000;
const MAX_ATTEMPTS = 5;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function memoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/**
 * A chat store that syncs across the user's devices through your server. Works on the local copy first,
 * so it is as fast as local storage and keeps working offline.
 *
 *   const store = createRemoteStore({ url: SYNC_URL, headers: () => ({ Authorization: `Bearer ${token}` }), storage: AsyncStorage, account: user.id });
 *   const chat = useChatSessions({ transport, store });
 */
export function createRemoteStore(options: RemoteStoreOptions): RemoteStore {
  const storage = options.storage ?? memoryStorage();
  const prefix = `ai-chat-kit-sync:${encodeURIComponent(options.account ?? 'default')}`;
  const cache = createKeyValueStore(storage, { prefix });
  const entriesKey = `${prefix}:entries`;
  const baseKey = (id: string) => `${prefix}:base:${id}`;

  const listeners = new Set<(ids: string[]) => void>();
  /** Counts changes per chat, to notice ones made while a request was under way. */
  const edits = new Map<string, number>();
  /**
   * Messages other devices added to, or removed from, a chat since the screen opened it. The screen doesn't
   * know about them yet, so what it saves is corrected with these.
   */
  const unseen = new Map<string, { added: Set<string>; removed: Set<string> }>();

  // Everything that reads and then writes the local copy goes through here, one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const locked = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

  let entries: Record<string, Entry> | undefined;
  const readEntries = async () => {
    if (!entries) {
      try {
        entries = Object.assign(Object.create(null), JSON.parse((await storage.getItem(entriesKey)) ?? '{}')) as Record<string, Entry>;
      } catch {
        entries = Object.create(null) as Record<string, Entry>;
      }
    }
    return entries;
  };
  const setEntry = async (id: string, entry: Entry | undefined) => {
    const all = await readEntries();
    if (entry) all[id] = entry;
    else delete all[id];
    await storage.setItem(entriesKey, JSON.stringify(all));
  };
  const readBase = async (id: string): Promise<SyncBase | undefined> => {
    try {
      const raw = await storage.getItem(baseKey(id));
      return raw ? (JSON.parse(raw) as SyncBase) : undefined;
    } catch {
      return undefined;
    }
  };
  const forget = async (id: string) => {
    await cache.remove(id);
    await storage.removeItem(baseKey(id));
    unseen.delete(id);
  };
  const edited = (id: string) => edits.set(id, (edits.get(id) ?? 0) + 1);

  // ---- Talking to the server

  async function request<T>(body: SyncRequest): Promise<{ status: number; data: T }> {
    const headers = typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
    const res = await fetch(options.url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
    if ((!res.ok && res.status !== 409) || !data) {
      throw new HttpError(res.status, typeof data?.error === 'string' ? data.error : `Chat sync failed (${res.status})`);
    }
    return { status: res.status, data };
  }

  /** Note what a chat gained and lost through another device, for a screen that has it open. */
  function noteChanges(id: string, before: ChatSession | null, after: ChatSession) {
    if (!before) return;
    const had = new Set(before.messages.map((m) => m.id));
    const has = new Set(after.messages.map((m) => m.id));
    const note = unseen.get(id) ?? { added: new Set<string>(), removed: new Set<string>() };
    for (const m of has) if (!had.has(m)) (note.added.add(m), note.removed.delete(m));
    for (const m of had) if (!has.has(m)) (note.removed.add(m), note.added.delete(m));
    unseen.set(id, note);
  }

  /** Bring a server version into the local copy. Returns whether the local copy changed. Call inside `locked`. */
  async function receive(record: SyncRecord): Promise<boolean> {
    const { id, rev, session } = record;
    const entry = (await readEntries())[id];
    if (entry?.rev === rev || entry?.deleted) return false; // a chat deleted here is about to be deleted there
    const local = await cache.load(id);
    if (!session) {
      if (entry?.dirty && local) {
        // Deleted elsewhere, but written in here since: it stays.
        await storage.removeItem(baseKey(id));
        await setEntry(id, { rev, dirty: true });
        return false;
      }
      await forget(id);
      await setEntry(id, { rev });
      return !!local;
    }
    const merged = entry?.dirty && local ? mergeSessions(local, session, await readBase(id)) : restoreFiles(session, local);
    noteChanges(id, local, merged);
    await cache.save(merged);
    await storage.setItem(baseKey(id), JSON.stringify(toBase(session)));
    await setEntry(id, { rev, ...(entry?.dirty ? { dirty: true as const } : {}) });
    return true;
  }

  async function push(id: string, changed: Set<string>) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const work = await locked(async () => ({ entry: (await readEntries())[id], session: await cache.load(id), edit: edits.get(id) }));
      const { entry, session, edit } = work;
      if (!entry?.dirty) return;
      const untouched = () => edits.get(id) === edit;

      if (entry.deleted || !session) {
        const { data } = await request<{ rev: string | null }>({ op: 'delete', id });
        await locked(async () => {
          if (untouched()) await setEntry(id, data.rev ? { rev: data.rev } : undefined);
          else await setEntry(id, { ...(await readEntries())[id]!, rev: data.rev });
        });
        return;
      }

      const sent = withoutFiles(session);
      const { status, data } = await request<{ rev?: string; chat?: SyncRecord | null }>({ op: 'put', session: sent, rev: entry.rev });
      if (status !== 409) {
        await locked(async () => {
          const now = (await readEntries())[id];
          if (now?.deleted) return setEntry(id, { ...now, rev: data.rev! });
          await storage.setItem(baseKey(id), JSON.stringify(toBase(sent)));
          await setEntry(id, { rev: data.rev!, ...(untouched() ? {} : { dirty: true as const }) });
        });
        return; // changes made meanwhile are already scheduled
      }
      await locked(async () => {
        if (data.chat) {
          if (await receive(data.chat)) changed.add(id);
        } else await setEntry(id, { rev: null, dirty: true }); // the server lost it: send it as new
      });
    }
    throw new Error('Could not sync a chat: it keeps changing on another device.');
  }

  async function pull(changed: Set<string>) {
    const { data } = await request<{ chats: SyncEntry[] }>({ op: 'list' });
    const known = await locked(readEntries);
    const news = data.chats.filter((c) => known[c.id]?.rev !== c.rev);
    await locked(async () => {
      for (const c of news) if (!c.meta && (await receive({ id: c.id, rev: c.rev, session: null }))) changed.add(c.id);
    });
    const ids = news.filter((c) => c.meta && !known[c.id]?.deleted).map((c) => c.id);
    for (let i = 0; i < ids.length; i += SYNC_BATCH) {
      const { data: batch } = await request<{ chats: SyncRecord[] }>({ op: 'get', ids: ids.slice(i, i + SYNC_BATCH) });
      await locked(async () => {
        for (const record of batch.chats) if (await receive(record)) changed.add(record.id);
      });
      announce(changed); // a long history shows up bit by bit
    }
  }

  function announce(changed: Set<string>) {
    if (!changed.size) return;
    const ids = [...changed];
    changed.clear();
    for (const listener of [...listeners]) listener(ids);
  }

  // ---- When to sync

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerAt = 0;
  const schedule = (ms: number, restart: boolean) => {
    if (timer && !restart && timerAt <= Date.now() + ms) return;
    if (timer) clearTimeout(timer);
    timerAt = Date.now() + ms;
    timer = setTimeout(() => {
      timer = undefined;
      void sync();
    }, ms);
  };
  const changedHere = () => schedule(options.delayMs ?? 2000, true);

  async function syncOnce() {
    const changed = new Set<string>();
    let offline = false;
    const report = (e: unknown) => {
      const error = e instanceof Error ? e : new Error(String(e));
      if (!(error instanceof HttpError) && (isNetworkError(error.message) || error.message === 'fetch failed')) offline = true;
      else options.onError?.(error);
      // Anything the server may accept later is tried again; a refused chat waits for its next change.
      return offline || !(error instanceof HttpError) || error.status >= 500 || error.status === 429;
    };
    let again = false;
    try {
      await pull(changed);
      const dirty = await locked(async () => Object.entries(await readEntries()).filter(([, e]) => e.dirty).map(([id]) => id));
      for (const id of dirty) {
        try {
          await push(id, changed);
        } catch (e) {
          again = report(e) || again; // one chat that can't be sent doesn't hold up the others
          if (offline) break;
        }
      }
    } catch (e) {
      again = report(e);
    }
    announce(changed);
    if (again && Object.values(await locked(readEntries)).some((e) => e.dirty)) schedule(RETRY_MS, false);
  }

  let running: Promise<void> | undefined;
  let next: Promise<void> | undefined;
  /** One at a time; a call during a sync runs once more after it, so it sees the latest changes. */
  function sync(): Promise<void> {
    if (!running) {
      running = syncOnce()
        .catch((e) => options.onError?.(e instanceof Error ? e : new Error(String(e))))
        .finally(() => (running = undefined));
      return running;
    }
    next ??= running.then(() => {
      next = undefined;
      return sync();
    });
    return next;
  }

  // ---- The store

  const markDeleted = async (id: string) => {
    const entry = (await readEntries())[id];
    await forget(id);
    edited(id);
    // Sent even when it was never confirmed: the first upload may have arrived without us hearing back.
    await setEntry(id, { rev: entry?.rev ?? null, dirty: true, deleted: true });
  };

  return {
    list: () => locked(() => cache.list()),
    load: (id) => locked(() => cache.load(id)),
    opened(session) {
      void locked(async () => {
        // Usually the same; different if another device's changes came in between loading and showing it.
        const latest = await cache.load(session.id);
        unseen.delete(session.id);
        if (latest) noteChanges(session.id, session, latest);
      });
    },
    async save(session) {
      await locked(async () => {
        const note = unseen.get(session.id);
        let complete = session;
        if (note && (note.added.size || note.removed.size)) {
          const has = new Set(session.messages.map((m) => m.id));
          const stored = await cache.load(session.id);
          const missing: ChatMessage[] = (stored?.messages ?? []).filter((m) => note.added.has(m.id) && !has.has(m.id));
          const own = session.messages.filter((m) => !note.removed.has(m.id));
          if (missing.length || own.length !== session.messages.length) complete = withMessages(session, missing.length ? byTime([...own, ...missing]) : own);
        }
        await cache.save(complete);
        edited(session.id);
        await setEntry(session.id, { rev: (await readEntries())[session.id]?.rev ?? null, dirty: true });
      });
      changedHere();
    },
    async remove(id) {
      await locked(() => markDeleted(id));
      changedHere();
    },
    async clear() {
      await locked(async () => {
        for (const { id } of await cache.list()) await markDeleted(id);
      });
      changedHere();
    },
    sync,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
