import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from './types';

/**
 * How many replies finished while the chat was closed, for a badge on your own button or tab
 * (`ChatLauncher` uses it). Opening the chat resets it; loading an old conversation doesn't count.
 */
export function useUnreadReplies(messages: ChatMessage[], open: boolean): number {
  const [unread, setUnread] = useState<readonly string[]>([]);
  // Replies already shown or counted, and the ones being written right now.
  const known = useRef<Set<string> | null>(null);
  const writing = useRef(new Set<string>());
  const previous = useRef<string[]>([]);
  const markSeen = useCallback(() => setUnread((ids) => (ids.length ? [] : ids)), []);

  useEffect(() => {
    const ids = messages.map((m) => m.id);
    const present = new Set(ids);
    const replies = messages.filter((m) => m.role === 'assistant');
    const finished = replies.filter((m) => m.status !== 'streaming');
    const sameChat = known.current !== null && previous.current.every((id) => present.has(id));
    previous.current = ids;

    const fresh = finished.filter((m) => writing.current.has(m.id) || !known.current?.has(m.id));
    // A reply we watched being written counts. One that just appears counts only on its own
    // (a message from support); several at once are a conversation being restored.
    const arrived = fresh.filter((m) => writing.current.has(m.id) || (sameChat && fresh.length === 1));
    known.current = new Set(finished.map((m) => m.id));
    writing.current = new Set(replies.filter((m) => m.status === 'streaming').map((m) => m.id));

    if (open) return markSeen();
    setUnread((current) => {
      const kept = current.filter((id) => present.has(id));
      const added = arrived.filter((m) => m.status !== 'stopped' && !kept.includes(m.id)).map((m) => m.id);
      return added.length || kept.length !== current.length ? [...kept, ...added] : current;
    });
  }, [messages, open, markSeen]);

  return open ? 0 : unread.length;
}
