/**
 * Server side of react-native-ai-chat-kit: a secure proxy between your app and
 * OpenAI / Anthropic / Gemini. The API key stays on the server; the app only
 * knows your URL. Built on web-standard Request/Response, so the same handler
 * runs on Vercel, Next.js, Cloudflare Workers, Deno, Bun and Node.
 *
 *   import { createChatHandlerFromEnv } from 'react-native-ai-chat-kit/server';
 *   export const POST = createChatHandlerFromEnv(process.env);
 */
import {
  buildProviderRequest,
  PROVIDERS,
  providerParser,
  validateProviderConfig,
  SUPPORTED_ATTACHMENT_TYPES,
  type ProviderAttachment,
  type ProviderConfig,
  type ProviderMessage,
  type ProviderName,
  type ToolDefinition,
} from '../providers';
import { createSSEDecoder } from '../transports/parsers';
import type { ChatChunk } from '../types';
import type { ChatQuota, ChatSource, ChatUsage } from '../types';
import { FORM_FIELD_TYPES, parseForm } from '../forms';
import { startRealtime, type RealtimeOptions } from './realtime';
import { handleReply, keepRunning, readReplyInfo, withSignal, type BackgroundOptions } from './background';
import { builtIn } from './builtIn';
import { DOCUMENTS_TOOL, documentsTool, type DocumentsOptions } from './documents';
import { factsMessage, handleMemories, openUserMemory, type UserMemoryOptions } from './userMemory';
import { modelChain, startReply, type FallbackModel } from './fallbacks';
import { corsHeaders, json, jsonError } from './http';
import { loadMcpTools, type McpServerConfig } from './mcp';
import { memoryMessage, splitPoint, summarize, type MemoryOptions } from './memory';
import { signResumeState, verifyResumeToken, type ResumeState } from './resume';
import { readTitleRequest, writeTitle } from './titles';
import { appToolOutput, createTurnCollector, DECLINED, toolResultTurns, type ToolCallRequest, type ToolOutput } from './turns';
import { addUsage, checkRateLimit, createUsageMeter, limitsFor, type RateLimitOptions } from './usage';

export { loadMcpTools, resetMcpCache } from './mcp';
export type { McpServerConfig } from './mcp';
export type { FallbackModel } from './fallbacks';
export type { MemoryOptions } from './memory';
export type { RealtimeOptions } from './realtime';
export { createExpoPush, createMemoryReplyStore, createPostgresReplyStore, replyTableSql } from './background';
export type { BackgroundOptions, ExpoPushOptions, FinishedReply, ReplyStore, StoredReply } from './background';
export { createDocumentIndex, createMemoryDocumentStore, createPostgresDocumentStore, documentTableSql, splitDocument } from './documents';
export type { DocumentIndex, DocumentPassage, DocumentSearchOptions, DocumentsOptions, DocumentStore, SourceDocument, StoredPassage } from './documents';
export { createEmbedder } from './embeddings';
export type { Embedder, EmbedderOptions } from './embeddings';
export type { PostgresOptions } from './database';
export { createInMemoryUserMemoryStore, createPostgresUserMemoryStore, userMemoryTableSql } from './userMemory';
export type { SavedMemory, UserMemoryOptions, UserMemoryStore } from './userMemory';
export { createMemorySyncStorage, createPostgresSyncStorage, createSyncHandler, syncTableSql } from './sync';
export type { PostgresSyncOptions, SyncEntry, SyncHandlerOptions, SyncRecord, SyncStorage } from './sync';
export { createMemoryRateLimitStore } from './usage';
export type { PlanLimits, RateLimitOptions, RateLimitStore } from './usage';
export type { ChatUsage };

/** A rating sent from the app (see `createFeedbackSender`). */
export type ChatFeedback = {
  messageId: string;
  /** null: the rating was removed. */
  rating: 'up' | 'down' | null;
  reason?: string;
  /** The rated reply's text (first 4,000 characters). */
  text?: string;
  model?: string;
};

/** The built-in tool behind `quickReplies`. */
export const QUICK_REPLIES_TOOL = 'offer_quick_replies';

const quickRepliesTool: ChatTool<{ options: string[] }> = {
  description:
    'Show the user 2 to 6 short answers as tappable buttons. Use it right after asking the user a question ' +
    'that has a few likely answers (a choice, yes/no, a time). Each option is a short reply in the user\'s voice, ' +
    'at most a few words. After calling it, stop and wait for the user to answer.',
  parameters: {
    type: 'object',
    properties: { options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 6 } },
    required: ['options'],
  },
  execute: () => 'Shown.', // never runs: see SHOWN_TOOLS
};

/** The built-in tool behind `forms`. */
export const FORM_TOOL = 'show_form';

const formTool: ChatTool = {
  description:
    'Show the user a short form when you need several details at once, or a date, a time or a number (a booking, a sign-up, an order). ' +
    'For one question with a few likely answers, ask in text instead. Ask only for what you need, and never for passwords or card numbers. ' +
    'Write labels in the language of the chat. Dates are YYYY-MM-DD and times HH:MM. ' +
    'Say in a few words what the form is for, call this once, then stop and wait: the answers arrive as the next message.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      submitLabel: { type: 'string', description: 'Text on the button, e.g. "Book"' },
      fields: {
        type: 'array',
        minItems: 1,
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Short id, unique in the form' },
            label: { type: 'string' },
            type: { type: 'string', enum: FORM_FIELD_TYPES },
            options: { type: 'array', items: { type: 'string' }, description: 'For select and multiselect' },
            required: { type: 'boolean' },
            placeholder: { type: 'string' },
          },
          required: ['name', 'label', 'type'],
        },
      },
    },
    required: ['fields'],
  },
  execute: () => 'Shown.', // never runs: see SHOWN_TOOLS
};

/** Built-in tools that draw something under the reply instead of running: the event to send, or undefined if the call makes no sense. */
const SHOWN_TOOLS: Record<string, { enabled: (config: ChatHandlerOptions) => boolean; toChunk: (args: unknown) => ChatChunk | undefined; done: string }> = {
  [QUICK_REPLIES_TOOL]: {
    enabled: (config) => !!config.quickReplies,
    toChunk: (args) => {
      const options = (args as { options?: unknown } | undefined)?.options;
      return { type: 'quick-replies', replies: Array.isArray(options) ? options.filter((o): o is string => typeof o === 'string') : [] };
    },
    done: 'The options are shown to the user as buttons. Wait for their answer.',
  },
  [FORM_TOOL]: {
    enabled: (config) => !!config.forms,
    toChunk: (args) => {
      const form = parseForm(args);
      return form && { type: 'form', form };
    },
    done: 'The form is shown to the user. Wait for their answers.',
  },
};
const shownTool = (name: string, config: ChatHandlerOptions) => {
  const tool = Object.prototype.hasOwnProperty.call(SHOWN_TOOLS, name) ? SHOWN_TOOLS[name] : undefined;
  return tool?.enabled(config) ? tool : undefined;
};

