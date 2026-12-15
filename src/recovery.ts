/**
 * Picking a reply up again after the phone cut its connection in the background.
 * Pure decisions live here; useChat does the waiting and the requests.
 */
import { AppState } from 'react-native';
import { settleReasoning } from './applyChunk';
import type { ChatMessage, MessagePart } from './types';

export type RecoveryOptions = {
  /**
   * Back from the background, a connection that stays silent this long is treated as dead
   * (phones sometimes drop it without telling the app). Default 8000 ms.
   */
  stallAfterMs?: number;
};

/** Attempts without any new text before giving up and showing the error. */
export const MAX_RECOVERIES = 3;
/** Wait before each attempt: the network often needs a moment after the app returns. */
export const RECOVERY_DELAYS = [300, 1500, 4000];
/** Shorter trips away (checking a notification) never drop the connection silently. */
export const MIN_AWAY_MS = 5000;

/** What the reply shows so far, ignoring reasoning (which a new attempt starts over). */
const progress = (m: ChatMessage) =>
  JSON.stringify(
    m.parts
      .filter((p) => p.type !== 'reasoning')
      .map((p: MessagePart) => (p.type === 'text' ? p.text : p.type === 'tool-call' ? `${p.id}:${p.state}:${p.approval ?? ''}` : p.type)),
  );

export const madeProgress = (before: ChatMessage, now: ChatMessage) => progress(before) !== progress(now);

export type RecoveryPlan =
  /** Nothing arrived yet: send the same request again. */
  | { kind: 'resend'; message: ChatMessage }
  /** Part of the answer is here: ask for the rest. */
  | { kind: 'continue'; message: ChatMessage }
  /** Everything had arrived; only the end of the stream was lost. */
  | { kind: 'complete' }
  /** A server tool was running when the connection dropped. It may have finished, so running it again isn't safe. */
  | { kind: 'give-up' };

/** `before` is the reply when the lost request started, `now` what it holds at the drop. */
export function planRecovery(before: ChatMessage, now: ChatMessage): RecoveryPlan {
  const tools = now.parts.filter((p) => p.type === 'tool-call');
  if (tools.some((p) => p.state === 'running' && !p.runsInApp)) return { kind: 'give-up' };
  if (tools.some((p) => p.approval === 'pending' || (p.runsInApp && p.state === 'running'))) return { kind: 'complete' };
  if (!madeProgress(before, now)) return { kind: 'resend', message: before };
  if (now.finishReason && now.finishReason !== 'tool-calls') return { kind: 'complete' };
  return { kind: 'continue', message: settleReasoning(now) };
}

export type AppPresence = {
  isAway: () => boolean;
  /** How many times the app has gone to the background. */
  trips: () => number;
  /** Resolves when the app is in front again (or `signal` aborts). */
  whenBack: (signal: AbortSignal) => Promise<void>;
  onReturn: (listener: (awayMs: number) => void) => () => void;
  start: () => () => void;
};

/** Follows AppState: in front, or in the background ('inactive', e.g. Control Center, doesn't count as away). */
export function createAppPresence(): AppPresence {
  let away = AppState?.currentState === 'background';
  let leftAt = Date.now();
  let trips = 0;
  const listeners = new Set<(awayMs: number) => void>();
  return {
    isAway: () => away,
    trips: () => trips,
    whenBack(signal) {
      if (!away || signal.aborted) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => {
          listeners.delete(done);
          signal.removeEventListener('abort', done);
          resolve();
        };
        listeners.add(done);
        signal.addEventListener('abort', done);
      });
    },
    onReturn(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start() {
      away = AppState?.currentState === 'background';
      const subscription = AppState?.addEventListener?.('change', (state) => {
        if (state === 'background' && !away) {
          away = true;
          trips += 1;
          leftAt = Date.now();
        } else if (state === 'active' && away) {
          away = false;
          for (const listener of [...listeners]) listener(Date.now() - leftAt);
        }
      });
      return () => subscription?.remove();
    },
  };
}

export const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
