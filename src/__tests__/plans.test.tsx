import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatView } from '../components/ChatView';
import { createChatHandler, createMemoryRateLimitStore, type ChatHandlerOptions, type RateLimitOptions } from '../server';
import { createStreamTransport } from '../transports/stream';
import type { ChatMessage } from '../types';
import { useChat, type UseChatResult } from '../useChat';
import { canned, fakeProvider, mountChat, render, unmountAll, until } from './helpers/chat';
import { readChunks } from './helpers/server';
import { xhrTo } from './helpers/xhr';

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HOUR = 3600_000;
const make = (rateLimit: RateLimitOptions, replies = 3, extra: Partial<ChatHandlerOptions> = {}) => {
  const p = fakeProvider(Array.from({ length: replies }, (_, i) => canned.openai.text(`Reply ${i + 1}`)));
  const options = { provider: 'openai', apiKey: 'k', model: 'basic', models: ['basic', 'mid', 'best'], fetch: p.fetch, rateLimit, ...extra } as ChatHandlerOptions;
  return { ...p, handler: createChatHandler(options) };
};
const ask = (handler: (r: Request) => Promise<Response>, plan: string, body: object = {}) =>
  handler(
    new Request('http://localhost/chat', {
      method: 'POST',
      headers: { 'x-plan': plan, Authorization: 'Bearer me' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], ...body }),
    }),
  );
const plans = (more: Partial<RateLimitOptions> = {}): RateLimitOptions => ({
  store: createMemoryRateLimitStore(),
  plan: (r) => r.headers.get('x-plan')!,
  plans: { free: { max: 2, windowMs: HOUR, models: ['basic', 'mid'] }, pro: { max: Infinity } },
  ...more,
});

describe('plans (server)', () => {
  it('counts down and then says the limit is reached', async () => {
    const { handler, bodies } = make(plans());
    const quota = async (res: Response) => (await readChunks(res)).find((c) => c.type === 'quota');
    expect(await quota(await ask(handler, 'free'))).toMatchObject({ quota: { plan: 'free', limit: 2, remaining: 1 } });
    expect(await quota(await ask(handler, 'free'))).toMatchObject({ quota: { remaining: 0 } });
    const res = await ask(handler, 'free');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
    expect(await res.json()).toMatchObject({ limit: 'messages', quota: { plan: 'free', limit: 2, remaining: 0, resetAt: expect.any(Number) } });
    expect(bodies).toHaveLength(2);
    // Upgrading works at once.
    expect(await quota(await ask(handler, 'pro'))).toEqual({ type: 'quota', quota: { plan: 'pro', limit: null, remaining: null } });
  });

  it('never counts an unlimited plan', async () => {
    const hit = vi.fn();
    const { handler } = make(plans({ store: { hit } }));
    expect((await ask(handler, 'pro')).status).toBe(200);
    expect(hit).not.toHaveBeenCalled();
  });

  it('refuses a model outside the plan without using up a reply', async () => {
    const hit = vi.fn(async () => ({ count: 1, resetAt: Date.now() + HOUR }));
    const { handler, bodies } = make(plans({ store: { hit } }));
    const res = await ask(handler, 'free', { model: 'best' });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ limit: 'model' });
    expect(hit).not.toHaveBeenCalled();
    expect((await ask(handler, 'free', { model: 'mid' })).status).toBe(200);
    expect((await ask(handler, 'pro', { model: 'best' })).status).toBe(200);
    expect(bodies.map((b) => b.model)).toEqual(['mid', 'best']);
  });

  it('refuses everyone when the plan is unknown or cannot be looked up', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { handler, bodies } = make(plans());
    for (const plan of ['gold', 'constructor']) {
      const res = await ask(handler, plan);
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain('gold');
    }
    const down = make(plans({ plan: () => Promise.reject(new Error('db down')) }));
    expect((await ask(down.handler, 'free')).status).toBe(500);
    expect(bodies).toHaveLength(0);
  });

  it('sends the quota with server tools too, and only when asked without plans', async () => {
    const tools = { t: { description: 'T', execute: () => 1 } };
    const withTools = make(plans(), 1, { tools });
    expect((await readChunks(await ask(withTools.handler, 'free'))).some((c) => c.type === 'quota')).toBe(true);
    const plain = make({ max: 5, store: createMemoryRateLimitStore() });
    expect((await readChunks(await ask(plain.handler, ''))).some((c) => c.type === 'quota')).toBe(false);
    const told = make({ max: 5, sendQuota: true, store: createMemoryRateLimitStore() });
    expect((await readChunks(await ask(told.handler, ''))).find((c) => c.type === 'quota')).toMatchObject({ quota: { limit: 5, remaining: 4 } });
  });
});

const textOf = (r: any) => JSON.stringify(r.toJSON());
const button = (r: any, label: string) => r.root.findAll((n: any) => n.type === 'Pressable' && n.findAll((c: any) => c.type === 'Text' && c.props.children === label).length)[0];

describe('plans (app)', () => {
  it('keeps the quota, and marks a reply the plan stopped', async () => {
    const { handler } = make(plans({ plan: () => 'free' }));
    vi.stubGlobal('XMLHttpRequest', xhrTo(handler));
    const chat = await mountChat({ transport: createStreamTransport({ url: 'http://localhost/chat' }) });
    expect(chat.current.quota).toBeUndefined();
    for (const left of [1, 0]) {
      await act(async () => chat.current.send('Hi'));
      await until(() => chat.current.status === 'idle', 'reply');
      expect(chat.current.quota?.remaining).toBe(left);
    }
    await act(async () => chat.current.send('Hi'));
    await until(() => chat.current.status === 'error', 'limit');
    expect(chat.current.messages.at(-1)).toMatchObject({ status: 'error', limit: 'messages' });
    expect(chat.current.error).toMatchObject({ status: 429 });
  });

  const failed = { id: 'a', role: 'assistant', parts: [], status: 'error', error: 'Try again in 3 hours.', limit: 'messages', createdAt: 1 } as unknown as ChatMessage;
  const view = (props: object) => <ChatView messages={[failed]} send={() => {}} stop={() => {}} isStreaming={false} retry={() => {}} {...props} />;

  it('shows an upgrade card when there is a paywall to open, and the plain message otherwise', async () => {
    const onUpgrade = vi.fn();
    const r = await render(view({ onUpgrade }));
    expect(textOf(r)).toContain("You've reached your plan's limit");
    expect(textOf(r)).toContain('Try again in 3 hours.');
    await act(async () => button(r, 'Upgrade').props.onPress());
    expect(onUpgrade).toHaveBeenCalledWith(failed);
    const plain = await render(view({}));
    expect(textOf(plain)).not.toContain('Upgrade');
    expect(textOf(plain)).toContain('Try again in 3 hours.');
  });

  it('says how many messages are left once they are few', async () => {
    const quota = (remaining: number | null, resetAt = Date.now() + HOUR) => ({ quota: { limit: 20, remaining, resetAt } });
    expect(textOf(await render(view(quota(3))))).toContain('3 messages left');
    expect(textOf(await render(view(quota(1))))).toContain('1 message left');
    expect(textOf(await render(view(quota(6))))).not.toContain('left');
    expect(textOf(await render(view(quota(null))))).not.toContain('left');
    expect(textOf(await render(view(quota(0, Date.now() - 1))))).not.toContain('left'); // the window is over
    expect(textOf(await render(view({ ...quota(3), showQuota: false })))).not.toContain('left');
    expect(textOf(await render(view({ ...quota(12), showQuota: 15 })))).toContain('12 messages left');
  });
});
