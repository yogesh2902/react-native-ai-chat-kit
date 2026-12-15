import { AppState } from 'react-native';
import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineAppTool } from '../appTools';
import { planRecovery } from '../recovery';
import { getMessageText, type ChatMessage, type ChatTransport, type TransportRequest } from '../types';
import { DEFAULT_CONTINUE_PROMPT } from '../useChat';
import { mountChat, settle, toolsOf, unmountAll, until } from './helpers/chat';

const app = AppState as unknown as { go: (state: string) => void; currentState: string };
const go = (state: string) => act(async () => app.go(state));
const DROP = new Error('Network request failed');

// The real waits (0.3 s and up) only slow the tests down.
vi.mock('../recovery', async (original) => ({ ...(await original<typeof import('../recovery')>()), RECOVERY_DELAYS: [5, 5, 5], MIN_AWAY_MS: 0 }));
beforeEach(() => void (app.currentState = 'active'));
afterEach(unmountAll);

/** Each request runs the next script: text to send, then 'drop' (after the app left) or the end. */
function scripted(scripts: ((request: TransportRequest) => AsyncGenerator<any>)[]) {
  const requests: TransportRequest[] = [];
  const transport: ChatTransport = (request) => {
    requests.push(request);
    const script = scripts.shift();
    if (!script) throw new Error('unexpected request');
    return script(request);
  };
  return { transport, requests };
}
let drop: () => void;
const dropsAfter = (...chunks: any[]) =>
  async function* () {
    for (const c of chunks) yield typeof c === 'string' ? { type: 'text-delta', text: c } : c;
    await new Promise<void>((_, reject) => (drop = () => reject(DROP)));
  };
const says = (...chunks: any[]) =>
  async function* () {
    for (const c of chunks) yield typeof c === 'string' ? { type: 'text-delta', text: c } : c;
  };
const text = (chat: { current: { messages: ChatMessage[] } }) => getMessageText(chat.current.messages[1]!);

