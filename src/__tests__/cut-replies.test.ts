import { AppState } from 'react-native';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEndingWatch } from '../transports/ending';
import { parseAuto } from '../transports/parsers';
import { createStreamTransport } from '../transports/stream';
import { getMessageText } from '../types';
import { canContinue } from '../useChat';
import { mountChat, settle, unmountAll, until } from './helpers/chat';

const app = AppState as unknown as { go: (state: string) => void; currentState: string };
const go = (state: string) => act(async () => app.go(state));
vi.mock('../recovery', async (original) => ({ ...(await original<typeof import('../recovery')>()), RECOVERY_DELAYS: [5, 5, 5], MIN_AWAY_MS: 0 }));

/** An XMLHttpRequest the test drives. `close()` is what iOS reports both at the end and for some dropped connections. */
class ManualXHR {
  static all: ManualXHR[] = [];
  status = 200;
  readyState = 1;
  responseText = '';
  body: any;
  onprogress?: () => void;
  onload?: () => void;
  onerror?: () => void;
  constructor() {
    ManualXHR.all.push(this);
  }
  open() {}
  setRequestHeader() {}
  abort() {
    this.readyState = 4;
  }
  send(body: string) {
    this.body = JSON.parse(body);
  }
  receive(...events: (object | string)[]) {
    for (const e of events) this.responseText += `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`;
    this.onprogress?.();
  }
  close() {
    this.readyState = 4;
    this.onload?.();
  }
}
const say = (text: string) => ({ type: 'text-delta', text });
const xhr = (i: number) => ManualXHR.all[i]!;

beforeEach(() => {
  ManualXHR.all = [];
  app.currentState = 'active';
  vi.stubGlobal('XMLHttpRequest', ManualXHR);
});
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

const watch = (...events: (object | string)[]) => {
  const w = createEndingWatch();
  for (const e of events) w.see(typeof e === 'string' ? e : JSON.stringify(e));
  return w.wasCut();
};

describe('noticing a cut reply', () => {
  const formats: [string, object, (object | string)[]][] = [
    ["this library's server", { type: 'start' }, [{ type: 'end' }]],
    ['AI SDK', { type: 'start' }, [{ type: 'finish' }]],
    ['OpenAI', { choices: [{ delta: { content: 'Hi' } }] }, [{ choices: [{ delta: {}, finish_reason: 'stop' }] }]],
    ['OpenAI, only [DONE]', { choices: [{ delta: { content: 'Hi' } }] }, ['[DONE]']],
    ['OpenAI Responses', { type: 'response.created' }, [{ type: 'response.completed' }]],
    ['Anthropic', { type: 'message_start' }, [{ type: 'message_stop' }]],
    ['Gemini', { candidates: [{ content: { parts: [{ text: 'Hi' }] } }] }, [{ candidates: [{ finishReason: 'STOP' }] }]],
    ['an error', { type: 'start' }, [{ type: 'error', message: 'no' }]],
  ];
  it.each(formats)('%s', (_name, open, end) => {
    expect(watch(open)).toBe(true);
    expect(watch(open, ...end)).toBe(false);
  });

  it('does not take the pause between tool steps for the end', () => {
    expect(watch({ type: 'start' }, { type: 'finish', reason: 'tool-calls' })).toBe(true);
  });

  it('leaves backends alone that never announce an ending', () => {
    expect(watch(say('Hello'))).toBe(false);
    expect(watch('plain text')).toBe(false);
    expect(watch()).toBe(false);
  });

  it('adds nothing to the chat for start and end', () => {
    expect([...parseAuto('{"type":"start"}'), ...parseAuto('{"type":"end"}')]).toEqual([]);
  });
});

describe('a cut that looks like a normal ending', () => {
  const start = async (options = {}) => {
    const onFinish = vi.fn();
    const chat = await mountChat({ transport: createStreamTransport({ url: 'https://example.test' }), onFinish, ...options });
    await act(async () => chat.current.send('Count'));
    await until(() => ManualXHR.all.length === 1, 'request');
    await act(async () => xhr(0).receive({ type: 'start' }, say('one two')));
    await until(() => getMessageText(chat.current.messages[1]!) === 'one two', 'first words');
    return { chat, onFinish };
  };

  it('is recovered when the app was in the background', async () => {
    const { chat, onFinish } = await start();
    await go('background');
    await act(async () => xhr(0).close());
    await settle(30);
    expect(onFinish).not.toHaveBeenCalled();
    await go('active');
    await until(() => ManualXHR.all.length === 2, 'second request');
    expect(xhr(1).body.messages.at(-2)).toEqual({ role: 'assistant', content: 'one two' });
    await act(async () => {
      xhr(1).receive({ type: 'start' }, say(' three'), { type: 'finish', reason: 'stop' }, { type: 'end' });
      xhr(1).close();
    });
    await until(() => !chat.current.isStreaming, 'finished');
    expect(getMessageText(chat.current.messages[1]!)).toBe('one two three');
    expect(chat.current.messages[1]!.status).toBe('done');
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('shows as an interrupted reply, with Continue, when the app was open', async () => {
    const { chat, onFinish } = await start();
    await act(async () => xhr(0).close());
    await until(() => !chat.current.isStreaming, 'ended');
    expect(ManualXHR.all).toHaveLength(1);
    expect(chat.current.messages[1]!.status).toBe('error');
    expect(canContinue(chat.current.messages[1]!)).toBe(true);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('does not ask again for a reply that finished in the background', async () => {
    const { chat } = await start();
    await go('background');
    await act(async () => {
      xhr(0).receive({ type: 'finish', reason: 'stop' }, { type: 'end' });
      xhr(0).close();
    });
    await go('active');
    await until(() => !chat.current.isStreaming, 'finished');
    await settle(30);
    expect(ManualXHR.all).toHaveLength(1);
    expect(chat.current.messages[1]!.status).toBe('done');
  });
});