/** What `onUsage` gets after each reply. */
export type UsageReport = ChatUsage & {
  provider: ProviderName;
  model: string;
  /** Model calls this reply took (more than one when tools ran). */
  steps: number;
  /** Set when the tokens didn't go to a reply: 'title' for naming a chat (`titles`), 'memory' for a summary (`memory`). */
  purpose?: 'title' | 'memory';
};

export type { ProviderAttachment, ProviderConfig, ProviderMessage, ProviderName };
export { buildProviderRequest, PROVIDERS };

export type ToolContext = {
  /** The id of this call. Use it to make side effects idempotent (e.g. as a booking's idempotency key). */
  toolCallId: string;
  /** The incoming request, e.g. to read the user's session. */
  request: Request;
  /** Aborted when the user taps Stop. */
  signal: AbortSignal;
};

/**
 * A tool the model can call. It runs on your server, so it can use secrets and databases.
 *
 *   bookSeat: defineTool<{ flight: string }>({
 *     description: 'Hold a seat on a flight',
 *     parameters: { type: 'object', properties: { flight: { type: 'string' } }, required: ['flight'] },
 *     needsApproval: true,
 *     approvalMessage: ({ flight }) => `Hold a seat on ${flight}?`,
 *     execute: async ({ flight }) => holdSeat(flight),
 *   })
 */
export type ChatTool<Args = any> = {
  /** What the tool does; the model reads this to decide when to call it. */
  description: string;
  /** JSON Schema of the arguments object. */
  parameters?: Record<string, unknown>;
  /** Run the tool. Whatever you return goes back to the model (and to the tool card as `result`). Throw to report a failure. */
  execute: (args: Args, context: ToolContext) => unknown | Promise<unknown>;
  /** Ask the user first (Approve / Deny card). `true`, or decide per call from the arguments. */
  needsApproval?: boolean | ((args: Args, context: ToolContext) => boolean | Promise<boolean>);
  /** Text on the tool card while it runs, e.g. 'Searching flights…'. */
  label?: string | ((args: Args) => string);
  /** The question on the approval card, e.g. 'Hold 1 seat on Akasa QP 1129 for ₹3,980?'. */
  approvalMessage?: string | ((args: Args) => string);
  /**
   * What the model gets back, if it should differ from what the app's card gets.
   * E.g. return full forecast data for a rich card in the app, and a one-line summary for the model.
   */
  toModel?: (output: any, args: Args) => unknown;
};

/** Typed helper for declaring a tool: `defineTool<{ city: string }>({ … })`. */
export function defineTool<Args = any>(tool: ChatTool<Args>): ChatTool<Args> {
  return tool;
}

export type ChatHandler = (request: Request) => Promise<Response>;

export type ChatHandlerOptions = ProviderConfig & {
  /** CORS for Expo web / browsers. `true` (default) allows any origin; pass an origin string to restrict. */
  cors?: boolean | string;
  /** Reject requests you don't trust, e.g. check your user's session token. Return false → 401. */
  authorize?: (request: Request) => boolean | Promise<boolean>;
  /** Only the most recent N messages are sent to the provider. Default 100. Turn on `memory` to keep what came before. */
  maxMessages?: number;
  /** Reject any single message longer than this. Default 32,000 characters. */
  maxMessageChars?: number;
  /** Max total size of attached images/PDFs per request, in bytes. Default 15 MB. */
  maxAttachmentBytes?: number;
  /**
   * Models the app may pick (the model picker sends `model` in the body).
   * Anything not listed is ignored and `model` is used, so users can't switch to a model you didn't approve.
   */
  models?: string[];
  /**
   * Backup models, tried in order when the main one is down, overloaded or rate limited, before the
   * reply starts: `[{ model: 'claude-haiku-5-5' }, { provider: 'openai', apiKey, model }]`.
   */
  fallbacks?: FallbackModel[];
  /**
   * Write short chat titles for the app's `createTitleGenerator`, on this same endpoint.
   * `true` uses `model`; pass `{ model }` for a cheaper one from the same provider. Default false.
   */
  titles?: boolean | { model: string };
  /**
   * Remember long chats: older messages are summarized, and the model gets the summary plus the newest
   * messages. `true`, or tune it: `{ model, after, keep }`. Default false.
   */
  memory?: boolean | MemoryOptions;
  /**
   * Remember the user between chats: `{ store, userId }`. The model saves lasting facts ("Is vegetarian") and
   * sees them in every chat. Show them to the user with `<MemoryList>`, where they can delete them.
   */
  userMemory?: UserMemoryOptions;
  /**
   * Answer from your own documents, with sources: `{ search: index.search, about: 'Our help articles' }`,
   * with an index from `createDocumentIndex` or any search you already have. Adds a small built-in tool.
   */
  documents?: DocumentsOptions;
  /**
   * Finish replies even if the app is closed or loses its connection, and hand them over when it is back:
   * `{ userId, notify: createExpoPush() }`. Also turn on `background` in the app's `createStreamTransport`.
   */
  background?: BackgroundOptions;
  /**
   * Realtime voice for the app's `createRealtimeVoice`, through OpenAI: `{ apiKey }`. Each conversation counts
   * as one reply in `rateLimit`. Spoken minutes cost more than text, so think about who may use it.
   */
  realtime?: RealtimeOptions;
  /** Let the app send its own system messages. Off by default so users can't override your system prompt. */
  allowClientSystemMessages?: boolean;
  /** Edit the conversation before it goes to the provider, e.g. to add retrieved documents (RAG). */
  transformMessages?: (messages: ProviderMessage[], request: Request) => ProviderMessage[] | Promise<ProviderMessage[]>;
  /**
   * Tools the model can call, run here on the server. Tool cards (and Approve / Deny for
   * tools with `needsApproval`) show in the app automatically.
   */
  tools?: Record<string, ChatTool>;
  /**
   * Let the model use tools that run inside the app (`useChat({ tools })`), like the phone's location or
   * calendar. `true` accepts every tool the app offers; a list of names accepts only those. Default false.
   * The app describes these tools and reports their results, so treat both as user input.
   */
  appTools?: boolean | string[];
  /** Most model calls in one reply when using tools (each round of tool calls is a step). Default 8. */
  maxSteps?: number;
  /**
   * Remote MCP servers (Streamable HTTP) whose tools the model can use, like your own `tools`.
   * Tools not marked read-only ask the user first. Your own `tools` win on a name clash.
   */
  mcpServers?: McpServerConfig[];
  /** Called after every reply with the tokens it used, e.g. to log costs or enforce budgets. */
  onUsage?: (usage: UsageReport, request: Request) => void | Promise<void>;
  /** Also send the usage to the app (it lands on `message.usage`). Default false. */
  sendUsage?: boolean;
  /** Limit replies per user (or per IP) and time window, with different limits per plan if you like. Over the limit → HTTP 429 with a friendly message. */
  rateLimit?: RateLimitOptions;
  /**
   * Let the model offer answers as buttons when it asks a question with a few likely answers
   * ("Window or aisle?"). Adds a small built-in tool; the app shows the buttons. Default false.
   */
  quickReplies?: boolean;
  /**
   * Let the model show a short form when it needs several details (dates, numbers, choices…). Adds a small
   * built-in tool; the answers come back as the user's next message. Default false.
   */
  forms?: boolean;
  /**
   * Thumbs up/down (and the reason) from the app's `createFeedbackSender`, posted to this same endpoint.
   * Without it, feedback requests get a 404.
   */
  onFeedback?: (feedback: ChatFeedback, request: Request) => void | Promise<void>;
  /**
   * Secret that signs paused replies waiting for approval. Defaults to one derived from `apiKey`,
   * so rotating the key (or changing this) invalidates approvals still waiting.
   */
  toolSecret?: string;
  /** Custom fetch (testing, proxies). */
  fetch?: typeof fetch;
};

