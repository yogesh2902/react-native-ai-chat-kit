import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemorySyncStorage, createPostgresSyncStorage, createSyncHandler, syncTableSql, type SyncStorage } from '../server';
import { createRemoteStore, type RemoteStore, type RemoteStoreOptions } from '../sessions/remoteStore';
import type { ChatSession, KeyValueStorage } from '../sessions/store';
import { useChatSessions, type UseChatSessionsResult } from '../sessions/useChatSessions';
import { createMockTransport } from '../transports/mock';
import { getMessageText, type ChatMessage } from '../types';
import { AppState } from './helpers/reactNativeMock';
import { render, settle, unmountAll, until } from './helpers/chat';

const msg = (id: string, at: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role: id.startsWith('a') ? 'assistant' : 'user',
  parts: [{ type: 'text', text: id }],
  createdAt: at,
  status: 'done',
  ...extra,
});
const chatOf = (id: string, messages: ChatMessage[], extra: Partial<ChatSession> = {}): ChatSession => ({
  id,
  title: 'Trip',
  createdAt: 1,
  updatedAt: messages.at(-1)?.createdAt ?? 1,
  preview: '',
  messageCount: messages.length,
  messages,
  ...extra,
});
const ids = (s: ChatSession | null) => s?.messages.map((m) => m.id);

