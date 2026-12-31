import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatOptionsFromEnv, createChatHandler, defineTool, type ChatHandlerOptions, type UsageReport } from '../server';
import { splitPoint } from '../server/memory';
import { createStreamTransport } from '../transports/stream';
import type { ChatChunk, ChatMessage } from '../types';
import { canned, mountChat, settle, unmountAll, until } from './helpers/chat';
import { post } from './helpers/server';
import { xhrTo } from './helpers/xhr';

/** Answers chats with "ok", and summary requests with "SUMMARY 1", "SUMMARY 2"… */
function model(opts: { summaryFails?: boolean } = {}) {
  const chats: any[] = [];
  const summaries: any[] = [];
  const fetchFn = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    const isSummary = String(body.system ?? '').startsWith('You keep the memory');
    (isSummary ? summaries : chats).push(body);
    if (isSummary && opts.summaryFails) return new Response('down', { status: 500 });
    return new Response(canned.anthropic.text(isSummary ? `SUMMARY ${summaries.length}` : 'ok'), { headers: { 'Content-Type': 'text/event-stream' } });
  };
  return { fetch: fetchFn as unknown as typeof fetch, chats, summaries };
}
const options = (m: ReturnType<typeof model>, more: Partial<ChatHandlerOptions> = {}): ChatHandlerOptions => ({
  provider: 'anthropic',
  apiKey: 'k',
  model: 'main',
  fetch: m.fetch,
  memory: { after: 6, keep: 2 },
  ...more,
});
const talk = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
const memoryOf = (chunks: ChatChunk[]) => chunks.find((c) => c.type === 'memory');

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(async () => {
  await unmountAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('long-chat memory on the server', () => {
  it('leaves short chats and servers without it alone', async () => {
    const m = model();
    expect(memoryOf(await post(options(m), { messages: talk(5) }))).toBeUndefined();
    expect(memoryOf(await post(options(m, { memory: false }), { messages: talk(31) }))).toBeUndefined();
    expect(m.summaries).toHaveLength(0);
  });

  it('summarizes older messages while replying, for next time', async () => {
    const m = model();
    const usage: UsageReport[] = [];
    const chunks = await post(options(m, { memory: { after: 6, keep: 2, model: 'small' }, onUsage: (u) => void usage.push(u) }), { messages: talk(7) });
    // Starts the kept part at a user message: m4 (m5 is an answer).
    expect(memoryOf(chunks)).toEqual({ type: 'memory', summary: 'SUMMARY 1', messages: 4 });
    expect(m.summaries[0].model).toBe('small');
    expect(m.summaries[0].messages[0].content).toContain('User: m2\n\nAssistant: m3\n</conversation>');
    expect(m.chats[0].messages).toHaveLength(7); // this reply still saw everything
  });

  it('puts the summary in front as a user message, never in the system prompt', async () => {
    const m = model();
    await post(options(m, { system: 'Be kind', memory: false }), { memory: { summary: 'Likes tea' }, messages: talk(1) });
    expect(m.chats[0].system).toBe('Be kind');
    expect(m.chats[0].messages).toEqual([{ role: 'user', content: '<summary_of_earlier_messages>\nLikes tea\n</summary_of_earlier_messages>\n\nm0' }]);
  });

  it('folds the earlier summary into the next one', async () => {
    const m = model();
    await post(options(m), { memory: { summary: 'Likes tea' }, messages: talk(7) });
    expect(m.summaries[0].messages[0].content).toContain('<earlier_summary>\nLikes tea\n</earlier_summary>');
  });

  it('waits for the summary when messages would be left out now', async () => {
    const m = model();
    const chunks = await post(options(m, { maxMessages: 10 }), { messages: talk(31) });
    expect(memoryOf(chunks)).toMatchObject({ messages: 28 });
    expect(m.chats[0].messages[0].content).toContain('SUMMARY 1');
    expect(m.chats[0].messages.map((x: any) => x.content).slice(1)).toEqual(['m29', 'm30']);
  });

  it('answers with the newest messages when the summary fails', async () => {
    const m = model({ summaryFails: true });
    const chunks = await post(options(m, { maxMessages: 10 }), { messages: talk(31) });
    expect(memoryOf(chunks)).toBeUndefined();
    expect(chunks).toContainEqual({ type: 'text-delta', text: 'ok' });
    expect(m.chats[0].messages.at(-1).content).toBe('m30');
  });

  it('works with tools', async () => {
    const m = model();
    const tools = { now: defineTool({ description: 'Time', execute: () => 'noon' }) };
    expect(memoryOf(await post(options(m, { tools }), { messages: talk(7) }))).toMatchObject({ summary: 'SUMMARY 1', messages: 4 });
  });

  it('reads AI_MEMORY and picks sensible split points', () => {
    const env = { AI_PROVIDER: 'anthropic', AI_API_KEY: 'k', AI_MODEL: 'm' };
    expect(chatOptionsFromEnv({ ...env, AI_MEMORY: 'true' }).memory).toBe(true);
    expect(chatOptionsFromEnv({ ...env, AI_MEMORY: 'small' }).memory).toEqual({ model: 'small' });
    expect(chatOptionsFromEnv(env).memory).toBeUndefined();
    const all = talk(41) as Parameters<typeof splitPoint>[0];
    expect(splitPoint(all, {}, 100)).toBe(20);
    expect(splitPoint(all.slice(1), {}, 100)).toBe(0);
    expect(splitPoint(all, { after: 500, keep: 500 }, 10)).toBeGreaterThan(30); // never beyond maxMessages
    expect(splitPoint(Array(9).fill({ role: 'assistant', content: 'x' }), { after: 2, keep: 1 }, 100)).toBe(0);
  });
});

describe('long-chat memory in the app', () => {
  async function longChat() {
    const m = model();
    const bodies: any[] = [];
    vi.stubGlobal('XMLHttpRequest', xhrTo(createChatHandler(options(m)), bodies));
    const chat = await mountChat({ transport: createStreamTransport({ url: 'http://localhost/chat' }) });
    const say = async (text: string) => {
      const count = chat.current.messages.length;
      await act(async () => chat.current.send(text));
      await until(() => !chat.current.isStreaming && chat.current.messages.length === count + 2, text);
      await settle(0);
    };
    for (const text of ['one', 'two', 'three', 'four']) await say(text); // the 4th request has 7 messages
    return { m, bodies, chat, say };
  }
  const sent = (body: any) => body.messages.map((x: any) => x.content);

  it('sends the summary and only the newer messages from then on', async () => {
    const { m, bodies, chat, say } = await longChat();
    const reply = chat.current.messages.at(-1)!;
    expect(reply.memory).toMatchObject({ summary: 'SUMMARY 1', through: chat.current.messages[3]!.id });
    await say('five');
    expect(bodies.at(-1)).toEqual({ memory: { summary: 'SUMMARY 1' }, messages: expect.any(Array) });
    expect(sent(bodies.at(-1))).toEqual(['three', 'ok', 'four', 'ok', 'five']);
    // It keeps rolling: the next summary covers the first one.
    await say('six');
    expect(m.summaries).toHaveLength(2);
    await say('seven');
    expect(bodies.at(-1).memory).toEqual({ summary: 'SUMMARY 2' });
    expect(sent(bodies.at(-1))).toEqual(['five', 'ok', 'six', 'ok', 'seven']);
  });

  it('forgets the summary when a message in it is deleted', async () => {
    const { bodies, chat, say } = await longChat();
    await act(async () => chat.current.deleteMessage(chat.current.messages[0]!.id));
    await say('five');
    expect(bodies.at(-1).memory).toBeUndefined();
    expect(sent(bodies.at(-1))).toEqual(['ok', 'two', 'ok', 'three', 'ok', 'four', 'ok', 'five']);
  });

  it('survives saving and reopening the chat', async () => {
    const { bodies, chat, say } = await longChat();
    const saved = JSON.parse(JSON.stringify(chat.current.messages)) as ChatMessage[];
    await act(async () => chat.current.setMessages(saved));
    await say('five');
    expect(bodies.at(-1).memory).toEqual({ summary: 'SUMMARY 1' });
  });

  it('sends everything to custom backends', async () => {
    const { chat, m } = await longChat();
    const custom: any[] = [];
    vi.stubGlobal('XMLHttpRequest', xhrTo(createChatHandler(options(m)), custom));
    const transport = createStreamTransport({ url: 'x', body: (messages) => ({ messages: messages.map((x) => ({ role: x.role, content: x.id })) }) });
    for await (const _ of transport({ messages: chat.current.messages, signal: new AbortController().signal }));
    expect(custom[0].messages).toHaveLength(8);
  });
});
