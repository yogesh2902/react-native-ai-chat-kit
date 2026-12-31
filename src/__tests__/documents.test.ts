import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDocumentIndex, createEmbedder, createPostgresDocumentStore, defineTool, documentTableSql, splitDocument } from '../server';
import { canned, fakeProvider } from './helpers/chat';
import { post } from './helpers/server';

afterEach(() => vi.restoreAllMocks());

const RETURNS = '# Returns\n\nYou can return anything within 30 days.\n\n## Refunds\nRefunds arrive in 5 business days on the original card.';
const SHIPPING = 'Delivery to Pune takes two days. We ship on weekdays.';

describe('splitting documents', () => {
  it('follows headings and keeps them with the text', () => {
    expect(splitDocument(RETURNS)).toEqual(['Returns\nYou can return anything within 30 days.', 'Refunds\nRefunds arrive in 5 business days on the original card.']);
    expect(splitDocument(' \n\n ')).toEqual([]);
  });
  it('keeps every word of a long text, in passages of limited size', () => {
    const words = Array.from({ length: 3000 }, (_, i) => `w${i}${i % 12 === 11 ? '.' : ''}`);
    const parts = splitDocument(words.join(' '));
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThan(1500);
    const seen = new Set(parts.join(' ').split(/\s+/));
    expect(words.every((w) => seen.has(w))).toBe(true);
    expect(splitDocument('x'.repeat(5000)).join('').replace(/\s/g, '').length).toBeGreaterThanOrEqual(5000);
  });
});

describe('document index', () => {
  it('finds passages by their words', async () => {
    const index = createDocumentIndex();
    await index.add({ id: 'r', title: 'Returns policy', url: 'https://x.test/r', text: RETURNS });
    await index.add({ id: 's', title: 'Shipping', text: SHIPPING });
    expect((await index.search('When do I get my refund?'))[0]).toEqual({ documentId: 'r', title: 'Returns policy', url: 'https://x.test/r', text: expect.stringContaining('5 business days') });
    expect((await index.search('delivery Pune'))[0]!.documentId).toBe('s');
    expect(await index.search('quantum physics')).toEqual([]);
    await index.add({ id: 's', title: 'Shipping', text: 'Now by drone.' });
    expect(await index.search('Pune')).toEqual([]);
    await index.remove('s');
    expect(await index.search('drone')).toEqual([]);
  });

  it('never returns a scoped document without its scope', async () => {
    const index = createDocumentIndex();
    await index.add({ id: 'p', title: 'Contract', text: 'Salary is secret', scope: 'user-1' });
    expect(await index.search('salary')).toEqual([]);
    expect(await index.search('salary', { scope: 'user-2' })).toEqual([]);
    expect(await index.search('salary', { scope: 'user-1' })).toHaveLength(1);
  });

  it('finds passages by meaning with an embedder', async () => {
    const meaning = (t: string) => (/money|refund/i.test(t) ? [1, 0] : [0, 1]);
    const embed = vi.fn(async (texts: string[]) => texts.map(meaning));
    const index = createDocumentIndex({ embedder: { dimensions: 2, embed } });
    await index.add({ id: 'r', title: 'Returns', text: RETURNS.split('\n\n')[2]! });
    await index.add({ id: 's', title: 'Shipping', text: SHIPPING });
    expect((await index.search('my money back')).map((p) => p.documentId)).toEqual(['r']);
    expect(embed.mock.calls.map((c) => (c as unknown[])[1])).toEqual(['document', 'document', 'query']);
  });

  it('writes a document to Postgres in one statement, and always filters by scope', async () => {
    const query = vi.fn(async (_text: string, _values: unknown[]) => [{ document_id: 'r', title: 'T', url: null, content: 'c' }]);
    const store = createPostgresDocumentStore({ query });
    await store.replace('r', [{ documentId: 'r', title: 'T', text: 'c', vector: [1, 2] }]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![1]).toEqual(['r', expect.stringContaining('"embedding":"[1,2]"'), 1]);
    expect(await store.search({ text: 'q', vector: [1, 2], limit: 3 })).toEqual([{ documentId: 'r', title: 'T', text: 'c' }]);
    expect(query.mock.calls[1]).toEqual([expect.stringContaining('scope IS NULL OR scope = $2'), ['[1,2]', null, 3]]);
    await expect(store.search({ text: 'q', limit: 3 })).rejects.toThrow('embedder');
    expect(documentTableSql({ dimensions: 768 })).toContain('vector(768)');
    expect(() => documentTableSql({ table: 'x; DROP' })).toThrow('table name');
  });
});

