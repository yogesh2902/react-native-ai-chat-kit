import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('./helpers/reactNativeMock'));

import { applyChunk } from '../applyChunk';
import { ChatView } from '../components/ChatView';
import type { TextToSpeech } from '../components/customization';
import { buildProviderRequest } from '../providers';
import { createStreamingSpeaker, lastSentenceEnd } from '../speech/streamingSpeaker';
import { createFeedbackSender } from '../transports/feedback';
import { createMockTransport } from '../transports/mock';
import { parseNative } from '../transports/parsers';
import { getMessageText, type ChatMessage, type ChatTransport } from '../types';
import { useChat, type UseChatResult } from '../useChat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  vi.unstubAllGlobals();
});
async function render(element: React.ReactElement) {
  await act(async () => {
    renderer = create(element);
  });
  return renderer!;
}
const settle = (ms = 30) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
async function until(check: () => boolean, label: string) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await settle(10);
  }
  throw new Error(`Timed out: ${label}`);
}
function textOf(r: ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (node == null || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') out.push(String(node));
    else if (Array.isArray(node)) node.forEach(walk);
    else if (typeof node === 'object' && 'children' in (node as object)) walk((node as { children: unknown }).children);
  };
  walk(r.toJSON());
  return out.join('');
}
const pressable = (r: ReactTestRenderer, text: string | RegExp): ReactTestInstance | undefined =>
  r.root
    .findAll(
      (n) =>
        typeof n.props.onPress === 'function' &&
        n.findAll((c) => typeof c.props.children === 'string' && (typeof text === 'string' ? c.props.children === text : text.test(c.props.children))).length > 0,
    )
    .pop();
const byLabel = (r: ReactTestRenderer, label: string) =>
  r.root.findAll((n) => typeof n.type === 'string' && n.props.accessibilityLabel === label);

const msg = (id: string, role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
  createdAt: 0,
  status: 'done',
  ...extra,
});

describe('quick replies', () => {
  it('are read from the stream and cleaned up', () => {
    const [chunk] = parseNative(JSON.stringify({ type: 'quick-replies', replies: [' Window ', 'Aisle', 'Aisle', 3, ''] }));
    const m = applyChunk(msg('a', 'assistant', 'Window or aisle?'), chunk!);
    expect(m.quickReplies).toEqual(['Window', 'Aisle']);
  });

  it('show as buttons on the latest reply; tapping one sends it, then it stays highlighted', async () => {
    const send = vi.fn();
    const question = msg('a1', 'assistant', 'Window or aisle?', { quickReplies: ['Window', 'Aisle'] });
    const r = await render(<ChatView messages={[msg('u1', 'user', 'Book a seat'), question]} send={send} stop={() => {}} isStreaming={false} />);
    expect(textOf(r)).toContain('Window');
    expect(textOf(r)).toContain('Aisle');
    await act(async () => pressable(r, 'Aisle')!.props.onPress());
    expect(send).toHaveBeenCalledWith('Aisle', undefined);

    await act(async () =>
      r.update(<ChatView messages={[msg('u1', 'user', 'Book a seat'), question, msg('u2', 'user', 'Aisle'), msg('a2', 'assistant', 'Done.')]} send={send} stop={() => {}} isStreaming={false} />),
    );
    expect(textOf(r)).toContain('✓ Aisle');
    expect(pressable(r, '✓ Aisle')?.props.disabled).toBe(true);
    expect(pressable(r, 'Window')).toBeUndefined(); // only the chosen one stays
  });

  it('can be turned off', async () => {
    const r = await render(
      <ChatView messages={[msg('a1', 'assistant', 'Window or aisle?', { quickReplies: ['Window', 'Aisle'] })]} send={() => {}} stop={() => {}} isStreaming={false} quickReplies={false} />,
    );
    expect(textOf(r)).not.toContain('Aisle');
  });

  it('work end to end with the demo transport', async () => {
    let chat!: UseChatResult;
    function Harness() {
      chat = useChat({ transport: createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0 }) });
      return <ChatView {...chat} />;
    }
    const r = await render(<Harness />);
    await act(async () => chat.send('Find me a hotel'));
    await until(() => chat.status === 'idle' && textOf(r).includes('South Goa: quiet beaches'), 'hotel question');
    await act(async () => pressable(r, 'South Goa: quiet beaches')!.props.onPress());
    await until(() => chat.status === 'idle' && chat.messages.length === 4, 'hotel answer');
    expect(getMessageText(chat.messages[3]!)).toContain('Agonda');
    expect(chat.messages[3]!.quickReplies).toEqual(['This weekend', 'Next Friday', 'Pick dates later']);
  });
});

