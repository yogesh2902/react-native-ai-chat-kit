import { prepareConversation } from '../memory';
import type { ToolDefinition } from '../providers';
import type { ChatChunk, ChatMessage, ChatTransport } from '../types';
import { createAsyncQueue } from './asyncQueue';
import { createSSEDecoder, parseAuto, type StreamParser } from './parsers';
import { createEndingWatch } from './ending';
import { ChatRequestError, readLimit, readQuota } from './errors';

export type SimpleAttachment = { mimeType: string; data: string; name?: string };
/** A tool call in an assistant message, with the user's decision for tools that needed approval. */
export type SimpleToolCall = {
  id: string;
  name: string;
  approval?: 'pending' | 'approved' | 'denied';
  /** Hands a paused reply back to the built-in server (see ToolCallPart.resumeToken). */
  resumeToken?: string;
  /** What one of the app's own tools returned, for the reply that is waiting for it. */
  result?: unknown;
  error?: string;
};
export type SimpleMessage = {
  role: ChatMessage['role'];
  content: string;
  attachments?: SimpleAttachment[];
  toolCalls?: SimpleToolCall[];
};

const MAX_RESULT_CHARS = 2000;
const resultText = (value: unknown) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text && text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}…` : text;
};

const SENDABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']);

/**
 * Convert rich messages to the `{ role, content, attachments? }` shape the
 * server handler and provider adapters expect. Images and PDFs become base64
 * attachments; text documents are inlined into `content`.
 */
export function toSimpleMessages(messages: ChatMessage[]): SimpleMessage[] {
  const out: SimpleMessage[] = [];
  for (const [index, m] of messages.entries()) {
    const latest = index === messages.length - 1;
    const texts: string[] = [];
    const attachments: SimpleAttachment[] = [];
    const toolCalls: SimpleToolCall[] = [];
    for (const part of m.parts) {
      if (part.type === 'text') texts.push(part.text);
      else if (part.type === 'tool-call') {
        toolCalls.push({
          id: part.id,
          name: part.name,
          ...(part.approval ? { approval: part.approval } : {}),
          ...(part.resumeToken ? { resumeToken: part.resumeToken } : {}),
          // Only the reply waiting for it needs the full result; earlier ones carry a short note below.
          ...(latest && part.runsInApp && part.result !== undefined ? { result: part.result } : {}),
          ...(latest && part.runsInApp && part.error ? { error: part.error } : {}),
        });
        // Tell the model what the user decided, and what tools returned, in earlier turns.
        if (part.approval === 'approved' || part.approval === 'denied') texts.push(`\n[Tool "${part.name}" was ${part.approval} by the user.]\n`);
        if (part.state === 'done' && part.result !== undefined) texts.push(`\n[Tool "${part.name}" returned: ${resultText(part.result)}]\n`);
      }
      else if (part.type === 'image') {
        if (part.base64) attachments.push({ mimeType: part.mimeType ?? 'image/jpeg', data: part.base64, ...(part.name ? { name: part.name } : {}) });
        else texts.push('[An image was shared here but is no longer available.]');
      } else if (part.type === 'file') {
        if (part.text !== undefined) texts.push(`<document name="${part.name}">\n${part.text}\n</document>`);
        else if (part.base64 && SENDABLE.has(part.mimeType)) attachments.push({ mimeType: part.mimeType, data: part.base64, name: part.name });
        else texts.push(`[Attached file "${part.name}" (${part.mimeType}) could not be read.]`);
      }
    }
    // The answers come back as the user's next message; this is what they answer.
    if (m.form) texts.push(`\n[Showed a form${m.form.title ? ` "${m.form.title}"` : ''} asking for: ${m.form.fields.map((f) => f.label).join(', ')}]`);
    // Put documents before the user's own words, which reads best for models.
    const docs = texts.filter((t) => t.startsWith('<document') || t.startsWith('[A'));
    const words = texts.filter((t) => !docs.includes(t));
    // A quote reply tells the model which earlier message the user means.
    const quote = m.replyTo?.text.trim()
      ? `> ${m.replyTo.text.trim().replace(/\n/g, '\n> ')}\n\n(Replying to the quoted ${m.replyTo.role === 'user' ? 'message' : 'part of your answer'} above.)`
      : '';
    const content = [...docs, quote, words.join('')].filter((t) => t.trim()).join('\n\n');
    if (!content && attachments.length === 0 && toolCalls.length === 0) continue;
    out.push({
      role: m.role,
      content,
      ...(attachments.length ? { attachments } : {}),
      ...(m.role === 'assistant' && toolCalls.length ? { toolCalls } : {}),
    });
  }
  return out;
}

/** Besides the messages: the picked model and the app's own tools, if any. */
export type StreamRequestInfo = { model?: string; tools?: ToolDefinition[] };

export type StreamTransportOptions = {
  /** Your backend endpoint. Never call an LLM provider directly with a secret key from a mobile app. */
  url: string | ((request: StreamRequestInfo) => string);
  method?: 'POST' | 'PUT';
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /**
   * Build the request body. Defaults to `{ messages: [{ role, content }], model?, tools? }`,
   * where `model` is the one picked in the model picker and `tools` describes the app's own tools (if any).
   * In long chats, once the server has summarized the older messages: `{ memory: { summary }, messages }`, with only the newer ones.
   */
  body?: (messages: ChatMessage[], request: StreamRequestInfo) => unknown;
  /**
   * `sse` (default): Server-Sent Events, parsed with `parser`.
   * `text`: a plain text stream where every byte is assistant text.
   */
  format?: 'sse' | 'text';
  /** Defaults to `parseAuto`, which understands OpenAI, Anthropic, AI SDK and this library's format. */
  parser?: StreamParser;
};

/**
 * Streams a response over XMLHttpRequest. XHR progress events deliver text
 * incrementally on iOS, Android and web without polyfills, which `fetch` in
 * React Native does not do out of the box.
 */
export function createStreamTransport(options: StreamTransportOptions): ChatTransport {
  const { method = 'POST', format = 'sse', parser = parseAuto } = options;

  return async function* streamTransport({ messages, signal, model, tools }) {
    const url = typeof options.url === 'function' ? options.url({ model, tools }) : options.url;
    const headers =
      typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
    if (signal.aborted) return;

    const conversation = options.body ? undefined : prepareConversation(messages);
    const body = options.body
      ? options.body(messages, { model, tools })
      : { ...conversation!.body, ...(model ? { model } : {}), ...(tools?.length ? { tools } : {}) };

    const queue = createAsyncQueue<ChatChunk>();
    const decoder = createSSEDecoder();
    const ending = createEndingWatch();
    const xhr = new XMLHttpRequest();
    let seen = 0;

    const emit = (events: { event?: string; data: string }[]) => {
      for (const e of events) {
        ending.see(e.data);
        for (const chunk of parser(e.data, e.event)) {
          queue.push(chunk.type === 'memory' ? { ...chunk, memory: conversation?.remember(chunk.summary, chunk.messages) } : chunk);
        }
      }
    };

    const readNew = () => {
      if (xhr.status >= 400) return; // error bodies are reported in onload
      const text = xhr.responseText ?? '';
      if (text.length <= seen) return;
      const fresh = text.slice(seen);
      seen = text.length;
      if (format === 'text') queue.push({ type: 'text-delta', text: fresh });
      else emit(decoder.push(fresh));
    };

    xhr.open(method, url);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('Accept', format === 'sse' ? 'text/event-stream' : 'text/plain');
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);

    xhr.onprogress = readNew;
    xhr.onload = () => {
      if (xhr.status >= 400) {
        const raw = xhr.responseText ?? '';
        // The server's own message (e.g. a rate limit) reads better than the raw response.
        let message: string | undefined;
        let parsed: any;
        try {
          parsed = JSON.parse(raw);
          const error = parsed?.error;
          message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : undefined;
        } catch {
          /* not JSON */
        }
        const detail = raw.slice(0, 300);
        queue.fail(
          new ChatRequestError(message ?? `Request failed (${xhr.status})${detail ? `: ${detail}` : ''}`, {
            status: xhr.status,
            limit: readLimit(parsed?.limit),
            quota: readQuota(parsed?.quota),
          }),
        );
        return;
      }
      readNew();
      if (format === 'sse') emit(decoder.end());
      // iOS can report a dropped connection as a normal end.
      if (ending.wasCut()) queue.fail(new Error('Network request failed'));
      else queue.end();
    };
    xhr.onerror = () => queue.fail(new Error('Network request failed'));
    xhr.ontimeout = () => queue.fail(new Error('Request timed out'));

    const onAbort = () => {
      xhr.abort();
      queue.end();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    xhr.send(JSON.stringify(body));

    try {
      yield* queue;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (xhr.readyState !== 4) xhr.abort();
    }
  };
}