describe('embedders', () => {
  it('ask OpenAI in batches and keep the order', async () => {
    const sizes: number[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const { input, dimensions } = JSON.parse(String(init.body));
      sizes.push(input.length);
      expect(dimensions).toBe(1);
      return Response.json({ data: input.map((t: string, index: number) => ({ index, embedding: [Number(t)] })).reverse() });
    }) as unknown as typeof fetch;
    const e = createEmbedder({ provider: 'openai', apiKey: 'k', dimensions: 1, fetch: fetchFn });
    expect((await e.embed(Array.from({ length: 70 }, (_, i) => String(i)), 'document')).flat()).toEqual(Array.from({ length: 70 }, (_, i) => i));
    expect(sizes).toEqual([64, 6]);
  });
  it('tell Gemini what the text is for, and refuse a wrong answer', async () => {
    let body: any;
    const fetchFn = (async (url: string, init: RequestInit) => {
      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents');
      body = JSON.parse(String(init.body));
      return Response.json({ embeddings: [{ values: [1, 2] }] });
    }) as unknown as typeof fetch;
    const e = createEmbedder({ provider: 'gemini', apiKey: 'k', dimensions: 2, fetch: fetchFn });
    expect(await e.embed(['refunds?'], 'query')).toEqual([[1, 2]]);
    expect(body.requests[0].content.parts[0].text).toBe('task: search result | query: refunds?');
    await expect(e.embed(['a', 'b'], 'query')).rejects.toThrow('expected 2 vectors');
  });
});

describe('chat with documents (server)', () => {
  const base = { provider: 'openai' as const, apiKey: 'k', model: 'm' };
  const messages = [{ role: 'user', content: 'When do I get my refund?' }];
  const passages = [
    { documentId: 'r', title: 'Returns', url: 'https://x.test/r', text: 'Five days.' },
    { documentId: 's', title: 'Shipping', text: 'Two days.' },
    { documentId: 'r', title: 'Returns', url: 'https://x.test/r', text: 'On your card.' },
  ];

  it.each(['openai', 'anthropic', 'gemini'] as const)('searches, numbers the sources and shows only titles on the card (%s)', async (provider) => {
    const p = fakeProvider([canned[provider].calls(['c1', 'search_documents', { query: 'refund time' }]), canned[provider].text('Five days [1].')]);
    const search = vi.fn(async (_q: string, _c: { limit: number; request: Request }) => passages);
    const chunks = await post({ ...base, provider, fetch: p.fetch, documents: { search, about: 'Shop help' } }, { messages });
    expect(search).toHaveBeenCalledWith('refund time', { limit: 6, request: expect.any(Request) });
    expect(chunks.filter((c) => c.type === 'source').map((c) => (c as any).source.title)).toEqual(['Returns', 'Shipping']);
    expect(chunks.find((c) => c.type === 'tool-call-end')).toMatchObject({ result: { found: ['Returns', 'Shipping'] } });
    const seen = JSON.stringify(p.bodies[1]);
    expect(seen).toContain('[1] Returns');
    expect(seen).toContain('[2] Shipping');
    expect(seen.match(/\[1\] Returns/g)).toHaveLength(2);
  });

  it('goes on counting after a paused reply', async () => {
    const tools = { pay: defineTool({ description: 'Pay', needsApproval: true, execute: () => 'ok' }) };
    const p = fakeProvider([
      canned.openai.calls(['c1', 'search_documents', { query: 'a' }]),
      canned.openai.calls(['c2', 'pay', {}]),
      canned.openai.calls(['c3', 'search_documents', { query: 'b' }]),
      canned.openai.text('Done [2].'),
    ]);
    const search = async (q: string) => (q === 'a' ? [passages[0]!] : [passages[1]!]);
    const options = { ...base, fetch: p.fetch, tools, documents: { search } };
    const ask = (await post(options, { messages })).find((c) => c.type === 'tool-approval-request') as { resumeToken: string };
    await post(options, { messages: [...messages, { role: 'assistant', content: '', toolCalls: [{ id: 'c2', name: 'pay', approval: 'approved', resumeToken: ask.resumeToken }] }] });
    expect(JSON.stringify(p.bodies[3].messages.at(-1))).toContain('[2] Shipping');
  });

  it('keeps the reason of a failed search in the logs', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const p = fakeProvider([canned.openai.calls(['c1', 'search_documents', { query: 'a' }]), canned.openai.text('Sorry')]);
    const chunks = await post({ ...base, fetch: p.fetch, documents: { search: () => Promise.reject(new Error('password=hunter2')) } }, { messages });
    expect(JSON.stringify([chunks, p.bodies])).not.toContain('hunter2');
  });
});