describe('streaming speech', () => {
  const fakeSpeech = (withQueue: boolean) => {
    const said: string[] = [];
    const done: (() => void)[] = [];
    const speech: TextToSpeech = {
      speak: vi.fn((text, cb) => {
        said.push(text);
        done.push(cb.onDone);
      }),
      stop: vi.fn(),
      ...(withQueue
        ? {
            enqueue: vi.fn((text: string, cb: { onDone: () => void }) => {
              said.push(text);
              done.push(cb.onDone);
            }),
          }
        : {}),
    };
    return { speech, said, finishNext: () => done.shift()?.() };
  };

  it('finds sentence ends outside code blocks', () => {
    expect(lastSentenceEnd('Hello there. How are')).toBe(12);
    expect(lastSentenceEnd('Pi is 3.14 and')).toBe(-1);
    expect(lastSentenceEnd('नमस्ते। आप')).toBe(7);
    expect(lastSentenceEnd('Run this:\n\n```js\nconst a = 1. b')).toBe(11);
    expect(lastSentenceEnd('你好。今天')).toBe(3);
  });

  it('speaks each sentence as it arrives, without markdown', () => {
    const { speech, said } = fakeSpeech(true);
    const onEnd = vi.fn();
    const speaker = createStreamingSpeaker(speech, { onEnd });
    speaker.push('**Sure!** Goa');
    expect(said).toEqual(['Sure!']);
    speaker.push('**Sure!** Goa is sunny. The be');
    expect(said).toEqual(['Sure!', 'Goa is sunny.']);
    speaker.push('**Sure!** Goa is sunny. The beach is close');
    speaker.finish();
    expect(said).toEqual(['Sure!', 'Goa is sunny.', 'The beach is close']);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('waits for code blocks to close, and says them briefly', () => {
    const { speech, said } = fakeSpeech(true);
    const speaker = createStreamingSpeaker(speech);
    speaker.push('Here you go.\n\n```js\nconst a = 1. b = 2.\n');
    expect(said).toEqual(['Here you go.']);
    speaker.push('Here you go.\n\n```js\nconst a = 1. b = 2.\n```\n\nThat is all.');
    speaker.finish();
    expect(said.join(' ')).not.toContain('const a');
    expect(said.at(-1)).toContain('That is all.');
  });

  it('plays one sentence after another when the adapter has no queue, then ends', () => {
    const { speech, said, finishNext } = fakeSpeech(false);
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const speaker = createStreamingSpeaker(speech, { onStart, onEnd });
    speaker.push('One. Two. Thr');
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(said).toEqual(['One. Two.']);
    speaker.push('One. Two. Three. Fo');
    expect(said).toEqual(['One. Two.']); // still speaking the first
    finishNext();
    expect(said).toEqual(['One. Two.', 'Three.']);
    speaker.push('One. Two. Three. Four');
    speaker.finish();
    finishNext();
    expect(said).toEqual(['One. Two.', 'Three.', 'Four']);
    expect(onEnd).not.toHaveBeenCalled();
    finishNext();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('stops everything', () => {
    const { speech, said, finishNext } = fakeSpeech(false);
    const onEnd = vi.fn();
    const speaker = createStreamingSpeaker(speech, { onEnd });
    speaker.push('One. Two. ');
    speaker.stop();
    finishNext();
    speaker.push('One. Two. Three. ');
    expect(said).toEqual(['One. Two.']);
    expect(speech.stop).toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('autoSpeak reads a reply while it streams', async () => {
    const { speech, said } = fakeSpeech(true);
    let release!: () => void;
    const transport: ChatTransport = async function* () {
      yield { type: 'text-delta', text: 'Goa is sunny today. ' };
      await new Promise<void>((r) => (release = r));
      yield { type: 'text-delta', text: 'Enjoy the beach!' };
    };
    let chat!: UseChatResult;
    function Harness() {
      chat = useChat({ transport });
      return <ChatView {...chat} speech={speech} autoSpeak />;
    }
    await render(<Harness />);
    await act(async () => chat.send('Weather?'));
    await until(() => said.length > 0, 'first sentence spoken');
    expect(said).toEqual(['Goa is sunny today.']);
    expect(chat.isStreaming).toBe(true); // spoken before the reply finished
    await act(async () => release());
    await until(() => chat.status === 'idle', 'reply done');
    await settle();
    expect(said).toEqual(['Goa is sunny today.', 'Enjoy the beach!']);
  });
});

describe('prompt caching', () => {
  const config = { provider: 'anthropic' as const, apiKey: 'k', model: 'claude-test' };
  it('is on by default for Claude, and can be turned off', () => {
    expect((buildProviderRequest(config, [{ role: 'user', content: 'Hi' }]).body as any).cache_control).toEqual({ type: 'ephemeral' });
    expect((buildProviderRequest({ ...config, promptCaching: false }, [{ role: 'user', content: 'Hi' }]).body as any).cache_control).toBeUndefined();
    expect((buildProviderRequest({ ...config, provider: 'openai' }, [{ role: 'user', content: 'Hi' }]).body as any).cache_control).toBeUndefined();
  });
});

describe('feedback', () => {
  const reply = msg('a1', 'assistant', 'Goa is in India.', { model: 'claude-test' });
  const props = { messages: [msg('u1', 'user', 'Where is Goa?'), reply], send: () => {}, stop: () => {}, isStreaming: false };

  it('asks why after 👎 and passes the reason on', async () => {
    const onFeedback = vi.fn();
    const rateMessage = vi.fn();
    const r = await render(<ChatView {...props} onFeedback={onFeedback} rateMessage={rateMessage} feedbackReasons />);
    await act(async () => byLabel(r, 'Not helpful')[0]!.props.onPress());
    expect(rateMessage).toHaveBeenCalledWith('a1', 'down');
    expect(onFeedback).not.toHaveBeenCalled();
    expect(textOf(r)).toContain('What went wrong?');
    await act(async () => byLabel(r, 'Too long')[0]!.props.onPress());
    expect(onFeedback).toHaveBeenCalledWith(reply, 'down', 'Too long');
    expect(rateMessage).toHaveBeenLastCalledWith('a1', 'down', 'Too long');
  });

  it('sends 👎 without a reason when the sheet is closed, and 👍 straight away', async () => {
    const onFeedback = vi.fn();
    const r = await render(<ChatView {...props} onFeedback={onFeedback} feedbackReasons={['Wrong', 'Rude']} />);
    await act(async () => byLabel(r, 'Not helpful')[0]!.props.onPress());
    expect(textOf(r)).toContain('Rude');
    await act(async () => byLabel(r, 'Cancel')[0]!.props.onPress());
    expect(onFeedback).toHaveBeenCalledWith(reply, 'down');
    await act(async () => byLabel(r, 'Helpful')[0]!.props.onPress());
    expect(onFeedback).toHaveBeenLastCalledWith(reply, 'up');
  });

  it('keeps the reason on the message', async () => {
    let chat!: UseChatResult;
    function Harness() {
      chat = useChat({ transport: createMockTransport(), initialMessages: [reply] });
      return null;
    }
    await render(<Harness />);
    await act(async () => chat.rateMessage('a1', 'down', 'Not accurate'));
    expect(chat.messages[0]).toMatchObject({ rating: 'down', ratingReason: 'Not accurate' });
    await act(async () => chat.rateMessage('a1', 'up'));
    expect(chat.messages[0]!.ratingReason).toBeUndefined();
  });

  it('createFeedbackSender posts the rating to your server', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const onError = vi.fn();
    createFeedbackSender({ url: 'https://api.example.com/chat', headers: { Authorization: 'Bearer t' }, onError })(reply, 'down', 'Not accurate');
    await settle();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.com/chat');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
    expect(JSON.parse(String(init.body))).toEqual({
      feedback: { messageId: 'a1', rating: 'down', reason: 'Not accurate', text: 'Goa is in India.', model: 'claude-test' },
    });
    expect(onError).not.toHaveBeenCalled();
  });
});
