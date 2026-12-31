# Changelog

## 0.7.0

Upgrading needs no code changes, and every new feature is off until you use it. The chat does look different right away:

- **Matching icons**: buttons and menus use one set of drawn icons instead of a mix of emoji and symbols. No new packages. Use them in `messageActions` by name (`icon: 'share'`) or with `<ChatIcon />`.
- **Centered column**: on wide screens the chat is at most 760 px wide. `contentWidth={false}` restores the full width.
- **Short chats start at the top**. `shortChats="bottom"` restores the old place.
- **Less clutter**: times and buttons show on the newest messages; older ones show them on hover, or in the long-press menu on touch screens. `messageDetails="all"` restores them.

New in this version:

- **History sidebar**: `<ChatSidebar>` shows `ChatHistory` beside the chat on wide screens and slides it over on phones.
- **Cleaner previews**: the chat history shows formulas as text ("ax² + bx") and links by their name, and keeps hyphens.
- **Room for a floating button**: `floatingButtonSpace={LAUNCHER_SPACE}` keeps the end of a chat clear of a `ChatLauncher` over it.
- **Fix**: screen readers got an empty name for Listen and New chat in Hindi, Arabic, Chinese and Japanese.

- **Backup models**: `fallbacks: [{ model }, { provider, apiKey, model }]` on the server (or `AI_FALLBACKS`) tries the next model when the main one can't be reached, is overloaded or is rate limited (HTTP 408, 429 and 5xx). It happens before the reply starts, works with tools and approvals across OpenAI, Claude and Gemini, and `onUsage` reports the model that answered.
- **AI chat titles**: `useChatSessions({ generateTitle: createTitleGenerator({ url }) })` names each new chat after its first reply ("Weekend in Goa") instead of using the start of the first message. Turn it on at the server with `titles: true`, `titles: { model }` for a cheaper model, or `AI_TITLES`. Names the user gave are never replaced. `onUsage` marks these tokens with `purpose: 'title'`.
- **Long-chat memory**: `memory: true` on the server (or `AI_MEMORY`) summarizes older messages once a chat passes 40, so the model keeps the context instead of losing everything before the last 100. The summary is written while the reply streams, saved on the message (`message.memory`), and sent instead of the messages it covers. Editing or deleting a covered message discards it. Tune with `{ model, after, keep }`. New `memory` stream event.
- **One-command setup**: `npx react-native-ai-chat-kit init` adds a chat screen, a server (Expo Router API route or a small Node server) and an `.env.example` to your app. It never overwrites your files unless you pass `--force`.
- **Chat sync across devices**: `createRemoteStore({ url, headers, storage, account })` for `useChatSessions`, with `createSyncHandler({ userId, storage })` on the server. Local first, so it is instant and works offline. Messages written on two devices at once are merged, not overwritten. Ready-made Postgres storage (`createPostgresSyncStorage`, `syncTableSql`), or bring your own. `ChatStore` gains optional `sync`, `subscribe` and `opened`.
- **Paid plans**: `rateLimit: { plan, plans: { free: { max: 20, models }, pro: { max: Infinity } } }` gives each plan its own message limit and models. `useChat` returns `quota`; `ChatView` says when few messages are left (`showQuota`) and shows an upgrade card that calls `onUpgrade`. An unknown plan is refused, not let through. New `quota` stream event, and `sendQuota` for limits without plans.
- **Forms in replies**: `forms: true` on the server (or `AI_FORMS`) lets the model ask for several details with a form: text, numbers, dates (with a built-in calendar), times, choices and yes/no. No native modules. The answers are sent as the user's next message; `onFormSubmit` gets them by field name. New `form` stream event and `FormCard`. Demo: "Book a table". `forms={false}` hides them.
- **Memory across chats**: `userMemory: { userId, store }` on the server lets the assistant remember facts about the user in every chat ("Is vegetarian"). A line under the reply says what was remembered, and `<MemoryList client={createMemoryClient({ url })} />` is a screen to view and delete it. Postgres store included.
- **Chat with your documents**: `documents: { search: index.search }` answers from your own help pages and PDFs, with numbered sources. `createDocumentIndex` splits and searches them, by meaning with `createEmbedder` (OpenAI or Gemini) or by words without it. Postgres (pgvector) store included, or plug in a search you already have.
- **Reply notifications**: with `background` on the server and in `createStreamTransport`, replies finish at the server when the app is closed or loses its connection, and the app picks them up where it left off. `createExpoPush()` sends a push notification if the user isn't there; `createExpoNotifications` handles permission, the token and taps. New `reply` chunk and `message.reply`.
- **Realtime voice**: `<ChatView realtimeVoice={createRealtimeVoice({ url, webrtc })} />` is a natural spoken conversation the user can interrupt, over WebRTC with OpenAI's realtime models. The server's `realtime: { apiKey }` hands out short-lived keys. Uses your app tools, and what was said is added to the chat. On iOS and Android it needs `react-native-webrtc` and a development build.
- **Live check**: `npm run live-check` also covers memory, document answers, background replies, titles, backup models and forms.
- **Fix**: on the web, the message box was two rows high with its text off-center, and didn't grow while typing. It now starts at one row and grows with the text.
- **Fix**: menus, the model picker, the rename dialog and Delete in the chat history were inside another button, which hides them from screen readers on iOS and logs an error on the web.
- **Fix**: an error thrown by your `authorize` now gets an HTTP 500 answer, and a phone that disconnects while still sending no longer causes an unhandled error in `toNodeHandler`. Both could stop a plain Node server.
- All new texts are translated in all 9 languages. If you pass a complete `ChatLabels` object of your own, TypeScript will ask for the new ones.
- `setMessages` also takes a function that gets the latest messages.

