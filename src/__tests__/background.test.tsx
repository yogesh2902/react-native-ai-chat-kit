import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExpoNotifications } from '../adapters/notifications';
import { createChatHandler, createExpoPush, createMemoryReplyStore, createPostgresReplyStore, replyTableSql, toNodeHandler, type BackgroundOptions, type ChatHandlerOptions, type FinishedReply, type ReplyStore } from '../server';
import { createMemoryStore } from '../sessions/store';
import { useChatSessions, type UseChatSessionsResult } from '../sessions/useChatSessions';
import { createStreamTransport } from '../transports/stream';
import { getMessageText } from '../types';
import { AppState } from './helpers/reactNativeMock';
import { mountChat, render, settle, unmountAll, until } from './helpers/chat';

beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const encoder = new TextEncoder();
/** A model that writes when the test says so. */
function slowModel() {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  let signal: AbortSignal | undefined;
  const state = { calls: 0 };
  const fetchFn = (async (_url: string, init: RequestInit) => {
    state.calls++;
    signal = init.signal ?? undefined;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c) });
    signal?.addEventListener('abort', () => out.error(new Error('aborted')));
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  const event = (e: unknown) => out.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
  return {
    fetch: fetchFn,
    state,
    aborted: () => !!signal?.aborted,
    say: (text: string) => event({ choices: [{ delta: { content: text } }] }),
    end: () => {
      event({ choices: [{ delta: {}, finish_reason: 'stop' }] });
      out.close();
    },
  };
}

/** A network the test can cut. Streams as the server writes, like a phone. */
function network(handler: (r: Request) => Promise<Response>) {
  const live = new Set<{ drop: () => void }>();
  const net = { online: true, requests: [] as any[], cut: () => [...live].forEach((x) => x.drop()) };
  class XHR {
    status = 0;
    readyState = 0;
    responseText = '';
    onprogress?: () => void;
    onload?: () => void;
    onerror?: () => void;
    abortController = new AbortController();
    open() {}
    setRequestHeader() {}
    abort() {
      this.close();
    }
    close() {
      this.readyState = 4;
      live.delete(this);
      this.abortController.abort();
    }
    drop() {
      if (this.readyState === 4) return;
      this.close();
      this.onerror?.();
    }
    async send(body: string) {
      if (!net.online) return void setTimeout(() => this.onerror?.(), 0);
      net.requests.push(JSON.parse(body));
      live.add(this);
      const res = await handler(new Request('http://localhost/chat', { method: 'POST', body, signal: this.abortController.signal }));
      if (this.readyState === 4) return void res.body?.cancel();
      this.status = res.status;
      const reader = res.body!.getReader();
      this.abortController.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (this.readyState === 4) return;
        if (done) break;
        this.responseText += decoder.decode(value);
        this.onprogress?.();
      }
      this.readyState = 4;
      live.delete(this);
      this.onload?.();
    }
  }
  vi.stubGlobal('XMLHttpRequest', XHR);
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    if (!net.online) throw new TypeError('Network request failed');
    net.requests.push(JSON.parse(String(init.body)));
    return handler(new Request('http://localhost/chat', { method: 'POST', body: String(init.body) }));
  });
  return net;
}

function setup(background: Partial<BackgroundOptions> = {}, extra: Partial<ChatHandlerOptions> = {}) {
  const model = slowModel();
  const notify = vi.fn((_reply: FinishedReply) => {});
  const handler = createChatHandler({ provider: 'openai', apiKey: 'k', model: 'm', fetch: model.fetch, background: { userId: () => 'me', store: createMemoryReplyStore(), notify, graceMs: 150, ...background }, ...extra } as ChatHandlerOptions);
  const net = network(handler);
  const transport = createStreamTransport({ url: 'http://localhost/chat', background: { getPushToken: async () => 'ExponentPushToken[abc]' } });
  return { model, notify, handler, net, transport };
}
const ops = (net: { requests: any[] }) => net.requests.map((r) => r.reply?.op ?? 'ask');

const sqlite = (process as any).getBuiltinModule?.('node:sqlite') as { DatabaseSync: new (path: string) => any } | undefined;
const sql = () => {
  const db = new sqlite!.DatabaseSync(':memory:');
  db.exec(replyTableSql());
  return createPostgresReplyStore({ query: async (text, values) => db.prepare(text).all(Object.fromEntries(values.map((v, i) => [`$${i + 1}`, v]))) });
};
describe.each([['memory', createMemoryReplyStore], ...(sqlite ? [['sql', sql] as const] : [])] as [string, () => ReplyStore][])('reply store: %s', (_n, create) => {
  it('hands events over from any position', async () => {
    const s = create();
    expect(await s.create('a')).toBe(true);
    expect(await s.create('a')).toBe(false);
    await s.append('a', ['{"t":"1\\n"}', '2'], false);
    await s.append('a', ['3'], true);
    expect(await s.read('a', 1)).toMatchObject({ events: ['2', '3'], done: true, stopped: false, seen: false, version: 2 });
    expect((await s.read('a', 0))!.events[0]).toBe('{"t":"1\\n"}');
    await s.mark('a', 'seen');
    expect(await s.read('a', 9)).toMatchObject({ events: [], seen: true, stopped: false });
    expect(await s.read('b', 0)).toBeNull();
  });
});