/** A server, with a switch for the network and a record of requests. */
function cloud(storage: SyncStorage = createMemorySyncStorage()) {
  const state = { online: true, ops: [] as string[], before: undefined as ((op: any) => Promise<void> | void) | undefined };
  const handler = createSyncHandler({ storage, userId: (r) => r.headers.get('authorization')?.replace('Bearer ', '') });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!state.online) throw new TypeError('Network request failed');
    const body = JSON.parse(String(init.body));
    state.ops.push(body.op);
    await state.before?.(body);
    return handler(new Request(url, init));
  });
  return Object.assign(state, { storage, handler });
}
const memoryKV = () => {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) } satisfies KeyValueStorage & { map: Map<string, string> };
};
const device = (options: Partial<RemoteStoreOptions> = {}) =>
  createRemoteStore({ url: 'https://x.test/sync', headers: { Authorization: 'Bearer yo' }, delayMs: 1_000_000, ...options });

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(async () => {
  await unmountAll();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sync handler', () => {
  const call = async (handler: (r: Request) => Promise<Response>, body: unknown, user = 'yo') => {
    const res = await handler(new Request('http://x/sync', { method: 'POST', headers: user ? { Authorization: `Bearer ${user}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as any };
  };

  it('refuses strangers and malformed requests', async () => {
    const { handler } = cloud();
    expect((await call(handler, { op: 'list' }, '')).status).toBe(401);
    for (const bad of ['nope', {}, { op: 'get', ids: Array(11).fill('x') }, { op: 'put', session: { id: 'c' }, rev: null }, { op: 'put', session: chatOf('c', []) }, { op: 'delete' }]) {
      expect((await call(handler, bad)).status).toBe(400);
    }
    expect((await handler(new Request('http://x/sync'))).status).toBe(405);
  });

  it('keeps users apart', async () => {
    const { handler } = cloud();
    await call(handler, { op: 'put', session: chatOf('c', [msg('u1', 1)]), rev: null });
    expect((await call(handler, { op: 'list' }, 'other')).body.chats).toEqual([]);
    expect((await call(handler, { op: 'get', ids: ['c'] }, 'other')).body.chats).toEqual([]);
    await call(handler, { op: 'delete', id: 'c' }, 'other');
    expect((await call(handler, { op: 'list' })).body.chats[0]).toMatchObject({ id: 'c', meta: { title: 'Trip' } });
  });

  it('limits size and number of chats', async () => {
    const handler = createSyncHandler({ storage: createMemorySyncStorage(), userId: () => 'yo', maxSessions: 1, maxSessionChars: 1000 });
    expect((await call(handler, { op: 'put', session: chatOf('a', []), rev: null })).status).toBe(200);
    expect((await call(handler, { op: 'put', session: chatOf('b', []), rev: null })).status).toBe(403);
    expect((await call(handler, { op: 'put', session: chatOf('a', [msg('x'.repeat(150), 1), msg('y'.repeat(150), 1), msg('z'.repeat(150), 1)]), rev: null })).status).toBe(413);
  });

  it('hides storage errors', async () => {
    const storage = { ...createMemorySyncStorage(), list: async () => Promise.reject(new Error('password=hunter2')) };
    const res = await call(createSyncHandler({ storage, userId: () => 'yo' }), { op: 'list' });
    expect(res).toEqual({ status: 500, body: { error: 'Sync failed. Check the server logs.' } });
  });
});

// The SQL runs on SQLite here (same syntax for these statements); Node 20 doesn't have it.
const sqlite = (process as any).getBuiltinModule?.('node:sqlite') as { DatabaseSync: new (path: string) => any } | undefined;
const postgresLike = () => {
  const db = new sqlite!.DatabaseSync(':memory:');
  db.exec(syncTableSql());
  return createPostgresSyncStorage({ query: async (text, values) => ({ rows: db.prepare(text).all(Object.fromEntries(values.map((v, i) => [`$${i + 1}`, v]))) }) });
};

describe.each([['memory', createMemorySyncStorage], ...(sqlite ? [['sql', postgresLike] as const] : [])] as [string, () => SyncStorage][])('sync storage: %s', (_name, create) => {
  it('writes only on top of the expected version', async () => {
    const s = create();
    const one = chatOf('c', [msg('u1', 1)]);
    expect(await s.put('yo', { id: 'c', rev: 'r1', session: one }, 'r0')).toBe(false);
    expect(await s.put('yo', { id: 'c', rev: 'r1', session: one }, null)).toBe(true);
    expect(await s.put('yo', { id: 'c', rev: 'r2', session: one }, null)).toBe(false);
    expect(await s.put('yo', { id: 'c', rev: 'r2', session: one }, 'r0')).toBe(false);
    expect(await s.put('other', { id: 'c', rev: 'r2', session: one }, 'r1')).toBe(false);
    expect(await s.get('yo', 'c')).toEqual({ id: 'c', rev: 'r1', session: one });
    const { messages: _m, ...meta } = one;
    expect(await s.list('yo')).toEqual([{ id: 'c', rev: 'r1', meta }]);
    expect(await s.put('yo', { id: 'c', rev: 'r2', session: null }, 'r1')).toBe(true);
    expect(await s.list('yo')).toEqual([{ id: 'c', rev: 'r2', meta: null }]);
    expect(await s.get('yo', 'nope')).toBeNull();
  });
});

it('only accepts plain table names', () => {
  expect(() => syncTableSql('x; DROP TABLE users')).toThrow('not a valid table name');
  expect(syncTableSql('app.chats')).toContain('app.chats');
});

describe('two devices', () => {
  async function pair() {
    const server = cloud();
    const phone = device();
    const tablet = device();
    await phone.save(chatOf('c', [msg('u1', 1), msg('a1', 2)]));
    await phone.sync();
    await tablet.sync();
    return { server, phone, tablet };
  }
  const open = async (store: RemoteStore, id = 'c') => {
    const session = (await store.load(id))!;
    store.opened!(session);
    return session;
  };
  const settleBoth = async (...stores: RemoteStore[]) => {
    for (const s of [...stores, ...stores]) await s.sync();
  };

  it('brings chats, renames and pins to the other device', async () => {
    const { phone, tablet } = await pair();
    expect(ids(await tablet.load('c'))).toEqual(['u1', 'a1']);
    await tablet.save({ ...(await open(tablet)), title: 'Goa', pinned: true });
    await settleBoth(tablet, phone);
    expect((await phone.list())[0]).toMatchObject({ title: 'Goa', pinned: true });
  });

  it('keeps messages written on both at the same time', async () => {
    const { phone, tablet } = await pair();
    const [p, t] = [await open(phone), await open(tablet)];
    await phone.save(chatOf('c', [...p.messages, msg('u2p', 10), msg('a2p', 11)], { title: 'Trip' }));
    await tablet.save(chatOf('c', [...t.messages, msg('u2t', 20), msg('a2t', 21)], { title: 'Renamed' }));
    await settleBoth(phone, tablet);
    const all = ['u1', 'a1', 'u2p', 'a2p', 'u2t', 'a2t'];
    expect(ids(await phone.load('c'))).toEqual(all);
    expect(ids(await tablet.load('c'))).toEqual(all);
    expect((await phone.list())[0]).toMatchObject({ title: 'Renamed', messageCount: 6, preview: 'a2t' });
  });

  it('never drops messages the open screen has not seen yet', async () => {
    const { phone, tablet } = await pair();
    const p = await open(phone);
    await tablet.save(chatOf('c', [...(await open(tablet)).messages, msg('u2t', 20)]));
    await settleBoth(tablet, phone);
    // The phone's screen still shows the old list, and goes on from there, twice. A rename in between reads and writes too.
    await phone.save(chatOf('c', [...p.messages, msg('u2p', 30)]));
    await phone.save({ ...(await phone.load('c'))!, title: 'Goa' });
    await phone.save(chatOf('c', [...p.messages, msg('u2p', 30), msg('a2p', 31)], { title: 'Goa' }));
    await settleBoth(phone, tablet);
    expect(ids(await tablet.load('c'))).toEqual(['u1', 'a1', 'u2t', 'u2p', 'a2p']);
  });

  it('deletes messages everywhere, even next to new ones', async () => {
    const { phone, tablet } = await pair();
    const [p, t] = [await open(phone), await open(tablet)];
    await phone.save(chatOf('c', p.messages.slice(1)));
    await tablet.save(chatOf('c', [...t.messages, msg('u2t', 20)]));
    await settleBoth(phone, tablet);
    expect(ids(await phone.load('c'))).toEqual(['a1', 'u2t']);
    // The tablet's screen still shows u1; saving doesn't bring it back.
    await tablet.save(chatOf('c', [...t.messages, msg('u2t', 20), msg('a2t', 21)]));
    await settleBoth(tablet, phone);
    expect(ids(await phone.load('c'))).toEqual(['a1', 'u2t', 'a2t']);
  });

  it('a message seen after opening can be deleted right away', async () => {
    const { phone, tablet } = await pair();
    await tablet.save(chatOf('c', [...(await open(tablet)).messages, msg('u2t', 20)]));
    await settleBoth(tablet, phone);
    const p = await open(phone);
    await phone.save(chatOf('c', p.messages.filter((m) => m.id !== 'u2t')));
    await settleBoth(phone, tablet);
    expect(ids(await tablet.load('c'))).toEqual(['u1', 'a1']);
  });

  it('takes the changed version of a message both have', async () => {
    const { phone, tablet } = await pair();
    const [p, t] = [await open(phone), await open(tablet)];
    await phone.save(chatOf('c', [p.messages[0]!, { ...p.messages[1]!, rating: 'up' }]));
    await tablet.save(chatOf('c', [...t.messages, msg('u2t', 20)]));
    await settleBoth(phone, tablet);
    expect((await tablet.load('c'))!.messages[1]!.rating).toBe('up');
  });

  it('deletes a chat everywhere, unless it was written in elsewhere', async () => {
    const { phone, tablet } = await pair();
    await phone.save(chatOf('d', [msg('u9', 9)]));
    await settleBoth(phone, tablet);
    await phone.remove('c');
    await phone.remove('d');
    await tablet.save(chatOf('d', [msg('u9', 9), msg('u10', 10)]));
    await settleBoth(phone, tablet, phone);
    expect((await tablet.list()).map((s) => s.id)).toEqual(['d']);
    expect((await phone.list()).map((s) => s.id)).toEqual(['d']);
    await phone.clear();
    await settleBoth(phone, tablet);
    expect(await tablet.list()).toEqual([]);
  });

  it('keeps photo data on the device that has it', async () => {
    const { server, phone, tablet } = await pair();
    const photo = msg('u2p', 10, { parts: [{ type: 'image', uri: 'file:///p.jpg', base64: 'PHOTO' }] });
    await phone.save(chatOf('c', [msg('u1', 1), msg('a1', 2), photo]));
    await phone.sync();
    expect(JSON.stringify((await server.storage.get('yo', 'c'))!.session)).not.toContain('PHOTO');
    await tablet.sync();
    await tablet.save(chatOf('c', [...(await open(tablet)).messages, msg('a2t', 20)]));
    await settleBoth(tablet, phone);
    const back = (await phone.load('c'))!;
    expect(ids(back)).toEqual(['u1', 'a1', 'u2p', 'a2t']);
    expect(back.messages[2]!.parts[0]).toMatchObject({ base64: 'PHOTO' });
  });

  it('fetches a long history in batches', async () => {
    const { server, phone } = await pair();
    for (let i = 0; i < 24; i++) await phone.save(chatOf(`c${i}`, [msg('u1', i)]));
    await phone.sync();
    server.ops.length = 0;
    const laptop = device();
    const heard: string[] = [];
    laptop.subscribe!((changed) => heard.push(...changed));
    await laptop.sync();
    expect(server.ops).toEqual(['list', 'get', 'get', 'get']);
    expect(new Set(heard).size).toBe(25);
    server.ops.length = 0;
    await laptop.sync();
    expect(server.ops).toEqual(['list']);
  });
});

describe('connection trouble', () => {
  it('works offline and sends everything later, also after a restart', async () => {
    const server = cloud();
    server.online = false;
    const storage = memoryKV();
    const onError = vi.fn();
    const phone = device({ storage, onError });
    await phone.save(chatOf('c', [msg('u1', 1)]));
    await phone.sync();
    expect(ids(await phone.load('c'))).toEqual(['u1']);
    expect(onError).not.toHaveBeenCalled();
    server.online = true;
    await device({ storage }).sync();
    expect(ids((await server.storage.get('yo', 'c'))!.session)).toEqual(['u1']);
  });

  it('recovers when an answer got lost on the way', async () => {
    const server = cloud();
    const phone = device();
    await phone.save(chatOf('c', [msg('u1', 1)]));
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const res = await real(url, init);
      if (String(init.body).includes('"put"')) throw new TypeError('Network request failed');
      return res;
    });
    await phone.sync();
    vi.stubGlobal('fetch', real);
    await phone.save(chatOf('c', [msg('u1', 1), msg('a1', 2)]));
    await phone.sync();
    expect(ids((await server.storage.get('yo', 'c'))!.session)).toEqual(['u1', 'a1']);
    expect(ids(await phone.load('c'))).toEqual(['u1', 'a1']);
  });

  it('sends changes made during an upload', async () => {
    const server = cloud();
    const phone = device();
    await phone.save(chatOf('c', [msg('u1', 1)]));
    server.before = async (body) => {
      if (body.op !== 'put') return;
      server.before = undefined;
      await phone.save(chatOf('c', [msg('u1', 1), msg('a1', 2)]));
    };
    await phone.sync();
    expect(ids((await server.storage.get('yo', 'c'))!.session)).toEqual(['u1']);
    await phone.sync();
    expect(ids((await server.storage.get('yo', 'c'))!.session)).toEqual(['u1', 'a1']);
  });

  it('reports being signed out, and keeps accounts on one phone apart', async () => {
    const server = cloud();
    const storage = memoryKV();
    const onError = vi.fn();
    const signedOut = device({ storage, headers: {}, onError, account: 'a' });
    await signedOut.save(chatOf('c', [msg('u1', 1)]));
    await signedOut.sync();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Unauthorized.' }));
    expect(await device({ storage, account: 'b' }).list()).toEqual([]);
    expect(await server.storage.list('yo')).toEqual([]);
  });

  it('sends by itself a moment after a change', async () => {
    const server = cloud();
    const phone = device({ delayMs: 10 });
    await phone.save(chatOf('c', [msg('u1', 1)]));
    await until(() => server.ops.includes('put'), 'upload');
  });
});

describe('useChatSessions with a remote store', () => {
  async function mount(store: RemoteStore) {
    const ref: { current: UseChatSessionsResult | null } = { current: null };
    const transport = createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0, reply: () => 'Sure' });
    function Harness() {
      ref.current = useChatSessions({ store, transport, restoreLastSession: false });
      return null;
    }
    await render(React.createElement(Harness));
    await settle();
    return ref as { current: UseChatSessionsResult };
  }
  const texts = (c: { current: UseChatSessionsResult }) => c.current.messages.map(getMessageText);
  const say = async (chat: { current: UseChatSessionsResult }, text: string) => {
    await act(async () => chat.current.send(text));
    await until(() => !chat.current.isStreaming && getMessageText(chat.current.messages.at(-1)!) === 'Sure', text);
    await settle();
  };

  it('shows another device’s messages in the open chat, when the app comes back', async () => {
    cloud();
    const [phoneStore, tabletStore] = [device(), device()];
    const phone = await mount(phoneStore);
    await say(phone, 'Plan a trip');
    await act(() => phoneStore.sync());
    const tablet = await mount(tabletStore);
    await until(() => tablet.current.sessions.length === 1, 'chat on the tablet');
    await act(() => tablet.current.openSession(tablet.current.sessions[0]!.id));
    await say(tablet, 'Add Goa');
    await act(() => tabletStore.sync());

    await act(async () => AppState.go('background'));
    await act(async () => AppState.go('active'));
    await until(() => phone.current.messages.length === 4, 'new messages on the phone');
    expect(texts(phone)).toEqual(['Plan a trip', 'Sure', 'Add Goa', 'Sure']);

    // And back: both go on in the same chat.
    await say(phone, 'And Hampi');
    await act(() => phoneStore.sync());
    await act(() => tabletStore.sync());
    await until(() => tablet.current.messages.length === 6, 'reply on the tablet');
    expect(tablet.current.sessions).toHaveLength(1);
  });

  it('keeps the screen steady during a reply, then shows the rest', async () => {
    cloud();
    const [phoneStore, tabletStore] = [device(), device()];
    const phone = await mount(phoneStore);
    await say(phone, 'Plan a trip');
    await act(() => phoneStore.sync());
    await tabletStore.sync();
    const id = phone.current.activeSessionId!;
    const other = (await tabletStore.load(id))!;
    await tabletStore.save({ ...other, messages: [...other.messages, msg('u-tablet', Date.now())] });
    await tabletStore.sync();
    await act(async () => {
      phone.current.send('Go on');
      await phoneStore.sync();
    });
    await until(() => !phone.current.isStreaming && phone.current.messages.length === 5, 'merged chat');
    expect(texts(phone)).toEqual(expect.arrayContaining(['Plan a trip', 'u-tablet', 'Go on']));
  });
});
