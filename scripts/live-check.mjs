#!/usr/bin/env node
/**
 * Live check: runs the server handler against the real OpenAI, Claude and Gemini APIs
 * to confirm streaming, tool calls, approvals, phone tools, charts, memory, document answers, background
 * replies and more work end to end.
 *
 *   npm run build
 *   ANTHROPIC_API_KEY=... OPENAI_API_KEY=... GEMINI_API_KEY=... node scripts/live-check.mjs
 *
 * Only providers with a key set are checked. Each check makes about 25 small requests.
 * On a free plan it waits when it is over the limit per minute.
 * Override models with ANTHROPIC_MODEL / OPENAI_MODEL / GEMINI_MODEL.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createChatHandler, createDocumentIndex, createEmbedder, createInMemoryUserMemoryStore, defineTool } = require('../lib/cjs/server/index.js');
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

/** The events of a stream. Background replies number them (`id: 3`). */
const read = (stream) =>
  stream
    .split('\n\n')
    .map((block) => /^data: (.*)$/m.exec(block)?.[1])
    .filter(Boolean)
    .flatMap((data) => parseNative(data));
const textOf = (chunks) => chunks.map((c) => (c.type === 'text-delta' ? c.text : '')).join('');

/** Free plans allow few requests per minute: wait and try again. Not when credits or the day's requests are used up. */
async function patientFetch(url, init) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 429 || attempt === 2) return res;
    if (/no credits|insufficient_quota|per ?day/i.test(await res.clone().text())) return res;
    info('over the limit per minute, waiting 30 seconds…');
    await new Promise((resolve) => setTimeout(resolve, 30_000));
  }
}