## 0.6.1

- **Fix**: on the web in dark mode, replies could be light text on a white background, almost unreadable. It happened when the page was pre-rendered, which new Expo projects do (`web.output: "server"`). The chat now starts light to match the pre-rendered page, then switches to dark. iOS and Android were not affected. To skip the switch, set `colorScheme` to `"light"` or `"dark"` yourself.

## 0.6.0

Upgrading needs no code changes, and almost every new feature is off until you use it. Two things work differently right away: replies cut off while the app was in the background now finish on their own (`backgroundRecovery: false` turns that off), and Claude prompt caching is on. If you use the ready-made server, update it together with the app to get all of it.

- **Your own tool cards**: `toolRenderers={{ get_weather: WeatherCard }}` renders a tool call with your component. Renderers get `args`, `result`, `state`, `error`, `message`, `respond` (Approve / Deny), `send` (send a message as the user) and the built-in `defaultCard`; return `undefined` to fall back. The demo transport has a weather tool with rich data to try it.
- **MCP tools on the server**: `mcpServers: [{ url, headers, prefix, tools, needsApproval }]` connects to remote MCP servers over Streamable HTTP (JSON or SSE replies, sessions, paging) and offers their tools like your own. Tools not marked read-only ask the user first. Tool lists are cached; unreachable servers are skipped.
- **Usage**: `onUsage` reports input, output, cached and reasoning tokens per reply, summed over tool steps, for OpenAI (now asks for `stream_options.include_usage`), Anthropic and Gemini. `sendUsage` also puts it on `message.usage` (new `usage` stream event).
- **Rate limits**: `rateLimit: { max, windowMs, key, store, message }` answers HTTP 429 with a friendly message and `Retry-After`. In-memory by default; bring a shared store for serverless.
- **Quick replies**: a new `quick-replies` stream event shows answers as buttons under the latest reply; tapping one sends it, and afterwards only the chosen answer stays (✓). The server's `quickReplies: true` adds a built-in tool so any model can offer them. Demo: "Find me a hotel". `quickReplies={false}` hides them.
- **Read aloud as it streams**: `autoSpeak` reads each new reply aloud starting at the first sentence (code blocks skipped), and voice mode now speaks while the answer is still being written. New `createStreamingSpeaker`; `TextToSpeech` gains an optional `enqueue` (implemented by `createExpoSpeech`) for gapless sentences.
- **Prompt caching**: the server (and `createProviderTransport`) ask Claude to cache the conversation, so follow-ups re-read it at a fraction of the price. On by default; `promptCaching: false` or `AI_PROMPT_CACHING=false` turns it off. `onUsage` adds `cacheWriteTokens`.
- **Feedback to your server**: `feedbackReasons` asks why after 👎 (built-in reasons in all 9 languages, or your own); `onFeedback` gets the reason and `rateMessage` saves it as `message.ratingReason`. `createFeedbackSender({ url })` posts ratings to the server handler's new `onFeedback`.
- **Phone tools**: `useChat({ tools })` lets the model use functions that run in your app (`defineAppTool`), with Approve / Deny where you want it. `createExpoDeviceTools({ Location, Calendar, Contacts })` has location, calendar and contacts ready. Turn them on at the server with `appTools` (or `AI_APP_TOOLS`); they also work without a server through `createProviderTransport`, and custom backends can use the new `app-tool-call` event.
- **Charts in replies**: the model can answer with bar, line and pie charts, drawn with plain views (no dependencies). Tap to read values, switch to a table, light / dark / right-to-left, described to screen readers. `charts: true` on the server (or `AI_CHARTS`) teaches the model; `charts` on `ChatView` customizes colors or the renderer. Copy and export turn charts into tables.
- **Background recovery**: a reply cut off because the user switched apps is finished in the same message when they return. On by default; `backgroundRecovery: false` turns it off. A reply that was running a server tool is never repeated.
- **Floating chat button**: `<ChatLauncher {...chat} title="Support" />` opens the chat over any screen, with an unread badge; a sheet on phones, a corner card on wide screens. `useUnreadReplies` gives you the count for your own button. `Composer` gains `defaultText` and `onTextChange`.
- **`toModel`** on server tools: send the model a summary while the app's card gets the full result.
- **Friendlier errors**: when a server answers with `{ "error": "…" }`, the app shows that message instead of the raw response.
- **Fix**: a connection that dropped without an error (iOS can report it as a normal end) left half an answer looking finished. It now counts as a dropped connection: recovered after a trip to the background, otherwise shown with Retry and Continue. The server marks the `start` and `end` of every reply for this.
- **Fix**: a tool card in a saved chat no longer spins forever after the app was closed mid-reply.
- **Live check**: `npm run live-check` runs a plain reply, a tool call, an approval round trip, a phone tool, a chart and usage reporting against the real OpenAI, Claude and Gemini APIs with your keys.
- **Tests**: 290 in total, including phone tools, charts, background recovery, the chat button, a fake MCP server, usage across tool steps, rate limits, custom tool cards, quick replies, streaming speech, prompt caching and feedback.

