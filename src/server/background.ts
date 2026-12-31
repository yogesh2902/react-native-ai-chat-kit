/**
 * Replies that finish without the app: the server keeps going when the connection drops, stores what it
 * wrote, hands it over when the app is back, and can send a notification if the user isn't there.
 */
import { runner, tableName, type PostgresOptions } from './database';
import { json, jsonError } from './http';

export type StoredReply = {
  /** The events from the position asked for. */
  events: string[];
  done: boolean;
  stopped: boolean;
  seen: boolean;
  /** Changes with every write, so readers can tell that the server is still working. */
  version: number;
};

/** Where running replies are kept for a while. `id` already contains the user's id. */
export type ReplyStore = {
  /** False if this id exists already. A good moment to delete replies older than a day. */
  create(id: string): Promise<boolean>;
  /** Add events (single lines of JSON). `done`: that was all. Called without events now and then, as a sign of life. */
  append(id: string, events: string[], done: boolean): Promise<void>;
  read(id: string, from: number): Promise<StoredReply | null>;
  mark(id: string, flag: 'stopped' | 'seen'): Promise<void>;
};

export type FinishedReply = {
  userId: string;
  /** The push token the app sent with the question, if the user allowed notifications. */
  pushToken?: string;
  /** Which chat it belongs to (useChatSessions sends this). */
  chatId?: string;
  /** The answer as plain-ish text, or '' if it only asks for something. */
  text: string;
  /** The reply waits for the user (Approve / Deny, a form, or a tool that runs in the app). */
  needsUser: boolean;
  failed: boolean;
};

export type BackgroundOptions = {
  /** Who is asking, from your own session or token. Return nothing and the reply works the ordinary way. */
  userId: (request: Request) => string | null | undefined | Promise<string | null | undefined>;
  /** Default: in memory, which is right for one long-running server. With several, or serverless, pass a shared one. */
  store?: ReplyStore;
  /** Called when a reply finished and the app didn't pick it up, e.g. `createExpoPush()`. */
  notify?: (reply: FinishedReply) => void | Promise<void>;
  /** How long the app has to say it got the reply before `notify` is called. Default 5000 ms. */
  graceMs?: number;
  /** Serverless: keeps the function alive after the response, e.g. `waitUntil` from '@vercel/functions'. */
  waitUntil?: (work: Promise<unknown>) => void;
};

const FLUSH_MS = 400;
const HEARTBEAT_MS = 10_000;
/** A reply without a sign of life for this long has died with its server. */
const DEAD_MS = 45_000;
const REPLY_ID = /^[A-Za-z0-9_-]{16,100}$/;

const encoder = new TextEncoder();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const event = (n: number, data: string) => encoder.encode(`id: ${n}\ndata: ${data}\n\n`);
const errorEvent = (message: string) => JSON.stringify({ type: 'error', message });
const log = (e: unknown) => console.error('[react-native-ai-chat-kit/server] background reply:', e);

type Info = { id: string; pushToken?: string; chatId?: string };
const shortText = (v: unknown, max: number) => (typeof v === 'string' && v && v.length <= max ? v : undefined);

export function readReplyInfo(raw: unknown): Info | undefined {
  const r = raw as Record<string, unknown> | null | undefined;
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !REPLY_ID.test(r.id)) return undefined;
  const pushToken = shortText(r.pushToken, 300);
  const chatId = shortText(r.chatId, 200);
  return { id: r.id, ...(pushToken ? { pushToken } : {}), ...(chatId ? { chatId } : {}) };
}