const post = (body, signal) => new Request('http://localhost/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });

async function ask(handler, messages, extra = {}) {
  const res = await handler(post({ messages, ...extra }));
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  const chunks = read(text);
  const error = chunks.find((c) => c.type === 'error');
  if (error) throw new Error(error.message);
  return { chunks, text: textOf(chunks) };
}

async function check({ provider, key, model }) {
  console.log(`\n${color(1, provider)} (${model})`);
  const ran = [];
  const usage = [];
  const base = { provider, apiKey: key, model, maxTokens: 1024, fetch: patientFetch, onUsage: (u) => usage.push(u) };
  const handler = createChatHandler({
    ...base,
    system: 'You are a travel assistant. Use the tools when they help. Keep answers to one or two sentences.',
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

  await step('memory across chats', async () => {
    const store = createInMemoryUserMemoryStore();
    const h = createChatHandler({ ...base, userMemory: { store, userId: () => 'me' } });
    const saved = await ask(h, [{ role: 'user', content: "Please remember that I'm vegetarian." }]);
    const fact = saved.chunks.find((c) => c.type === 'memory-saved')?.memory.text;
    if (!fact) throw new Error(`nothing was saved; replied: ${saved.text.slice(0, 80)}`);
    const { text } = await ask(h, [{ role: 'user', content: 'What do you know about my diet?' }]); // a new chat
    if (!/vegetarian/i.test(text)) throw new Error(`a new chat didn't know it: ${text.slice(0, 80)}`);
    await ask(h, [{ role: 'user', content: "Forget that I'm vegetarian. Delete it from your memory." }]);
    const left = await store.list('me');
    if (left.length) throw new Error(`still remembered after "forget": ${left.map((m) => m.text).join('; ')}`);
    return `saved ${JSON.stringify(fact)}, used it in a new chat, then forgot it`;
  });

  await step('answers from documents', async () => {
    const embedder = provider === 'anthropic' ? undefined : createEmbedder({ provider, apiKey: key, fetch: patientFetch });
    const index = createDocumentIndex({ embedder });
    await index.add({ id: 'refunds', title: 'Refund policy', url: 'https://example.com/refunds', text: 'You get your money back if you cancel within 17 days of booking.' });
    await index.add({ id: 'pets', title: 'Pets', url: 'https://example.com/pets', text: 'Dogs and cats are welcome in all rooms. They stay free of charge.' });
    await index.add({ id: 'private', title: 'Private note', text: 'Money back for this customer was refused.', scope: 'someone-else' });
    const found = await index.search('How long do I have to get my money back?');
    if (found[0]?.documentId !== 'refunds') throw new Error(`the search found ${found[0]?.documentId ?? 'nothing'} first`);
    if (found.some((f) => f.documentId === 'private')) throw new Error('found a private document of someone else');
    const h = createChatHandler({ ...base, documents: { search: index.search, about: 'Help pages of our hotel booking app' } });
    const { chunks, text } = await ask(h, [{ role: 'user', content: 'How many days do I have to cancel and get my money back?' }]);
    if (!/17|seventeen/i.test(text)) throw new Error(`answer didn't use the document: ${text.slice(0, 80)}`);
    const sources = chunks.filter((c) => c.type === 'source').map((c) => c.source.title);
    if (!sources.includes('Refund policy')) throw new Error('the source was not sent to the app');
    return `${embedder ? 'search by meaning' : 'search by words'} → ${JSON.stringify(text.trim().slice(0, 60))}${/\[\d+\]/.test(text) ? '' : ' (without a [1] in the text)'}`;
  });

  await step('background reply', async () => {
    let notified;
    const notification = new Promise((resolve) => (notified = resolve));
    const h = createChatHandler({ ...base, background: { userId: () => 'me', graceMs: 200, notify: notified } });
    const id = `livecheck_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const phone = new AbortController();
    const res = await h(post({ messages: [{ role: 'user', content: 'Write the numbers from 1 to 60 as digits, separated by commas. Nothing else.' }], reply: { id } }, phone.signal));
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let first = '';
    while (!/"text-delta"[^\n]*\n\n/.test(first)) {
      const { done, value } = await reader.read();
      if (done) throw new Error(`no text: ${first.slice(-200)}`);
      first += decoder.decode(value, { stream: true });
    }
    // The connection drops here. The rest must come from the server's copy.
    phone.abort();
    await reader.cancel().catch(() => {});
    first = first.slice(0, first.lastIndexOf('\n\n') + 2);
    const from = Number([...first.matchAll(/^id: (\d+)$/gm)].at(-1)[1]) + 1;
    const rest = await (await h(post({ reply: { op: 'resume', id, from } }))).text();
    const numbers = textOf([...read(first), ...read(rest)]).match(/\d+/g) ?? [];
    if (numbers.join() !== Array.from({ length: 60 }, (_, i) => i + 1).join()) throw new Error(`gaps or repeats after resuming: ${numbers.join(' ').slice(0, 200)}`);
    const push = await Promise.race([notification, new Promise((_, reject) => setTimeout(() => reject(new Error('notify was never called')), 10_000))]);
    if (!/60/.test(push.text)) throw new Error('the notification has only part of the answer');
    return `connection cut after event ${from - 1}, the rest arrived without gaps, notification sent`;
  });

  await step('long-chat memory', async () => {
    const h = createChatHandler({ ...base, memory: { after: 4, keep: 2 } });
    const chat = [
      { role: 'user', content: 'My dog is called Biscuit and we travel to Goa on 14 March.' },
      { role: 'assistant', content: 'Lovely! I will keep that in mind for your trip.' },
      { role: 'user', content: 'We would like a place near the beach.' },
      { role: 'assistant', content: 'Agonda is quiet and good with dogs.' },
      { role: 'user', content: 'Thanks. Say "you are welcome".' },
    ];
    const { chunks } = await ask(h, chat);
    const memory = chunks.find((c) => c.type === 'memory');
    if (!memory) throw new Error('no summary was written');
    if (!/biscuit/i.test(memory.summary)) throw new Error(`the summary lost a name: ${memory.summary.slice(0, 120)}`);
    const { text } = await ask(h, [{ role: 'user', content: "What is my dog's name?" }], { memory: { summary: memory.summary } });
    if (!/biscuit/i.test(text)) throw new Error(`the summary wasn't used: ${text.slice(0, 80)}`);
    return `${memory.messages} messages summarized, and the answer still knew "Biscuit"`;
  });

  await step('chat title', async () => {
    const h = createChatHandler({ ...base, titles: true });
    const messages = [
      { role: 'user', content: 'Can you plan a relaxed weekend in Goa for two people?' },
      { role: 'assistant', content: 'Sure! Saturday: Agonda beach. Sunday: the old town of Panjim.' },
    ];
    const res = await h(post({ title: { messages } }));
    const body = await res.json();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.error}`);
    if (body.title.length > 80) throw new Error(`too long: ${body.title}`);
    return JSON.stringify(body.title);
  });

  await step('backup model', async () => {
    let calls = 0;
    const flaky = (url, init) => (++calls === 1 ? Promise.resolve(new Response('{"error":{"message":"overloaded"}}', { status: 503 })) : patientFetch(url, init));
    const h = createChatHandler({ ...base, model: 'main-model', fetch: flaky, fallbacks: [{ model }] });
    const { text } = await ask(h, [{ role: 'user', content: 'Say hello in five words.' }]);
    if (!text.trim() || calls < 2) throw new Error('the backup did not answer');
    return 'answered after the main model failed (failure simulated)';
  });

  // As with quick replies, using a form is the model's choice.
  try {
    const h = createChatHandler({ ...base, forms: true });
    const { chunks } = await ask(h, [{ role: 'user', content: 'Book me a table for dinner. Ask me for the date, the time and the number of guests with a form.' }]);
    const form = chunks.find((c) => c.type === 'form')?.form;
    if (form) pass(`form: ${form.fields.map((f) => `${f.name} (${f.type})`).join(', ')}`);
    else info('form: the model asked in text instead (fine, it decides)');
  } catch (e) {
    ok = false;
    fail(`form: ${e instanceof Error ? e.message : e}`);
  }

  if (provider === 'openai') {
    await step('realtime voice, getting a key', async () => {
      const h = createChatHandler({ ...base, realtime: { apiKey: key }, appTools: true });
      const res = await h(post({ realtime: {}, tools: [{ name: 'get_location', description: "Get the user's location." }] }));
      const body = await res.json();
      if (!res.ok || !body.key) throw new Error(body.error ?? `HTTP ${res.status}`);
      return 'OpenAI accepted the voice settings (the conversation itself needs a microphone)';
    });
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