describe('background replies', () => {
  it('stream as usual and do not notify a user who is there', async () => {
    const { model, notify, net, transport } = setup();
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => model.state.calls === 1, 'asked');
    await act(async () => model.say('Hello'));
    await until(() => chat.current.messages[1]!.parts.length > 0, 'live text');
    expect(chat.current.messages[1]!.reply?.next).toBeGreaterThan(0);
    model.end();
    await until(() => chat.current.status === 'idle', 'done');
    expect(chat.current.messages[1]!.reply).toBeUndefined();
    await settle(900);
    expect(ops(net)).toEqual(['ask', 'seen']);
    expect(notify).not.toHaveBeenCalled();
  });

  it('go on where the connection broke, without asking again or repeating text', async () => {
    const { model, net, transport } = setup();
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => model.state.calls === 1, 'asked');
    model.say('One ');
    await until(() => getMessageText(chat.current.messages[1]!) === 'One ', 'first');
    await act(async () => net.cut());
    model.say('two ');
    await until(() => getMessageText(chat.current.messages[1]!) === 'One two ', 'picked up');
    model.say('three');
    model.end();
    await until(() => chat.current.status === 'idle', 'done');
    expect(getMessageText(chat.current.messages[1]!)).toBe('One two three');
    expect(model.state.calls).toBe(1);
    expect(ops(net).filter((o) => o !== 'seen')).toEqual(['ask', 'resume']);
  });

  it('finish and notify while the app is closed; opening it again shows the whole reply', async () => {
    const { model, notify, net, transport } = setup();
    const store = createMemoryStore();
    const ref: { current?: UseChatSessionsResult } = {};
    const App = () => {
      ref.current = useChatSessions({ transport, store, restoreLastSession: true });
      return null;
    };
    await render(<App />);
    await act(async () => ref.current!.send('Plan my trip'));
    await until(() => model.state.calls === 1, 'asked');
    await act(async () => model.say('Day 1. '));
    await until(() => getMessageText(ref.current!.messages[1]!).length > 0, 'first text');
    const chatId = ref.current!.activeSessionId;
    await act(async () => AppState.go('background'));
    net.online = false;
    await unmountAll(); // the system closes the app
    net.cut();
    model.say('Day 2.');
    model.end();
    await until(() => notify.mock.calls.length === 1, 'notified');
    expect(notify.mock.calls[0]![0]).toEqual({ userId: 'me', pushToken: 'ExponentPushToken[abc]', chatId, text: 'Day 1. Day 2.', needsUser: false, failed: false });

    net.online = true;
    AppState.currentState = 'active';
    await render(<App />);
    await until(() => ref.current!.messages.length === 2 && ref.current!.status === 'idle' && ref.current!.messages[1]!.status === 'done', 'restored');
    expect(getMessageText(ref.current!.messages[1]!)).toBe('Day 1. Day 2.');
    expect(model.state.calls).toBe(1);
  });

  it('end at the server when the user taps Stop, but not when the screen goes away', async () => {
    const one = setup();
    const chat = await mountChat({ transport: one.transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => one.model.state.calls === 1, 'asked');
    one.model.say('x');
    await until(() => getMessageText(chat.current.messages[1]!) === 'x', 'text');
    await unmountAll();
    await settle(50);
    expect(one.model.aborted()).toBe(false);
    one.model.end();

    const two = setup();
    const other = await mountChat({ transport: two.transport });
    await act(async () => other.current.send('Hi'));
    await until(() => two.model.state.calls === 1, 'asked');
    two.model.say('x');
    await until(() => getMessageText(other.current.messages[1]!) === 'x', 'text');
    await act(async () => other.current.stop());
    await until(() => two.model.aborted(), 'stopped');
    await until(() => other.current.status === 'idle', 'idle');
    expect(other.current.messages[1]).toMatchObject({ status: 'stopped' });
    expect(other.current.messages[1]!.reply).toBeUndefined();
    await settle(700);
    expect(two.notify).not.toHaveBeenCalled();
  });

  it('stop through the store when another server runs the reply', async () => {
    const store = createMemoryReplyStore();
    const { model, handler } = setup({ store });
    const id = 'a'.repeat(20);
    await handler(new Request('http://x/', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], reply: { id } }) }));
    await store.mark(`me/${id}`, 'stopped');
    await until(() => model.aborted(), 'noticed');
  });

  it('belong to one user', async () => {
    let user: string | null = 'me';
    const { handler, model } = setup({ userId: () => user });
    const ask = (body: object) => handler(new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }));
    const id = 'b'.repeat(20);
    const question = { messages: [{ role: 'user', content: 'Hi' }], reply: { id } };
    expect((await ask(question)).status).toBe(200);
    expect((await ask(question)).status).toBe(409);
    user = 'you';
    for (const op of ['resume', 'stop', 'seen']) expect((await ask({ reply: { op, id } })).status).toBe(404);
    user = null;
    expect((await ask({ reply: { op: 'resume', id } })).status).toBe(401);
    expect(model.aborted()).toBe(false);
    model.end();
  });

  it('answer with an error when looking up the user fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = () => {
      throw new Error('session db down');
    };
    const ask = (h: (r: Request) => Promise<Response>) =>
      h(new Request('http://x/', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content: 'Hi' }], reply: { id: 'c'.repeat(20) } }) }));
    for (const res of [await ask(setup({ userId: down }).handler), await ask(setup({}, { authorize: down }).handler)]) {
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain('session db');
    }
  });

  it('do not trip over a client that leaves while sending', async () => {
    const node = toNodeHandler(setup().handler);
    const req = {
      method: 'POST',
      headers: {},
      async *[Symbol.asyncIterator]() {
        yield '{"mess';
        throw new Error('aborted');
      },
    };
    await expect(node(req, { on: () => {} } as never)).resolves.toBeUndefined();
  });

  it('keep a refusal as an error, and never pick it up as a reply', async () => {
    const { net, transport } = setup({}, { rateLimit: { max: 0, sendQuota: true } });
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => chat.current.status === 'error', 'refused');
    expect(chat.current.messages[1]).toMatchObject({ status: 'error', limit: 'messages' });
    expect(chat.current.messages[1]!.reply).toBeUndefined();
    expect(ops(net)).toEqual(['ask']);
  });

  it('still recover the ordinary way when the server has the feature off', async () => {
    const { model, net, transport } = setup({}, { background: undefined });
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => model.state.calls === 1, 'asked');
    await act(async () => net.cut());
    await until(() => model.state.calls === 2, 'asked again');
    model.say('Hello');
    model.end();
    await until(() => chat.current.status === 'idle', 'done');
    expect(getMessageText(chat.current.messages[1]!)).toBe('Hello');
  });
});