describe('a reply interrupted by the background', () => {
  it('is finished in the same message once the app is back', async () => {
    const onError = vi.fn();
    const onFinish = vi.fn();
    const { transport, requests } = scripted([dropsAfter('Goa is '), says('lovely in winter.')]);
    const chat = await mountChat({ transport, onError, onFinish });
    await act(async () => chat.current.send('Tell me about Goa'));
    await until(() => text(chat) === 'Goa is ', 'first half');
    await go('background');
    await act(async () => drop());
    await settle(40);
    expect(requests).toHaveLength(1); // waits: there's no network in the background
    expect(chat.current.isStreaming).toBe(true);
    await go('active');
    await until(() => !chat.current.isStreaming, 'finished');

    expect(chat.current.messages).toHaveLength(2);
    expect(text(chat)).toBe('Goa is lovely in winter.');
    expect(chat.current.messages[1]!.status).toBe('done');
    expect(onError).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledTimes(1);
    const last = requests[1]!.messages;
    expect(last.map(getMessageText)).toEqual(['Tell me about Goa', 'Goa is ', DEFAULT_CONTINUE_PROMPT]);
  });

  it('sends the same request again when nothing had arrived, even if the error comes after returning', async () => {
    const { transport, requests } = scripted([dropsAfter(), says('Hello!')]);
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await settle(20);
    await go('background');
    await go('active');
    await act(async () => drop());
    await until(() => !chat.current.isStreaming, 'finished');
    expect(text(chat)).toBe('Hello!');
    expect(requests[1]!.messages.map(getMessageText)).toEqual(['Hi']);
  });

  it('notices a connection that died silently', async () => {
    const { transport, requests } = scripted([dropsAfter('Half '), says('and the rest.')]);
    const chat = await mountChat({ transport, backgroundRecovery: { stallAfterMs: 40 } });
    await act(async () => chat.current.send('Hi'));
    await until(() => text(chat) === 'Half ', 'half');
    await go('background');
    await go('active');
    await until(() => !chat.current.isStreaming, 'finished');
    expect(requests).toHaveLength(2);
    expect(requests[0]!.signal.aborted).toBe(true);
    expect(text(chat)).toBe('Half and the rest.');
  });

  it('gives up after a few tries and shows the error', async () => {
    const fails = async function* () {
      throw DROP;
    };
    const { transport, requests } = scripted([dropsAfter('Half '), fails, fails, fails]);
    const onError = vi.fn();
    const chat = await mountChat({ transport, onError });
    await act(async () => chat.current.send('Hi'));
    await until(() => text(chat) === 'Half ', 'half');
    await go('background');
    await act(async () => drop());
    await go('active');
    await until(() => !chat.current.isStreaming, 'failed');
    expect(requests).toHaveLength(4);
    expect(chat.current.messages[1]).toMatchObject({ status: 'error', error: DROP.message });
    expect(text(chat)).toBe('Half '); // what arrived stays
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("doesn't hide errors that have nothing to do with the background", async () => {
    for (const scenario of ['in front', 'other error', 'turned off']) {
      const { transport, requests } = scripted([
        async function* () {
          yield { type: 'text-delta', text: 'x' };
          await new Promise<void>((_, reject) => (drop = () => reject(scenario === 'other error' ? new Error('Invalid API key') : DROP)));
        },
      ]);
      const chat = await mountChat({ transport, ...(scenario === 'turned off' ? { backgroundRecovery: false } : {}) });
      await act(async () => chat.current.send('Hi'));
      await until(() => text(chat) === 'x', 'started');
      if (scenario !== 'in front') await go('background');
      if (scenario !== 'in front') await go('active');
      await act(async () => drop());
      await until(() => !chat.current.isStreaming, scenario);
      expect(requests, scenario).toHaveLength(1);
      expect(chat.current.messages[1]!.status, scenario).toBe('error');
    }
  });

  it('never repeats a server tool that may already have run', async () => {
    const { transport, requests } = scripted([dropsAfter({ type: 'tool-call-start', id: 'p', name: 'pay', label: 'Paying' })]);
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Pay'));
    await until(() => toolsOf(chat.current.messages[1]).length === 1, 'tool');
    await go('background');
    await act(async () => drop());
    await go('active');
    await until(() => !chat.current.isStreaming, 'ended');
    expect(requests).toHaveLength(1);
    expect(chat.current.messages[1]!.status).toBe('error');
    expect(toolsOf(chat.current.messages[1])[0]!.state).toBe('error');
  });

  it('Stop works while waiting to come back', async () => {
    const { transport, requests } = scripted([dropsAfter('Half ')]);
    const chat = await mountChat({ transport });
    await act(async () => chat.current.send('Hi'));
    await until(() => text(chat) === 'Half ', 'half');
    await go('background');
    await act(async () => drop());
    await act(async () => chat.current.stop());
    await until(() => !chat.current.isStreaming, 'stopped');
    await go('active');
    await settle(30);
    expect(requests).toHaveLength(1);
    expect(chat.current.messages[1]!.status).toBe('stopped');
  });

  it('keeps going after an app tool, without running it twice', async () => {
    const execute = vi.fn(() => 'on');
    const { transport, requests } = scripted([says({ type: 'app-tool-call', id: 't', name: 'lamp', resumeToken: 'r' }), dropsAfter(), says('The lamp is on.')]);
    const chat = await mountChat({ transport, tools: { lamp: defineAppTool({ description: 'lamp', execute }) } });
    await act(async () => chat.current.send('Lamp on'));
    await until(() => requests.length === 2, 'second request');
    await settle(20);
    await go('background');
    await act(async () => drop());
    await go('active');
    await until(() => !chat.current.isStreaming, 'finished');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(text(chat)).toBe('The lamp is on.');
    expect(toolsOf(requests[2]!.messages.at(-1))[0]).toMatchObject({ state: 'done', result: 'on', resumeToken: 'r' });
  });
});

describe('planRecovery', () => {
  const m = (parts: any[], extra = {}): ChatMessage => ({ id: 'a', role: 'assistant', createdAt: 0, status: 'streaming', parts, ...extra });
  const t = (value: string) => ({ type: 'text', text: value });
  it('decides from what arrived', () => {
    expect(planRecovery(m([]), m([])).kind).toBe('resend');
    expect(planRecovery(m([]), m([{ type: 'reasoning', text: 'hmm' }]))).toMatchObject({ kind: 'resend', message: { parts: [] } });
    expect(planRecovery(m([]), m([t('x')])).kind).toBe('continue');
    expect(planRecovery(m([t('x')]), m([t('x')])).kind).toBe('resend');
    expect(planRecovery(m([]), m([t('x')], { finishReason: 'stop' })).kind).toBe('complete');
    expect(planRecovery(m([]), m([{ type: 'tool-call', id: '1', name: 'n', state: 'running' }])).kind).toBe('give-up');
    expect(planRecovery(m([]), m([{ type: 'tool-call', id: '1', name: 'n', state: 'awaiting-approval', approval: 'pending' }])).kind).toBe('complete');
  });
});
