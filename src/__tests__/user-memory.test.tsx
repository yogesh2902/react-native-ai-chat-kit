import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatView } from '../components/ChatView';
import { MemoryList } from '../components/MemoryList';
import { createInMemoryUserMemoryStore, createPostgresUserMemoryStore, userMemoryTableSql, type UserMemoryStore } from '../server';
import { createMemoryClient, type MemoryClient } from '../userMemory';
import type { ChatMessage } from '../types';
import { canned, fakeProvider, render, unmountAll, until } from './helpers/chat';
import { post, postRaw } from './helpers/server';

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = { provider: 'openai' as const, apiKey: 'k', model: 'm' };
const messages = [{ role: 'user', content: 'I am vegetarian. Dinner ideas?' }];
const fact = (id: string, text = id, createdAt = 1) => ({ id, text, createdAt });

const sqlite = (process as any).getBuiltinModule?.('node:sqlite') as { DatabaseSync: new (path: string) => any } | undefined;
const sql = () => {
  const db = new sqlite!.DatabaseSync(':memory:');
  db.exec(userMemoryTableSql());
  return createPostgresUserMemoryStore({ query: async (text, values) => db.prepare(text).all(Object.fromEntries(values.map((v, i) => [`$${i + 1}`, v]))) });
};
describe.each([['memory', createInMemoryUserMemoryStore], ...(sqlite ? [['sql', sql] as const] : [])] as [string, () => UserMemoryStore][])('memory store: %s', (_n, create) => {
  it('keeps every user apart', async () => {
    const s = create();
    await s.add('a', fact('1', 'one', 1));
    await s.add('a', fact('2', 'two', 2));
    await s.add('b', fact('1', 'other', 1));
    expect((await s.list('a')).map((m) => m.text)).toEqual(['one', 'two']);
    await s.remove('a', '1');
    expect(await s.list('a')).toEqual([fact('2', 'two', 2)]);
    await s.clear('a');
    expect(await s.list('a')).toEqual([]);
    expect(await s.list('b')).toHaveLength(1);
  });
});

describe('memory across chats (server)', () => {
  it.each(['openai', 'anthropic', 'gemini'] as const)('saves a fact quietly and shows it to the model next time (%s)', async (provider) => {
    const store = createInMemoryUserMemoryStore();
    const p = fakeProvider([canned[provider].calls(['c1', 'save_memory', { fact: ' Is\nvegetarian ' }]), canned[provider].text('Try dal.'), canned[provider].text('Hi!')]);
    const options = { ...base, provider, fetch: p.fetch, userMemory: { store, userId: () => 'me' } };
    const chunks = await post(options, { messages });
    expect(chunks.filter((c) => c.type.startsWith('tool-call'))).toEqual([]);
    expect(chunks.find((c) => c.type === 'memory-saved')).toMatchObject({ memory: { text: 'Is vegetarian' } });
    expect(JSON.stringify(p.bodies[0])).not.toContain('<saved_memories>');
    await post(options, { messages: [{ role: 'user', content: 'Hello' }] });
    expect(JSON.stringify(p.bodies[2])).toContain('] Is vegetarian');
  });

  it('does not save twice, drops the oldest when full, and forgets', async () => {
    const store = createInMemoryUserMemoryStore();
    await store.add('me', fact('old', 'Lives in Pune'));
    await store.add('me', fact('veg', 'Is vegetarian'));
    const p = fakeProvider([
      canned.openai.calls(['1', 'save_memory', { fact: 'is vegetarian.' }]),
      canned.openai.calls(['2', 'save_memory', { fact: 'Has a dog' }]),
      canned.openai.calls(['3', 'delete_memory', { id: 'veg' }], ['4', 'delete_memory', { id: 'nope' }]),
      canned.openai.text('Ok'),
    ]);
    const chunks = await post({ ...base, fetch: p.fetch, userMemory: { store, userId: () => 'me', max: 2 } }, { messages });
    expect((await store.list('me')).map((m) => m.text)).toEqual(['Has a dog']);
    expect(chunks.filter((c) => c.type === 'memory-saved')).toHaveLength(1);
  });

  it('works without memory for guests and when the store is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = fakeProvider([canned.openai.text('Hi'), canned.openai.text('Hi')]);
    const store = createInMemoryUserMemoryStore();
    expect(await post({ ...base, fetch: p.fetch, userMemory: { store, userId: () => null } }, { messages })).toContainEqual({ type: 'text-delta', text: 'Hi' });
    expect(p.bodies[0].tools).toBeUndefined();
    const down = { ...store, list: () => Promise.reject(new Error('down')) };
    expect(await post({ ...base, fetch: p.fetch, userMemory: { store: down, userId: () => 'me' } }, { messages })).toContainEqual({ type: 'text-delta', text: 'Hi' });
  });

  it('lets only the owner see and delete memories', async () => {
    const store = createInMemoryUserMemoryStore();
    await store.add('me', fact('1', 'mine', 1));
    await store.add('me', fact('2', 'newer', 2));
    const as = (userId: string | null) => ({ ...base, userMemory: { store, userId: () => userId } });
    expect(await (await postRaw(as('me'), { memories: { op: 'list' } })).json()).toEqual({ memories: [fact('2', 'newer', 2), fact('1', 'mine', 1)] });
    expect(await (await postRaw(as('you'), { memories: { op: 'list' } })).json()).toEqual({ memories: [] });
    await postRaw(as('you'), { memories: { op: 'delete', id: '1' } });
    await postRaw(as('you'), { memories: { op: 'clear' } });
    expect(await store.list('me')).toHaveLength(2);
    expect((await postRaw(as(null), { memories: { op: 'list' } })).status).toBe(401);
    expect((await postRaw(as('me'), { memories: { op: 'delete' } })).status).toBe(400);
    expect((await postRaw(base, { memories: { op: 'list' } })).status).toBe(404);
  });
});

