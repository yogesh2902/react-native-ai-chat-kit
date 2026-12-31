/** Combining two versions of a chat that changed on two devices. Pure functions. */
import { hashText } from '../memory';
import type { ChatMessage, MessagePart } from '../types';
import { derivePreview, type ChatSession } from './store';

/** What both sides had when they last agreed: message ids with a fingerprint, and the chat's settings. */
export type SyncBase = { messages: Record<string, string>; title?: string; pinned?: boolean; model?: string };

const hasData = (p: MessagePart): p is Extract<MessagePart, { type: 'image' | 'file' }> => (p.type === 'image' || p.type === 'file') && !!p.base64;

/** The chat without the data of images and PDFs, which stays on the device that has the file. */
export function withoutFiles(session: ChatSession): ChatSession {
  if (!session.messages.some((m) => m.parts.some(hasData))) return session;
  return { ...session, messages: session.messages.map((m) => (m.parts.some(hasData) ? { ...m, parts: m.parts.map((p) => (hasData(p) ? { ...p, base64: undefined } : p)) } : m)) };
}

/** Put this device's file data back into a chat that came from the server. */
export function restoreFiles(session: ChatSession, local: ChatSession | null): ChatSession {
  const mine = new Map((local?.messages ?? []).filter((m) => m.parts.some(hasData)).map((m) => [m.id, m]));
  if (!mine.size) return session;
  return {
    ...session,
    messages: session.messages.map((m) => {
      const own = mine.get(m.id);
      if (!own) return m;
      const parts = m.parts.map((p, i) => {
        const o = own.parts[i];
        return (p.type === 'image' || p.type === 'file') && !p.base64 && o && hasData(o) && o.uri === p.uri ? { ...p, base64: o.base64 } : p;
      });
      return { ...m, parts };
    }),
  };
}

const fingerprint = (m: ChatMessage) => hashText(JSON.stringify(m));

export function toBase(session: ChatSession): SyncBase {
  return {
    messages: Object.fromEntries(withoutFiles(session).messages.map((m) => [m.id, fingerprint(m)])),
    title: session.title,
    ...(session.pinned ? { pinned: true } : {}),
    ...(session.model ? { model: session.model } : {}),
  };
}

/** Messages in the order they were written; ones written at the same moment keep their order. */
export const byTime = (messages: ChatMessage[]) =>
  messages
    .map((m, i) => ({ m, i }))
    .sort((a, b) => a.m.createdAt - b.m.createdAt || a.i - b.i)
    .map(({ m }) => m);

/** Rebuild the details that depend on the messages. */
export const withMessages = (session: ChatSession, messages: ChatMessage[]): ChatSession => ({
  ...session,
  messages,
  preview: derivePreview(messages),
  messageCount: messages.filter((m) => m.role !== 'system').length,
});

/**
 * Keep what either side added, drop what either side removed, and for messages both have take the
 * side that changed it (this device, if both did).
 */
export function mergeSessions(local: ChatSession, remote: ChatSession, base: SyncBase | undefined): ChatSession {
  const known = base?.messages ?? {};
  const inBase = (id: string) => Object.prototype.hasOwnProperty.call(known, id);
  const theirs = new Map(remote.messages.map((m) => [m.id, m]));
  const mine = new Set(local.messages.map((m) => m.id));
  const plain = new Map(withoutFiles(local).messages.map((m) => [m.id, m]));

  const kept = local.messages
    .filter((m) => theirs.has(m.id) || !inBase(m.id))
    .map((m) => {
      const other = theirs.get(m.id);
      return other && inBase(m.id) && fingerprint(plain.get(m.id)!) === known[m.id] ? other : m;
    });
  const added = remote.messages.filter((m) => !mine.has(m.id) && !inBase(m.id));
  const messages = added.length ? byTime([...kept, ...added]) : kept;

  const pick = <K extends 'title' | 'pinned' | 'model'>(key: K) => (base && (local[key] || undefined) === (base[key] || undefined) ? remote[key] : local[key]);
  const { pinned: _p, model: _m, ...rest } = local;
  const pinned = pick('pinned');
  const model = pick('model');
  const merged: ChatSession = {
    ...rest,
    title: pick('title'),
    createdAt: Math.min(local.createdAt, remote.createdAt),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    ...(pinned ? { pinned: true } : {}),
    ...(model ? { model } : {}),
  };
  const complete = restoreFiles({ ...merged, messages }, local);
  return withMessages(complete, complete.messages);
}
