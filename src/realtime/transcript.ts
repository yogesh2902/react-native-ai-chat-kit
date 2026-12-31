import { getMessageText, type ChatMessage } from '../types';
import type { RealtimeTurn } from './types';

const MAX_CONTEXT = 6000;

/** The end of the chat as plain text, for the voice model. */
export function chatContext(messages: ChatMessage[]): string | undefined {
  const lines: string[] = [];
  let left = MAX_CONTEXT;
  for (let i = messages.length - 1; i >= 0 && left > 0; i--) {
    const m = messages[i]!;
    const text = m.role === 'system' ? '' : getMessageText(m).trim().slice(0, 1500);
    if (!text) continue;
    lines.unshift(`${m.role === 'user' ? 'User' : 'Assistant'}: ${text}`);
    left -= text.length;
  }
  return lines.length ? lines.join('\n') : undefined;
}

/** Put what was said into the chat. Called again and again during a call: known turns are updated, new ones added. */
export function addTurns(messages: ChatMessage[], turns: RealtimeTurn[], callId: string, now = Date.now()): ChatMessage[] {
  const idOf = (t: RealtimeTurn) => `${callId}:${t.id}`;
  const known = new Map(messages.map((m) => [m.id, m]));
  const said = turns.filter((t) => t.text.trim());
  if (said.every((t) => known.has(idOf(t)) && getMessageText(known.get(idOf(t))!) === t.text.trim())) return messages;
  const ids = new Set(said.map(idOf));
  return [
    ...messages.filter((m) => !ids.has(m.id)),
    ...said.map((t): ChatMessage => ({ ...(known.get(idOf(t)) ?? { id: idOf(t), role: t.role, createdAt: now, status: 'done' }), parts: [{ type: 'text', text: t.text.trim() }] })),
  ];
}