/** The same request with another abort signal: the reply must outlive the connection it came in on. */
export function withSignal(request: Request, signal: AbortSignal): Request {
  return new Proxy(request, {
    get(target, key) {
      if (key === 'signal') return signal;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** Replies running in this process, so Stop works at once. */
const running = new Map<string, AbortController>();
let sharedStore: ReplyStore | undefined;
const storeOf = (options: BackgroundOptions) => options.store ?? (sharedStore ??= createMemoryReplyStore());
const keyOf = (userId: string, id: string) => `${encodeURIComponent(userId)}/${id}`;

/**
 * Take over a reply: read it to its end whatever happens to the client, store it, and pass it on to the
 * client while it is there.
 */
export async function keepRunning(options: BackgroundOptions, userId: string, info: Info, cors: Record<string, string>, start: (signal: AbortSignal) => Promise<Response>): Promise<Response> {
  const store = storeOf(options);
  const key = keyOf(userId, info.id);
  // Registered before the model is asked: an app that reconnects early must find it, not ask again.
  try {
    if (!(await store.create(key))) return jsonError(409, 'This reply id was already used.', cors);
  } catch (e) {
    log(e);
    return jsonError(503, 'Could not start the reply. Try again.', cors);
  }
  const abort = new AbortController();
  running.set(key, abort);
  let reply: Response;
  try {
    reply = await start(abort.signal);
  } catch (e) {
    running.delete(key);
    await store.append(key, [errorEvent('The reply failed.')], true).catch(log);
    throw e;
  }
  if (!reply.ok || !reply.body) {
    // Refused (over a limit, not valid…). The app gets the reason now; if it is gone, it finds it later.
    running.delete(key);
    const why = (await reply.clone().json().catch(() => null)) as { error?: unknown } | null;
    await store.append(key, [errorEvent(typeof why?.error === 'string' ? why.error : 'The reply failed.')], true).catch(log);
    return reply;
  }

  let client: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      client = controller;
    },
    cancel() {
      client = undefined;
    },
  });
  const toClient = (action: (c: ReadableStreamDefaultController<Uint8Array>) => void) => {
    if (!client) return;
    try {
      action(client);
    } catch {
      client = undefined;
    }
  };

  const work = async () => {
    const finished: FinishedReply = { userId, text: '', needsUser: false, failed: false, ...(info.pushToken ? { pushToken: info.pushToken } : {}), ...(info.chatId ? { chatId: info.chatId } : {}) };
    let position = 0;
    let waiting: string[] = [];
    let lastWrite = Date.now();
    let stopped = false;
    const add = (data: string) => {
      const n = position++;
      waiting.push(data);
      toClient((c) => c.enqueue(event(n, data)));
      try {
        const e = JSON.parse(data) as { type?: string; text?: string };
        if (e.type === 'text-delta') finished.text += e.text ?? '';
        else if (e.type === 'error') finished.failed = true;
        else if (e.type === 'tool-approval-request' || e.type === 'app-tool-call' || e.type === 'form' || e.type === 'quick-replies') finished.needsUser = true;
      } catch {
        /* not ours to judge */
      }
    };
    const write = async (done: boolean) => {
      const events = waiting;
      waiting = [];
      lastWrite = Date.now();
      await store.append(key, events, done);
    };

    // Writing goes on beside reading, so a slow database never slows the reply down.
    let reading = true;
    const writer = (async () => {
      while (reading) {
        await sleep(FLUSH_MS);
        try {
          if (waiting.length || Date.now() - lastWrite > HEARTBEAT_MS) await write(false);
          if (!stopped && (await store.read(key, position))?.stopped) {
            stopped = true;
            abort.abort();
          }
        } catch (e) {
          log(e);
        }
      }
    })();

    const decoder = new TextDecoder();
    let buffer = '';
    try {
      const reader = reply.body!.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop()!;
        for (const block of blocks) if (block.startsWith('data: ')) add(block.slice(6));
      }
    } catch (e) {
      if (!abort.signal.aborted) {
        log(e);
        add(errorEvent('The reply was interrupted.'));
      }
    }
    reading = false;
    stopped ||= abort.signal.aborted;
    toClient((c) => c.close());
    running.delete(key);
    await writer;
    await write(true).catch(log);
    if (stopped || !options.notify) return;
    await sleep(options.graceMs ?? 5000);
    if ((await store.read(key, position).catch(() => null))?.seen) return;
    await options.notify(finished);
  };
  const promise = work().catch(log);
  options.waitUntil?.(promise);
  return new Response(stream, { status: reply.status, headers: reply.headers });
}