type Json = Record<string, unknown>;

const MAX_APP_TOOLS = 64;
const MAX_APP_TOOL_CHARS = 64_000;

/** The app's own tools from the request body: checked, limited to the allowed names, and never replacing a server tool. */
function readAppTools(body: unknown, allowed: ChatHandlerOptions['appTools']): ToolDefinition[] | string {
  const raw = (body as Json | null)?.tools;
  if (!allowed || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_APP_TOOLS) return `tools must be an array of at most ${MAX_APP_TOOLS} tools.`;
  if (JSON.stringify(raw).length > MAX_APP_TOOL_CHARS) return 'The tool descriptions are too long.';
  const out = new Map<string, ToolDefinition>();
  for (const t of raw) {
    const name = (t as Json | null)?.name;
    const description = (t as Json | null)?.description;
    const parameters = (t as Json | null)?.parameters;
    if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name) || typeof description !== 'string') {
      return 'Each tool needs a name (letters, digits, _ or -) and a description.';
    }
    if (parameters !== undefined && (!parameters || typeof parameters !== 'object' || Array.isArray(parameters))) {
      return `The parameters of tool "${name}" must be a JSON Schema object.`;
    }
    if (Array.isArray(allowed) && !allowed.includes(name)) continue;
    out.set(name, { name, description, ...(parameters ? { parameters: parameters as Record<string, unknown> } : {}) });
  }
  return [...out.values()];
}

const ROLES = new Set(['user', 'assistant', 'system']);

function readMessages(body: unknown): IncomingMessage[] | string {
  const raw = (body as Json | null)?.messages;
  if (!Array.isArray(raw)) return 'Body must be JSON like { "messages": [{ "role": "user", "content": "Hi" }] }';
  const out: IncomingMessage[] = [];
  for (const m of raw) {
    const role = (m as Json)?.role;
    const content = (m as Json)?.content;
    if (typeof role !== 'string' || !ROLES.has(role) || typeof content !== 'string') {
      return 'Each message needs a role (user, assistant or system) and string content.';
    }
    const rawAttachments = (m as Json).attachments;
    let attachments: ProviderAttachment[] | undefined;
    if (rawAttachments !== undefined) {
      if (!Array.isArray(rawAttachments)) return 'attachments must be an array.';
      attachments = [];
      for (const a of rawAttachments) {
        const mimeType = (a as Json)?.mimeType;
        const data = (a as Json)?.data;
        const name = (a as Json)?.name;
        if (typeof mimeType !== 'string' || !SUPPORTED_ATTACHMENT_TYPES.includes(mimeType)) {
          return `Unsupported attachment type "${String(mimeType)}". Allowed: ${SUPPORTED_ATTACHMENT_TYPES.join(', ')}.`;
        }
        if (typeof data !== 'string' || !data) return 'Each attachment needs base64 data.';
        attachments.push({ mimeType, data, ...(typeof name === 'string' ? { name } : {}) });
      }
    }
    const rawCalls = (m as Json).toolCalls;
    let toolCalls: ClientToolCall[] | undefined;
    if (rawCalls !== undefined) {
      if (!Array.isArray(rawCalls)) return 'toolCalls must be an array.';
      toolCalls = [];
      for (const c of rawCalls) {
        const id = (c as Json)?.id;
        const name = (c as Json)?.name;
        if (typeof id !== 'string' || typeof name !== 'string') return 'Each tool call needs an id and a name.';
        const approval = (c as Json).approval;
        const resumeToken = (c as Json).resumeToken;
        const result = (c as Json).result;
        const error = (c as Json).error;
        toolCalls.push({
          id,
          name,
          ...(approval === 'approved' || approval === 'denied' || approval === 'pending' ? { approval } : {}),
          ...(typeof resumeToken === 'string' ? { resumeToken } : {}),
          ...(result !== undefined ? { result } : {}),
          ...(typeof error === 'string' && error ? { error } : {}),
        });
      }
    }
    out.push({
      role: role as ProviderMessage['role'],
      content,
      ...(attachments?.length ? { attachments } : {}),
      ...(toolCalls?.length ? { toolCalls } : {}),
    });
  }
  return out;
}

type ClientToolCall = {
  id: string;
  name: string;
  approval?: 'approved' | 'denied' | 'pending';
  resumeToken?: string;
  /** For tools that ran in the app. Only used for calls the signed token says run there. */
  result?: unknown;
  error?: string;
};
type IncomingMessage = ProviderMessage & { toolCalls?: ClientToolCall[] };

