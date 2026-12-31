/**
 * Notices a reply that was cut off without an error. On phones a dropped connection can look like
 * the response simply ended, which would leave half an answer looking finished. Every known format
 * says when it's done, so a stream that closes without saying so was cut.
 */
export function createEndingWatch(resuming = false) {
  let announces = resuming; // it said so at its start
  let ended = false;
  return {
    /** Look at the data of one event, before it's parsed. */
    see(data: string) {
      if (data === '[DONE]') {
        ended = true;
        return;
      }
      if (announces && ended) return;
      let e: any;
      try {
        e = JSON.parse(data);
      } catch {
        return; // plain text: no way to tell
      }
      if (!e || typeof e !== 'object') return;
      const type = typeof e.type === 'string' ? e.type : '';

      // This library's server and the AI SDK open with "start", Anthropic with "message_start",
      // OpenAI with "response.created" (Responses) or "choices", Gemini with "candidates".
      if (type === 'start' || type === 'message_start' || type === 'response.created' || Array.isArray(e.choices) || Array.isArray(e.candidates)) {
        announces = true;
      }
      if (
        // "tool-calls" comes between the steps of one reply.
        (type === 'finish' && e.reason !== 'tool-calls') ||
        type === 'end' ||
        type === 'abort' ||
        type === 'error' ||
        type === 'message_stop' ||
        (type === 'message_delta' && e.delta?.stop_reason) ||
        type === 'response.completed' ||
        type === 'response.incomplete' ||
        type === 'response.failed' ||
        e.error ||
        e.choices?.[0]?.finish_reason ||
        e.candidates?.[0]?.finishReason ||
        e.promptFeedback?.blockReason
      ) {
        ended = true;
      }
    },
    /** Called once the response has closed. Formats that never announce an ending are given the benefit of the doubt. */
    wasCut: () => announces && !ended,
  };
}
