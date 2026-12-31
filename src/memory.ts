/**
 * Long-chat memory, app side. The server summarizes older messages and sends the summary back; it is kept on
 * the reply it came with. From then on only the summary and the messages after it are sent.
 */
import { toSimpleMessages, type SimpleMessage } from './transports/stream';
import { getMessageText, type ChatMemory, type ChatMessage } from './types';

/** 53-bit string hash (cyrb53): notices changes, not meant for security. */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const keyOf = (messages: ChatMessage[]) => hashText(JSON.stringify(messages.map((m) => [m.id, getMessageText(m)])));

/** The newest summary that still matches the conversation, and how many messages it stands for. */
function currentMemory(messages: ChatMessage[]): { summary: string; covered: number } | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const memory = messages[i]!.memory;
    if (!memory) continue;
    const covered = messages.findIndex((m) => m.id === memory.through) + 1;
    // A message in it was edited, deleted or regenerated: the summary would remember what's gone.
    if (covered > 0 && keyOf(messages.slice(0, covered)) === memory.key) return { summary: memory.summary, covered };
  }
  return undefined;
}

export type Conversation = {
  messages: SimpleMessage[];
  /** Stands for the messages before `messages`. */
  memory?: { summary: string };
};

/** What to send for a conversation, and how to file a summary the server makes of it. */
export function prepareConversation(messages: ChatMessage[]): { body: Conversation; remember: (summary: string, count: number) => ChatMemory | undefined } {
  const memory = currentMemory(messages);
  const start = memory?.covered ?? 0;
  const rest = messages.slice(start);
  return {
    body: { messages: toSimpleMessages(rest), ...(memory ? { memory: { summary: memory.summary } } : {}) },
    remember(summary, count) {
      // The server counts the messages it got; empty ones were never sent.
      let sent = 0;
      for (const [i, m] of rest.entries()) {
        sent += toSimpleMessages([m]).length;
        if (sent >= count) return { summary, through: m.id, key: keyOf(messages.slice(0, start + i + 1)) };
      }
      return undefined;
    },
  };
}
