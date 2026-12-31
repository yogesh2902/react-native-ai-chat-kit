import { getMessageText, type ChatMessage } from '../types';

export type TitleGeneratorOptions = {
  /** Your chat endpoint: the server handler writes titles on the same URL when `titles` is on. */
  url: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
};

/**
 * A `generateTitle` for useChatSessions that asks your server for a short title:
 * posts `{ title: { messages: [{ role, content }] } }` and expects `{ title }`.
 *
 *   useChatSessions({ transport, store, generateTitle: createTitleGenerator({ url: CHAT_URL }) })
 */
export function createTitleGenerator(options: TitleGeneratorOptions) {
  return async (messages: ChatMessage[]): Promise<string | undefined> => {
    const headers = typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
    const start = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: getMessageText(m).slice(0, 2000) }))
      .filter((m) => m.content.trim())
      .slice(0, 4);
    const res = await fetch(options.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ title: { messages: start } }),
    });
    if (!res.ok) throw new Error(`Could not get a chat title (${res.status})`);
    const title = ((await res.json()) as { title?: unknown } | null)?.title;
    return typeof title === 'string' && title.trim() ? title.trim() : undefined;
  };
}
