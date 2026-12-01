import { getMessageText, type ChatMessage } from '../types';

export type FeedbackSenderOptions = {
  /** Your chat endpoint (the server handler accepts feedback on the same URL), or any URL that takes the JSON. */
  url: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /** Include the rated reply's text (first 4,000 characters). Default true. */
  includeText?: boolean;
  /** Called if sending fails. Feedback is fire-and-forget otherwise. */
  onError?: (error: Error) => void;
};

/**
 * An `onFeedback` for ChatView that posts each rating to your server:
 * `{ feedback: { messageId, rating, reason?, text?, model? } }`. The server handler's
 * `onFeedback` option receives it.
 *
 *   <ChatView {...chat} onFeedback={createFeedbackSender({ url: CHAT_URL })} feedbackReasons />
 */
export function createFeedbackSender(options: FeedbackSenderOptions) {
  return (message: ChatMessage, rating: 'up' | 'down' | null, reason?: string): void => {
    void (async () => {
      try {
        const headers = typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
        const text = options.includeText === false ? undefined : getMessageText(message).slice(0, 4000) || undefined;
        const res = await fetch(options.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            feedback: {
              messageId: message.id,
              rating,
              ...(reason ? { reason } : {}),
              ...(text ? { text } : {}),
              ...(message.model ? { model: message.model } : {}),
            },
          }),
        });
        if (!res.ok) throw new Error(`Feedback failed (${res.status})`);
      } catch (e) {
        options.onError?.(e instanceof Error ? e : new Error(String(e)));
      }
    })();
  };
}
