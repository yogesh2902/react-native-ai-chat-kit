import { afterEach, describe, expect, it, vi } from 'vitest';
import { createChatHandler, createMemoryRateLimitStore, defineTool, resetMcpCache, type ChatHandlerOptions, type UsageReport } from '../server';
import { parseNative } from '../transports/parsers';
import type { ChatChunk } from '../types';

const sse = (events: unknown[]) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
const PROVIDER = 'https://api.anthropic.com/v1/messages';
const MCP = 'https://mcp.example.com/mcp';

type Rpc = { jsonrpc: '2.0'; id?: number; method: string; params?: any };

/** A fake MCP server (JSON replies, tools/call over SSE) plus a fake provider, behind one fetch. */
function world(providerResponses: string[], opts: { mcpDown?: boolean } = {}) {
  const providerBodies: any[] = [];
  const mcpCalls: { method: string; session: string | null; version: string | null; params?: any }[] = [];
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    const headers = new Headers(init?.headers);
    if (href === MCP) {
      if (opts.mcpDown) return new Response('down', { status: 503 });
      const rpc = JSON.parse(String(init?.body)) as Rpc;
      mcpCalls.push({ method: rpc.method, session: headers.get('mcp-session-id'), version: headers.get('mcp-protocol-version'), params: rpc.params });
      if (rpc.method === 'initialize') {
        return Response.json(
          { jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'travel', version: '1' } } },
          { headers: { 'Mcp-Session-Id': 'sess-1' } },
        );
      }
      if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
      if (rpc.method === 'tools/list') {
        return Response.json({
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            tools: [
              { name: 'find.hotels', description: 'Find hotels', inputSchema: { type: 'object', properties: { city: { type: 'string' } } }, annotations: { readOnlyHint: true, title: 'Finding hotels' } },
              { name: 'book_hotel', description: 'Book a hotel', inputSchema: { type: 'object', properties: { hotel: { type: 'string' } } } },
            ],
          },
        });
      }
      if (rpc.method === 'tools/call') {
        // Reply over SSE, after an unrelated notification, to exercise the stream reader.
        const body =
          sse([{ jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 1 } }]) +
          sse([{ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: 'Casa Baga, ₹6,200' }], structuredContent: { hotels: [{ name: 'Casa Baga', price: 6200 }] } } }]);
        return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
      }
      return Response.json({ jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'nope' } });
    }
    providerBodies.push(JSON.parse(String(init?.body)));
    const body = providerResponses.shift();
    if (body === undefined) throw new Error('No more provider responses');
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
  });
  return { fetch: fetchFn as unknown as typeof fetch, providerBodies, mcpCalls };
}