const encoder = new TextEncoder();
const sse = (chunk: ChatChunk) => encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`);
/** Around every reply, so the app can tell a finished one from a dropped connection. JSON like every other event. */
const STREAM_START = encoder.encode('data: {"type":"start"}\n\n');
const STREAM_END = encoder.encode('data: {"type":"end"}\n\n');

/** Create a request handler that streams replies from the configured provider. */
export function createChatHandler(options: ChatHandlerOptions | (() => ChatHandlerOptions)): ChatHandler {
  return async function chatHandler(request: Request): Promise<Response> {
    let config: ChatHandlerOptions;
    try {
      config = typeof options === 'function' ? options() : options;
      modelChain(config, config.fallbacks).forEach(validateProviderConfig);
    } catch (e) {
      // Configuration problems are the developer's, not the user's: log details, return a generic error.
      console.error('[react-native-ai-chat-kit/server]', e instanceof Error ? e.message : e);
      return jsonError(500, 'Chat server is not configured. Check the server logs.', corsHeaders(true));
    }
    const cors = corsHeaders(config.cors ?? true);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return jsonError(405, 'Use POST.', cors);
    try {
      return await answer(config, request, cors);
    } catch (e) {
      // e.g. `authorize` or `userId` threw because the session database is down.
      console.error('[react-native-ai-chat-kit/server]', e);
      return jsonError(500, 'Something went wrong. Try again later.', cors);
    }
  };
}

/** Answer whatever the app asked for: a reply, or one of the smaller requests on the same URL. */
async function answer(config: ChatHandlerOptions, request: Request, cors: Record<string, string>): Promise<Response> {
  if (config.authorize && !(await config.authorize(request))) return jsonError(401, 'Unauthorized.', cors);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, 'Body must be valid JSON.', cors);
  }
  const feedback = (body as Json | null)?.feedback;
  if (feedback !== undefined) return handleFeedback(config, feedback, request, cors);

  const running = (body as Json | null)?.reply;
  if (running !== undefined && (body as Json).messages === undefined) return handleReply(config.background, running, request, SSE_HEADERS, cors);

  if ((body as Json | null)?.realtime !== undefined && (body as Json).messages === undefined) return handleRealtime(config, body, request, cors);

  const memories = (body as Json | null)?.memories;
  if (memories !== undefined && (body as Json).messages === undefined) return handleMemories(config.userMemory, memories, request, cors);

  const title = (body as Json | null)?.title;
  // Only without `messages`: an app may already send its own `title` field along with a chat.
  if (title !== undefined && (body as Json).messages === undefined) return handleTitle(config, title, request, cors);

  // A reply that goes on without the app gets an abort signal of its own instead of the connection's.
  const info = config.background ? readReplyInfo(running) : undefined;
  const userId = info && (await config.background!.userId(request));
  if (!info || !userId) return reply(config, body, request, cors);
  return keepRunning(config.background!, userId, info, cors, (signal) => reply(config, body, withSignal(request, signal), cors));
}

/** Answer a conversation. */
async function reply(config: ChatHandlerOptions, body: unknown, request: Request, cors: Record<string, string>): Promise<Response> {
  const parsed = readMessages(body);
  if (typeof parsed === 'string') return jsonError(400, parsed, cors);

  const maxChars = config.maxMessageChars ?? 32_000;
  if (parsed.some((m) => m.content.length > maxChars)) return jsonError(413, `A message is longer than ${maxChars} characters.`, cors);
  const answerChars = (c: ClientToolCall) => (c.error?.length ?? 0) + (c.result === undefined ? 0 : JSON.stringify(c.result).length);
  if (parsed.some((m) => m.toolCalls?.some((c) => answerChars(c) > maxChars))) {
    return jsonError(413, `A tool result is longer than ${maxChars} characters.`, cors);
  }
  const offered = readAppTools(body, config.appTools);
  if (typeof offered === 'string') return jsonError(400, offered, cors);
  const attachmentBytes = parsed.reduce(
    (sum, m) => sum + (m.attachments ?? []).reduce((s2, a) => s2 + Math.floor((a.data.length * 3) / 4), 0),
    0,
  );
  const maxBytes = config.maxAttachmentBytes ?? 15 * 1024 * 1024;
  if (attachmentBytes > maxBytes) return jsonError(413, `Attachments exceed ${Math.round(maxBytes / 1024 / 1024)} MB.`, cors);

  // A reply paused for an approval or an app tool comes back as its last message, with the decisions and results.
  const last = parsed[parsed.length - 1];
  const resuming = last?.role === 'assistant' && last.toolCalls?.some((c) => c.resumeToken) ? last : undefined;
  const history = resuming ? parsed.slice(0, -1) : parsed;

  if (!history.some((m) => m.role === 'user')) return jsonError(400, 'No user message to reply to.', cors);
  const earlier = readSummary(body);
  if (earlier && earlier.length > maxChars) return jsonError(413, `The summary is longer than ${maxChars} characters.`, cors);

  const requested = (body as Json | null)?.model;
  const model = typeof requested === 'string' && config.models?.includes(requested) ? requested : config.model;

  let quota: ChatQuota | undefined;
  if (config.rateLimit) {
    try {
      const limits = await limitsFor(config.rateLimit, request);
      // Checked before counting, so a refused model doesn't use up a reply.
      if (limits.models && model !== config.model && !limits.models.includes(model)) {
        return json(403, { error: "This model isn't included in your plan.", limit: 'model' }, cors);
      }
      // Continuing a paused reply doesn't count as a new reply (it has its own, wider limit).
      const apart = resuming ? { name: 'continued', perReply: Math.max(1, config.maxSteps ?? 8) } : undefined;
      const result = await checkRateLimit(config.rateLimit, request, apart, limits);
      quota = result.quota;
      if (result.blocked) {
        const { message, retryAfter } = result.blocked;
        return json(429, { error: message, limit: 'messages', ...(quota ? { quota } : {}) }, { 'Retry-After': String(retryAfter), ...cors });
      }
    } catch (e) {
      console.error('[react-native-ai-chat-kit/server] rate limit failed:', e);
      return jsonError(500, 'Could not check your message limit. Try again later.', cors);
    }
  }

  const chain = modelChain<ChatHandlerOptions>({ ...config, model }, config.fallbacks);

  const maxMessages = config.maxMessages ?? 100;
  let recent: ProviderMessage[] = history;
  let summary = earlier;
  let remember: Promise<ChatChunk | undefined> | undefined;
  const split = config.memory ? splitPoint(history, config.memory === true ? {} : config.memory, maxMessages) : 0;
  if (split) {
    remember = makeMemory(config, history.slice(0, split), earlier, request);
    // Usually the summary is for next time, and is written while the reply streams. Only when messages
    // would be left out right now does the reply wait for it.
    if (history.length > maxMessages) {
      const made = await remember;
      if (made?.type === 'memory') {
        summary = made.summary;
        recent = history.slice(split);
      }
    }
  }
  let messages: ProviderMessage[] = (config.allowClientSystemMessages ? recent : recent.filter((m) => m.role !== 'system'))
    .slice(-maxMessages)
    .map(({ role, content, attachments }) => ({ role, content, ...(attachments ? { attachments } : {}) }));
  if (summary) messages = [memoryMessage(summary), ...messages];
  let known: Awaited<ReturnType<typeof openUserMemory>>;
  if (config.userMemory) {
    try {
      known = await openUserMemory(config.userMemory, request);
      if (known?.memories.length) messages = [factsMessage(known.memories), ...messages];
    } catch (e) {
      // Better a reply without memory than no reply.
      console.error('[react-native-ai-chat-kit/server] memories failed:', e);
    }
  }
  if (config.transformMessages) messages = await config.transformMessages(messages, request);
  if (!messages.some((m) => m.role === 'user')) return jsonError(400, 'No user message to reply to.', cors);

  let tools = config.tools;
  if (config.mcpServers?.length) tools = { ...(await loadMcpTools(config.mcpServers, config.fetch ?? fetch)), ...(config.tools ?? {}) };
  if (config.quickReplies) tools = { [QUICK_REPLIES_TOOL]: quickRepliesTool, ...(tools ?? {}) };
  if (config.forms) tools = { [FORM_TOOL]: formTool, ...(tools ?? {}) };
  const cited: ChatSource[] = [];
  if (config.documents) tools = { [DOCUMENTS_TOOL]: documentsTool(config.documents, cited), ...(tools ?? {}) };
  if (known) tools = { ...known.tools, ...(tools ?? {}) };
  const appTools = offered.filter((t) => !Object.prototype.hasOwnProperty.call(tools ?? {}, t.name));
  if (resuming || appTools.length || (tools && Object.keys(tools).length)) {
    return toolLoopResponse({ chain: chain.map((c) => ({ ...c, tools })), appTools, messages, request, resuming, remember, quota, cited, cors });
  }
  const reply = await startReply({ chain, messages, fetch: config.fetch, signal: request.signal });
  if ('error' in reply) return jsonError(502, reply.error, cors);
  const used = reply.config;

  const parse = providerParser(used.provider);
  const decoder = createSSEDecoder();
  const textDecoder = new TextDecoder();
  const meter = createUsageMeter(used.provider);
  const emit = (events: { event?: string; data: string }[], controller: TransformStreamDefaultController<Uint8Array>) => {
    for (const event of events) {
      if (event.data === '[DONE]') continue;
      meter.push(event.data);
      for (const chunk of parse(event.data, event.event)) controller.enqueue(sse(chunk));
    }
  };

  // Provider SSE in → this kit's SSE out. Cancellation (user tapped Stop) flows back to the provider.
  const stream = reply.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        controller.enqueue(STREAM_START);
        if (quota) controller.enqueue(sse({ type: 'quota', quota }));
      },
      transform(bytes, controller) {
        emit(decoder.push(textDecoder.decode(bytes, { stream: true })), controller);
      },
      async flush(controller) {
        emit(decoder.push(textDecoder.decode()), controller);
        emit(decoder.end(), controller);
        await reportUsage(used, meter.result(), 1, request, (chunk) => controller.enqueue(sse(chunk)));
        const memory = await remember;
        if (memory) controller.enqueue(sse(memory));
        controller.enqueue(STREAM_END);
      },
    }),
  );

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // disable proxy buffering (nginx) so tokens arrive live
      ...cors,
    },
  });
}

function readSummary(body: unknown): string | undefined {
  const summary = ((body as Json | null)?.memory as Json | null | undefined)?.summary;
  return typeof summary === 'string' && summary.trim() ? summary.trim() : undefined;
}

/** Summarize the older messages. Never fails the reply: without a summary the chat goes on as before. */
async function makeMemory(config: ChatHandlerOptions, older: ProviderMessage[], earlier: string | undefined, request: Request): Promise<ChatChunk | undefined> {
  try {
    const model = (typeof config.memory === 'object' && config.memory.model) || config.model;
    const chain = modelChain<ChatHandlerOptions>({ ...config, model }, config.fallbacks);
    const result = await summarize({ chain, earlier, messages: older, fetch: config.fetch, signal: request.signal });
    if ('error' in result) return undefined; // already logged
    await reportUsage(result.config, result.usage, 1, request, () => {}, 'memory');
    return { type: 'memory', summary: result.summary, messages: older.length };
  } catch (e) {
    console.error('[react-native-ai-chat-kit/server] summary failed:', e);
    return undefined;
  }
}

async function handleRealtime(config: ChatHandlerOptions, body: unknown, request: Request, cors: Record<string, string>): Promise<Response> {
  if (!config.realtime) return jsonError(404, 'Realtime voice is not enabled on this server.', cors);
  const tools = readAppTools(body, config.appTools);
  if (typeof tools === 'string') return jsonError(400, tools, cors);
  if (config.rateLimit) {
    try {
      const { quota, blocked } = await checkRateLimit(config.rateLimit, request);
      if (blocked) return json(429, { error: blocked.message, limit: 'messages', ...(quota ? { quota } : {}) }, { 'Retry-After': String(blocked.retryAfter), ...cors });
    } catch (e) {
      console.error('[react-native-ai-chat-kit/server] rate limit failed:', e);
      return jsonError(500, 'Could not check your message limit. Try again later.', cors);
    }
  }
  const known = config.userMemory && (await openUserMemory(config.userMemory, request).catch(() => undefined));
  const facts = known?.memories.length ? factsMessage(known.memories).content : undefined;
  return startRealtime({ options: config.realtime, system: config.system, facts, tools, request, fetch: config.fetch, cors });
}

async function handleTitle(config: ChatHandlerOptions, raw: unknown, request: Request, cors: Record<string, string>): Promise<Response> {
  if (!config.titles) return jsonError(404, 'Chat titles are not enabled on this server.', cors);
  const conversation = readTitleRequest(raw);
  if (!conversation) return jsonError(400, 'A title needs messages like [{ "role": "user", "content": "Hi" }].', cors);
  // Counted apart from replies: naming a chat never uses one up, but can't be called without end either.
  if (config.rateLimit) {
    try {
      const { blocked } = await checkRateLimit(config.rateLimit, request, { name: 'titles', perReply: 1 });
      if (blocked) return jsonError(429, blocked.message, { 'Retry-After': String(blocked.retryAfter), ...cors });
    } catch (e) {
      console.error('[react-native-ai-chat-kit/server] rate limit failed:', e);
      return jsonError(500, 'Could not check your message limit.', cors);
    }
  }
  const model = typeof config.titles === 'object' ? config.titles.model : config.model;
  const chain = modelChain({ ...config, model }, config.fallbacks);
  const result = await writeTitle({ chain, conversation, fetch: config.fetch, signal: request.signal });
  if ('error' in result) return jsonError(502, result.error, cors);
  await reportUsage(result.config, result.usage, 1, request, () => {}, 'title');
  if (!result.title) return jsonError(502, 'The model did not write a title.', cors);
  return json(200, { title: result.title }, cors);
}

const RATINGS = new Set<unknown>(['up', 'down', null]);

async function handleFeedback(config: ChatHandlerOptions, raw: unknown, request: Request, cors: Record<string, string>): Promise<Response> {
  if (!config.onFeedback) return jsonError(404, 'Feedback is not enabled on this server.', cors);
  const f = raw as Json | null;
  const messageId = f?.messageId;
  const rating = f?.rating ?? null;
  if (typeof messageId !== 'string' || !messageId || messageId.length > 200 || !RATINGS.has(rating)) {
    return jsonError(400, 'Feedback needs a messageId and a rating of "up", "down" or null.', cors);
  }
  const short = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const feedback: ChatFeedback = { messageId, rating: rating as ChatFeedback['rating'] };
  const reason = short(f?.reason, 500);
  const text = short(f?.text, 4000);
  const model = short(f?.model, 200);
  if (reason) feedback.reason = reason;
  if (text) feedback.text = text;
  if (model) feedback.model = model;
  try {
    await config.onFeedback(feedback, request);
  } catch (e) {
    console.error('[react-native-ai-chat-kit/server] onFeedback failed:', e);
    return jsonError(500, 'Could not save the feedback.', cors);
  }
  return new Response(null, { status: 204, headers: cors });
}

/** Call onUsage and, with sendUsage, tell the app. Errors in onUsage are logged, never shown to the user. */
async function reportUsage(
  config: ChatHandlerOptions,
  usage: ChatUsage | undefined,
  steps: number,
  request: Request,
  send: (chunk: ChatChunk) => void,
  purpose?: UsageReport['purpose'],
): Promise<void> {
  if (!usage) return;
  if (config.sendUsage) send({ type: 'usage', usage });
  if (!config.onUsage) return;
  try {
    await config.onUsage({ ...usage, provider: config.provider, model: config.model, steps, ...(purpose ? { purpose } : {}) }, request);
  } catch (e) {
    console.error('[react-native-ai-chat-kit/server] onUsage failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Tool loop: call the model, run the tools it asks for, feed the results back,
// repeat until it answers. Tools that need approval, or that run in the app, pause the reply.

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

const callText = <Args>(value: string | ((args: Args) => string) | undefined, args: Args): string | undefined => {
  try {
    return typeof value === 'function' ? value(args) : value;
  } catch {
    return undefined;
  }
};

function toolLoopResponse(input: {
  /** The main model, then the backups. */
  chain: ChatHandlerOptions[];
  appTools: ToolDefinition[];
  messages: ProviderMessage[];
  request: Request;
  resuming: IncomingMessage | undefined;
  /** A summary of older messages being written, for the app to keep. */
  remember?: Promise<ChatChunk | undefined>;
  quota?: ChatQuota;
  /** Sources cited so far, in order. Kept while the reply is paused. */
  cited: ChatSource[];
  cors: Record<string, string>;
}): Response {
  const { appTools, messages, request, resuming, remember, quota, cited, cors } = input;
  let chain: ChatHandlerOptions[] = input.chain;
  let config = input.chain[0]!;
  const tools = config.tools ?? {};
  const definitions: ToolDefinition[] = [
    ...Object.entries(tools).map(([name, t]) => ({ name, description: t.description, parameters: t.parameters })),
    ...appTools,
  ];
  const runsInApp = new Set(appTools.map((t) => t.name));
  const maxSteps = Math.max(1, config.maxSteps ?? 8);
  const secret = config.toolSecret ?? `react-native-ai-chat-kit:tools:${config.apiKey}`;
  const abort = new AbortController();
  const onAbort = () => abort.abort();
  request.signal?.addEventListener('abort', onAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(STREAM_START);
      const send = (chunk: ChatChunk) => {
        try {
          controller.enqueue(sse(chunk));
        } catch {
          /* client went away */
        }
      };
      if (quota) send({ type: 'quota', quota });
      const context = (toolCallId: string): ToolContext => ({ toolCallId, request, signal: abort.signal });

      const run = async (call: ToolCallRequest): Promise<ToolOutput> => {
        const tool = tools[call.name];
        const base = { id: call.id, name: call.name, ...(call.providerId ? { providerId: call.providerId } : {}) };
        if (!tool) {
          send({ type: 'tool-call-end', id: call.id, error: `Unknown tool "${call.name}"` });
          return { ...base, output: `Unknown tool "${call.name}".`, isError: true };
        }
        try {
          const output = await tool.execute(call.args as never, context(call.id));
          const own = builtIn(tool);
          if (!own?.hidden) send({ type: 'tool-call-end', id: call.id, result: own?.toCard ? own.toCard(output) : output });
          own?.news?.(output).forEach(send);
          const forModel = tool.toModel ? tool.toModel(output, call.args as never) : output;
          return { ...base, output: forModel ?? null };
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error(`[react-native-ai-chat-kit/server] tool "${call.name}" failed:`, message);
          if (!builtIn(tool)?.hidden) send({ type: 'tool-call-end', id: call.id, error: message });
          return { ...base, output: `Error: ${message}`, isError: true };
        }
      };

      let usage: ChatUsage | undefined;
      let callsMade = 0;
      const hiddenCalls = new Set<string>();
      try {
        let turns: unknown[] = [];
        let steps = 0;

        if (resuming) {
          // The newest token: a reply can pause more than once.
          const token = [...(resuming.toolCalls ?? [])].reverse().find((c) => c.resumeToken)?.resumeToken ?? '';
          const state = await verifyResumeToken(token, secret);
          // Go on with the model that started the reply (it may have been a backup).
          const sameProvider = chain.filter((c) => c.provider === state?.provider);
          const started = sameProvider.find((c) => c.model === state?.model) ?? sameProvider[0];
          if (!state || !started) {
            send({ type: 'error', message: 'This request has expired. Ask again to continue.' });
            return;
          }
          config = started;
          chain = [started];
          cited.push(...(state.cited ?? []));
          const answers = new Map((resuming.toolCalls ?? []).map((c) => [c.id, c]));
          const outputs: ToolOutput[] = [...state.done];
          for (const call of state.pending) {
            const answer = answers.get(call.id);
            const ids = { id: call.id, name: call.name, ...(call.providerId ? { providerId: call.providerId } : {}) };
            if (call.app) outputs.push({ ...ids, ...appToolOutput(answer) });
            else if (answer?.approval === 'approved') outputs.push(await run(call));
            else outputs.push({ ...ids, output: DECLINED });
          }
          turns = [...state.turns, ...toolResultTurns(config.provider, outputs)];
          steps = state.steps;
        }

        while (true) {
          if (abort.signal.aborted) break;
          const lastStep = steps >= maxSteps - 1;
          steps++;
          callsMade++;
          const reply = await startReply({
            chain,
            messages,
            request: { tools: definitions, continuation: turns, ...(lastStep ? { toolChoice: 'none' as const } : {}) },
            fetch: config.fetch,
            signal: abort.signal,
          });
          if ('error' in reply) {
            if (!abort.signal.aborted) send({ type: 'error', message: reply.error });
            break;
          }
          // The rest of this reply stays with the model that started it: its turns are in that provider's format.
          config = reply.config;
          chain = [config];
          const parse = providerParser(config.provider);

          // Stream this step to the app while rebuilding the assistant's turn.
          const collector = createTurnCollector(config.provider);
          const meter = createUsageMeter(config.provider);
          const decoder = createSSEDecoder();
          const textDecoder = new TextDecoder();
          const handle = (events: { event?: string; data: string }[]) => {
            for (const event of events) {
              if (event.data === '[DONE]') continue;
              collector.push(event.data);
              meter.push(event.data);
              for (const chunk of parse(event.data, event.event)) {
                // Quick replies and forms become buttons and fields, never a tool card.
                if (chunk.type === 'tool-call-start' && (shownTool(chunk.name, config) || builtIn(tools[chunk.name])?.hidden)) {
                  hiddenCalls.add(chunk.id);
                  continue;
                }
                if (chunk.type === 'tool-call-end' && hiddenCalls.has(chunk.id)) continue;
                send(chunk);
              }
            }
          };
          const reader = reply.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            handle(decoder.push(textDecoder.decode(value, { stream: true })));
          }
          handle(decoder.push(textDecoder.decode()));
          handle(decoder.end());
          usage = addUsage(usage, meter.result());

          const { assistant, toolCalls: allCalls } = collector.finish();
          if (!allCalls.length || abort.signal.aborted) break;
          turns = [...turns, assistant];

          // Quick replies and forms aren't cards: show them, and stop unless other tools were called too.
          const choices = allCalls.filter((c) => shownTool(c.name, config));
          const toolCalls = allCalls.filter((c) => !choices.includes(c));
          const choiceOutputs: ToolOutput[] = choices.map((c) => {
            const { toChunk, done } = shownTool(c.name, config)!;
            const chunk = toChunk(c.args);
            if (chunk) send(chunk);
            return {
              id: c.id,
              name: c.name,
              // A form without a single usable field: let the model try again.
              ...(chunk ? { output: done } : { output: 'Error: nothing could be shown. Check the fields and try again.', isError: true }),
              ...(c.providerId ? { providerId: c.providerId } : {}),
            };
          });
          if (choices.length && !toolCalls.length && !choiceOutputs.some((o) => o.isError)) break;

          // Show every call on a card, then run the ones that don't need approval.
          const waiting: ToolCallRequest[] = [];
          const outputs: ToolOutput[] = [...choiceOutputs];
          for (const call of toolCalls) {
            const tool = tools[call.name];
            if (!builtIn(tool)?.hidden) send({ type: 'tool-call-start', id: call.id, name: call.name, label: callText(tool?.label, call.args), args: call.args });
            if (runsInApp.has(call.name)) {
              waiting.push({ ...call, app: true });
              continue;
            }
            const ask = tool?.needsApproval;
            const needs = typeof ask === 'function' ? await ask(call.args as never, context(call.id)) : !!ask;
            if (needs) waiting.push(call);
          }
          const paused = new Set(waiting.map((c) => c.id));
          for (const call of toolCalls) if (!paused.has(call.id)) outputs.push(await run(call));

          if (waiting.length) {
            const state: ResumeState = { v: 1, provider: config.provider, model: config.model, turns, done: outputs, pending: waiting, steps, ...(cited.length ? { cited } : {}) };
            const resumeToken = await signResumeState(state, secret);
            for (const call of waiting) {
              if (call.app) {
                send({ type: 'app-tool-call', id: call.id, name: call.name, args: call.args, resumeToken });
                continue;
              }
              const tool = tools[call.name];
              send({
                type: 'tool-approval-request',
                id: call.id,
                name: call.name,
                label: callText(tool?.label, call.args),
                args: call.args,
                message: callText(tool?.approvalMessage, call.args),
                resumeToken,
              });
            }
            break; // the app continues the reply once it has every decision and result
          }
          turns = [...turns, ...toolResultTurns(config.provider, outputs)];
        }
      } catch (e) {
        if (!abort.signal.aborted) {
          console.error('[react-native-ai-chat-kit/server] tool loop failed:', e);
          send({ type: 'error', message: e instanceof Error ? e.message : 'The reply failed.' });
        }
      } finally {
        request.signal?.removeEventListener('abort', onAbort);
        if (callsMade) await reportUsage(config, usage, callsMade, request, send).catch(() => {});
        const memory = abort.signal.aborted ? undefined : await remember;
        if (memory) send(memory);
        try {
          controller.enqueue(STREAM_END);
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, { status: 200, headers: { ...SSE_HEADERS, ...cors } });
}

type Env = Record<string, string | undefined>;

const KEY_FALLBACK: Record<ProviderName, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
};

/**
 * Read provider settings from environment variables, so switching providers is
 * a settings change, not a code change:
 *
 * - `AI_PROVIDER`: openai | anthropic | gemini
 * - `AI_API_KEY`: or OPENAI_API_KEY / ANTHROPIC_API_KEY / GEMINI_API_KEY
 * - `AI_MODEL`: e.g. claude-sonnet-5-5
 * - `AI_SYSTEM_PROMPT`, `AI_BASE_URL`, `AI_TEMPERATURE`, `AI_MAX_TOKENS` (optional)
 * - `AI_MODELS` (optional): comma-separated models the app's model picker may choose
 * - `AI_REASONING` (optional): true | low | medium | high, to stream the model's reasoning
 * - `AI_WEB_SEARCH` (optional): true, to let the model search the web and cite sources
 * - `AI_QUICK_REPLIES` (optional): true, to let the model offer answers as buttons
 * - `AI_FORMS` (optional): true, to let the model show short forms
 * - `AI_CHARTS` (optional): true, to let the model answer with charts
 * - `AI_APP_TOOLS` (optional): true, or comma-separated names, to let the model use the app's own tools
 * - `AI_PROMPT_CACHING` (optional): false, to turn off Claude prompt caching (on by default)
 * - `AI_FALLBACKS` (optional): comma-separated backup models, e.g. `claude-haiku-5-5,openai:<model>`;
 *   another provider's key comes from its own variable (e.g. OPENAI_API_KEY)
 * - `AI_MEMORY` (optional): true, or a cheaper model's id, to summarize older messages in long chats
 * - `AI_TITLES` (optional): true, or a cheaper model's id, to write chat titles
 * - `CHAT_ACCESS_TOKEN` (optional): require `Authorization: Bearer <token>` from the app
 */
export function chatOptionsFromEnv(env: Env): ChatHandlerOptions {
  const provider = (env.AI_PROVIDER ?? '').trim().toLowerCase() as ProviderName;
  const num = (v: string | undefined) => (v !== undefined && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : undefined);
  const token = env.CHAT_ACCESS_TOKEN;
  return {
    provider,
    apiKey: env.AI_API_KEY ?? (KEY_FALLBACK[provider] ? env[KEY_FALLBACK[provider]] : undefined) ?? '',
    model: env.AI_MODEL ?? '',
    system: env.AI_SYSTEM_PROMPT || undefined,
    baseUrl: env.AI_BASE_URL || undefined,
    temperature: num(env.AI_TEMPERATURE),
    maxTokens: num(env.AI_MAX_TOKENS),
    models: env.AI_MODELS ? env.AI_MODELS.split(',').map((m) => m.trim()).filter(Boolean) : undefined,
    reasoning: readReasoning(env.AI_REASONING),
    webSearch: /^(1|true|yes|on)$/i.test(env.AI_WEB_SEARCH ?? '') || undefined,
    promptCaching: /^(0|false|no|off)$/i.test(env.AI_PROMPT_CACHING ?? '') ? false : undefined,
    quickReplies: /^(1|true|yes|on)$/i.test(env.AI_QUICK_REPLIES ?? '') || undefined,
    forms: /^(1|true|yes|on)$/i.test(env.AI_FORMS ?? '') || undefined,
    charts: /^(1|true|yes|on)$/i.test(env.AI_CHARTS ?? '') || undefined,
    appTools: readAppToolNames(env.AI_APP_TOOLS),
    fallbacks: readFallbacks(env, provider),
    titles: readModelSwitch(env.AI_TITLES),
    memory: readModelSwitch(env.AI_MEMORY),
    authorize: token ? (req) => req.headers.get('authorization') === `Bearer ${token}` : undefined,
  };
}

/** `model` or `provider:model`. Model ids can contain colons themselves (llama3:8b), so only known providers count. */
function readFallbacks(env: Env, main: ProviderName): FallbackModel[] | undefined {
  const entries = (env.AI_FALLBACKS ?? '').split(',').map((e) => e.trim()).filter(Boolean);
  if (!entries.length) return undefined;
  return entries.map((entry) => {
    const provider = PROVIDERS.find((p) => entry.toLowerCase().startsWith(`${p}:`));
    if (!provider) return { model: entry };
    const model = entry.slice(provider.length + 1).trim();
    return provider === main ? { model } : { provider, model, apiKey: env[KEY_FALLBACK[provider]] ?? '' };
  });
}

/** Off, on, or on with a model of its own. */
function readModelSwitch(value: string | undefined): true | { model: string } | undefined {
  const v = (value ?? '').trim();
  if (!v || /^(0|false|no|off)$/i.test(v)) return undefined;
  return /^(1|true|yes|on)$/i.test(v) || { model: v };
}

function readAppToolNames(value: string | undefined): ChatHandlerOptions['appTools'] {
  const v = (value ?? '').trim();
  if (!v || /^(0|false|no|off)$/i.test(v)) return undefined;
  return /^(1|true|yes|on)$/i.test(v) || v.split(',').map((n) => n.trim()).filter(Boolean);
}

function readReasoning(value: string | undefined): ChatHandlerOptions['reasoning'] {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'low' || v === 'medium' || v === 'high') return v;
  return /^(1|true|yes|on)$/.test(v) || undefined;
}

/** `createChatHandler` configured from environment variables (read on each request). */
export function createChatHandlerFromEnv(env: Env, overrides: Partial<ChatHandlerOptions> = {}): ChatHandler {
  return createChatHandler(() => ({ ...chatOptionsFromEnv(env), ...overrides }));
}

// ---------------------------------------------------------------------------
// Node.js / Express adapter

type NodeRequest = AsyncIterable<Uint8Array | string> & {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  /** Set by express.json() if it already parsed the body. */
  body?: unknown;
};
type NodeResponse = {
  statusCode: number;
  setHeader(name: string, value: string): unknown;
  write(chunk: Uint8Array): unknown;
  end(): unknown;
  flushHeaders?: () => void;
  writableEnded?: boolean;
  on(event: 'close', listener: () => void): unknown;
};

/**
 * Use the handler with Node's http module or Express:
 *
 *   http.createServer(toNodeHandler(handler)).listen(3000);
 *   app.post('/chat', toNodeHandler(handler));
 */
export function toNodeHandler(handler: ChatHandler) {
  return async (req: NodeRequest, res: NodeResponse): Promise<void> => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
      else if (value !== undefined) headers.set(key, value);
    }
    const method = (req.method ?? 'GET').toUpperCase();
    let body: string | undefined;
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      if (req.body !== undefined && typeof req.body === 'object') {
        body = JSON.stringify(req.body); // already parsed by express.json()
      } else {
        let text = '';
        const decoder = new TextDecoder();
        try {
          for await (const chunk of req) text += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
        } catch {
          return; // the client went away while it was still sending
        }
        body = text;
      }
    }

    const response = await handler(
      new Request(`http://${headers.get('host') ?? 'localhost'}${req.url ?? '/'}`, { method, headers, body, signal: controller.signal }),
    );

    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.flushHeaders?.();
    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      } catch {
        /* client went away */
      }
    }
    res.end();
  };
}