const textOf = (r: any) => JSON.stringify(r.toJSON());
const press = (r: any, label: string) =>
  act(async () => r.root.findAll((n: any) => n.type === 'Pressable' && (n.props.accessibilityLabel === label || n.findAll((c: any) => c.type === 'Text' && c.props.children === label).length))[0].props.onPress());

describe('memory across chats (app)', () => {
  it('talks to the server through the client', async () => {
    const store = createInMemoryUserMemoryStore();
    await store.add('me', fact('1', 'Is vegetarian'));
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => postRaw({ ...base, userMemory: { store, userId: () => 'me' } }, JSON.parse(String(init.body))));
    const client = createMemoryClient({ url: 'http://localhost/chat' });
    expect(await client.list()).toEqual([fact('1', 'Is vegetarian')]);
    await client.remove('1');
    expect(await client.list()).toEqual([]);
  });

  it('lists what is known; deleting one or all works, and a failure puts it back', async () => {
    let list = [fact('1', 'Is vegetarian'), fact('2', 'Lives in Pune')];
    let broken = false;
    const act2 = (next: typeof list) => async () => {
      if (broken) throw new Error('offline');
      list = next;
    };
    const client: MemoryClient = { list: async () => list, remove: (id) => act2(list.filter((m) => m.id !== id))(), clear: () => act2([])() };
    const r = await render(<MemoryList client={client} />);
    await until(() => textOf(r).includes('Lives in Pune'), 'list');
    await press(r, 'Forget: Is vegetarian');
    expect(textOf(r)).not.toContain('Is vegetarian');
    broken = true;
    await press(r, 'Forget: Lives in Pune');
    await until(() => textOf(r).includes('Something went wrong') && textOf(r).includes('Lives in Pune'), 'put back');
    broken = false;
    await press(r, 'Forget everything');
    expect(list).toHaveLength(1);
    await press(r, 'Tap again to forget everything');
    expect(list).toHaveLength(0);
    expect(textOf(r)).toContain('Nothing saved yet');
  });

  it('says under the reply what was saved', async () => {
    const m = { id: 'a', role: 'assistant', parts: [{ type: 'text', text: 'Noted!' }], status: 'done', createdAt: 1, remembered: [fact('1', 'Is vegetarian')] } as unknown as ChatMessage;
    expect(textOf(await render(<ChatView messages={[m]} send={() => {}} stop={() => {}} isStreaming={false} />))).toContain('Remembered: Is vegetarian');
  });
});
