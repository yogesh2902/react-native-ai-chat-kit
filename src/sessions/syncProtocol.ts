/** What `createRemoteStore` (app) and `createSyncHandler` (server) say to each other: JSON over POST. */
import type { ChatSession, ChatSessionMeta } from './store';

/** One chat on the server. `rev` changes with every write; a deleted chat stays as a marker, so other devices learn about it. */
export type SyncRecord = { id: string; rev: string; session: ChatSession | null };
/** A chat without its messages. `meta` is null for deleted chats. */
export type SyncEntry = { id: string; rev: string; meta: ChatSessionMeta | null };

export type SyncRequest =
  | { op: 'list' }
  | { op: 'get'; ids: string[] }
  /** `rev`: the version this change is based on (null: new chat). Refused with 409 if the server has another one. */
  | { op: 'put'; session: ChatSession; rev: string | null }
  | { op: 'delete'; id: string };

/** Most chats in one `get`. */
export const SYNC_BATCH = 10;