describe('Expo push', () => {
  const reply: FinishedReply = { userId: 'me', pushToken: 'ExponentPushToken[x]', chatId: 'c1', text: '**Day 1**: see [Goa](https://x.test)', needsUser: false, failed: false };
  const sender = (...answers: [number, unknown][]) => {
    const sent: any[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent.push({ url, ...JSON.parse(String(init.body)) });
      const [status, body] = answers.shift()!;
      return Response.json(body, { status });
    }) as unknown as typeof fetch;
    return { sent, fetch: fetchFn };
  };
  it('previews the answer in plain words', async () => {
    const s = sender([200, { data: { status: 'ok', id: '1' } }]);
    await createExpoPush({ fetch: s.fetch })(reply);
    expect(s.sent[0]).toMatchObject({ url: 'https://exp.host/--/api/v2/push/send', to: 'ExponentPushToken[x]', title: 'Your reply is ready', body: 'Day 1: see Goa', data: { type: 'chat-reply', chatId: 'c1' } });
  });
  it('can keep the answer off the lock screen, and skips devices without a real token', async () => {
    const s = sender([200, { data: { status: 'ok' } }]);
    const push = createExpoPush({ fetch: s.fetch, preview: false });
    await push(reply);
    expect(s.sent[0].body).toBe('Tap to open the chat.');
    await push({ ...reply, pushToken: undefined });
    await push({ ...reply, pushToken: 'https://evil.test' });
    expect(s.sent).toHaveLength(1);
  });
  it('reports a device that is gone', async () => {
    const s = sender([200, { data: { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } }]);
    const onInvalidToken = vi.fn();
    await createExpoPush({ fetch: s.fetch, onInvalidToken })(reply);
    expect(onInvalidToken).toHaveBeenCalledWith('ExponentPushToken[x]', reply);
  });
});

describe('notifications in the app', () => {
  const response = (id: string, data: object) => ({ notification: { request: { identifier: id, content: { data } } } });
  it('ask only when told to, and open the right chat once', async () => {
    let granted = false;
    let tap!: (r: unknown) => void;
    const Notifications = {
      getPermissionsAsync: async () => ({ granted }),
      requestPermissionsAsync: vi.fn(async () => ({ granted: (granted = true) })),
      getExpoPushTokenAsync: vi.fn(async (_o?: object) => ({ data: 'ExponentPushToken[x]' })),
      setNotificationChannelAsync: async () => null,
      addNotificationResponseReceivedListener: (l: (r: unknown) => void) => ((tap = l), { remove: () => {} }),
      getLastNotificationResponseAsync: async () => response('1', { type: 'chat-reply', chatId: 'c1' }),
    };
    const n = createExpoNotifications({ Notifications, projectId: 'p' });
    expect(await n.getPushToken()).toBeUndefined();
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(await n.enable()).toBe(true);
    expect(await n.getPushToken()).toBe('ExponentPushToken[x]');
    await n.getPushToken();
    expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
    const opened: unknown[] = [];
    n.onOpen((id) => opened.push(id));
    tap(response('1', { type: 'chat-reply', chatId: 'c1' }));
    await new Promise((r) => setTimeout(r, 5));
    tap(response('2', { type: 'news' }));
    tap(response('3', { type: 'chat-reply', chatId: 'c2' }));
    expect(opened).toEqual(['c1', 'c2']);
  });
});
