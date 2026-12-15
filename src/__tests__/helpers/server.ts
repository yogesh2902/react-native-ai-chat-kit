import { expect } from 'vitest';
import { createChatHandler, type ChatHandlerOptions } from '../../server';
import { parseNative } from '../../transports/parsers';
import { toSimpleMessages } from '../../transports/stream';
import type { ChatChunk, ChatTransport } from '../../types';

export async function postRaw(options: ChatHandlerOptions, body: unknown) {
  return createChatHandler(options)(
    new Request('http://localhost/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  );
}
export const readChunks = async (res: Response): Promise<ChatChunk[]> =>
  (await res.text())
    .split('\n\n')
    .filter((b) => b.startsWith('data: '))
    .flatMap((b) => parseNative(b.slice(6)));
export async function post(options: ChatHandlerOptions, body: unknown) {
  const res = await postRaw(options, body);
  expect(res.status).toBe(200);
  return readChunks(res);
}

/** The app talking to the real server handler, without the network. */
export const serverTransport = (options: ChatHandlerOptions, requests: any[] = []): ChatTransport =>
  async function* ({ messages, tools, model }) {
    const body = { messages: toSimpleMessages(messages), ...(tools ? { tools } : {}), ...(model ? { model } : {}) };
    requests.push(body);
    const res = await postRaw(options, body);
    if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
    yield* await readChunks(res);
  };