/** `{ reply: { op: 'resume' | 'stop' | 'seen', id, from? } }`: the app comes back to a reply. */
export async function handleReply(options: BackgroundOptions | undefined, raw: unknown, request: Request, headers: Record<string, string>, cors: Record<string, string>): Promise<Response> {
  if (!options) return jsonError(404, 'Background replies are not enabled on this server.', cors);
  const { op, from } = (raw ?? {}) as { op?: unknown; from?: unknown };
  const info = readReplyInfo(raw);
  if (!info) return jsonError(400, 'A reply needs an id.', cors);
  const store = storeOf(options);
  let key: string;
  let position = typeof from === 'number' && Number.isInteger(from) && from >= 0 ? from : 0;
  try {
    const userId = await options.userId(request);
    if (!userId) return jsonError(401, 'Unauthorized.', cors);
    key = keyOf(userId, info.id);
    if (!(await store.read(key, position))) return jsonError(404, 'This reply is no longer available.', cors);
    if (op === 'stop' || op === 'seen') {
      await store.mark(key, op === 'stop' ? 'stopped' : 'seen');
      if (op === 'stop') running.get(key)?.abort();
      return json(200, { ok: true }, cors);
    }
  } catch (e) {
    log(e);
    return jsonError(503, 'Could not reach the reply. Try again.', cors);
  }
  if (op !== 'resume') return jsonError(400, 'Use op "resume", "stop" or "seen".', cors);

  let gone = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let version = -1;
      let aliveAt = Date.now();
      let failures = 0;
      while (!gone && !request.signal?.aborted) {
        const state = await store.read(key, position).catch((e) => (log(e), undefined));
        if (gone) return;
        if (state === undefined && ++failures < 5) {
          await sleep(1000);
          continue;
        }
        if (!state) {
          controller.enqueue(event(position, errorEvent('The reply was interrupted.')));
          break;
        }
        failures = 0;
        for (const data of state.events) controller.enqueue(event(position++, data));
        if (state.done) break;
        if (state.version !== version) {
          version = state.version;
          aliveAt = Date.now();
        } else if (Date.now() - aliveAt > DEAD_MS) {
          controller.enqueue(event(position, errorEvent('The reply was interrupted.')));
          break;
        }
        await sleep(300);
      }
      if (!gone) controller.close();
    },
    cancel() {
      gone = true;
    },
  });
  return new Response(stream, { status: 200, headers: { ...headers, ...cors } });
}

/** Keeps replies in the server's memory for an hour. */
export function createMemoryReplyStore(): ReplyStore {
  const replies = new Map<string, { events: string[]; done: boolean; stopped: boolean; seen: boolean; version: number; at: number }>();
  return {
    async create(id) {
      const now = Date.now();
      for (const [k, r] of replies) if (now - r.at > 60 * 60 * 1000) replies.delete(k);
      if (replies.has(id)) return false;
      replies.set(id, { events: [], done: false, stopped: false, seen: false, version: 0, at: now });
      return true;
    },
    async append(id, events, done) {
      const r = replies.get(id);
      if (!r) return;
      r.events.push(...events);
      r.done ||= done;
      r.version++;
      r.at = Date.now();
    },
    async read(id, from) {
      const r = replies.get(id);
      return r ? { events: r.events.slice(from), done: r.done, stopped: r.stopped, seen: r.seen, version: r.version } : null;
    },
    async mark(id, flag) {
      const r = replies.get(id);
      if (r) r[flag] = true;
    },
  };
}

/** The table `createPostgresReplyStore` uses. Run it once, in a migration. */
export const replyTableSql = (table = 'chat_replies') => `CREATE TABLE IF NOT EXISTS ${tableName(table)} (
  id TEXT PRIMARY KEY,
  events TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  stopped INTEGER NOT NULL DEFAULT 0,
  seen INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
)`;

