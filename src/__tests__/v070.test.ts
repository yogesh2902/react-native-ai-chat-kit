import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatOptionsFromEnv, defineTool, type ChatHandlerOptions, type UsageReport } from '../server';
import { cleanTitle } from '../server/titles';
import { createMemoryStore, type ChatStore } from '../sessions/store';
import { useChatSessions, type UseChatSessionsOptions, type UseChatSessionsResult } from '../sessions/useChatSessions';
import { createMockTransport } from '../transports/mock';
import { createTitleGenerator } from '../transports/titles';
import type { ChatChunk, ChatMessage } from '../types';
import { canned, render, settle, sse, unmountAll, until } from './helpers/chat';
import { post, postRaw } from './helpers/server';

type Reply = string | number | 'offline';
/** Answers each request with the next reply: a stream, an HTTP error status, or no connection. */
function provider(...replies: Reply[]) {
  const calls: { url: string; headers: Headers; body: any }[] = [];
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
    const reply = replies.shift();
    if (reply === undefined) throw new Error('No more canned responses');
    if (reply === 'offline') throw new TypeError('fetch failed');
    if (typeof reply === 'number') return Response.json({ error: { message: `status ${reply}` } }, { status: reply });
    return new Response(reply, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  return { fetch: fetchFn as unknown as typeof fetch, calls };
}
const hi = { messages: [{ role: 'user', content: 'Hi' }] };
const textOf = (chunks: ChatChunk[]) => chunks.map((c) => (c.type === 'text-delta' ? c.text : '')).join('');
const claude = (p: { fetch: typeof fetch }, more: Partial<ChatHandlerOptions> = {}): ChatHandlerOptions => ({
  provider: 'anthropic',
  apiKey: 'claude-key',
  model: 'main',
  fetch: p.fetch,
  ...more,
});
const openaiBackup = { provider: 'openai' as const, apiKey: 'openai-key', model: 'gpt-backup' };

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  await unmountAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('backup models', () => {
  it.each([[529], [429], [500], ['offline' as const]])('answers with the backup after %s', async (failure) => {
    const p = provider(failure, canned.anthropic.text('Hello'));
    expect(textOf(await post(claude(p, { fallbacks: [{ model: 'small' }] }), hi))).toBe('Hello');
    expect(p.calls.map((c) => c.body.model)).toEqual(['main', 'small']);
    expect(p.calls[1]!.headers.get('x-api-key')).toBe('claude-key');
  });

  it.each([[400], [401], [404]])('reports %s without trying the backup', async (status) => {
    const p = provider(status, canned.anthropic.text('Hello'));
    const res = await postRaw(claude(p, { fallbacks: [{ model: 'small' }] }), hi);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: `anthropic returned ${status}: status ${status}` });
    expect(p.calls).toHaveLength(1);
  });

  it('crosses providers with their own key and URL, and reports who answered', async () => {
    const usage: UsageReport[] = [];
    const answer = sse([
      { choices: [{ delta: { content: 'From OpenAI' } }] },
      { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } },
      '[DONE]',
    ]);
    const p = provider(503, answer);
    const options = claude(p, { system: 'Be kind', baseUrl: 'https://proxy.example.com', fallbacks: [openaiBackup], onUsage: (u) => void usage.push(u) });
    expect(textOf(await post(options, hi))).toBe('From OpenAI');
    expect(p.calls[1]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(p.calls[1]!.headers.get('authorization')).toBe('Bearer openai-key');
    expect(p.calls[1]!.headers.get('x-api-key')).toBeNull();
    expect(p.calls[1]!.body.messages[0]).toEqual({ role: 'system', content: 'Be kind' });
    expect(usage).toMatchObject([{ provider: 'openai', model: 'gpt-backup', steps: 1 }]);
  });

  it('shows the last error when every model fails', async () => {
    const p = provider(503, 500);
    const res = await postRaw(claude(p, { fallbacks: [openaiBackup] }), hi);
    expect(await res.json()).toEqual({ error: 'openai returned 500: status 500' });
  });

  it('does not try the same model twice', async () => {
    const p = provider(503, canned.anthropic.text('Hello'));
    const options = claude(p, { models: ['small'], fallbacks: [{ model: 'small' }, { model: 'main' }] });
    await post(options, { ...hi, model: 'small' });
    expect(p.calls.map((c) => c.body.model)).toEqual(['small', 'main']);
  });

  it('refuses a backup from another provider without a key', async () => {
    const p = provider();
    const res = await postRaw(claude(p, { fallbacks: [{ provider: 'openai', model: 'x' }] }), hi);
    expect(res.status).toBe(500);
    expect(p.calls).toHaveLength(0);
  });

  const weather = defineTool<{ city: string }>({ description: 'Weather', execute: () => 'Sunny' });

  it('keeps a tool reply on the backup that started it', async () => {
    const p = provider(529, canned.openai.calls(['c1', 'weather', { city: 'Goa' }]), canned.openai.text('Sunny in Goa'));
    const chunks = await post(claude(p, { fallbacks: [openaiBackup], tools: { weather } }), hi);
    expect(textOf(chunks)).toBe('Sunny in Goa');
    expect(p.calls.map((c) => c.body.model)).toEqual(['main', 'gpt-backup', 'gpt-backup']);
    expect(p.calls[2]!.body.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
  });

  it('does not switch models in the middle of a tool reply', async () => {
    const p = provider(canned.anthropic.calls(['c1', 'weather', { city: 'Goa' }]), 529, canned.openai.text('no'));
    const chunks = await post(claude(p, { fallbacks: [openaiBackup], tools: { weather } }), hi);
    expect(chunks).toContainEqual({ type: 'error', message: 'anthropic returned 529: status 529' });
    expect(p.calls).toHaveLength(2);
  });

  it('continues an approved reply with the backup that asked', async () => {
    const p = provider(529, canned.openai.calls(['c1', 'weather', { city: 'Goa' }]), canned.openai.text('Done'));
    const options = claude(p, { fallbacks: [openaiBackup], tools: { weather: { ...weather, needsApproval: true } } });
    const ask = (await post(options, hi)).find((c) => c.type === 'tool-approval-request') as { resumeToken: string };
    const resumed = await post(options, {
      messages: [...hi.messages, { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'weather', approval: 'approved', resumeToken: ask.resumeToken }] }],
    });
    expect(textOf(resumed)).toBe('Done');
    expect(p.calls[2]!.body.model).toBe('gpt-backup');
  });

  it('reads AI_FALLBACKS and AI_TITLES', () => {
    const env = { AI_PROVIDER: 'anthropic', AI_API_KEY: 'k', AI_MODEL: 'main', OPENAI_API_KEY: 'o' };
    expect(chatOptionsFromEnv({ ...env, AI_FALLBACKS: 'small, openai:gpt-x,llama3:8b, anthropic:other', AI_TITLES: 'small' })).toMatchObject({
      fallbacks: [{ model: 'small' }, { provider: 'openai', model: 'gpt-x', apiKey: 'o' }, { model: 'llama3:8b' }, { model: 'other' }],
      titles: { model: 'small' },
    });
    expect(chatOptionsFromEnv({ ...env, AI_TITLES: 'true' }).titles).toBe(true);
    expect(chatOptionsFromEnv({ ...env, AI_TITLES: 'false' }).titles).toBeUndefined();
    expect(chatOptionsFromEnv(env).fallbacks).toBeUndefined();
  });
});

