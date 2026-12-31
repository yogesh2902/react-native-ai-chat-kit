export type RealtimeState = 'connecting' | 'listening' | 'thinking' | 'speaking';

/** Something said in the conversation. `text` grows while it is being written down. */
export type RealtimeTurn = { id: string; role: 'user' | 'assistant'; text: string; done: boolean };

export type RealtimeCallbacks = {
  onState: (state: RealtimeState) => void;
  /** Everything said so far, in order. */
  onTurns: (turns: RealtimeTurn[]) => void;
  /** Something went wrong; the call may still go on. */
  onError: (error: Error) => void;
  /** The connection ended, other than through `end()`. */
  onEnd: () => void;
};

export type RealtimeCall = {
  /** Stop the assistant talking and listen again. (Talking over it does the same.) */
  interrupt: () => void;
  setMuted: (muted: boolean) => void;
  end: () => void;
};

/** A spoken conversation with a voice model. Use `createRealtimeVoice`, or write your own for another service. */
export type RealtimeVoice = {
  /** `context`: the chat so far, as text. Rejects if the call can't start (no microphone, no connection…). */
  start: (options: RealtimeCallbacks & { context?: string; signal: AbortSignal }) => Promise<RealtimeCall>;
};