async function post(options: ChatHandlerOptions, body: unknown, headers: Record<string, string> = {}) {
  const res = await createChatHandler(options)(
    new Request('http://localhost/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
  );
  const text = await res.text();
  const chunks: ChatChunk[] = res.ok
    ? text
        .split('\n\n')
        .filter((b) => b.startsWith('data: '))
        .flatMap((b) => parseNative(b.slice(6)))
    : [];
  return { res, text, chunks };
}

const textOf = (chunks: ChatChunk[]) => chunks.map((c) => (c.type === 'text-delta' ? c.text : '')).join('');
const claudeText = (text: string, usage = { input_tokens: 10, output_tokens: 5 }) =>
  sse([
    { type: 'message_start', message: { usage: { input_tokens: usage.input_tokens, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: usage.output_tokens } },
  ]);
const claudeToolCall = (id: string, name: string, input: unknown, usage = { input_tokens: 20, output_tokens: 8, cache_read_input_tokens: 4 }) =>
  sse([
    { type: 'message_start', message: { usage: { input_tokens: usage.input_tokens, cache_read_input_tokens: usage.cache_read_input_tokens, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name, input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: usage.output_tokens } },
  ]);

const base = (fetchFn: typeof fetch): ChatHandlerOptions => ({ provider: 'anthropic', apiKey: 'k', model: 'claude-test', fetch: fetchFn });
const user = { role: 'user', content: 'Find me a hotel in Goa' };

afterEach(() => resetMcpCache());

describe('MCP tools', () => {
  it('offers the server’s tools and runs read-only ones without asking', async () => {
    const w = world([claudeToolCall('toolu_1', 'travel_find_hotels', { city: 'Goa' }), claudeText('Casa Baga looks good.')]);
    const { chunks } = await post({ ...base(w.fetch), mcpServers: [{ url: MCP, prefix: 'travel' }] }, { messages: [user] });

    // Offered with a prefix, a provider-safe name, and the server's schema.
    expect(w.providerBodies[0].tools.map((t: any) => t.name)).toEqual(['travel_find_hotels', 'travel_book_hotel']);
    expect(w.providerBodies[0].tools[0]).toMatchObject({ description: 'Find hotels', input_schema: { type: 'object', properties: { city: { type: 'string' } } } });
    // Read-only: ran straight away, called by its original name, inside the same session.
    const toolsCall = w.mcpCalls.find((c) => c.method === 'tools/call')!;
    expect(toolsCall).toMatchObject({ session: 'sess-1', version: '2025-06-18', params: { name: 'find.hotels', arguments: { city: 'Goa' } } });
    expect(chunks).toContainEqual({ type: 'tool-call-start', id: 'toolu_1', name: 'travel_find_hotels', label: 'Finding hotels…', args: { city: 'Goa' } });
    expect(chunks).toContainEqual({ type: 'tool-call-end', id: 'toolu_1', result: { hotels: [{ name: 'Casa Baga', price: 6200 }] } });
    expect(w.providerBodies[1].messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' });
    expect(textOf(chunks)).toBe('Casa Baga looks good.');
  });

  it('asks before tools that are not read-only, and caches the tool list', async () => {
    const w = world([claudeToolCall('toolu_2', 'book_hotel', { hotel: 'Casa Baga' })]);
    const options = { ...base(w.fetch), mcpServers: [{ url: MCP }] };
    const { chunks } = await post(options, { messages: [user] });
    expect(chunks.find((c) => c.type === 'tool-approval-request')).toMatchObject({ id: 'toolu_2', name: 'book_hotel', args: { hotel: 'Casa Baga' } });
    expect(w.mcpCalls.some((c) => c.method === 'tools/call')).toBe(false);

    // A second request within the cache time doesn't list the tools again.
    const second = world([claudeText('Hi')]);
    await post({ ...options, fetch: second.fetch }, { messages: [user] });
    expect(w.mcpCalls.filter((c) => c.method === 'tools/list')).toHaveLength(1);
    expect(second.mcpCalls.filter((c) => c.method === 'tools/list')).toHaveLength(0);
    expect(second.providerBodies[0].tools.map((t: any) => t.name)).toEqual(['find_hotels', 'book_hotel']);
  });

  it('keeps chatting when an MCP server is down', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = world([claudeText('Hello!')], { mcpDown: true });
    const { chunks } = await post({ ...base(w.fetch), mcpServers: [{ url: MCP }] }, { messages: [user] });
    errors.mockRestore();
    expect(textOf(chunks)).toBe('Hello!');
    expect(w.providerBodies[0].tools).toBeUndefined();
  });

  it('runs an approved MCP tool when there are no other tools', async () => {
    const w = world([claudeToolCall('toolu_2', 'book_hotel', { hotel: 'Casa Baga' }), claudeText('Booked.')]);
    const options = { ...base(w.fetch), mcpServers: [{ url: MCP }] };
    const ask = (await post(options, { messages: [user] })).chunks.find((c) => c.type === 'tool-approval-request') as { resumeToken: string };
    const toolCalls = [{ id: 'toolu_2', name: 'book_hotel', approval: 'approved', resumeToken: ask.resumeToken }];
    const { chunks } = await post(options, { messages: [user, { role: 'assistant', content: '', toolCalls }] });
    expect(w.mcpCalls.find((c) => c.method === 'tools/call')!.params).toEqual({ name: 'book_hotel', arguments: { hotel: 'Casa Baga' } });
    expect(textOf(chunks)).toBe('Booked.');
  });

  it('your own tools win a name clash', async () => {
    const own = vi.fn(() => 'mine');
    const w = world([claudeToolCall('t', 'book_hotel', {}), claudeText('ok')]);
    await post({ ...base(w.fetch), mcpServers: [{ url: MCP }], tools: { book_hotel: { description: 'Mine', execute: own } } }, { messages: [user] });
    expect(own).toHaveBeenCalled();
    expect(w.providerBodies[0].tools.find((t: any) => t.name === 'book_hotel').description).toBe('Mine');
  });
});

describe('usage', () => {
  it('sums tokens over tool steps and reports them', async () => {
    const reports: UsageReport[] = [];
    const w = world([claudeToolCall('t1', 'weather', { city: 'Goa' }), claudeText('Sunny.', { input_tokens: 30, output_tokens: 6 })]);
    const { chunks } = await post(
      {
        ...base(w.fetch),
        sendUsage: true,
        onUsage: (u) => void reports.push(u),
        tools: { weather: defineTool({ description: 'Weather', execute: () => ({ temp: 31 }) }) },
      },
      { messages: [user] },
    );
    const expected = { inputTokens: 24 + 30, outputTokens: 8 + 6, cachedInputTokens: 4 };
    expect(reports).toEqual([{ ...expected, provider: 'anthropic', model: 'claude-test', steps: 2 }]);
    expect(chunks.at(-1)).toEqual({ type: 'usage', usage: expected });
  });

  it('reads OpenAI usage (and asks for it) without tools', async () => {
    const reports: UsageReport[] = [];
    const w = world([
      sse([
        { choices: [{ delta: { content: 'Hi' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3, completion_tokens_details: { reasoning_tokens: 1 } } },
        '[DONE]',
      ]),
    ]);
    const { chunks } = await post({ provider: 'openai', apiKey: 'k', model: 'gpt-test', fetch: w.fetch, onUsage: (u) => void reports.push(u) }, { messages: [user] });
    expect(w.providerBodies[0].stream_options).toEqual({ include_usage: true });
    expect(reports).toEqual([{ inputTokens: 12, outputTokens: 3, reasoningTokens: 1, provider: 'openai', model: 'gpt-test', steps: 1 }]);
    expect(chunks.some((c) => c.type === 'usage')).toBe(false); // sendUsage is off by default
  });

  it('gives the model a summary with toModel while the app gets everything', async () => {
    const w = world([claudeToolCall('t1', 'weather', {}), claudeText('Sunny.')]);
    const { chunks } = await post(
      {
        ...base(w.fetch),
        tools: { weather: { description: 'W', execute: () => ({ temp: 31, hourly: [30, 31, 32] }), toModel: (r: { temp: number }) => `${r.temp}°C` } },
      },
      { messages: [user] },
    );
    expect(chunks).toContainEqual({ type: 'tool-call-end', id: 't1', result: { temp: 31, hourly: [30, 31, 32] } });
    expect(w.providerBodies[1].messages.at(-1).content[0].content).toBe('31°C');
  });
});

describe('rate limits', () => {
  it('returns 429 with a friendly message once a user is over the limit', async () => {
    const store = createMemoryRateLimitStore();
    const options = (f: typeof fetch): ChatHandlerOptions => ({ ...base(f), rateLimit: { max: 2, windowMs: 10 * 60_000, store } });
    const asAlice = { Authorization: 'Bearer alice' };
    expect((await post(options(world([claudeText('1')]).fetch), { messages: [user] }, asAlice)).res.status).toBe(200);
    expect((await post(options(world([claudeText('2')]).fetch), { messages: [user] }, asAlice)).res.status).toBe(200);
    const blocked = await post(options(world([]).fetch), { messages: [user] }, asAlice);
    expect(blocked.res.status).toBe(429);
    expect(JSON.parse(blocked.text).error).toBe("You've reached the message limit. Try again in 10 minutes.");
    expect(blocked.res.headers.get('retry-after')).toMatch(/^(599|600)$/);
    // Someone else still gets through.
    expect((await post(options(world([claudeText('3')]).fetch), { messages: [user] }, { Authorization: 'Bearer bob' })).res.status).toBe(200);
  });

  it('uses your key function and message', async () => {
    const store = createMemoryRateLimitStore();
    const options: ChatHandlerOptions = {
      ...base(world([claudeText('1')]).fetch),
      rateLimit: { max: 1, store, key: () => 'user-7', message: 'Daily limit reached. Upgrade for more.' },
    };
    await post(options, { messages: [user] });
    const blocked = await post(options, { messages: [user] });
    expect(JSON.parse(blocked.text).error).toBe('Daily limit reached. Upgrade for more.');
  });

  it('lets a paused reply go on, but not be replayed without end', async () => {
    const store = createMemoryRateLimitStore();
    const tools = { pay: defineTool({ description: 'Pay', needsApproval: true, execute: () => 'paid' }) };
    const options = (f: typeof fetch): ChatHandlerOptions => ({ ...base(f), tools, maxSteps: 3, rateLimit: { max: 1, store, key: () => 'me' } });
    const ask = (await post(options(world([claudeToolCall('t1', 'pay', {})]).fetch), { messages: [user] })).chunks.find((c) => c.type === 'tool-approval-request') as { resumeToken: string };
    const toolCalls = [{ id: 't1', name: 'pay', approval: 'approved', resumeToken: ask.resumeToken }];
    const resume = () => post(options(world([claudeText('Paid.')]).fetch), { messages: [user, { role: 'assistant', content: '', toolCalls }] });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await resume()).res.status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });
});

describe('quick replies (server)', () => {
  const ask = sse([
    { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Window or aisle?' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'q1', name: 'offer_quick_replies', input: {} } },
    { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"options":["Window","Aisle"]}' } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } },
  ]);

  it('offers the built-in tool and sends the buttons without a card or a second call', async () => {
    const w = world([ask]);
    const { chunks } = await post({ ...base(w.fetch), quickReplies: true }, { messages: [user] });
    expect(w.providerBodies).toHaveLength(1);
    expect(w.providerBodies[0].tools.map((t: any) => t.name)).toEqual(['offer_quick_replies']);
    expect(chunks).toContainEqual({ type: 'quick-replies', replies: ['Window', 'Aisle'] });
    expect(chunks.some((c) => c.type === 'tool-call-start')).toBe(false);
    expect(textOf(chunks)).toBe('Window or aisle?');
  });

  it('is not offered unless turned on', async () => {
    const w = world([claudeText('Hi')]);
    await post(base(w.fetch), { messages: [user] });
    expect(w.providerBodies[0].tools).toBeUndefined();
  });
});

describe('feedback (server)', () => {
  it('passes ratings from the app to onFeedback', async () => {
    const got: unknown[] = [];
    const w = world([]);
    const { res } = await post(
      { ...base(w.fetch), onFeedback: (f) => void got.push(f) },
      { feedback: { messageId: 'a1', rating: 'down', reason: 'Too long', text: 'Goa is…', model: 'claude-test', extra: 'ignored' } },
    );
    expect(res.status).toBe(204);
    expect(got).toEqual([{ messageId: 'a1', rating: 'down', reason: 'Too long', text: 'Goa is…', model: 'claude-test' }]);
    expect(w.providerBodies).toHaveLength(0);
  });

  it('rejects bad feedback, and answers 404 when it is not enabled', async () => {
    const w = world([]);
    expect((await post({ ...base(w.fetch), onFeedback: () => {} }, { feedback: { messageId: 'a1', rating: 'meh' } })).res.status).toBe(400);
    expect((await post(base(w.fetch), { feedback: { messageId: 'a1', rating: 'up' } })).res.status).toBe(404);
  });

  it('still requires authorization', async () => {
    const onFeedback = vi.fn();
    const { res } = await post({ ...base(world([]).fetch), onFeedback, authorize: () => false }, { feedback: { messageId: 'a1', rating: 'up' } });
    expect(res.status).toBe(401);
    expect(onFeedback).not.toHaveBeenCalled();
  });
});

describe('prompt caching (server)', () => {
  it('asks Claude to cache and reports cache writes and reads', async () => {
    const reports: UsageReport[] = [];
    const w = world([
      sse([
        { type: 'message_start', message: { usage: { input_tokens: 5, cache_creation_input_tokens: 1200, cache_read_input_tokens: 3000, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
      ]),
    ]);
    await post({ ...base(w.fetch), onUsage: (u) => void reports.push(u) }, { messages: [user] });
    expect(w.providerBodies[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(reports[0]).toMatchObject({ inputTokens: 4205, outputTokens: 4, cachedInputTokens: 3000, cacheWriteTokens: 1200 });
  });
});
