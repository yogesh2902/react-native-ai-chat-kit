import type { ChatForm } from './forms';
import type { ToolDefinition } from './providers';
import type { SavedMemory } from './userMemory';

export type ChatRole = 'user' | 'assistant' | 'system';

export type ToolCallState = 'running' | 'done' | 'error' | 'awaiting-approval' | 'denied';

export type TextPart = { type: 'text'; text: string };

export type ToolCallPart = {
  type: 'tool-call';
  id: string;
  name: string;
  /** Human-friendly label shown on the card, e.g. "Searching flights…" */
  label?: string;
  args?: unknown;
  state: ToolCallState;
  result?: unknown;
  error?: string;
  /** Tools that need the user's OK: 'pending' until they tap Approve or Deny. */
  approval?: 'pending' | 'approved' | 'denied';
  /** What the user is asked to approve, e.g. "Hold 1 seat on Akasa for ₹3,980?" */
  approvalMessage?: string;
  /**
   * Opaque, signed state from the built-in server, sent back with the user's decision
   * so the server can continue the reply. Apps don't need to read it.
   */
  resumeToken?: string;
  /** This tool runs in the app (`useChat({ tools })`), not on the server. */
  runsInApp?: boolean;
};

export type ImagePart = {
  type: 'image';
  uri: string;
  /** Matches progressive previews of a generated image to the final one. */
  id?: string;
  /** Description for screen readers. */
  alt?: string;
  width?: number;
  height?: number;
  mimeType?: string;
  /** Image data sent to the model (already optimized). */
  base64?: string;
  name?: string;
};

export type FilePart = {
  type: 'file';
  name: string;
  mimeType: string;
  size?: number;
  uri?: string;
  /** For PDFs: data sent to the model. */
  base64?: string;
  /** For text documents (txt, md, csv, json…): the contents, inlined into the prompt. */
  text?: string;
};

/** The model's reasoning ("thinking") before or between its answer. Shown collapsed above the reply. */
export type ReasoningPart = {
  type: 'reasoning';
  text: string;
  /** When the reasoning started arriving (ms since epoch). */
  startedAt?: number;
  /** How long the model thought, set once the answer starts. */
  durationMs?: number;
};

export type MessagePart = TextPart | ReasoningPart | ToolCallPart | ImagePart | FilePart;

/** A web page or document the reply is based on (web search, RAG, citations). */
export type ChatSource = {
  /** Where it opens. Sources without a URL show as plain chips. */
  url?: string;
  title?: string;
  /** A short quote from the source. */
  snippet?: string;
  id?: string;
};

/** An earlier answer kept when a reply is regenerated. */
export type MessageVersion = {
  parts: MessagePart[];
  createdAt: number;
  status?: MessageStatus;
  error?: string;
  rating?: 'up' | 'down';
  ratingReason?: string;
  suggestions?: string[];
  quickReplies?: string[];
  form?: ChatForm;
  remembered?: SavedMemory[];
  sources?: ChatSource[];
  model?: string;
};

/** An earlier wording of an edited user message, with the conversation that followed it. */
export type MessageBranch = {
  parts: MessagePart[];
  createdAt: number;
  replyTo?: ReplyReference;
  command?: { name: string; input: string };
  /** The messages that came after it in that branch. */
  following: ChatMessage[];
};

/** The message a user is replying to (quote reply). */
export type ReplyReference = {
  id: string;
  role: ChatRole;
  /** The quoted text, shortened. */
  text: string;
};

/** An image or document picked in the composer, ready to send. */
export type ChatAttachment = {
  id: string;
  kind: 'image' | 'file';
  uri: string;
  name: string;
  mimeType: string;
  /** Bytes after optimization. */
  size?: number;
  /** Bytes before optimization (images). */
  originalSize?: number;
  width?: number;
  height?: number;
  base64?: string;
  text?: string;
};

/** 'queued': written while offline, sent automatically when the connection returns. */
export type MessageStatus = 'streaming' | 'done' | 'error' | 'stopped' | 'queued';

export type ChatMessage = {
  id: string;
  role: ChatRole;
  parts: MessagePart[];
  createdAt: number;
  status?: MessageStatus;
  error?: string;
  /** The user's thumbs up/down on an assistant reply. */
  rating?: 'up' | 'down';
  /** Why the user rated a reply down, if they picked a reason (see `feedbackReasons`). */
  ratingReason?: string;
  /** Follow-up prompts offered under an assistant reply. */
  suggestions?: string[];
  /** Answers offered as buttons for a question in the reply (quick replies). Tapping one sends it. */
  quickReplies?: string[];
  /** A form shown under the reply. Submitting it sends the answers as the user's next message. */
  form?: ChatForm;
  /** The server is still working on this reply, or finished it without us: where to go on (`background`). */
  reply?: { id: string; next: number };
  /** What the assistant noted about the user during this reply (`userMemory` on the server). */
  remembered?: SavedMemory[];
  /** Failed replies: the user's plan was the reason, so an upgrade would help. */
  limit?: ChatLimit;
  /** Pages or documents the reply cites. */
  sources?: ChatSource[];
  /** Other answers to the same question (from Regenerate). The current one lives in the message itself. */
  versions?: MessageVersion[];
  /** Position of the current answer among all versions (0-based). Total = versions.length + 1. */
  versionIndex?: number;
  /** User messages: the message being quoted. */
  replyTo?: ReplyReference;
  /** User messages sent with a slash command: what was typed (`/summarize …`). The text part holds the full prompt. */
  command?: { name: string; input: string };
  /** User messages: other wordings from edits, each with its own conversation. The current one lives in the message. */
  branches?: MessageBranch[];
  /** Position of the current wording among all branches (0-based). Total = branches.length + 1. */
  branchIndex?: number;
  /** Assistant messages: the model that wrote the reply. */
  model?: string;
  /** Assistant messages: why the reply ended. 'length' means it was cut off by the token limit. */
  finishReason?: FinishReason;
  /** Assistant messages: a summary of older messages the server made during this reply (`memory` on the server). */
  memory?: ChatMemory;
  /** Assistant messages: tokens used, when the server sends them (`sendUsage`). */
  usage?: ChatUsage;
};

