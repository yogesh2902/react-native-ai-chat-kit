/**
 * Chat sync, server side: keeps each user's chats, so they follow the user to every device.
 *
 *   export const POST = createSyncHandler({
 *     userId: async (request) => (await getSession(request))?.user.id,
 *     storage: createPostgresSyncStorage({ query: (text, values) => pool.query(text, values) }),
 *   });
 */
import type { ChatSession, ChatSessionMeta } from '../sessions/store';
import { SYNC_BATCH, type SyncEntry, type SyncRecord } from '../sessions/syncProtocol';
import { corsHeaders, json, jsonError } from './http';

export type { SyncEntry, SyncRecord };

/** Where chats are kept. Every method gets the user's id and must only touch that user's chats. */
export type SyncStorage = {
  /** Every chat of the user, deleted ones included (`meta: null`). */
  list(userId: string): Promise<SyncEntry[]>;
  get(userId: string, id: string): Promise<SyncRecord | null>;
  /**
   * Write the chat only if its stored `rev` is still `expectedRev` (null: it doesn't exist yet), in one
   * atomic step. Returns false, changing nothing, if it isn't.
   */
  put(userId: string, record: SyncRecord, expectedRev: string | null): Promise<boolean>;
};

export type SyncHandlerOptions = {
  storage: SyncStorage;
  /** Who is asking, from your own session or token. Return nothing to refuse (401). Never trust an id the app just claims. */
  userId: (request: Request) => string | null | undefined | Promise<string | null | undefined>;
  /** CORS for Expo web / browsers. `true` (default) allows any origin; pass an origin string to restrict. */
  cors?: boolean | string;
  /** Largest chat accepted, in characters of JSON. Default 4,000,000. */
  maxSessionChars?: number;
  /** Most chats one user can have. Default 5,000. */
  maxSessions?: number;
};