/** Keeps replies in Postgres for a day, shared by all your servers. Create the table first with `replyTableSql()`. */
export function createPostgresReplyStore(options: PostgresOptions): ReplyStore {
  const table = tableName(options.table ?? 'chat_replies');
  const run = runner(options);
  return {
    async create(id) {
      const now = Date.now();
      await run(`DELETE FROM ${table} WHERE created_at < $1`, [now - 24 * 60 * 60 * 1000]);
      return (await run(`INSERT INTO ${table} (id, created_at) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, now])).length > 0;
    },
    async append(id, events, done) {
      // One event per line: JSON never contains a line break of its own.
      const lines = events.map((e) => `${e}\n`).join('');
      await run(`UPDATE ${table} SET events = events || $2, done = $3, version = version + 1 WHERE id = $1`, [id, lines, done ? 1 : 0]);
    },
    async read(id, from) {
      const [row] = await run(`SELECT events, done, stopped, seen, version FROM ${table} WHERE id = $1`, [id]);
      if (!row) return null;
      const events = String(row.events ?? '').split('\n').filter(Boolean).slice(from);
      return { events, done: Number(row.done) === 1, stopped: Number(row.stopped) === 1, seen: Number(row.seen) === 1, version: Number(row.version) };
    },
    async mark(id, flag) {
      await run(`UPDATE ${table} SET ${flag === 'stopped' ? 'stopped' : 'seen'} = 1 WHERE id = $1`, [id]);
    },
  };
}

export type ExpoPushOptions = {
  /** Title of the notification. Default "Your reply is ready". */
  title?: string | ((reply: FinishedReply) => string);
  /** Shown when the answer has no text to preview, and always with `preview: false`. Default "Tap to open the chat." */
  body?: string | ((reply: FinishedReply) => string);
  /** Show the start of the answer, which can appear on the lock screen. Default true. */
  preview?: boolean;
  /** Needed only if you turned on enhanced push security in your Expo account. */
  accessToken?: string;
  /** Expo says this device no longer takes notifications: delete the token if you store it. */
  onInvalidToken?: (pushToken: string, reply: FinishedReply) => void | Promise<void>;
  fetch?: typeof fetch;
};

/** A `notify` that sends a push notification through Expo's push service. */
export function createExpoPush(options: ExpoPushOptions = {}): (reply: FinishedReply) => Promise<void> {
  const say = (value: string | ((reply: FinishedReply) => string) | undefined, reply: FinishedReply) => (typeof value === 'function' ? value(reply) : value);
  return async (reply) => {
    if (!reply.pushToken || !/^Expo(nent)?PushToken\[[^\]]+\]$/.test(reply.pushToken)) return;
    const text = reply.text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();
    const preview = options.preview !== false && !reply.failed ? (text.length > 150 ? `${text.slice(0, 149)}…` : text) : '';
    const message = {
      to: reply.pushToken,
      title: say(options.title, reply) ?? 'Your reply is ready',
      body: preview || (say(options.body, reply) ?? 'Tap to open the chat.'),
      sound: 'default',
      channelId: 'chat-replies',
      data: { type: 'chat-reply', ...(reply.chatId ? { chatId: reply.chatId } : {}) },
    };
    for (let attempt = 0; ; attempt++) {
      const res = await (options.fetch ?? fetch)('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(options.accessToken ? { Authorization: `Bearer ${options.accessToken}` } : {}) },
        body: JSON.stringify(message),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`Expo push failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
      const out = (await res.json()) as { data?: { status?: string; message?: string; details?: { error?: string } } | { status?: string; message?: string; details?: { error?: string } }[] };
      const ticket = Array.isArray(out.data) ? out.data[0] : out.data;
      if (ticket?.status !== 'error') return;
      if (ticket.details?.error === 'DeviceNotRegistered') return void (await options.onInvalidToken?.(reply.pushToken, reply));
      throw new Error(`Expo push failed: ${ticket.message ?? ticket.details?.error}`);
    }
  };
}