describe('titles on the server', () => {
  const ask = { title: { messages: [{ role: 'user', content: 'Plan a weekend in Goa' }, { role: 'assistant', content: 'Sure!' }] } };

  it('names a chat with the title model', async () => {
    const usage: UsageReport[] = [];
    const answer = sse([{ type: 'message_start', message: { usage: { input_tokens: 9, output_tokens: 1 } } }]) + canned.anthropic.text('"Weekend in Goa."\n');
    const p = provider(answer);
    const res = await postRaw(claude(p, { titles: { model: 'small' }, system: 'Be a pirate', reasoning: true, webSearch: true, onUsage: (u) => void usage.push(u) }), ask);
    expect(await res.json()).toEqual({ title: 'Weekend in Goa' });
    const { body } = p.calls[0]!;
    expect(body.model).toBe('small');
    expect(body.system).not.toContain('pirate');
    expect(body.tools).toBeUndefined();
    expect(body.thinking).toBeUndefined();
    expect(body.messages[0].content).toContain('User: Plan a weekend in Goa\n\nAssistant: Sure!');
    expect(usage).toMatchObject([{ purpose: 'title', model: 'small', inputTokens: 9 }]);
  });

  it('is off by default, needs authorization and checks the request', async () => {
    expect((await postRaw(claude(provider()), ask)).status).toBe(404);
    expect((await postRaw(claude(provider(), { titles: true, authorize: () => false }), ask)).status).toBe(401);
    expect((await postRaw(claude(provider(), { titles: true }), { title: { messages: [] } })).status).toBe(400);
  });

  it('ignores a title field sent along with a chat', async () => {
    const p = provider(canned.anthropic.text('Hello'));
    expect(textOf(await post(claude(p, { titles: true }), { ...hi, title: 'My chat' }))).toBe('Hello');
  });

  it('has its own rate limit, and uses backups', async () => {
    const p = provider(529, canned.anthropic.text('Goa'), canned.anthropic.text('Hello'));
    const options = claude(p, { titles: true, fallbacks: [{ model: 'small' }], rateLimit: { max: 1, key: () => 'titles-test' } });
    expect(await (await postRaw(options, ask)).json()).toEqual({ title: 'Goa' });
    expect((await postRaw(options, ask)).status).toBe(429);
    expect(textOf(await post(options, hi))).toBe('Hello');
  });

  it('cleans up what the model wrote', () => {
    expect(cleanTitle('**Trip to Goa**')).toBe('Trip to Goa');
    expect(cleanTitle('# गोवा की यात्रा\nextra')).toBe('गोवा की यात्रा');
    expect(Array.from(cleanTitle('😀'.repeat(80)))).toHaveLength(60);
  });
});

