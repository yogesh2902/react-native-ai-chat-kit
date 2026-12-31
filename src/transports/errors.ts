import type { ChatLimit, ChatQuota } from '../types';

/** The server refused a request. `limit` says when it was the user's plan. */
export class ChatRequestError extends Error {
  readonly status: number;
  readonly limit?: ChatLimit;
  readonly quota?: ChatQuota;
  constructor(message: string, details: { status: number; limit?: ChatLimit; quota?: ChatQuota }) {
    super(message);
    this.name = 'ChatRequestError';
    this.status = details.status;
    this.limit = details.limit;
    this.quota = details.quota;
  }
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : null);

export function readQuota(raw: unknown): ChatQuota | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const q = raw as Record<string, unknown>;
  return {
    limit: count(q.limit),
    remaining: count(q.remaining),
    ...(typeof q.plan === 'string' ? { plan: q.plan } : {}),
    ...(typeof q.resetAt === 'number' ? { resetAt: q.resetAt } : {}),
  };
}

export const readLimit = (raw: unknown): ChatLimit | undefined => (raw === 'messages' || raw === 'model' ? raw : undefined);