## 0.5.0

Every new feature is optional, with its own switch.

- **Server-side tools (AI agents)**: `createChatHandler({ tools })` with `defineTool()` runs the full tool loop on the server with OpenAI, Claude and Gemini: the model calls a tool, the server runs it and feeds the result back, up to `maxSteps` (default 8; the last step must answer in text). Tool cards show labels, arguments and results in the app with no app changes. Tools with `needsApproval` (a boolean, or a function of the arguments) pause the reply on Approve / Deny; the pause is a signed resume token, so clients can't invent or alter tool calls. Claude thinking blocks and Gemini thought signatures are preserved across steps. `execute` gets `{ toolCallId, request, signal }`.
- **Built-in languages**: `language="hi"` (also on `ChatHistory`) switches every label to Hindi, Arabic, Spanish, French, German, Portuguese, Japanese or Chinese; Arabic also mirrors the layout. New `formatDay` / `formatMonth` labels put dates in each language's order. Exported: `chatLabelPacks`, `labelsForLanguage()`, `isRTLLanguage()` and each pack.
- **Continue generating**: a ▶ Continue button under replies cut off by the token limit, Stop, or an error; the rest streams into the same message (`continueReply()`, `canContinue()`, `allowContinue`, `continuePrompt`).
- **Finish reasons**: a new `finish` stream event, parsed from OpenAI (Chat Completions and Responses), Anthropic and Gemini, saved as `message.finishReason`.
- **Fast long chats**: `pageSize` (default 40) renders the newest messages and loads older pages as you scroll up, anchored so new replies don't shift what you're reading; list rendering is tuned for long chats.
- **Tool history**: tool calls and their results are sent back with the conversation (`toolCalls` on `SimpleMessage`, and a short result note for custom backends).
- **Tests**: 178 in total, including the server tool loop for all three providers, approvals, tampered tokens, continue, paging and the language packs.

## 0.4.0

Every new feature is optional, with its own switch.