const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function isSession(value: unknown): value is ChatSession {
  if (!isObject(value) || !validId(value.id) || typeof value.title !== 'string' || typeof value.preview !== 'string') return false;
  if (![value.createdAt, value.updatedAt, value.messageCount].every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  return Array.isArray(value.messages) && value.messages.every((m) => isObject(m) && validId(m.id) && typeof m.role === 'string' && Array.isArray(m.parts));
}

function metaOf(session: ChatSession): ChatSessionMeta {
  const { messages: _messages, ...meta } = session;
  return meta;
}

function newRev(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return c?.randomUUID ? c.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The endpoint for the app's `createRemoteStore`. */
export function createSyncHandler(options: SyncHandlerOptions): (request: Request) => Promise<Response> {
  const { storage } = options;
  const maxChars = options.maxSessionChars ?? 4_000_000;
  return async function syncHandler(request) {
    const cors = corsHeaders(options.cors ?? true);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return jsonError(405, 'Use POST.', cors);
    try {
      const userId = await options.userId(request);
      if (!userId) return jsonError(401, 'Unauthorized.', cors);

      const text = await request.text();
      if (text.length > maxChars) return jsonError(413, 'This chat is too large to sync.', cors);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return jsonError(400, 'Body must be valid JSON.', cors);
      }
      const b = isObject(body) ? body : {};

      if (b.op === 'list') return json(200, { chats: await storage.list(userId) }, cors);

      if (b.op === 'get') {
        if (!Array.isArray(b.ids) || b.ids.length > SYNC_BATCH || !b.ids.every(validId)) return jsonError(400, `ids must be at most ${SYNC_BATCH} chat ids.`, cors);
        const records = await Promise.all(b.ids.map((id: string) => storage.get(userId, id)));
        return json(200, { chats: records.filter(Boolean) }, cors);
      }

      if (b.op === 'put') {
        if (!isSession(b.session) || (b.rev !== null && typeof b.rev !== 'string')) return jsonError(400, 'put needs a chat and the rev it is based on.', cors);
        if (b.rev === null) {
          const max = options.maxSessions ?? 5000;
          if ((await storage.list(userId)).filter((c) => c.meta).length >= max) return jsonError(403, `You can keep at most ${max} chats.`, cors);
        }
        const record: SyncRecord = { id: b.session.id, rev: newRev(), session: b.session };
        if (await storage.put(userId, record, b.rev)) return json(200, { rev: record.rev }, cors);
        // Another device was faster: hand over its version, so the app can merge and try again.
        return json(409, { chat: await storage.get(userId, record.id) }, cors);
      }

      if (b.op === 'delete') {
        if (!validId(b.id)) return jsonError(400, 'delete needs a chat id.', cors);
        for (let attempt = 0; attempt < 5; attempt++) {
          const current = await storage.get(userId, b.id);
          if (!current || !current.session) return json(200, { rev: current?.rev ?? null }, cors);
          const rev = newRev();
          if (await storage.put(userId, { id: b.id, rev, session: null }, current.rev)) return json(200, { rev }, cors);
        }
        return jsonError(503, 'The chat is changing too fast. Try again.', cors);
      }

      return jsonError(400, 'Unknown op. Use list, get, put or delete.', cors);
    } catch (e) {
      console.error('[react-native-ai-chat-kit/server] sync failed:', e);
      return jsonError(500, 'Sync failed. Check the server logs.', cors);
    }
  };
}

/** Keeps chats in memory: for trying things out and for tests. Everything is gone when the server restarts. */
export function createMemorySyncStorage(): SyncStorage {
  const users = new Map<string, Map<string, SyncRecord>>();
  const chats = (userId: string) => {
    let map = users.get(userId);
    if (!map) users.set(userId, (map = new Map()));
    return map;
  };
  return {
    list: async (userId) => [...chats(userId).values()].map(({ id, rev, session }) => ({ id, rev, meta: session && metaOf(session) })),
    get: async (userId, id) => chats(userId).get(id) ?? null,
    async put(userId, record, expectedRev) {
      if ((chats(userId).get(record.id)?.rev ?? null) !== expectedRev) return false;
      chats(userId).set(record.id, record);
      return true;
    },
  };
}

type Row = Record<string, unknown>;
export type PostgresSyncOptions = {
  /** Run a query, e.g. `(text, values) => pool.query(text, values)`. Works with pg, Neon and anything alike. */
  query: (text: string, values: unknown[]) => Promise<{ rows: Row[] } | Row[]>;
  /** Default `chat_sessions`. */
  table?: string;
};

/** The table `createPostgresSyncStorage` uses. Run it once, in a migration. */
export const syncTableSql = (table = 'chat_sessions') => `CREATE TABLE IF NOT EXISTS ${tableName(table)} (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  rev TEXT NOT NULL,
  meta TEXT,
  session TEXT,
  PRIMARY KEY (user_id, id)
)`;

function tableName(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(name)) throw new Error(`"${name}" is not a valid table name.`);
  return name;
}

/** Keeps chats in Postgres. Create the table first with `syncTableSql()`. */
export function createPostgresSyncStorage(options: PostgresSyncOptions): SyncStorage {
  const table = tableName(options.table ?? 'chat_sessions');
  const run = async (text: string, values: unknown[]) => {
    const result = await options.query(text, values);
    return Array.isArray(result) ? result : result.rows;
  };
  const parse = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : null);
  return {
    async list(userId) {
      const rows = await run(`SELECT id, rev, meta FROM ${table} WHERE user_id = $1`, [userId]);
      return rows.map((r) => ({ id: String(r.id), rev: String(r.rev), meta: parse(r.meta) }));
    },
    async get(userId, id) {
      const [row] = await run(`SELECT id, rev, session FROM ${table} WHERE user_id = $1 AND id = $2`, [userId, id]);
      return row ? { id: String(row.id), rev: String(row.rev), session: parse(row.session) } : null;
    },
    async put(userId, { id, rev, session }, expectedRev) {
      const meta = session && JSON.stringify(metaOf(session));
      const content = session && JSON.stringify(session);
      const rows =
        expectedRev === null
          ? await run(`INSERT INTO ${table} (user_id, id, rev, meta, session) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, id) DO NOTHING RETURNING id`, [userId, id, rev, meta, content])
          : await run(`UPDATE ${table} SET rev = $1, meta = $2, session = $3 WHERE user_id = $4 AND id = $5 AND rev = $6 RETURNING id`, [rev, meta, content, userId, id, expectedRev]);
      return rows.length > 0;
    },
  };
}
