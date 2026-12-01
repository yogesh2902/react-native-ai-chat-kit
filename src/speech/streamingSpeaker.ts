import type { TextToSpeech } from '../components/customization';
import { toSpeakableText } from '../markdown/plainText';

export type StreamingSpeaker = {
  /** Give it the reply's markdown so far; each finished sentence is spoken as soon as it arrives. */
  push: (markdownSoFar: string) => void;
  /** The reply is complete: speak whatever is left. */
  finish: () => void;
  /** Stop speaking and drop everything queued. */
  stop: () => void;
  /** Something is speaking or queued. */
  readonly active: boolean;
};

export type StreamingSpeakerOptions = {
  /** The first sentence started. */
  onStart?: () => void;
  /** Everything was spoken after `finish()` (not called after `stop()`). */
  onEnd?: () => void;
};

const fenceCount = (text: string) => (text.match(/(^|\n)\s*(```|~~~)/g) ?? []).length;

/**
 * The end of the last complete sentence in `text`, outside code blocks, or -1.
 * Sentences end at . ! ? । 。 ！ ？ followed by a space or line break, or at a blank line.
 */
export function lastSentenceEnd(text: string): number {
  let best = -1;
  const re = /([.!?।]["')\]*_]*)(?=\s)|([。！？])|(\n\s*\n)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    // Inside an unfinished code block: keep waiting.
    if (fenceCount(text.slice(0, end)) % 2 === 1) continue;
    // "3.5" and "e.g." mid-word are not sentence ends (the lookahead already needs whitespace).
    best = end;
  }
  return best;
}

/**
 * Reads a reply aloud while it streams: sentence by sentence, with markdown removed.
 * Uses `speech.enqueue` when the adapter has it (no gaps between sentences), otherwise
 * speaks one sentence after another.
 */
export function createStreamingSpeaker(speech: TextToSpeech, options: StreamingSpeakerOptions = {}): StreamingSpeaker {
  let spokenUpTo = 0; // characters of markdown already handed to speech
  let latest = '';
  let finished = false;
  let started = false;
  let generation = 0;
  let pending = 0; // segments handed to speech and not done yet
  const queue: string[] = []; // waiting, when the adapter can't queue
  let speaking = false;

  const checkEnd = () => {
    if (finished && pending === 0 && queue.length === 0 && !speaking) options.onEnd?.();
  };

  const sayNext = (gen: number) => {
    if (gen !== generation) return;
    const next = queue.shift();
    if (next === undefined) {
      speaking = false;
      checkEnd();
      return;
    }
    speaking = true;
    speech.speak(next, { onDone: () => sayNext(gen) });
  };

  const say = (markdown: string) => {
    const text = toSpeakableText(markdown).trim();
    if (!text) return;
    if (!started) {
      started = true;
      options.onStart?.();
    }
    const gen = generation;
    if (speech.enqueue) {
      pending++;
      speech.enqueue(text, {
        onDone: () => {
          if (gen !== generation) return;
          pending = Math.max(0, pending - 1);
          checkEnd();
        },
      });
    } else {
      queue.push(text);
      if (!speaking) sayNext(gen);
    }
  };

  return {
    push(markdownSoFar) {
      if (finished) return;
      latest = markdownSoFar;
      if (markdownSoFar.length < spokenUpTo) spokenUpTo = 0; // the text was replaced
      const rest = markdownSoFar.slice(spokenUpTo);
      const end = lastSentenceEnd(rest);
      if (end <= 0) return;
      // Inside a code block in what was spoken so far: wait until it closes.
      if (fenceCount(markdownSoFar.slice(0, spokenUpTo + end)) % 2 === 1) return;
      say(rest.slice(0, end));
      spokenUpTo += end;
    },
    finish() {
      if (finished) return;
      finished = true;
      const rest = latest.slice(spokenUpTo);
      spokenUpTo = latest.length;
      if (rest.trim()) say(rest);
      checkEnd();
    },
    stop() {
      generation++;
      finished = true;
      queue.length = 0;
      pending = 0;
      speaking = false;
      speech.stop();
    },
    get active() {
      return speaking || pending > 0 || queue.length > 0;
    },
  };
}