- **Tool approval**: a new `tool-approval-request` stream event pauses the reply on an Approve / Deny card. `respondToTool(id, approved)` records the choice on the tool part and continues the same reply; sending a new message cancels pending approvals. `renderToolCall` gets a `respond` function for custom cards.
- **Chat tools**: pin, rename and export chats from a long-press sheet in `ChatHistory` (`onPin`, `onRename`, `onExport`); a "Pinned" section; search inside messages (`searchMessages`). New `pinSession`, `exportSession`, `searchSessions` in `useChatSessions` and `exportChat()` for Markdown / plain text.
- **Edit older messages**: `editAnyMessage` adds Edit to the long-press menu of any user message. Edits keep the original and its replies as a branch (‹ 1/2 ›, `selectBranch`); `keepEditBranches: false` restores replace-only editing.
- **Tappable citations**: `[1]`, `[2]`… in replies become superscript links to their sources (`linkCitations`).
- **Math**: `math` renders LaTeX (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) as readable Unicode with no dependencies, or through your own renderer (`math={{ render }}`).
- **Generated images**: a new `image` stream event (with progressive previews), parsed from OpenAI image generation, Gemini and AI SDK file parts; markdown images render too. Tap any image for a full-screen viewer with Share (`imageViewer`, `onImagePress`).
- **Accessibility**: messages announce who is speaking; "Reply ready" / failure announcements; icons capped for very large text; shimmer animations respect Reduce Motion; version and branch switchers are adjustable controls.
- **Slash commands**: `commands` suggests `/…` commands as you type. Prompt commands send an expanded prompt while the bubble shows what was typed; `onRun` commands run app code. `defaultCommands` included (summarize, translate, explain, fix, shorter).
- **Offline queue**: with a `network` monitor, messages sent offline are kept as "Waiting for connection" and sent in order when the connection returns (`offlineQueue`, `flushQueue`, `send(text, { queue: true })`).
- **Document preview**: tap a file in a message to preview it. Text, Markdown, code, CSV and JSON render in the app; PDFs through `createExpoDocumentViewer` (in-app on iOS and web, "Open in…" on Android).
- **Voice conversation mode**: `voiceMode` adds a button that opens a hands-free conversation: listen, send, read the answer aloud, listen again.
- **Fix**: text and PDF attachments failed to load on iOS and Android ("Could not read …"), because the document picker only returns base64 on web; files are now read from their local URI.
- **Fix (Android)**: the image and document viewers' close buttons no longer sit under the status bar.
- **Fix (iOS)**: actions in the long-press menu that open a share sheet or another dialog now wait until the menu has closed, so they no longer silently fail.
- **Tests**: component tests with a React Native stand-in (renders the real components), plus tests for approvals, branches, export, math, images, commands, the offline queue, document preview and voice mode (153 in total).
- **Docs**: a demo GIF in the README.

## 0.3.0

Every new feature is optional, with its own prop to turn it on or off.

- **Reasoning**: replies from reasoning models show a collapsible "Thinking…" block with a live preview, then "Thought for 12s". `reasoning={true | false}` or `"expanded"`.
- **Sources**: numbered source chips under answers that cite pages (web search, RAG). `showSources`, `onSourcePress`.
- **Reply versions**: Regenerate keeps the earlier answer; switch with ‹ 2/3 ›. Each version keeps its own rating. `useChat({ keepReplyVersions })`, `regenerate()`, `selectVersion()`.
- **Quote reply**: swipe a message (or long-press → Reply) to quote it; the quote is shown in the bubble and sent to the model. Tap a quote to jump to the original. `allowReply`.
- **Model picker**: `models={[...]}` shows a picker above the input; the choice is sent as `model`, saved per chat and restored when it is reopened. `<ModelPicker>` is exported for custom headers.
- **Code blocks**: richer highlighting (types, properties, JSX/HTML tags and attributes, decorators, SQL, CSS, YAML, diffs), optional line numbers, light/dark/auto code themes, and `renderCodeBlock` for any highlighter. `codeBlocks={false}` for plain code, or `codeBlocks={{ ... }}`.
- **Haptics and sounds**: `createExpoHaptics(Haptics)` and `createExpoSounds(Audio)` (built-in sounds included), or any `(event) => void` function.
- **Providers**: `reasoning` and `webSearch` options for Claude (adaptive thinking, web search citations), Gemini (thought summaries, Google Search grounding) and OpenAI (`reasoning_effort`, `web_search_options`). Parsers also read reasoning and citations from OpenAI-compatible APIs, the Responses API and AI SDK streams.
- **Server**: `models` allowlist (`AI_MODELS`) for the model picker, plus `AI_REASONING` and `AI_WEB_SEARCH`.
- New stream events `reasoning-delta` and `source`; the mock transport demos reasoning, web search and sources.