describe('generateTitle', () => {
  async function mount(generateTitle: UseChatSessionsOptions['generateTitle'], store: ChatStore = createMemoryStore(), onError?: (e: Error) => void) {
    const ref: { current: UseChatSessionsResult | null } = { current: null };
    const transport = createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0, reply: () => 'Sure' });
    function Harness() {
      ref.current = useChatSessions({ store, transport, generateTitle, onError });
      return null;
    }
    await render(React.createElement(Harness));
    await settle();
    return { chat: ref as { current: UseChatSessionsResult }, store };
  }
  const say = async (chat: { current: UseChatSessionsResult }, text: string) => {
    const before = chat.current.messages.length;
    await act(async () => void chat.current.send(text));
    await until(() => !chat.current.isStreaming && chat.current.messages.length === before + 2, 'reply');
    await settle();
  };
  /** A title that arrives when the test says so. */
  const later = () => {
    let resolve!: (title: string) => void;
    const promise = new Promise<string>((r) => (resolve = r));
    return { generate: () => promise, arrive: async (t: string) => {
      await act(async () => resolve(t));
      await settle();
    } };
  };

  it('names a new chat once and saves the title', async () => {
    const generate = vi.fn(async (_: ChatMessage[]) => ' Weekend in Goa ');
    const { chat, store } = await mount(generate);
    await say(chat, 'Plan a weekend');
    const id = chat.current.activeSessionId!;
    expect(chat.current.sessions[0]!.title).toBe('Weekend in Goa');
    await say(chat, 'And Monday?');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(await store.load(id)).toMatchObject({ title: 'Weekend in Goa', messageCount: 4 });
  });

  it('keeps a name the user gave meanwhile', async () => {
    const title = later();
    const { chat, store } = await mount(title.generate);
    await say(chat, 'Plan a weekend');
    const id = chat.current.activeSessionId!;
    await act(() => chat.current.renameSession(id, 'Mine'));
    await title.arrive('Weekend in Goa');
    expect((await store.load(id))!.title).toBe('Mine');
  });

  it('names a chat the user already left, without touching the open one', async () => {
    const title = later();
    const { chat, store } = await mount(title.generate);
    await say(chat, 'Plan a weekend');
    const id = chat.current.activeSessionId!;
    await act(async () => chat.current.newSession());
    await title.arrive('Weekend in Goa');
    expect(await store.load(id)).toMatchObject({ title: 'Weekend in Goa', messageCount: 2 });
    expect(chat.current.messages).toEqual([]);
    expect(chat.current.activeSessionId).toBeNull();
  });

  it('does not bring back a deleted chat', async () => {
    const title = later();
    const { chat, store } = await mount(title.generate);
    await say(chat, 'Plan a weekend');
    await act(() => chat.current.deleteSession(chat.current.activeSessionId!));
    await title.arrive('Weekend in Goa');
    expect(await store.list()).toEqual([]);
    expect(chat.current.sessions).toEqual([]);
  });

  it('keeps the first message as title when it fails', async () => {
    const onError = vi.fn();
    const { chat } = await mount(async () => Promise.reject(new Error('down')), undefined, onError);
    await say(chat, 'Plan a weekend');
    expect(chat.current.sessions[0]!.title).toBe('Plan a weekend');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('createTitleGenerator talks to the server handler', async () => {
    const p = provider(canned.anthropic.text('Weekend in Goa'));
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => postRaw(claude(p, { titles: true }), JSON.parse(String(init.body))));
    const { chat } = await mount(createTitleGenerator({ url: 'https://x.test/chat' }));
    await say(chat, 'Plan a weekend');
    expect(chat.current.sessions[0]!.title).toBe('Weekend in Goa');
  });
});
