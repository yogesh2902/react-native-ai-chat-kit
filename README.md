# react-native-ai-chat-kit

[![npm](https://img.shields.io/npm/v/react-native-ai-chat-kit.svg)](https://www.npmjs.com/package/react-native-ai-chat-kit)
[![CI](https://github.com/yogesh2902/react-native-ai-chat-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/yogesh2902/react-native-ai-chat-kit/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/react-native-ai-chat-kit.svg)](https://github.com/yogesh2902/react-native-ai-chat-kit/blob/main/LICENSE)

**Add a ChatGPT-quality AI chat to your React Native or Expo app in minutes.**

Smooth streaming markdown, tool-call cards, chat history, stop/retry, dark mode, and a `useChat()` hook that works with **OpenAI, Anthropic (Claude), Google Gemini, the Vercel AI SDK, or your own backend**.

**[▶ Try the live demo](https://yogesh2902.github.io/react-native-ai-chat-kit/)** in your browser, no API key needed.

<p align="center"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/demo.gif" width="480" alt="Demo of the example app: a server-side weather tool, Approve / Deny before holding a flight seat, Continue on a cut-off answer, switching between 9 languages, and scrolling a long chat"></p>

<table>
  <tr>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/01-welcome.png" width="200" alt="Empty chat screen with starter prompt suggestions"><br><sub>Starter suggestions</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/02-code-answer.png" width="200" alt="Reply with a syntax-highlighted code block and Copy button"><br><sub>Code with highlighting</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/03-tool-card-and-table.png" width="200" alt="Reply with a completed flight-search tool card and a table of flights"><br><sub>Tool cards and tables</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/04-photo-attached.png" width="200" alt="Composer with an attached photo preview and a typed question"><br><sub>Photo and file sharing</sub></td>
  </tr>
  <tr>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/05-photo-optimized.png" width="200" alt="Sent photo in the chat, and a reply listing it as 1568 by 1176 pixels, 114 KB"><br><sub>Photos optimized: 1.5 MB to 114 KB</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/06-chat-history.png" width="200" alt="History screen listing today's chats with search and Clear all"><br><sub>Chat history</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/07-dark-mode.png" width="200" alt="The flight search conversation in dark mode"><br><sub>Dark mode</sub></td>
    <td align="center" width="25%"><img src="https://raw.githubusercontent.com/yogesh2902/react-native-ai-chat-kit/main/docs/screenshots/08-custom-theme.png" width="200" alt="Purple custom theme with an AI avatar and a custom flight card"><br><sub>Your brand: colors, avatars, cards</sub></td>
  </tr>
</table>

<sub>Real screenshots of the <a href="https://github.com/yogesh2902/react-native-ai-chat-kit/tree/main/example">example app</a> (mock mode, no API key).</sub>

```tsx
import { ChatView, useChat, createStreamTransport } from 'react-native-ai-chat-kit';

const transport = createStreamTransport({ url: 'https://your-api.com/chat' });

export default function Assistant() {
  const chat = useChat({ transport });
  return <ChatView {...chat} />;
}
```

## Why

Building AI chat in React Native means solving the same hard problems every time:

- Text **janks or flickers** while tokens stream in
- **Half-written markdown** (`**bold`, unclosed code fences, tables) renders as garbage
- React Native's own `fetch` **doesn't stream** response bodies (Expo's does, and it's the default from SDK 56)
- Keyboard, auto-scroll, stop, retry, tool-call states, dark mode…

This kit solves them once, with **zero native dependencies**: pure TypeScript, works in Expo Go, iOS, Android and web.

## Features

- ⚡ **Streaming markdown built for tokens**: unclosed `**bold**`, `` `code` ``, links and code fences render cleanly mid-stream. Completed blocks are memoized, so only the block receiving tokens re-renders.
- 🧠 **Frame-batched updates**: tokens are coalesced into one render per frame, not one per token.
- 🛠️ **Tool-call cards**: show "Searching flights…" → ✓ Done while your agent works.
- 🔌 **Provider-agnostic**: auto-detects OpenAI (Chat Completions & Responses), Anthropic Messages, Vercel AI SDK UI streams, plain text, or this kit's own format.
- 🧠 **Reasoning** ("Thinking…" → "Thought for 12s", tap to read) and 🔗 **source chips** for answers that cite the web.
- 🔁 **Reply versions**: Regenerate keeps the old answer, flip between them with ‹ 2/3 ›.
- ↩︎ **Quote reply**: swipe a message to quote it in your next question.
- 🧩 **Model picker**: let users switch models per chat (saved with each conversation).
- 🧑‍💻 **Code blocks** with syntax highlighting (15+ languages, diffs), line numbers, light/dark themes and a Copy button.
- 📳 **Haptics and sounds** on send, rate, swipe and reply done (opt-in).
- 🛑 **Tool approval**: the AI asks "Book this flight?" with Approve / Deny before it acts.
- 🗂️ **Chat tools**: pin, rename, export/share chats, and search inside every message.
- ✏️ **Edit any message**: the original stays as a branch you can flip back to (‹ 1/2 ›).
- 📐 **Math** (LaTeX → readable Unicode, or plug in your own renderer) and 🖼️ **AI-generated images** with a full-screen viewer.
- ♿ **Accessible**: screen readers hear who's speaking and when a reply is ready; respects Reduce Motion and large text.
- ⚡ **Slash commands**: type `/summarize`, `/translate Hindi …` or your own commands, suggested as you type.
- 📴 **Offline queue**: messages written offline wait in the chat and send automatically when you're back.
- 📄 **Document preview**: tap a file to read it in the app (text, Markdown, code, CSV, PDF).
- 🎙️ **Voice conversation mode**: talk hands-free; answers are read aloud, then it listens again.
- 🤖 **AI agents with server-side tools**: define tools on the ready-made server; it runs the whole tool loop with OpenAI, Claude or Gemini, and asks the user before risky actions.
- 🌍 **9 languages built in**: English, Hindi, Arabic, Spanish, French, German, Portuguese, Japanese and Chinese, with one `language` prop.
- ▶️ **Continue generating**: a reply cut off by the token limit, Stop or a dropped connection picks up where it left off.
- 📜 **Fast long chats**: long conversations render the newest messages and load older ones as you scroll up.
- 📊 Tables, lists, task lists, quotes, headings, links.
- ⏹️ **Stop & Retry**, error states, "scroll to latest" button.
- 💬 **Starter suggestions** for empty chats, and **follow-up chips** under replies.
- 👍 **Feedback buttons** with an `onFeedback` callback, and ✎ **edit & resend** for the last message.
- 🌍 **Translatable** (every label and screen-reader text, or a built-in language pack) with **right-to-left** layout for Arabic, Urdu and Hebrew.
- 🧱 **Layout presets** (`minimal`, `bubbles`, `compact`), a **rich welcome screen** with starter cards, and a **long-press menu** with your own actions.
- 🕒 **Timestamps and date separators**, plus an **offline banner** that retries when the connection returns.
- 🎨 **Fully customizable**: theme, custom fonts, per-piece styles, avatars, custom tool cards, send/stop buttons and history rows.
- 🌗 **Light/dark themes** and five **color palettes** (neutral, violet, ocean, sunset, forest), fully overridable.
- ✨ **Polished motion**: messages fade in, follow-ups and welcome cards slide in, the send button pops, tool cards shimmer while working (respects Reduce Motion).
- ⌨️ Enter-to-send on web/desktop, keyboard-aware on iOS/Android.
- 📎 **Images & documents** with automatic image optimization, plus 🎙 **voice input** and 🔊 **read-aloud**.
- 🔑 **Connect any AI in one line**: OpenAI, Claude or Gemini, plus a ready-made secure server.
- 🗂️ **Chat history**: saved conversations you can reopen and continue, with a ready-made history screen.
- 🎨 **Your own tool cards**: render a tool's result as a real component (a weather card, a list of flights) with `toolRenderers`.
- 🔌 **MCP tools**: plug remote MCP servers into the built-in server; their tools work like your own, approvals included.
- 📊 **Usage and limits**: token counts per reply (`onUsage`) and per-user rate limits on the server.
- 🔘 **Quick replies**: the AI offers answers as buttons ("Window or aisle?"); one tap answers.
- 📝 **Forms in replies**: when the AI needs several details, it shows a form with dates, numbers and choices instead of asking one by one.
- 💎 **Paid plans**: message limits and models per plan, a "3 messages left" line, and an upgrade card that opens your paywall.
- 🗣️ **Read aloud as it streams**: speech starts at the first sentence, in voice mode and with `autoSpeak`.
- 💸 **Prompt caching**: the server caches the conversation with Claude, so long chats cost much less.
- 👎 **Feedback to your server**: thumbs up/down with a reason ("Too long", "Not accurate"…) sent to your backend.
- 📱 **Phone tools**: the AI can use the phone itself (location, calendar, contacts, or any function in your app), with Approve / Deny first.
- 📈 **Charts in replies**: bar, line and pie charts drawn in the chat, with no extra packages.
- 🔄 **Background recovery**: switch apps in the middle of a reply and it finishes when you come back, instead of showing an error.
- 💬 **Floating chat button**: a support-style button that opens the chat over any screen, with an unread badge.
- 🛟 **Backup models**: if the AI provider is down or overloaded, the server answers with another model.
- 🏷️ **AI chat titles**: chats in the history get short names ("Weekend in Goa") after the first reply.
- 🧠 **Long-chat memory**: older messages are summarized, so the AI still knows what you said 200 messages ago.
- ☁️ **Chat sync**: the user's chats on all their devices, offline first, through your own server.
- 🧠 **Memory across chats**: the AI remembers what users tell it about themselves, and they can see and delete it.
- 📚 **Chat with your documents**: answers from your own help pages and PDFs, with the sources shown.
- 🔔 **Reply notifications**: long answers finish on the server while the app is closed, then a push notification says they're ready.
- 🎧 **Realtime voice**: a natural spoken conversation the user can interrupt.
- 🧪 **Mock transport** for demos, tests and building UI without an API key.

## Install

**Fastest start:** in the folder of your Expo or React Native app, run

```sh
npx react-native-ai-chat-kit init
```

It asks for your AI provider, installs the package, and adds a chat screen, a chat server and an `.env.example`. With Expo Router the server is an API route in the same app; otherwise it's a small Node.js file. Existing files are left alone. For scripts: `--yes`, `--provider`, `--model`, `--server expo|node|none`, `--no-install`, `--force`.

**Or by hand:**

```sh
npm install react-native-ai-chat-kit
# or
npx expo install react-native-ai-chat-kit
```

Requires `react >= 18` and `react-native >= 0.74`. No native modules, no linking.

## Quick start (no API key)

```tsx
import { ChatView, useChat, createMockTransport } from 'react-native-ai-chat-kit';

const transport = createMockTransport();

export default function Screen() {
  const chat = useChat({ transport });
  return (
    <ChatView
      {...chat}
      suggestions={['What can you render?', 'Plan a trip to Goa']}
    />
  );
}
```

## Connect a real model

### Option A: just a provider and an API key (prototyping)

```tsx
import { createProviderTransport } from 'react-native-ai-chat-kit';

const transport = createProviderTransport({
  provider: 'anthropic', // 'openai' | 'anthropic' | 'gemini'
  apiKey: process.env.EXPO_PUBLIC_AI_KEY!,
  model: 'claude-sonnet-5-5',
  system: 'You are a friendly travel assistant.',
});
```

With `provider: 'openai'` plus `baseUrl`, it also works with any OpenAI-compatible API: OpenRouter, Groq, Together, Mistral, Ollama, LM Studio and others.

> ⚠️ This bundles your API key into the app, where anyone can extract it. That's fine while prototyping, so it **refuses to run in production builds** unless you pass `dangerouslyAllowApiKeyInApp: true`. Use option B before you ship.

### Option B: the ready-made server (production)

Your key stays on the server. Switching providers is a settings change, not a code change.

**1. Deploy the handler.** It's one file, and it runs on Vercel/Next.js, Cloudflare Workers, Deno, Bun or Node/Express:

```ts
// app/api/chat/route.ts  (Next.js / Vercel)
import { createChatHandlerFromEnv } from 'react-native-ai-chat-kit/server';

const handler = createChatHandlerFromEnv(process.env);
export const POST = handler;
export const OPTIONS = handler;
```

Copy-paste templates for Next.js, Cloudflare and plain Node, plus an `env.example`, are in [`templates/server`](https://github.com/yogesh2902/react-native-ai-chat-kit/tree/main/templates/server).

**2. Set environment variables** on the server:

| Variable | Example |
| --- | --- |
| `AI_PROVIDER` | `openai`, `anthropic` or `gemini` |
| `AI_API_KEY` | your provider key (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY`) |
| `AI_MODEL` | e.g. `claude-sonnet-5-5` |
| `AI_SYSTEM_PROMPT` | optional: the assistant's instructions |
| `AI_BASE_URL` | optional: an OpenAI-compatible API |
| `AI_CHARTS` | optional: `true` lets the model answer with charts |
| `AI_FORMS` | optional: `true` lets the model ask for several details with a form |
| `AI_APP_TOOLS` | optional: `true`, or names separated by commas, lets the model use the app's phone tools (see below) |
| `AI_FALLBACKS` | optional: backup models separated by commas, as `model` or `provider:model` (see below) |
| `AI_MEMORY` | optional: `true`, or a cheaper model's id, summarizes older messages in long chats (see below) |
| `AI_TITLES` | optional: `true`, or a cheaper model's id, writes chat titles (see [Chat history](#chat-history-previous-conversations)) |
| `CHAT_ACCESS_TOKEN` | optional: require `Authorization: Bearer <token>` from the app |

**3. Point the app at it:**

```tsx
const transport = createStreamTransport({ url: 'https://your-app.vercel.app/api/chat' });
```

The server converts every provider's stream into one format, handles CORS, drops system messages sent by app users (so they can't override your prompt), and limits message and attachment sizes. For more control, use `createChatHandler({ provider, apiKey, model, authorize, transformMessages, … })`, for example to check your own user sessions or add retrieved documents (RAG).

#### Tools on the server (AI agents)

Give the model tools that run on your server, next to your database and secrets. The server runs the whole loop (the model asks for a tool, the server runs it and hands the result back, the model answers) with OpenAI, Claude or Gemini. The app shows a card for every tool call, and **Approve / Deny** for tools that need the user's OK. No extra app code: spread `useChat` into `ChatView` as usual.

```ts
import { createChatHandler, defineTool } from 'react-native-ai-chat-kit/server';

export const POST = createChatHandler({
  provider: 'anthropic',
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-sonnet-5-5',
  tools: {
    get_weather: defineTool<{ city: string }>({
      description: 'Current weather for a city',
      parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
      label: ({ city }) => `Checking the weather in ${city}…`,
      execute: ({ city }) => weatherApi.current(city),
    }),
    hold_seat: defineTool<{ flight: string; price: number }>({
      description: 'Hold a seat on a flight for 15 minutes',
      parameters: { type: 'object', properties: { flight: { type: 'string' }, price: { type: 'number' } }, required: ['flight'] },
      needsApproval: true, // or (args) => args.price > 5000
      approvalMessage: ({ flight, price }) => `Hold a seat on ${flight} for ₹${price}?`,
      execute: ({ flight }, { toolCallId, request }) => bookings.hold(flight, { idempotencyKey: toolCallId }),
    }),
  },
});
```

- **Approvals are safe to trust.** When a tool needs approval the server pauses the reply and gives the app a signed token with the exact call. The app sends it back with the user's choice, so a client can't invent tool calls or change their arguments. Approved calls run; denied ones are reported to the model, which answers accordingly.
- Whatever `execute` returns goes back to the model (and onto the tool card as `result`); throw to report an error.
- `maxSteps` (default 8) caps model calls per reply; the last step must answer in text.
- Use `toolCallId` as an idempotency key for side effects, so a retried request can't book twice.
- The signing key defaults to one derived from your API key; set `toolSecret` to choose your own.
- Thinking blocks (Claude) and thought signatures (Gemini) are kept across tool steps, so reasoning models work too.
- `toModel: (result) => …` gives the model a shorter version of a result (to save tokens) while the app's card still gets all of it.

#### MCP servers

Use the tools of any remote MCP server (Streamable HTTP) as if you'd written them:

```ts
createChatHandler({
  provider: 'anthropic',
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-sonnet-5-5',
  mcpServers: [
    { url: 'https://mcp.example.com/mcp', headers: { Authorization: `Bearer ${process.env.MCP_TOKEN}` }, prefix: 'travel' },
  ],
  tools: { /* your own tools, if any */ },
});
```

- Tools the server doesn't mark read-only (`annotations.readOnlyHint`) ask the user first. Override with `needsApproval: true | false | ['tool_name'] | (name, args) => boolean`.
- `tools: ['search', 'get_item']` offers only some of a server's tools; `prefix` avoids name clashes between servers. Your own `tools` win on a clash.
- The tool list is cached for 5 minutes (`cacheMs`). A server that's down is skipped and logged, so the chat keeps working.

#### Quick replies, prompt caching and feedback

```ts
createChatHandler({
  // …
  quickReplies: true, // the model can offer answers as buttons; the app shows them
  promptCaching: true, // default: Claude caches the conversation so far (OpenAI and Gemini do it automatically)
  onFeedback: (feedback, request) => db.saveFeedback(feedback), // { messageId, rating, reason?, text?, model? }
});
```

- **Quick replies** add a small built-in tool. When the model asks something with a few likely answers, it offers them and the reply ends; the app shows buttons, and the tapped one is sent as the user's answer. Your own backend can send them too: `data: {"type":"quick-replies","replies":["Window","Aisle"]}`.
- **Prompt caching** sends Claude a cache marker that moves forward with the conversation, so each follow-up re-reads earlier turns at about a tenth of the price. `onUsage` shows `cachedInputTokens` and `cacheWriteTokens`. Set `promptCaching: false` (or `AI_PROMPT_CACHING=false`) to turn it off.
- **Feedback** posted by the app's `createFeedbackSender` arrives at the same endpoint; `authorize` still applies. Without `onFeedback`, feedback requests get a 404.

#### Forms in replies

```ts
createChatHandler({ /* … */ forms: true }); // or AI_FORMS=true
```

- The model gets a small built-in tool to show a form when it needs several details at once: text, numbers, dates, times, choices and yes/no. The reply ends there, and `ChatView` shows the form.
- The answers are sent as the user's next message, one `Label: value` per line (dates as `2027-01-15`, times as `19:30`), so any model can read them.
- The server and the app both check the form and drop fields that make no sense. Treat the answers like anything else a user types: check them again before you book or save something.
- Your own backend can send forms too: `data: {"type":"form","form":{"title":"Book a table","fields":[{"name":"date","label":"Date","type":"date","required":true}]}}`.

#### Backup models

```ts
createChatHandler({
  provider: 'anthropic',
  apiKey: process.env.ANTHROPIC_API_KEY!,
  model: 'claude-sonnet-5-5',
  fallbacks: [
    { model: 'claude-haiku-5-5' }, // same provider and key
    { provider: 'openai', apiKey: process.env.OPENAI_API_KEY!, model: process.env.OPENAI_MODEL! },
  ],
});
```

- The next model is tried when one can't be reached, times out, is rate limited or has a server error (HTTP 408, 429, 5xx). A wrong key or a bad request is reported right away, so mistakes don't stay hidden.
- It only happens before the reply starts. A reply that breaks off halfway keeps its text and shows Retry and Continue as usual. With tools, the whole reply stays with the model that started it.
- With environment variables: `AI_FALLBACKS=claude-haiku-5-5,openai:<model>`. Another provider's key comes from its own variable, such as `OPENAI_API_KEY`.
- `onUsage` reports the provider and model that answered.

#### Long-chat memory

By default the model sees the last 100 messages (`maxMessages`) and nothing before. With `memory`, older messages are summarized instead of dropped:

```ts
createChatHandler({
  // …
  memory: true, // or { model: 'claude-haiku-5-5', after: 40, keep: 20 }
});
```

- Once a request has more than `after` messages, all but the newest `keep` become a short summary of facts, decisions and open questions. The next summary builds on the previous one.
- The summary is usually written while the reply streams, so nobody waits for it. In a chat that is already longer than `maxMessages`, the first reply waits for it.
- No database needed: the app keeps the summary with the chat (`message.memory`) and sends it instead of the older messages, which also makes requests smaller. The user still sees every message. If a message it covers is edited or deleted, the summary is thrown away and made again.
- It works with `createStreamTransport`'s default body and the built-in server. `onUsage` marks the tokens with `purpose: 'memory'`.

#### Usage and rate limits

```ts
createChatHandler({
  // …
  onUsage: (usage, request) => db.log(userIdFrom(request), usage), // { inputTokens, outputTokens, cachedInputTokens?, reasoningTokens?, model, steps }
  sendUsage: true, // also put it on message.usage in the app
  rateLimit: { max: 50, windowMs: 24 * 60 * 60 * 1000, key: (request) => userIdFrom(request) },
});
```

- Over the limit, the server answers HTTP 429 and the app shows the message: "You've reached the message limit. Try again in 3 hours." (or your own `message`).
- The default store counts in memory, per server instance. On serverless platforms pass a shared `store` (Redis, KV, your database) with one method: `hit(key, windowMs)`.
- Add `sendQuota: true` to tell the app how many replies are left (`quota` in `useChat`).
- Usage is summed over every model call in a reply (tool steps included). Continuing after an approval doesn't count as a new reply.

#### Paid plans

Give each plan its own limit and models:

```ts
createChatHandler({
  // …
  model: 'claude-haiku-5-5',
  models: ['claude-haiku-5-5', 'claude-sonnet-5-5'],
  rateLimit: {
    key: (request) => userIdFrom(request),
    plan: async (request) => (await db.isSubscribed(userIdFrom(request))) ? 'pro' : 'free',
    plans: {
      free: { max: 20, windowMs: 24 * 60 * 60 * 1000, models: ['claude-haiku-5-5'] },
      pro: { max: Infinity },
    },
    store, // shared, so limits hold across server instances
  },
});
```

```tsx
<ChatView {...chat} onUpgrade={() => router.push('/paywall')} />
```

- In the app, `quota` (`{ plan, limit, remaining, resetAt }`) updates with every reply. From 5 messages left, a line above the input says so (`showQuota` changes or hides it).
- When the messages are used up (HTTP 429) or the picked model isn't in the plan (HTTP 403), an upgrade card appears instead of an error, and its button calls `onUpgrade`. After upgrading, Retry works right away.
- Look the plan up on your server (your database, RevenueCat, Stripe…); never trust one the app sends. If the lookup fails or returns an unknown plan, the request is refused rather than let through.
- This library doesn't take payments. `onUpgrade` opens the paywall you already have.
- Your own backend can do the same: answer 429 or 403 with `{ "error": "…", "limit": "messages" }` (or `"model"`), and send `data: {"type":"quota","quota":{"limit":20,"remaining":3}}`.

#### Memory across chats

The assistant remembers facts about the user ("Is vegetarian", "Lives in Pune") and uses them in every later chat:

```ts
import { createChatHandler, createPostgresUserMemoryStore } from 'react-native-ai-chat-kit/server';

createChatHandler({
  // …
  userMemory: {
    userId: async (request) => (await getSession(request))?.user.id, // your auth; nothing → no memory
    store: createPostgresUserMemoryStore({ query: (text, values) => pool.query(text, values) }),
  },
});
```

Create the table once with the SQL from `userMemoryTableSql()`. `createInMemoryUserMemoryStore()` is there for trying it out. In the app, give users a screen to see and delete what is kept:

```tsx
const memories = createMemoryClient({ url, headers }); // create it once
<MemoryList client={memories} />
```

- The model decides what is worth keeping, and saves or deletes a fact when the user asks. "Remembered: …" appears under the reply.
- Up to 100 facts per user (`max`); then the oldest goes. They are sent with every question, which costs some tokens.
- Mention it in your privacy policy, and return nothing from `userId` for users who switched memory off.

#### Chat with your documents

Add your documents once, for example in a script you run when they change:

```ts
import { createDocumentIndex, createEmbedder, createPostgresDocumentStore } from 'react-native-ai-chat-kit/server';

export const index = createDocumentIndex({
  embedder: createEmbedder({ provider: 'openai', apiKey: process.env.OPENAI_API_KEY! }), // or 'gemini'
  store: createPostgresDocumentStore({ query: (text, values) => pool.query(text, values) }),
});

await index.add({ id: 'refunds', title: 'Refund policy', url: 'https://your-app.com/help/refunds', text: markdown });
```

Then let the assistant search them:

```ts
createChatHandler({
  // …
  documents: { search: index.search, about: 'Help articles about our booking app' },
});
```

- Answers carry numbered citations, and the sources open the document's `url`.
- `documentTableSql()` has the SQL for the table; it needs the `pgvector` extension. Without a `store`, documents live in the server's memory, which is fine for a few that you add at startup. Without an `embedder`, it matches words instead of meaning.
- **PDFs**: extract the text first, for example with [`unpdf`](https://www.npmjs.com/package/unpdf): `const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true })`. Scanned pages have no text to extract.
- **Private documents**: add them with a `scope` (a user or team id), and search with it: `search: async (query, { request }) => index.search(query, { scope: await userIdFrom(request) })`. Without a scope, only documents for everyone are found.
- Already have a search? `search` can be any function that returns `{ documentId, title, url, text }[]`.

#### Reply notifications

Replies can finish on the server while the app is closed. When the user comes back, the app picks the reply up where it left off; if they don't, they get a push notification.

```ts
createChatHandler({
  // …
  background: {
    userId: async (request) => (await getSession(request))?.user.id,
    store: createPostgresReplyStore({ query: (text, values) => pool.query(text, values) }), // table: replyTableSql()
    notify: createExpoPush(),
  },
});
```

```tsx
import * as Notifications from 'expo-notifications';

const notifications = createExpoNotifications({ Notifications, projectId });
const transport = createStreamTransport({ url, headers, background: { getPushToken: notifications.getPushToken } });

// Ask when it makes sense to the user, e.g. from a "Notify me" button:
await notifications.enable();
// Open the right chat when a notification is tapped:
useEffect(() => notifications.onOpen((chatId) => chatId && chat.openSession(chatId)), []);
```

- Use `background: true` in the app, and leave out `notify`, for replies that survive a closed app without notifications.
- One long-running server can do without a `store`. **Serverless** platforms need a shared store and `waitUntil` (from `@vercel/functions`, or `ctx.waitUntil` on Cloudflare), and a reply still ends at the platform's time limit.
- The notification shows the start of the answer, also on the lock screen; `createExpoPush({ preview: false })` keeps it out. Not using Expo push? `notify` can be any function.
- Stop also ends the reply on the server. Leaving the screen doesn't, so you pay for the whole answer.
- Push needs a real device and a development build or store app.

#### Realtime voice

A spoken conversation without turns or buttons: the user can talk over the assistant at any time. It uses OpenAI's realtime models, whichever provider answers the text chat.

```ts
createChatHandler({
  // …
  realtime: { apiKey: process.env.OPENAI_API_KEY!, voice: 'marin' },
});
```

```tsx
import { mediaDevices, RTCPeerConnection } from 'react-native-webrtc';

const realtimeVoice = createRealtimeVoice({ url, headers, tools, webrtc: { RTCPeerConnection, mediaDevices } });
<ChatView {...chat} realtimeVoice={realtimeVoice} />
```

- iOS and Android need [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), microphone permission and a development build (it isn't in Expo Go). Browsers need nothing extra; leave out `webrtc`.
- The app talks to OpenAI directly, with a key from your server that works for one minute. Your real key stays on the server.
- The assistant knows the last part of the chat, and what was said is added to it. It can use your app `tools` (with `appTools` on the server), except ones that need approval. Server tools and documents aren't available in a call.
- Spoken minutes cost much more than text, and OpenAI bills them to you directly. Each conversation counts as one reply in `rateLimit`, however long it is, so protect the endpoint with `authorize`.

### Option C: your own backend

`createStreamTransport({ url })` understands OpenAI, Anthropic, Gemini and Vercel AI SDK streams as-is, so an existing backend can just pass the stream through.

## Images, documents and voice

```tsx
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Speech from 'expo-speech';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { createExpoAttachmentPickers, createExpoSpeech, createExpoSpeechRecognizer } from 'react-native-ai-chat-kit';

const attachments = createExpoAttachmentPickers({ ImagePicker, DocumentPicker, ImageManipulator });
const speech = createExpoSpeech(Speech);
const voice = createExpoSpeechRecognizer(ExpoSpeechRecognitionModule, { lang: 'en-US' });

<ChatView {...chat} attachments={attachments} voice={voice} speech={speech} />;
```

- **📎 Photos, camera and files**: a ＋ button opens Photos / Camera / Files, and picked items show as removable previews above the input.
- **Image optimization**: photos are resized to 1568px on the longest side (the size Claude, GPT and Gemini all handle best) and compressed to JPEG before upload. A 4 MB phone photo usually becomes about 200–400 KB. Tune it with `image: { maxDimension, quality }`.
- **Documents**: PDFs are sent to the model as files, and text files (txt, md, csv, json, code) are read and given to the model as text.
- **🎙 Voice input**: the mic shows while the input is empty. Speech becomes text you can review before sending, or set `autoSendVoice` to send it immediately.
- **🔊 Read aloud**: a Listen button on each reply reads it with markdown and code stripped out. Tap again to stop.
- Each piece is optional, and you pass in the modules you installed, so the kit adds no native dependencies. All of these work in Expo Go except `expo-speech-recognition`, which needs a [development build](https://docs.expo.dev/develop/development-builds/introduction/). On web, use `createWebSpeechRecognizer()`.
- Not using Expo modules? Pass your own functions: `attachments={{ pickImages: async () => [...] }}` and `voice={{ start, stop }}`. See `AttachmentPickers`, `SpeechRecognizer` and `TextToSpeech`.

## Expo or React Native CLI?

**Both.** The kit is pure TypeScript with no native code, so it installs the same way in Expo (managed or prebuild) and in React Native CLI apps.

- Chat UI, streaming, markdown, history, customization, server: work everywhere.
- The optional attachment and voice adapters use Expo modules. In a React Native CLI app, either run `npx install-expo-modules` once to use them, or plug in libraries like `react-native-image-picker` or `@react-native-voice/voice` through the same small interfaces.

## Customization

Everything is customizable, from a color tweak to a fully custom UI.

**1. Theme: colors, font, sizes, light/dark**

```tsx
<ChatView
  {...chat}
  colorScheme="auto" // 'light' | 'dark' | 'auto'
  theme={{
    colors: { accent: '#7C3AED', userBubble: '#7C3AED', userText: '#fff', assistantBubble: '#F4F0FF' },
    fontFamily: 'Inter-Regular', // load it first, e.g. with expo-font
    fontFamilyBold: 'Inter-Bold',
    fontSize: 15,
    radius: 8,
  }}
/>
```

**2. Style any piece**

```tsx
<ChatView
  {...chat}
  styles={{
    userBubble: { borderBottomRightRadius: 2 },
    assistantBubble: { borderWidth: 1, borderColor: '#E9E3FF' },
    composerBox: { borderColor: '#7C3AED', borderWidth: 1.5 },
    input: { fontSize: 17 },
    suggestionChip: { backgroundColor: '#F4F0FF' },
  }}
/>
```

Slots: `messageRow`, `userBubble`, `assistantBubble`, `userText`, `avatar`, `listContent`, `composer`, `composerBox`, `input`, `suggestionChip`, `suggestionText`.

**3. Swap in your own components**

```tsx
<ChatView
  {...chat}
  renderAvatar={(m) => (m.role === 'assistant' ? <Image source={botLogo} style={{ width: 28, height: 28 }} /> : null)}
  renderToolCall={(part) =>
    part.name === 'search_flights' && part.state === 'done' ? <FlightResults data={part.result} /> : undefined // undefined = default card
  }
  renderTypingIndicator={() => <LottieView source={thinking} autoPlay loop style={{ height: 24 }} />}
  renderSendButton={({ onPress, disabled }) => <MySendButton onPress={onPress} disabled={disabled} />}
  renderStopButton={({ onPress }) => <MyStopButton onPress={onPress} />}
  composerProps={{ accessoryLeft: <AttachButton />, accessoryRight: <MicButton /> }}
  emptyState={<MyWelcome />}
  header={<MyHeader />}
/>
```

History rows too: `<ChatHistory renderItem={({ session, active, onPress, onDelete }) => <MyRow … />} />`.

**4. Full control**: `renderMessage` replaces a whole message, or build your own screen from `useChat`, `StreamingMarkdown`, `MessageBubble`, `Composer`, `ToolCallCard` and `TypingIndicator`. Use `useChatTheme()` and `fontStyle(theme)` to match the kit's look in your own components.

## Feedback, editing, follow-ups and translations

```tsx
<ChatView
  {...chat}
  onFeedback={(message, rating) => analytics.track('ai_feedback', { id: message.id, rating })}
  labels={{ placeholder: 'कुछ भी पूछें…', emptyTitle: 'मैं कैसे मदद करूँ?', copy: 'कॉपी', retry: 'फिर से' }}
/>
```

- **👍 / 👎 feedback**: pass `onFeedback` and every reply gets thumbs up/down. With `useChat` or `useChatSessions` spread in, the rating is also saved on the message (`message.rating`), so it survives in chat history. Tapping again removes it (`rating: null`).
- **✎ Edit & resend**: the user's latest message gets an Edit action. The text goes back into the input with an "Editing message · Cancel" banner; sending replaces that message and everything after it, then gets a fresh reply (attachments are kept). Use `chat.editMessage(id, text)` directly, or `allowEdit={false}` to hide it.
- **Follow-up chips**: tappable suggestions under the latest reply; tapping one sends it. They come from the reply stream (a `{ "type": "suggestions", "suggestions": [...] }` event from your backend, or `{ suggestions: [...] }` in a mock script), or from the app: `followUps={(message) => ['Tell me more', 'Summarize']}`. `followUps={false}` hides them.
- **Translations**: `labels` overrides any of the ~60 strings (buttons, placeholders, history date groups, month names, screen-reader labels). `<ChatHistory labels={…}>` takes the same object, and `defaultLabels` shows every key.

## Look and feel

```tsx
<ChatView {...chat} palette="violet" layout="bubbles" />
```

- **`palette`**: `'neutral'` (default monochrome), `'violet'`, `'ocean'`, `'sunset'` or `'forest'`, each tuned for light and dark mode. Works on `ChatHistory` too, and your `theme` overrides still win.
- **Motion**: new messages fade and slide in (history loads in place), follow-up chips and welcome cards stagger in, the send button pops when there's something to send, and tool cards shimmer while working. All of it is skipped when the system's Reduce Motion is on, or with `animations={false}`.
- **Message actions** are a compact icon toolbar under replies (rate, listen, copy, regenerate and your inline actions), drawn the same on every device and tinted to your theme. Prefer text buttons? `actionsStyle="labels"`. Your own actions can use the built-in icons by name (`icon: 'share'`), and `<ChatIcon name="copy" color={…} />` draws one anywhere.
- **Less clutter**: the time, model and buttons show on the newest messages only. Older ones show them on hover, or in the long-press menu on touch screens. `messageDetails="all"` shows them everywhere.
- **Wide screens**: the chat stays in a centered column of 760 px. Change it with `contentWidth={900}`, or `contentWidth={false}` for the whole width.
- **Short chats** start at the top of the screen. `shortChats="bottom"` puts them right above the input.
- **Composer** floats with a soft shadow and glows in your accent color while typing; code blocks get a window-style header with the language and a Copy button.
- Build matching pieces with `useChatTheme()`, `fontStyle(theme)` and `withAlpha(color, 0.1)` for tinted backgrounds.

## Layouts, welcome screen, menus and more

```tsx
<ChatView
  {...chat}
  layout="bubbles" // 'minimal' (default) | 'bubbles' | 'compact'
  welcome={{
    logo: <Image source={logo} style={{ width: 48, height: 48 }} />,
    title: "Hi, I'm Trip Buddy",
    subtitle: 'Ask about flights, hotels or plans',
    cards: [
      { icon: '✈️', title: 'Plan a trip', description: 'Flights and ideas for Goa', prompt: 'Plan a trip to Goa' },
      { icon: '🏨', title: 'Find a hotel', description: 'Near the beach, under ₹5,000' },
    ],
  }}
  messageActions={[
    { key: 'share', icon: 'share', label: 'Share', inline: true, onPress: (m) => Share.share({ message: getMessageText(m) }) },
    { key: 'report', icon: '⚑', label: 'Report', destructive: true, onPress: (m) => report(m.id) },
  ]}
  allowDelete
  showTimestamps
  typingIndicator="text" // 'dots' | 'pulse' | 'text' ("Thinking…")
  streamingCursor // or your own character, e.g. '●'
  network={createNetInfoMonitor(NetInfo)} // offline banner + auto-retry
  direction="rtl" // or 'auto' to follow the app's RTL setting
/>
```

- **Layout presets** set the overall look in one prop. `bubbles` puts both sides in bubbles (the user's in your accent color); `compact` tightens spacing and text. Your own `theme` and `styles` still apply on top.
- **Welcome screen**: logo, greeting, subtitle and tappable starter cards in a two-column grid (or `cardLayout: 'list'`). Plain `suggestions` chips still work too.
- **Long-press menu**: long-pressing a message opens a sheet with Copy, Edit, your `messageActions` and, with `allowDelete`, Delete (`chat.deleteMessage(id)`). Actions with `inline: true` also show as buttons under replies. When the menu is on, message text isn't selectable, since Copy is in the menu. On touch screens, older messages always have this menu, because their buttons move into it (see `messageDetails`).
- **Timestamps**: `showTimestamps` adds the time under each message and date separators ("Today", "Yesterday", "12 Nov"). Customize with `formatTime` and the `today`/`yesterday`/`months` labels, or set `dateSeparators` separately.
- **Offline**: pass a `network` monitor (`createNetInfoMonitor(NetInfo)` from `@react-native-community/netinfo`, or `createWebNetworkMonitor()` on web) to show an offline banner. A reply that failed for lack of network is retried automatically when the connection returns (`autoRetry={false}` to turn that off).
- **Right-to-left**: `direction="rtl"` mirrors the whole chat for Arabic, Urdu and Hebrew, including bubbles, the composer and tables. `'auto'` (the default) follows `I18nManager.isRTL`.

## Reasoning, sources, versions, quote reply and more (0.3)

Every feature below is optional. Turn each one on or off with a single prop, most of them with `true` / `false`.

```tsx
import * as Haptics from 'expo-haptics';
import * as Audio from 'expo-audio';

const MODELS = [
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet', description: 'Fast and smart', badge: 'Fast', icon: '⚡' },
  { id: 'claude-opus-5-5', name: 'Claude Opus', description: 'Thinks through hard problems', badge: 'Reasoning', icon: '🧠' },
];

const chat = useChatSessions({ transport, store, model: MODELS[0].id });

<ChatView
  {...chat}
  reasoning // true (collapsed) | 'expanded' | false
  showSources // default true
  allowReply // swipe a message (or Reply in its menu) to quote it
  models={MODELS} // model picker above the input
  codeBlocks={{ lineNumbers: true, theme: 'auto' }} // 'dark' (default) | 'light' | 'auto'
  haptics={createExpoHaptics(Haptics)}
  sounds={createExpoSounds(Audio)}
/>;
```

| Feature | Turn on / off | Notes |
| --- | --- | --- |
| **Reasoning** | `reasoning={true}` (default, shown collapsed), `"expanded"` or `false` | Shows when the model streams reasoning: "Thinking…" with a live preview, then "Thought for 12s". |
| **Sources** | `showSources` (default `true`), `onSourcePress` | Numbered chips under replies that cite pages (web search, RAG). |
| **Reply versions** | `useChat({ keepReplyVersions })` (default `true`), `replyVersions` | Regenerate (↻) keeps old answers; ‹ 2/3 › switches. Each version keeps its own rating. |
| **Quote reply** | `allowReply` (default `false`) | Swipe right (left in RTL) or long-press → Reply. The quote is sent to the model too. Tap a quote to jump to the original. |
| **Model picker** | `models`, `showModelPicker` (default `true`) | Picked per chat and saved with history. Put `<ModelPicker>` in your own header with `showModelPicker={false}`. |
| **Code blocks** | `codeBlocks={true}` (default), `false` for plain code, or `{{ highlight, lineNumbers, theme, header, renderCodeBlock }}` | JS/TS/JSX, Python, Swift, Kotlin, Java, Go, Rust, SQL, JSON, YAML, CSS, HTML, shell and diffs. `renderCodeBlock` lets you use any highlighter. |
| **Haptics** | `haptics={createExpoHaptics(Haptics)}` | Off unless passed. Tune per event: `createExpoHaptics(Haptics, { replyDone: 'success', send: null })`. |
| **Sounds** | `sounds={createExpoSounds(Audio)}` | Off unless passed. Built-in pop/chime/blip, or your own: `{ sounds: { replyDone: require('./ding.mp3') } }`. Respects the silent switch. |

Both `haptics` and `sounds` are plain functions `(event) => void`, so any library works.

**Getting reasoning and sources from a real model.** Turn them on where the model is called:

```ts
// In the app (prototyping) or on your server: same options.
createProviderTransport({ provider: 'anthropic', apiKey, model: 'claude-opus-5-5', reasoning: true, webSearch: true });
createChatHandler({ provider: 'gemini', apiKey, model, reasoning: true, webSearch: true, models: ['gemini-a', 'gemini-b'] });
// or with environment variables: AI_REASONING=true AI_WEB_SEARCH=true AI_MODELS=model-a,model-b
```

- Claude: adaptive thinking with summarized display; web search with citations.
- Gemini: thought summaries and Google Search grounding.
- OpenAI-compatible APIs that stream `reasoning_content` (DeepSeek, OpenRouter, Groq…) work without setup, and so do Responses API reasoning summaries and URL citations, and AI SDK `reasoning-delta` / `source-url` parts.
- Your own backend can send `{ "type": "reasoning-delta", "text": "…" }` and `{ "type": "source", "source": { "url": "…", "title": "…" } }` events.
- The server only uses a model the app asks for if it is in `models`, so users can't switch to a model you didn't approve.

## Tool approval, chat tools, branches, math and images (0.4)

Every feature here is optional too.

```tsx
<ChatView
  {...chat} // respondToTool, selectBranch… come from useChat / useChatSessions
  editAnyMessage // long-press → Edit on older messages too (default false)
  math // render LaTeX in replies (default false, since $ is common in text)
  linkCitations // [1] [2] become tappable superscripts (default true)
  imageViewer // tap images to view full screen (default true)
/>

<ChatHistory
  sessions={chat.sessions}
  onSelect={chat.openSession}
  onDelete={chat.deleteSession}
  onPin={chat.pinSession}
  onRename={chat.renameSession}
  onExport={async (id) => Share.share({ message: await chat.exportSession(id) })}
  searchMessages={chat.searchSessions} // search inside messages, not just titles
/>
```

| Feature | Turn on / off | Notes |
| --- | --- | --- |
| **Tool approval** | Automatic when your stream sends `tool-approval-request` | The reply pauses on an Approve / Deny card; `chat.respondToTool(id, approved)` continues the same reply. Your backend sees `approval: 'approved' \| 'denied'` on the tool part (and the model gets a one-line note). A new message cancels pending approvals. Customize with `renderToolCall(part, message, respond)`. |
| **Pin / rename / export** | `onPin`, `onRename`, `onExport` on `ChatHistory` | Long-press a chat for the actions sheet. Pinned chats get their own section. `exportChat(messages)` gives Markdown or plain text for any conversation. |
| **Search inside messages** | `searchMessages={chat.searchSessions}` | Matches titles, previews and every message's text. |
| **Edit older messages** | `editAnyMessage` (default `false`); `useChat({ keepEditBranches })` (default `true`) | Editing keeps the original wording and its replies as a branch: ‹ 1/2 › switches. The model only sees the current branch. |
| **Tappable citations** | `linkCitations` (default `true`) | `[1]`, `[2]`… in replies become small ¹ ² links to the matching source. |
| **Math** | `math` (default `false`), or `math={{ render }}` | `$…$`, `$$…$$`, `\(…\)`, `\[…\]` → x², ½, √x, ∑, α… with no dependencies. Plug in a KaTeX WebView or react-native-math-view through `render` for full typesetting. |
| **Generated images** | `imageViewer` (default `true`), `onImagePress` | Images from OpenAI image generation (with progressive previews), Gemini, AI SDK `file` parts, markdown `![](…)` or your own `{ "type": "image", "url" \| "base64" }` events. Tap to view full screen and share. |

**Accessibility:** screen readers hear "You said / Assistant said" before each message and get "Reply ready" when an answer finishes; icons don't clip at large text sizes; shimmer animations stop with Reduce Motion; and the ‹ › switchers work as adjustable controls (swipe up/down).

### Slash commands, offline queue, document preview and voice mode

```tsx
import { defaultCommands, createExpoDocumentViewer } from 'react-native-ai-chat-kit';
import { WebView } from 'react-native-webview';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

<ChatView
  {...chat} // flushQueue comes from useChat / useChatSessions
  commands={[...defaultCommands, { name: 'new', icon: '🆕', description: 'New chat', onRun: () => chat.newSession() }]}
  network={createNetInfoMonitor(NetInfo)} // offlineQueue is on by default when a monitor is passed
  documentViewer={createExpoDocumentViewer({ WebView, Sharing, FileSystem })}
  voice={recognizer}
  speech={createExpoSpeech(Speech)}
  voiceMode // adds a voice-conversation button next to the mic
/>
```

| Feature | Turn on / off | Notes |
| --- | --- | --- |
| **Slash commands** | `commands` | Typing `/` lists them. A command's `prompt` is sent to the model (`{input}` = what was typed after it); `onRun` runs app code instead. The bubble shows `/summarize notes`, not the long prompt. `defaultCommands`: summarize, translate, explain, fix, shorter. |
| **Offline queue** | `offlineQueue` (default `true`, needs `network`) | Messages sent offline show "🕒 Waiting for connection" and go out in order, one reply each, when the device is back online. Saved chats keep their queue. |
| **Document preview** | `documentPreview` (default `true`), `documentViewer`, `onFilePress` | Tap a file chip. Text, Markdown, code, CSV and JSON render in the app with no extra packages. PDFs render inside the app on iOS and web via `createExpoDocumentViewer`; Android offers "Open in…" (your PDF app). |
| **Voice conversation** | `voiceMode` (default `false`, needs `voice` + `speech`) | Listens, sends when you stop talking, reads the answer aloud, then listens again. Tap the orb to send early or interrupt; ✕ ends it. The conversation is saved like any other. |

## Agents, languages, continue and long chats (0.5)

```tsx
<ChatView
  {...chat} // continueReply comes from useChat / useChatSessions
  language="hi" // 'en' | 'hi' | 'ar' | 'es' | 'fr' | 'de' | 'pt' | 'ja' | 'zh', or a code like 'pt-BR'
  labels={{ placeholder: 'कुछ भी पूछें…' }} // still overrides single strings
  pageSize={40}
/>
<ChatHistory {...historyProps} language="hi" />
```

| Feature | Turn on / off | Notes |
| --- | --- | --- |
| **Server-side tools** | `tools` on `createChatHandler` | See *Tools on the server* above. Tool cards and Approve / Deny work with no app changes. |
| **Built-in languages** | `language` | Every label and screen-reader text in Hindi, Arabic, Spanish, French, German, Portuguese, Japanese or Chinese. Arabic switches the layout to right-to-left (unless you set `direction`). Dates follow the language (e.g. `11月12日`). The packs are exported too (`hindiLabels`, `labelsForLanguage('pt-BR')`, …) if you want to extend one. |
| **Continue generating** | `allowContinue` (default `true`) | A **▶ Continue** button appears under a reply that was cut off by the token limit, stopped, or interrupted by an error. The rest is added to the same message. `useChat({ continuePrompt })` changes the hidden instruction; `canContinue(message)` tells you when it applies. Works with every provider (the server and the parsers report why a reply ended as a `finish` event). |
| **Fast long chats** | `pageSize` (default `40`, `false` to turn off) | Long conversations show the newest messages; older pages load as you scroll up (or tap *Show earlier messages*). The window is anchored, so new replies don't push away what you're reading. Tapping a quote of an older message loads it. |

## Your own tool cards

Show a tool's result as a real component instead of the built-in "✓ Done" card. Map tool names to components:

```tsx
import type { ToolRendererProps } from 'react-native-ai-chat-kit';

function WeatherCard({ args, result, state, defaultCard, send }: ToolRendererProps<{ city: string }, Weather>) {
  if (state !== 'done' || !result) return defaultCard; // the built-in card while it runs
  return (
    <Pressable onPress={() => send(`Plan a beach day in ${args.city}`)}>
      <Text>{result.temp}° · {result.condition}</Text>
    </Pressable>
  );
}

<ChatView {...chat} toolRenderers={{ get_weather: (props) => <WeatherCard {...props} /> }} />;
```

Each renderer gets `args`, `result`, `state`, `error`, the `message`, `respond(approved)` for tools waiting for approval (build your own Approve / Deny), `send(text)` to send a message as the user (e.g. when they tap an option), and `defaultCard`. Return `undefined` to use the built-in card. It works with any transport: the server, your own backend, or the mock (try "What's the weather in Goa?").

## Quick replies, read-aloud while streaming, feedback

```tsx
import { createFeedbackSender } from 'react-native-ai-chat-kit';

<ChatView
  {...chat}
  // Quick replies show automatically when the reply has them (quickReplies={false} to hide).
  speech={createExpoSpeech(Speech)}
  autoSpeak // read every new reply aloud as it streams
  onFeedback={createFeedbackSender({ url: 'https://your-app.com/api/chat' })}
  feedbackReasons // after 👎, ask why: Not accurate, Not helpful, Too long…
/>
```

| Feature | Turn on / off | Notes |
| --- | --- | --- |
| **Quick replies** | `quickReplies` (default `true`) | Buttons under the latest reply; tapping one sends it. Afterwards only the chosen answer stays, marked ✓. Try "Find me a hotel" in the demo. |
| **Read aloud as it streams** | `autoSpeak` (default `false`) | Speaking starts at the first finished sentence instead of after the whole reply; code blocks are skipped. Voice mode now works the same way, so answers start much sooner. The 🔊 button stops it. With `createExpoSpeech`, sentences follow each other without gaps. |
| **Feedback reasons** | `feedbackReasons` (`true`, your own list, or `false`) | After 👎 a sheet asks why. The reason is passed to `onFeedback(message, rating, reason)` and saved as `message.ratingReason`. Closing the sheet sends the 👎 without a reason. Translated in all 9 languages. |
| **Feedback to your server** | `createFeedbackSender({ url, headers })` | An `onFeedback` that posts `{ feedback: { messageId, rating, reason, text, model } }`. The server handler's `onFeedback` receives it. |

## Phone tools

Let the AI use the phone your app runs on. "What's near me?" reads the location, "Add dinner on Friday at 8" creates a calendar event, and your own functions work the same way.

```tsx
import * as Location from 'expo-location';
import * as Calendar from 'expo-calendar';
import * as Contacts from 'expo-contacts';
import { createExpoDeviceTools, defineAppTool, useChat } from 'react-native-ai-chat-kit';

const tools = {
  // Ready-made. Pass only the modules you want.
  ...createExpoDeviceTools({ Location, Calendar, Contacts }),

  // Your own: anything your app can do.
  open_order: defineAppTool<{ id: string }>({
    description: "Open one of the user's orders in the app",
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    label: 'Opening your order',
    execute: ({ id }) => {
      router.push(`/orders/${id}`);
      return 'Opened.';
    },
  }),
};

const chat = useChat({ transport, tools });
```

With the ready-made server, also allow them there (they are off by default):

```ts
createChatHandler({
  // …
  appTools: true, // or a list: ['get_location', 'open_order']
});
```

| Ready-made tool | Needs | Asks first |
| --- | --- | --- |
| `get_location` | `expo-location` | yes |
| `list_calendar_events`, `create_calendar_event` | `expo-calendar` | yes |
| `get_current_time` | `expo-calendar` (so "tomorrow at 5" means the right day) | no |
| `search_contacts` | `expo-contacts` | yes |

- **Asking first.** `needsApproval: true` (or a function of the arguments) shows Approve / Deny with your `approvalMessage`. The ready-made tools ask in the chat, then the phone shows its own permission prompt. Your own tools run without asking unless you set it.
- **Permissions.** Each Expo module needs its permission text in `app.json` (`expo-location`, `expo-calendar` and `expo-contacts` have config plugins), then a new build.
- **Privacy.** A tool's result goes to your server and to the AI provider, because the model has to read it. Say so in your privacy policy, and return only what the model needs.
- **Security.** The app describes these tools and reports their results, so treat both as user input: never let an app tool's result decide something like a refund. Use [server tools](#tools-on-the-server-ai-agents) for that. If an app tool and a server tool share a name, the server's wins.
- If a tool throws, the model is told why and can answer accordingly. Stop cancels it (`signal`).
- It also works without a server, through `createProviderTransport`. Your own backend gets the tool list as `tools` in the request; start a call with `data: {"type":"app-tool-call","id":"1","name":"get_location","args":{}}` and the app sends the conversation back with the result.

## Charts in replies

Turn charts on where the model is called, and it can answer with a bar, line or pie chart when that is easier to read than text:

```ts
createChatHandler({ /* … */ charts: true }); // or AI_CHARTS=true, or createProviderTransport({ …, charts: true })
```

The app draws them with plain React Native views, so there is nothing else to install. Tap or drag on a bar or line chart to read exact values, or switch to a table with the button in the corner. Charts follow the light or dark theme and right-to-left layouts, and screen readers get the numbers.

The model writes a small code block, which any backend can send too:

````md
```chart
{"type":"line","title":"Visitors","labels":["Jan","Feb","Mar"],"series":[{"name":"Goa","values":[92000,84000,71000]}]}
```
````

`type` is `bar`, `line` or `pie`; `unit` (like `"$"` or `"%"`) is optional. A block that isn't a valid chart shows as code. On `ChatView`, `charts={{ colors }}` recolors them, `charts={{ render }}` uses your own chart library, and `charts={false}` turns them off.

## Background recovery

Phones cut an app's connections soon after the user switches away. If that happens during a reply, the chat notices when the user comes back and finishes the answer in the same message. It's on by default.

```tsx
useChat({ transport, backgroundRecovery: false }); // turn it off
useChat({ transport, backgroundRecovery: { stallAfterMs: 12000 } }); // wait longer before treating a silent connection as dead (default 8000)
```

- If nothing had arrived yet, the same question is sent again. If part of the answer is there, the model is asked to continue from that point, so it costs one more request and the wording can differ slightly from what it would have been.
- A reply that was using a server tool when the connection dropped is not retried, so nothing is booked or paid for twice. The user sees the error and decides.
- After three attempts without progress it shows the normal error with Retry. If the connection drops while the app is open, the user sees the error with Retry and Continue right away.
- **Your own backend:** phones sometimes report a dropped connection as a normal end. OpenAI, Anthropic, Gemini and AI SDK streams say when they're done, so a cut is noticed. If you send this kit's own events, start with `data: {"type":"start"}` and finish with `data: {"type":"end"}` (the ready-made server does).

For replies that finish even while the app stays closed, see *Reply notifications*.

## Floating chat button

Add a chat to an app you already have. Put this once at the root, next to your navigation:

```tsx
import { ChatLauncher, useChat } from 'react-native-ai-chat-kit';

const chat = useChat({ transport });

<ChatLauncher {...chat} title="Support" subtitle="Replies right away" topInset={insets.top} bottomInset={insets.bottom} />;
```

Tapping the button opens the chat as a sheet (a card in the corner on tablets and web). Swipe the heading down, tap ✕ or press Back to close it. A reply that finishes while it's closed shows as a number on the button, and text the user was typing is kept.

It takes every `ChatView` prop, plus:

| Prop | Description |
| --- | --- |
| `title`, `subtitle` | Heading of the sheet |
| `position` | `'right'` (default) or `'left'` |
| `offset` | `{ bottom, side }`: distance from the edges, e.g. to sit above a tab bar |
| `icon`, `buttonStyle` | Your own icon or button style |
| `renderButton` | Your own button; gets `{ open, unread, onPress }` |
| `open`, `onOpenChange` | Open and close it from your code |
| `topInset` | Safe area at the top |

For a badge on your own button or tab, use `useUnreadReplies(chat.messages, isOpen)`.

If the button floats over another `ChatView`, above its input, give that one `floatingButtonSpace={LAUNCHER_SPACE}` so its last lines and suggestions stay clear of the button.

## Chat history (previous conversations)

Swap `useChat` for `useChatSessions` and every conversation is saved automatically. Users can reopen any past chat and keep talking: new replies get that chat's full history as context.

```tsx
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ChatHistory, ChatView, createKeyValueStore, useChatSessions } from 'react-native-ai-chat-kit';

const store = createKeyValueStore(AsyncStorage); // or MMKV, SQLite, your server…

function Assistant() {
  const chat = useChatSessions({ transport, store, restoreLastSession: true });
  const [showHistory, setShowHistory] = useState(false);

  return showHistory ? (
    <ChatHistory
      sessions={chat.sessions}
      activeSessionId={chat.activeSessionId}
      onSelect={(id) => { chat.openSession(id); setShowHistory(false); }}
      onDelete={chat.deleteSession}
      onNewChat={() => { chat.newSession(); setShowHistory(false); }}
    />
  ) : (
    <ChatView {...chat} header={<Button title="History" onPress={() => setShowHistory(true)} />} />
  );
}
```

- **`useChatSessions`** returns everything `useChat` does, plus `sessions`, `activeSessionId`, `newSession()`, `openSession(id)`, `deleteSession(id)`, `renameSession(id, title)`, `clearSessions()` and `deleteSessionsOlderThan(days)`.
- **Clean up old chats**: delete one by long-pressing it, wipe everything with `clearSessions()` (pass it as `onClearAll` to show a "Clear all chats" button with confirmation), or set `maxAgeDays: 30` to auto-delete stale chats on startup.
- Titles come from the first message, and previews from the last one.
- **AI titles** (optional): set `titles: true` on the server handler (or `titles: { model: 'claude-haiku-5-5' }` for a cheaper model, or `AI_TITLES`), then pass a generator. Each new chat is named once, after its first reply; names the user gave are never replaced. If it fails, the first-message title stays and `onError` is called.

  ```tsx
  const generateTitle = createTitleGenerator({ url: CHAT_URL }); // takes `headers` too, or write your own: async (messages) => 'Title'
  const chat = useChatSessions({ transport, store, generateTitle });
  ```

  With `rateLimit`, titles have their own count, so they never use up a reply. `onUsage` marks them with `purpose: 'title'`.
- Saving happens on every reply, and is throttled while tokens stream, so nothing is lost if the app is killed mid-answer.
- Switching chats mid-reply stops the reply and saves what arrived so far.
- **`<ChatHistory />`** groups chats ChatGPT-style (Today, Yesterday, Previous 7 days…), with search and long-press to delete.
- **Sidebar on wide screens**: `<ChatSidebar>` puts the history beside the chat on tablets and computers, and slides it over the chat on phones:

  ```tsx
  <ChatSidebar
    sidebar={({ dismiss }) => (
      <ChatHistory
        sessions={chat.sessions}
        activeSessionId={chat.activeSessionId}
        onSelect={(id) => { chat.openSession(id); dismiss(); }} // closes it on phones only
      />
    )}
  >
    {({ toggle }) => <ChatView {...chat} header={<Button title="History" onPress={toggle} />} />}
  </ChatSidebar>
  ```

  Set `width` (300), `breakpoint` (820) and `rtl`. Both functions also get `open` and `wide`; on phones the history covers the screen, so add a close button when `wide` is false.
- Bring your own storage by implementing `ChatStore` (`list`, `load`, `save`, `remove`). To sync chats across devices, use the ready-made store below.

### Sync across devices

Chats follow the user to every phone, tablet and browser they sign in on. You need a server with a database, and a way to know who the user is.

**On the server**, next to the chat route:

```ts
// app/api/chats/route.ts
import { createPostgresSyncStorage, createSyncHandler } from 'react-native-ai-chat-kit/server';

const handler = createSyncHandler({
  userId: async (request) => (await getSession(request))?.user.id, // your auth; nothing → 401
  storage: createPostgresSyncStorage({ query: (text, values) => pool.query(text, values) }),
});
export const POST = handler;
export const OPTIONS = handler;
```

Create the table once, in a migration, with the SQL from `syncTableSql()`. For another database, implement `SyncStorage` (`list`, `get`, and a `put` that only writes if the stored version is the expected one). `createMemorySyncStorage()` is there for trying it out.

**In the app**, swap the store:

```tsx
const store = createRemoteStore({
  url: 'https://your-app.com/api/chats',
  headers: async () => ({ Authorization: `Bearer ${await getToken()}` }),
  storage: AsyncStorage, // the copy on the device
  account: user.id, // keeps accounts on one phone apart
});
const chat = useChatSessions({ transport, store });
```

Create the store once per signed-in user (`useMemo`), and give the component a `key={user.id}` so it starts fresh when the account changes.

- **Local first**: chats open instantly and work offline. Changes are sent a moment later, or when the connection is back. Changes from other devices arrive on start and when the app returns to the front; call `store.sync()` for more, e.g. on pull-to-refresh or a push notification.
- **Nothing gets lost**: if a chat was continued on two devices at once, both sets of messages are kept, in the order they were written. Deleting a chat deletes it everywhere, unless another device wrote in it in the meantime.
- **Photos and PDFs** stay on the device they were added on; other devices get the messages around them, but can't show or discuss the file.
- **Signing out** doesn't erase the copy on the device. Call `AsyncStorage.clear()`, or remove the keys starting with `ai-chat-kit-sync:`, if it should.

## API

### `useChat(options)`

| Option | Type | |
| --- | --- | --- |
| `transport` | `ChatTransport` | **Required.** Where responses come from. |
| `initialMessages` | `ChatMessage[]` | Restore a saved conversation. |
| `onFinish` | `(message) => void` | Assistant finished (or was stopped). Save history here. |
| `onError` | `(error) => void` | Stream failed. |
| `model` | `string` | Starting model for the model picker. Sent to the transport as `model`. |
| `keepReplyVersions` | `boolean` | Keep earlier answers when regenerating (default `true`). |
| `keepEditBranches` | `boolean` | Keep the original when a message is edited, as a branch (default `true`). |
| `continuePrompt` | `string` | The hidden instruction sent when the user taps Continue. |
| `tools` | `AppTools` | Tools the model can use that run in the app |
| `backgroundRecovery` | `boolean \| { stallAfterMs }` | Finish replies cut off while the app was in the background (default `true`) |
| `chatId` | `string \| () => string` | Which chat this is, for notifications (`useChatSessions` sets it) |

Returns `{ messages, status, isStreaming, error, send, stop, retry, regenerate, continueReply, selectVersion, selectBranch, respondToTool, flushQueue, clear, setMessages, rateMessage, editMessage, deleteMessage, quota, model, setModel }`.

`send(text, { attachments, replyTo, command, queue })` also takes attachments from the pickers (see *Images, documents and voice*) and a message to quote.

### `<ChatView />`

Spread `useChat()` into it, plus:

| Prop | Description |
| --- | --- |
| `colorScheme` | `'light' \| 'dark' \| 'auto'` (default `auto`) |
| `theme` | Partial overrides, e.g. `{ colors: { accent: '#7C3AED' }, radius: 12 }` |
| `suggestions` | Starter prompts shown when the chat is empty |
| `placeholder`, `header`, `emptyState` | Customize the chrome |
| `onCopyCode`, `onCopyMessage` | Enable Copy buttons, e.g. `Clipboard.setStringAsync` from `expo-clipboard` |
| `onLinkPress` | Defaults to `Linking.openURL` |
| `onFeedback` | Show 👍/👎 under replies and get `(message, rating)` |
| `followUps` | Create follow-up chips in the app, or `false` to hide them |
| `allowEdit` | Show Edit on the latest user message (default `true` when `editMessage` is spread in) |
| `palette` | `'neutral'`, `'violet'`, `'ocean'`, `'sunset'` or `'forest'` |
| `actionsStyle`, `animations` | Icon toolbar or text buttons; turn motion off |
| `messageDetails` | Times and buttons on the `'latest'` messages (default) or `'all'` |
| `contentWidth`, `shortChats` | Width of the centered column (760); start short chats at the `'top'` (default) or `'bottom'` |
| `floatingButtonSpace` | Keep the bottom clear for a floating button |
| `language`, `labels`, `direction` | Built-in language pack; translate any UI text; `'rtl'` for right-to-left languages |
| `layout` | `'minimal'`, `'bubbles'` or `'compact'` |
| `welcome` | Logo, greeting and starter cards for the empty chat |
| `messageActions`, `allowDelete` | Long-press menu items (and inline buttons); delete messages |
| `showTimestamps`, `dateSeparators`, `formatTime` | Message times and day separators |
| `typingIndicator`, `streamingCursor` | Look of the waiting indicator and the streaming cursor |
| `network`, `autoRetry` | Offline banner and retry on reconnect |
| `attachments`, `voice`, `speech` | Photos/files, speech-to-text and read-aloud |
| `reasoning`, `showSources`, `onSourcePress` | Reasoning block and source chips |
| `replyVersions`, `allowReply` | ‹ 2/3 › version switcher; swipe-to-reply quotes |
| `models`, `showModelPicker`, `onModelChange` | Model picker above the input |
| `codeBlocks` | Code highlighting, line numbers, light/dark theme, custom renderer |
| `haptics`, `sounds` | Feedback on chat events (`createExpoHaptics`, `createExpoSounds`) |
| `respondToTool`, `onToolDecision` | Approve / Deny cards for tools that need the user's OK |
| `editAnyMessage`, `selectBranch` | Edit older messages; ‹ 1/2 › between edited versions |
| `linkCitations`, `math`, `imageViewer`, `onImagePress` | Tappable citations, LaTeX math, image viewer |
| `commands` | Slash commands (`defaultCommands` or your own) |
| `offlineQueue`, `flushQueue` | Queue messages while offline (with `network`) |
| `documentPreview`, `documentViewer`, `onFilePress` | Tap files to preview them |
| `voiceMode` | Hands-free voice conversation (with `voice` + `speech`) |
| `realtimeVoice`, `setMessages` | Realtime voice conversation (`createRealtimeVoice`), added to the chat |
| `allowContinue`, `continueReply` | Continue a reply that was cut off |
| `pageSize` | Messages rendered at first in long chats; older ones load on scroll |
| `toolRenderers` | Your own component per tool, e.g. `{ get_weather: WeatherCard }` |
| `quickReplies` | Show answer buttons the AI offers (default `true`) |
| `forms`, `onFormSubmit` | Show forms the AI adds to a reply (default `true`); get the answers by field name |
| `quota`, `showQuota`, `onUpgrade` | Messages left in the user's plan; open your paywall from the upgrade card |
| `autoSpeak` | Read new replies aloud as they stream (with `speech`) |
| `feedbackReasons` | Ask why after 👎 (`true` or your own reasons) |
| `charts` | Draw charts in replies (default `true`); `{ colors }` or `{ render }` to customize |
| `renderMessage` | Render messages yourself |
| `bottomInset`, `keyboardVerticalOffset` | Safe-area and header offsets |

### Transports

```ts
createStreamTransport({ url, headers?, body?, format?: 'sse' | 'text', parser?, background? })
createMockTransport({ reply?, tokenDelayMs?, initialDelayMs?, reasoning? })
```

A transport is just an async generator, so you can write your own (WebSocket, Firebase, on-device model…):

```ts
const myTransport: ChatTransport = async function* ({ messages, signal }) {
  yield { type: 'tool-call-start', id: '1', name: 'search_docs', label: 'Searching docs…' };
  yield { type: 'tool-call-end', id: '1' };
  yield { type: 'text-delta', text: 'Found it!' };
};
```

### Building blocks

Use the pieces on their own: `StreamingMarkdown`, `MessageBubble`, `Composer`, `ToolCallCard`, `TypingIndicator`, `ReasoningBlock`, `SourceList`, `ModelPicker`, `ImageViewer`, `Chart`, `FormCard`, `UpgradeCard`, `MemoryList`, `RealtimeVoiceMode`, `ChatSidebar`, `ChatIcon` and `ChatLauncher`, plus `parseBlocks`, `parseInline`, `highlight`, `texToUnicode` and `exportChat`.

```tsx
<StreamingMarkdown streaming={isStreaming}>{text}</StreamingMarkdown>
```

## Run the example

```sh
cd example
npm install
npx expo start        # press i / a / w for iOS, Android, web
```

Set `EXPO_PUBLIC_CHAT_URL=https://your-api.com/chat` to use a real backend instead of the mock.

## Development

```sh
npm install
npm test          # unit tests (markdown parser, SSE decoding, provider parsers, transports)
npm run typecheck
npm run build     # emits lib/
```

**Live check against the real APIs.** Runs replies, tools, approvals, charts, both kinds of memory, document answers, background replies, titles, backup models and forms against each provider you have a key for (about 25 small requests each; on a free plan it waits when it is over the limit per minute):

```sh
ANTHROPIC_API_KEY=... OPENAI_API_KEY=... GEMINI_API_KEY=... npm run live-check
```

Set `ANTHROPIC_MODEL`, `OPENAI_MODEL` or `GEMINI_MODEL` to check other models.

## Author

Made and maintained by [Yogesh Bansal](https://yogeshbuilds.vercel.app), a full-stack and React Native developer.

## License

MIT
