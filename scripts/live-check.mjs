#!/usr/bin/env node
/**
 * Live check: runs the server handler against the real OpenAI, Claude and Gemini APIs
 * to confirm streaming, tool calls, approvals, phone tools, charts and usage work end to end.
 *
 *   npm run build
 *   ANTHROPIC_API_KEY=... OPENAI_API_KEY=... GEMINI_API_KEY=... node scripts/live-check.mjs
 *
 * Only providers with a key set are checked. Each check makes about 8 small requests.
 * Override models with ANTHROPIC_MODEL / OPENAI_MODEL / GEMINI_MODEL.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createChatHandler, defineTool } = require('../lib/cjs/server/index.js');
const { parseNative } = require('../lib/cjs/transports/parsers.js');
const { parseChart } = require('../lib/cjs/charts/spec.js');

const PROVIDERS = [
  { provider: 'anthropic', key: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL ?? 'claude-opus-5-5' },
  { provider: 'openai', key: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL ?? 'gpt-6.1-terra' },
  { provider: 'gemini', key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite' },
];

const color = (c, s) => (process.stdout.isTTY ? `\x1b[${c}m${s}\x1b[0m` : s);
const pass = (s) => console.log(`  ${color(32, '✓')} ${s}`);
const fail = (s) => console.log(`  ${color(31, '✗')} ${s}`);
const info = (s) => console.log(`  ${color(33, '•')} ${s}`);

async function ask(handler, messages, extra = {}) {
  const res = await handler(
    new Request('http://localhost/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, ...extra }) }),
  );
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  const chunks = text
    .split('\n\n')
    .filter((b) => b.startsWith('data: '))
    .flatMap((b) => parseNative(b.slice(6)));
  const error = chunks.find((c) => c.type === 'error');
  if (error) throw new Error(error.message);
  return { chunks, text: chunks.map((c) => (c.type === 'text-delta' ? c.text : '')).join('') };
}

async function check({ provider, key, model }) {
  console.log(`\n${color(1, provider)} (${model})`);
  const ran = [];
  const usage = [];
  const handler = createChatHandler({
    provider,
    apiKey: key,
    model,
    maxTokens: 1024,
    system: 'You are a travel assistant. Use the tools when they help. Keep answers to one or two sentences.',
    onUsage: (u) => usage.push(u),
    sendUsage: true,
    quickReplies: true,
    appTools: true,
    charts: true,
    tools: {
      get_weather: defineTool({
        description: 'Get the current weather for a city.',
        parameters: { type: 'object', properties: { city: { type: 'string', description: 'City name' } }, required: ['city'] },
        execute: async ({ city }) => {
          ran.push(`get_weather:${city}`);
          return { city, condition: 'sunny', tempC: 31 };
        },
      }),
      hold_seat: defineTool({
        description: 'Hold a seat on a flight. Needs the user to approve.',
        parameters: { type: 'object', properties: { flight: { type: 'string', description: 'Flight number' } }, required: ['flight'] },
        needsApproval: true,
        approvalMessage: ({ flight }) => `Hold a seat on ${flight}?`,
        execute: async ({ flight }) => {
          ran.push(`hold_seat:${flight}`);
          return { held: true, flight, until: '18:45' };
        },
      }),
    },
  });
  let ok = true;
  const step = async (name, fn) => {
    try {
      pass(`${name}: ${await fn()}`);
    } catch (e) {
      ok = false;
      fail(`${name}: ${e instanceof Error ? e.message : e}`);
    }
  };

  await step('plain reply', async () => {
    const { text } = await ask(handler, [{ role: 'user', content: 'Say hello in five words.' }]);
    if (!text.trim()) throw new Error('empty reply');
    return JSON.stringify(text.trim().slice(0, 60));
  });

  await step('tool call', async () => {
    const { chunks, text } = await ask(handler, [{ role: 'user', content: "What's the weather in Goa right now?" }]);
    if (!ran.some((r) => r.startsWith('get_weather'))) throw new Error('get_weather was not called');
    if (!chunks.some((c) => c.type === 'tool-call-end')) throw new Error('no tool-call-end for the app');
    if (!/31|sunny/i.test(text)) throw new Error(`answer didn't use the result: ${text.slice(0, 80)}`);
    return `${ran.find((r) => r.startsWith('get_weather'))} → ${JSON.stringify(text.trim().slice(0, 60))}`;
  });

  await step('approval, then approve', async () => {
    const user = { role: 'user', content: 'Please hold a seat on flight QP1129 for me.' };
    const first = await ask(handler, [user]);
    const request = first.chunks.find((c) => c.type === 'tool-approval-request');
    if (!request) throw new Error(`no approval request; replied: ${first.text.slice(0, 80)}`);
    if (ran.some((r) => r.startsWith('hold_seat'))) throw new Error('ran before approval');
    const second = await ask(handler, [
      user,
      { role: 'assistant', content: first.text, toolCalls: [{ id: request.id, name: request.name, approval: 'approved', resumeToken: request.resumeToken }] },
    ]);
    const holds = ran.filter((r) => r.startsWith('hold_seat'));
    if (holds.length !== 1) throw new Error(`hold_seat ran ${holds.length} times`);
    return `${holds[0]} → ${JSON.stringify(second.text.trim().slice(0, 60))}`;
  });

  await step('phone tool', async () => {
    const extra = { tools: [{ name: 'get_location', description: "Get the user's current location from their phone." }] };
    const user = { role: 'user', content: 'Which city am I in right now? Use my location.' };
    const first = await ask(handler, [user], extra);
    const call = first.chunks.find((c) => c.type === 'app-tool-call');
    if (!call) throw new Error(`the app wasn't asked to run it; replied: ${first.text.slice(0, 80)}`);
    const answer = { id: call.id, name: call.name, result: { city: 'Panaji', region: 'Goa' }, resumeToken: call.resumeToken };
    const second = await ask(handler, [user, { role: 'assistant', content: first.text, toolCalls: [answer] }], extra);
    if (!/panaji|goa/i.test(second.text)) throw new Error(`answer didn't use the result: ${second.text.slice(0, 80)}`);
    return `${call.name} → ${JSON.stringify(second.text.trim().slice(0, 60))}`;
  });

  await step('chart', async () => {
    const { text } = await ask(handler, [{ role: 'user', content: 'Show a bar chart of my sales: Jan 120, Feb 90, Mar 140.' }]);
    const block = /```chart\s*\n([\s\S]*?)```/.exec(text)?.[1];
    const chart = block && parseChart(block);
    if (!chart) throw new Error(`no chart that can be drawn: ${text.slice(0, 120)}`);
    return `${chart.type}, ${chart.labels.join(' / ')}`;
  });

  // Whether the model offers buttons is its choice, so this one is informational.
  try {
    const { chunks } = await ask(handler, [
      { role: 'user', content: 'Ask me whether I want a window or an aisle seat, and offer both as quick replies.' },
    ]);
    const replies = chunks.find((c) => c.type === 'quick-replies');
    if (replies) pass(`quick replies: ${JSON.stringify(replies.replies)}`);
    else info('quick replies: the model asked in text instead (fine, it decides)');
  } catch (e) {
    ok = false;
    fail(`quick replies: ${e instanceof Error ? e.message : e}`);
  }

  await step('usage', async () => {
    if (!usage.length) throw new Error('onUsage was never called');
    const last = usage.at(-1);
    if (!(last.inputTokens > 0 && last.outputTokens > 0)) throw new Error(JSON.stringify(last));
    const cache = usage.reduce((a, u) => ({ read: a.read + (u.cachedInputTokens ?? 0), write: a.write + (u.cacheWriteTokens ?? 0) }), { read: 0, write: 0 });
    return (
      `${usage.length} replies reported, last: ${last.inputTokens} in / ${last.outputTokens} out over ${last.steps} step(s)` +
      (cache.read || cache.write ? `; cache ${cache.read} read / ${cache.write} written` : '')
    );
  });

  return ok;
}

const selected = PROVIDERS.filter((p) => p.key);
if (!selected.length) {
  console.log('Set at least one of ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY.');
  process.exit(1);
}
let allOk = true;
for (const p of selected) allOk = (await check(p)) && allOk;
console.log(allOk ? color(32, '\nAll checks passed.') : color(31, '\nSome checks failed.'));
process.exit(allOk ? 0 : 1);