## 0.2.0

A big update: conversation features, customization, and a visual refresh.

Conversation
- **Feedback**: 👍/👎 under replies with an `onFeedback` callback; ratings are saved on the message (`message.rating`) and in chat history. New `rateMessage(id, rating)` on `useChat`.
- **Edit & resend**: the latest user message can be edited; the rest of the conversation after it is replaced by a fresh reply. New `editMessage(id, text)` on `useChat`, `allowEdit` prop.
- **Follow-up chips** under the latest reply, from a new `suggestions` stream event or an app-side `followUps` function.
- **Long-press message menu** with Copy, Edit, custom `messageActions` and Delete (`allowDelete`); actions can also show inline under replies. New `deleteMessage(id)` on `useChat`.
- **Timestamps and date separators** (`showTimestamps`, `dateSeparators`, `formatTime`).
- **Offline banner with auto-retry** via a `network` monitor: `createNetInfoMonitor(NetInfo)` or `createWebNetworkMonitor()`.

Customization
- **Color palettes**: `palette="neutral" | "violet" | "ocean" | "sunset" | "forest"` on `ChatView` and `ChatHistory`, tuned for light and dark. New `applyPalette`, `PALETTE_NAMES` and `withAlpha` helpers.
- **Layout presets**: `layout="minimal" | "bubbles" | "compact"`, applied under your own theme.
- **Rich welcome screen** (`welcome`): logo, greeting, subtitle and starter cards in a grid or list.
- **Streaming look**: `typingIndicator="dots" | "pulse" | "text"` and `streamingCursor`.
- **Translations**: a `labels` prop on `ChatView` and `ChatHistory` overrides every UI and screen-reader string, including history date groups and month names (`defaultLabels` lists them all).
- **Right-to-left layout** (`direction`) for Arabic, Urdu and Hebrew, mirroring bubbles, composer and tables.

Look and feel
- **Motion**: new messages fade in (saved history loads in place), follow-up chips and welcome cards stagger in, the send button springs in when ready, and cards scale on press. Honors Reduce Motion; `animations={false}` turns it off.
- **Icon toolbar** for message actions by default (`actionsStyle="labels"` for text buttons).
- **Floating composer** with a soft shadow and an accent focus glow.
- **Tool cards** shimmer while running, with the status in a tinted badge.
- **Code blocks** get a window-style header with the language and a Copy button.
- **Welcome screen** accent glow and tinted icon tiles.

Also
- Mock transport demo replies include follow-up suggestions.
- README: screenshots gallery; fixed the `send` attachments docs.

Fixes (found testing on iOS and Android)
- iOS: the composer no longer sits partly behind the keyboard. Keyboard space is now measured on both platforms instead of using KeyboardAvoidingView, so `keyboardVerticalOffset` now means the gap between keyboard and composer.
- iOS: the selected 👍/👎 is now clearly highlighted (tinted circle, full-color emoji).
- Editing a message opens the keyboard on the input right away.
- Chats that start with a photo or file get a real title ("📷 Photo", "📄 report.pdf") instead of "New chat".
- The Edit button has a clean screen-reader label.

## 0.1.1

- Fix: the composer's mic button now shows a recognizable microphone icon (it previously looked like a "0").

## 0.1.0

First release.

- `ChatView` with streaming-safe markdown, code highlighting, tables, tool-call cards, starter suggestions, stop/retry, light/dark themes
- `useChat` hook with frame-batched streaming and a provider-agnostic transport layer
- `createProviderTransport` for OpenAI, Anthropic (Claude), Gemini and OpenAI-compatible APIs
- `react-native-ai-chat-kit/server`: secure chat handler for Vercel, Next.js, Cloudflare, Deno, Bun and Node, configured by env vars
- Chat history with `useChatSessions` and `ChatHistory`: reopen, continue, search, delete, auto-cleanup
- Image, camera and document sharing with automatic image optimization
- Voice input (speech-to-text) and read-aloud
- Customization: theme, custom fonts, style slots, avatars, custom tool cards, send/stop buttons, history rows
- Android edge-to-edge keyboard handling
