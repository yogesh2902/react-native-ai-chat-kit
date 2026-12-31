/**
 * Token usage and per-user rate limits for the server handler.
 */
import type { ProviderName } from '../providers';
import type { ChatQuota, ChatUsage } from '../types';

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

/** What one plan allows. */
export type PlanLimits = {
  /** Replies per window. `Infinity`: no limit. */
  max: number;
  /** Window length. Default: `windowMs` of the rate limit, else one hour. */
  windowMs?: number;
  /** Models from the picker this plan may use. Default: all of the server's `models`. The main `model` always works. */
  models?: string[];
  /** What the user sees when they hit the limit. */
  message?: string | ((retryAfterSeconds: number) => string);
};

export type RateLimitOptions = {
  /** Replies allowed per key per window. Not needed with `plans`. */
  max?: number;
  /** Window length. Default one hour. */
  windowMs?: number;
  /** Different limits per plan, by name: `{ free: { max: 20 }, pro: { max: Infinity } }`. Needs `plan`. */
  plans?: Record<string, PlanLimits>;
  /** The user's plan, looked up on your server (your database, RevenueCat, Stripe…). Never trust one the app sends. */
  plan?: (request: Request) => string | Promise<string>;
  /** Tell the app how many replies are left (`quota` in useChat). Default: true with `plans`, else false. */
  sendQuota?: boolean;
  /**
   * Who a request belongs to, e.g. your user id from the session. Default: the Authorization
   * header, else the client IP (x-forwarded-for / cf-connecting-ip / x-real-ip).
   */
  key?: (request: Request) => string | Promise<string>;
  /** Default: in memory, per server instance. */
  store?: RateLimitStore;
  /** What the user sees when they hit the limit. Default: "You've reached the message limit. Try again in 3 hours." */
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

/** The limits that apply to this request. Throws if the setup is wrong, rather than letting everyone through. */
export async function limitsFor(options: RateLimitOptions, request: Request): Promise<PlanLimits & { plan?: string }> {
  if (options.plans) {
    const plan = await options.plan?.(request);
    if (typeof plan !== 'string' || !Object.prototype.hasOwnProperty.call(options.plans, plan)) {
      throw new Error(`rateLimit.plan returned ${JSON.stringify(plan)}, which is not one of rateLimit.plans (${Object.keys(options.plans).join(', ')}).`);
    }
    return { windowMs: options.windowMs, message: options.message, ...options.plans[plan]!, plan };
  }
  if (typeof options.max !== 'number') throw new Error('rateLimit needs `max`, or `plans` with `plan`.');
  return { max: options.max, windowMs: options.windowMs, message: options.message };
}

function waitText(seconds: number): string {
  const say = (n: number, unit: string) => (n === 1 ? `1 ${unit}` : `${n} ${unit}s`);
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 120) return say(minutes, 'minute');
  const hours = Math.ceil(minutes / 60);
  return hours < 48 ? say(hours, 'hour') : say(Math.ceil(hours / 24), 'day');
}

/**
 * Count this request. `blocked` when it's over the limit, with the message and the seconds until the window resets.
 * `apart`: for requests that don't use up a reply (continuing a paused one, naming a chat). They have
 * their own count, with room for `perReply` of them per reply, so they can't be sent without end.
 */
export async function checkRateLimit(
  options: RateLimitOptions,
  request: Request,
  apart?: { name: string; perReply: number },
  limits?: PlanLimits & { plan?: string },
): Promise<{ quota?: ChatQuota; blocked?: { message: string; retryAfter: number } }> {
  const { plan, max: perWindow, windowMs = 60 * 60 * 1000, message: custom } = limits ?? (await limitsFor(options, request));
  const tell = !apart && (options.sendQuota ?? !!options.plans);
  const named = plan ? { plan } : {};
  if (perWindow === Infinity) return tell ? { quota: { ...named, limit: null, remaining: null } } : {};

  const store = options.store ?? sharedStore;
  const key = options.key ? await options.key(request) : defaultRateLimitKey(request);
  const max = apart ? perWindow * apart.perReply : perWindow;
  const { count, resetAt } = await store.hit(`${plan ? `${plan}/` : ''}${perWindow}/${windowMs}:${key}${apart ? `:${apart.name}` : ''}`, windowMs);
  const quota = tell ? { quota: { ...named, limit: max, remaining: Math.max(0, max - count), resetAt } } : {};
  if (count <= max) return quota;
  const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  const message = typeof custom === 'function' ? custom(retryAfter) : custom ?? `You've reached the message limit. Try again in ${waitText(retryAfter)}.`;
  return { ...quota, blocked: { message, retryAfter } };
}