/** Stands for the start of a long conversation, so it doesn't have to be sent again. */
export type ChatMemory = {
  summary: string;
  /** Id of the last message it covers. */
  through: string;
  /** Fingerprint of the covered messages: if one changes, the summary is no longer used. */
  key: string;
};

/** What is left of the user's plan. `null`: unlimited. */
export type ChatQuota = {
  /** The plan's name on your server, e.g. 'free'. */
  plan?: string;
  limit: number | null;
  remaining: number | null;
  /** When the count starts again (ms since epoch). */
  resetAt?: number;
};

/** Why the plan stopped a reply: its messages are used up, or it doesn't include the picked model. */
export type ChatLimit = 'messages' | 'model';

/** Tokens a reply used (summed over every model call it took). */
export type ChatUsage = {
  inputTokens: number;
  outputTokens: number;
  /** Input tokens served from the provider's prompt cache. */
  cachedInputTokens?: number;
  /** Input tokens written to the prompt cache (Claude). */
  cacheWriteTokens?: number;
  /** Output tokens spent on reasoning (included in outputTokens). */
  reasoningTokens?: number;
};

/** Why a reply ended. 'length': cut off by the token limit; 'tool-calls': paused for tools. */
export type FinishReason = 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'other';

/**
 * A single event emitted by a transport while the assistant is responding.
 * Transports adapt any provider (OpenAI, Anthropic, your backend…) into these.
 */
export type ChatChunk =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call-start'; id: string; name: string; label?: string; args?: unknown }
  | { type: 'tool-call-end'; id: string; result?: unknown; error?: string }
  /**
   * The model wants to run a tool that needs the user's OK. The reply pauses on
   * Approve / Deny; the choice is sent back with the conversation and the reply continues.
   */
  | { type: 'tool-approval-request'; id: string; name: string; label?: string; args?: unknown; message?: string; resumeToken?: string }
  /**
   * The model wants to run one of the app's own tools (`useChat({ tools })`). The stream ends here;
   * the app runs the tool and sends the conversation again with the result on the tool part.
   */
  | { type: 'app-tool-call'; id: string; name: string; label?: string; args?: unknown; resumeToken?: string }
  /** Follow-up prompts to show as chips under the reply. */
  | { type: 'suggestions'; suggestions: string[] }
  /**
   * An image in the reply (e.g. generated by the model): a URL or base64 data.
   * Send several with the same `id` to show progressive previews; the last one wins.
   */
  | { type: 'image'; id?: string; url?: string; base64?: string; mimeType?: string; alt?: string; width?: number; height?: number }
  /** Reasoning / thinking text, shown in a collapsible block above the answer. */
  | { type: 'reasoning-delta'; text: string }
  /** A source the answer cites. Duplicate URLs are ignored. */
  | { type: 'source'; source: ChatSource }
  /** Why the reply ended. Send 'length' when it was cut off, so the app can offer Continue. */
  | { type: 'finish'; reason: FinishReason }
  /** Tokens the reply used. */
  | { type: 'usage'; usage: ChatUsage }
  /**
   * A summary of the first `messages` messages of the request. `createStreamTransport` fills in
   * `memory`, and sends the summary instead of those messages from then on.
   */
  | { type: 'memory'; summary: string; messages: number; memory?: ChatMemory }
  /** Answers to offer as buttons (quick replies), e.g. ['Window', 'Aisle']. */
  | { type: 'quick-replies'; replies: string[] }
  /** A form to show under the reply. */
  | { type: 'form'; form: ChatForm }
  /** The assistant saved a fact about the user for later chats. */
  | { type: 'memory-saved'; memory: SavedMemory }
  /** This reply also runs on the server. `next`: the event to go on from after a dropped connection; `done`: all of it is here. */
  | { type: 'reply'; id: string; next: number; done?: boolean }
  /** What is left of the user's plan. `useChat` keeps it as `quota`. */
  | { type: 'quota'; quota: ChatQuota }
  | { type: 'error'; message: string };

export type TransportRequest = {
  /** Full conversation so far, including the new user message. */
  messages: ChatMessage[];
  /** Aborted when the user taps Stop or the component unmounts. */
  signal: AbortSignal;
  /** The model picked in the model picker (`useChat({ model })`), if any. */
  model?: string;
  /** Tools the app can run (`useChat({ tools })`): name, description and JSON Schema. */
  tools?: ToolDefinition[];
  /** Go on with a reply that runs on the server, instead of asking for a new one. */
  resume?: { id: string; next: number };
  /** The saved chat this belongs to, for notifications. */
  chatId?: string;
};

/** A transport turns a conversation into a stream of chunks. */
export type ChatTransport = ((request: TransportRequest) => AsyncIterable<ChatChunk>) & {
  /** Transports whose replies go on without the app: the user tapped Stop, or got the reply. */
  background?: { stop: (replyId: string) => void; seen: (replyId: string) => void };
};

export type ChatStatus = 'idle' | 'streaming' | 'error';

/** Concatenate all text parts of a message. */
export function getMessageText(message: ChatMessage): string {
  let out = '';
  for (const part of message.parts) if (part.type === 'text') out += part.text;
  return out;
}
