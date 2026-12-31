import type { RealtimeState, RealtimeTurn } from './types';

export type RealtimeToolCall = { id: string; name: string; args: string };

/** Follows the events of a realtime call: who is talking, and what was said. No side effects. */
export function createEventReader() {
  let turns: RealtimeTurn[] = [];
  let state: RealtimeState = 'listening';
  let audible = false;

  const upsert = (id: string, role: RealtimeTurn['role'], change: (t: RealtimeTurn) => RealtimeTurn) => {
    const at = turns.findIndex((t) => t.id === id);
    const next = change(at === -1 ? { id, role, text: '', done: false } : turns[at]!);
    turns = at === -1 ? [...turns, next] : turns.map((t, i) => (i === at ? next : t));
  };
  const drop = (id: string) => void (turns = turns.filter((t) => t.id !== id));

  return {
    turns: () => turns,
    state: () => state,
    read(e: any): { calls?: RealtimeToolCall[]; error?: string } {
      switch (e?.type) {
        case 'input_audio_buffer.speech_started':
          state = 'listening';
          audible = false;
          // Holds the user's place: their words are often written down after the answer has begun.
          if (e.item_id) upsert(e.item_id, 'user', (t) => t);
          return {};
        case 'input_audio_buffer.speech_stopped':
        case 'response.created':
          if (!audible) state = 'thinking';
          return {};
        case 'output_audio_buffer.started':
          audible = true;
          state = 'speaking';
          return {};
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          audible = false;
          state = 'listening';
          return {};
        case 'conversation.item.input_audio_transcription.delta':
          upsert(e.item_id, 'user', (t) => (t.done ? t : { ...t, text: t.text + (e.delta ?? '') }));
          return {};
        case 'conversation.item.input_audio_transcription.completed': {
          const text = String(e.transcript ?? '').trim();
          if (text) upsert(e.item_id, 'user', (t) => ({ ...t, text, done: true }));
          else drop(e.item_id); // a cough, a door
          return {};
        }
        case 'conversation.item.input_audio_transcription.failed':
          drop(e.item_id);
          return {};
        case 'response.output_audio_transcript.delta':
        case 'response.output_text.delta':
          upsert(e.item_id, 'assistant', (t) => ({ ...t, text: t.text + (e.delta ?? '') }));
          return {};
        case 'response.output_audio_transcript.done':
        case 'response.output_text.done':
          upsert(e.item_id, 'assistant', (t) => ({ ...t, text: String(e.transcript ?? e.text ?? t.text), done: true }));
          return {};
        case 'response.done': {
          const { status, output, status_details } = e.response ?? {};
          const items: any[] = Array.isArray(output) ? output : [];
          // Interrupted: what was written so far stays, and is final.
          for (const item of items) if (turns.some((t) => t.id === item?.id && !t.done)) upsert(item.id, 'assistant', (t) => ({ ...t, done: true }));
          if (!audible) state = 'listening';
          if (status === 'failed') return { error: status_details?.error?.message ?? 'The answer failed.' };
          if (status !== 'completed') return {};
          const calls = items.filter((i) => i?.type === 'function_call' && i.call_id && i.name).map((i) => ({ id: String(i.call_id), name: String(i.name), args: String(i.arguments ?? '') }));
          if (calls.length) state = 'thinking';
          return calls.length ? { calls } : {};
        }
        case 'error':
          // Interrupting a moment after the answer ended: nothing to cancel, nothing wrong.
          if (e.error?.code === 'response_cancel_not_active') return {};
          return { error: e.error?.message ?? 'The voice connection reported a problem.' };
        default:
          return {};
      }
    },
  };
}
