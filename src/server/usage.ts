/**
 * Token usage and per-user rate limits for the server handler.
 */
import type { ProviderName } from '../providers';
import type { ChatUsage } from '../types';

type Json = Record<string, any>;

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Tracks one provider response's token counts from its SSE events (counts are cumulative, so the latest wins). */
export function createUsageMeter(provider: ProviderName) {
  const usage: ChatUsage = { inputTokens: 0, outputTokens: 0 };
  let seen = false;
  const set = (key: keyof ChatUsage, value: number | undefined) => {
    if (value === undefined) return;
    seen = true;
    usage[key] = value;
  };
  return {
    push(data: string) {
      let obj: Json;
      try {
        obj = JSON.parse(data);
      } catch {
        return;
      }
      if (!obj || typeof obj !== 'object') return;
      if (provider === 'anthropic') {
        const u = obj.type === 'message_start' ? obj.message?.usage : obj.type === 'message_delta' ? obj.usage : undefined;
        if (!u) return;
        const cacheRead = num(u.cache_read_input_tokens);
        const cacheWrite = num(u.cache_creation_input_tokens);
        const input = num(u.input_tokens);
        if (input !== undefined) set('inputTokens', input + (cacheRead ?? 0) + (cacheWrite ?? 0));
        if (cacheRead !== undefined) set('cachedInputTokens', cacheRead);
        if (cacheWrite !== undefined) set('cacheWriteTokens', cacheWrite);
        set('outputTokens', num(u.output_tokens));
      } else if (provider === 'gemini') {
        const u = obj.usageMetadata;
        if (!u) return;
        set('inputTokens', num(u.promptTokenCount));
        const thoughts = num(u.thoughtsTokenCount);
        const candidates = num(u.candidatesTokenCount);
        if (candidates !== undefined || thoughts !== undefined) set('outputTokens', (candidates ?? 0) + (thoughts ?? 0));
        set('reasoningTokens', thoughts);
        set('cachedInputTokens', num(u.cachedContentTokenCount));
      } else {
        // Chat Completions (with stream_options.include_usage) or the Responses API.
        const u = obj.usage ?? obj.response?.usage;
        if (!u) return;
        set('inputTokens', num(u.prompt_tokens) ?? num(u.input_tokens));
        set('outputTokens', num(u.completion_tokens) ?? num(u.output_tokens));
        set('cachedInputTokens', num(u.prompt_tokens_details?.cached_tokens) ?? num(u.input_tokens_details?.cached_tokens));
        set('reasoningTokens', num(u.completion_tokens_details?.reasoning_tokens) ?? num(u.output_tokens_details?.reasoning_tokens));
      }
    },
    result(): ChatUsage | undefined {
      return seen ? { ...usage } : undefined;
    },
  };
}

export function addUsage(a: ChatUsage | undefined, b: ChatUsage | undefined): ChatUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const sum = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0));
  const out: ChatUsage = { inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens };
  const cached = sum(a.cachedInputTokens, b.cachedInputTokens);
  const written = sum(a.cacheWriteTokens, b.cacheWriteTokens);
  if (written !== undefined) out.cacheWriteTokens = written;
  const reasoning = sum(a.reasoningTokens, b.reasoningTokens);
  if (cached !== undefined) out.cachedInputTokens = cached;
  if (reasoning !== undefined) out.reasoningTokens = reasoning;
  return out;
}

// ---------------------------------------------------------------------------
// Rate limits

/** Counts requests per key in fixed windows. Bring your own (Redis, KV, a database) for multiple server instances. */
export type RateLimitStore = {
  /** Count one request for `key` and return how many there have been this window, and when it resets (ms timestamp). */
  hit(key: string, windowMs: number): { count: number; resetAt: number } | Promise<{ count: number; resetAt: number }>;
};

export type RateLimitOptions = {
  /** Replies allowed per key per window. */
  max: number;
  /** Window length. Default one hour. */
  windowMs?: number;
  /**
   * Who a request belongs to, e.g. your user id from the session. Default: the Authorization
   * header, else the client IP (x-forwarded-for / cf-connecting-ip / x-real-ip).
   */
  key?: (request: Request) => string | Promise<string>;
  /** Default: in memory, per server instance. */
  store?: RateLimitStore;
  /** What the user sees when they hit the limit. Default: "You've reached the message limit. Try again in N minutes." */
  message?: string | ((retryAfterSeconds: number) => string);
};

/** In-memory fixed-window counter. Fine for one server instance; serverless platforms need a shared store. */
export function createMemoryRateLimitStore(): RateLimitStore {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    hit(key, windowMs) {
      const now = Date.now();
      if (windows.size > 10_000) for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
      const current = windows.get(key);
      const window = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs };
      window.count += 1;
      windows.set(key, window);
      return { count: window.count, resetAt: window.resetAt };
    },
  };
}

export function defaultRateLimitKey(request: Request): string {
  const auth = request.headers.get('authorization');
  if (auth) return `auth:${auth}`;
  const ip =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-real-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return ip ? `ip:${ip}` : 'anonymous';
}

// One shared in-memory store, so options rebuilt per request (createChatHandlerFromEnv) still count together.
const sharedStore = createMemoryRateLimitStore();

/**
 * Undefined when allowed; otherwise the message and seconds until the window resets.
 * `apart`: for requests that don't use up a reply (continuing a paused one, naming a chat). They have
 * their own count, with room for `perReply` of them per reply, so they can't be sent without end.
 */
export async function checkRateLimit(options: RateLimitOptions, request: Request, apart?: { name: string; perReply: number }): Promise<{ message: string; retryAfter: number } | undefined> {
  const store = options.store ?? sharedStore;
  const windowMs = options.windowMs ?? 60 * 60 * 1000;
  const key = options.key ? await options.key(request) : defaultRateLimitKey(request);
  const max = apart ? options.max * apart.perReply : options.max;
  const { count, resetAt } = await store.hit(`${options.max}/${windowMs}:${key}${apart ? `:${apart.name}` : ''}`, windowMs);
  if (count <= max) return undefined;
  const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  const message =
    typeof options.message === 'function'
      ? options.message(retryAfter)
      : options.message ?? `You've reached the message limit. Try again in ${minutes === 1 ? '1 minute' : `${minutes} minutes`}.`;
  return { message, retryAfter };
}
