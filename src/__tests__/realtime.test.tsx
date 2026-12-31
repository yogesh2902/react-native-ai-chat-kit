import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineAppTool } from '../appTools';
import { ChatView } from '../components/ChatView';
import { createRealtimeVoice } from '../realtime/createRealtimeVoice';
import { createEventReader } from '../realtime/events';
import { addTurns, chatContext } from '../realtime/transcript';
import type { RealtimeCallbacks, RealtimeVoice } from '../realtime/types';
import { createChatHandler, createMemoryRateLimitStore, type ChatHandlerOptions } from '../server';
import { createMockTransport } from '../transports/mock';
import { getMessageText } from '../types';
import { useChat, type UseChatResult } from '../useChat';
import { render, unmountAll, until } from './helpers/chat';

afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const speech = (item_id: string) => ({ type: 'input_audio_buffer.speech_started', item_id });
const heard = (item_id: string, transcript: string) => ({ type: 'conversation.item.input_audio_transcription.completed', item_id, transcript });
const says = (item_id: string, delta: string) => ({ type: 'response.output_audio_transcript.delta', item_id, delta });

describe('realtime events', () => {
  it('keep the order of who spoke, even when the words of the user come late', () => {
    const r = createEventReader();
    [speech('u1'), { type: 'input_audio_buffer.speech_stopped' }, says('a1', 'Hel'), says('a1', 'lo'), heard('u1', ' Hi there ')].forEach(r.read);
    expect(r.turns()).toEqual([
      { id: 'u1', role: 'user', text: 'Hi there', done: true },
      { id: 'a1', role: 'assistant', text: 'Hello', done: false },
    ]);
  });
  it('follow who is talking', () => {
    const r = createEventReader();
    const states = [speech('u1'), { type: 'input_audio_buffer.speech_stopped' }, { type: 'output_audio_buffer.started' }, { type: 'response.done', response: { status: 'completed', output: [] } }, { type: 'output_audio_buffer.stopped' }].map((e) => (r.read(e), r.state()));
    expect(states).toEqual(['listening', 'thinking', 'speaking', 'speaking', 'listening']);
  });
  it('finish an interrupted answer, and forget noises', () => {
    const r = createEventReader();
    [speech('u1'), heard('u1', ''), says('a1', 'Well, I'), speech('u2'), { type: 'response.done', response: { status: 'cancelled', output: [{ id: 'a1', type: 'message' }] } }].forEach(r.read);
    expect(r.turns()).toEqual([
      { id: 'a1', role: 'assistant', text: 'Well, I', done: true },
      { id: 'u2', role: 'user', text: '', done: false },
    ]);
  });
});

describe('transcripts', () => {
  it('update the chat without repeating anything', () => {
    const one = addTurns([], [{ id: 'u', role: 'user', text: 'Hi', done: true }], 'v', 1);
    const two = addTurns(one, [{ id: 'u', role: 'user', text: 'Hi', done: true }, { id: 'a', role: 'assistant', text: 'Hello', done: true }], 'v', 2);
    expect(two.map((m) => [m.id, m.role, getMessageText(m), m.createdAt])).toEqual([['v:u', 'user', 'Hi', 1], ['v:a', 'assistant', 'Hello', 2]]);
    expect(addTurns(two, [{ id: 'u', role: 'user', text: 'Hi', done: true }], 'v')).toBe(two);
    expect(chatContext(two)).toBe('User: Hi\nAssistant: Hello');
    expect(chatContext([])).toBeUndefined();
  });
});

/** WebRTC without a network. */
function fakeWebRTC() {
  const listeners = () => {
    const map = new Map<string, ((e: any) => void)[]>();
    return { addEventListener: (t: string, l: (e: any) => void) => void map.set(t, [...(map.get(t) ?? []), l]), emit: (t: string, e: any = {}) => map.get(t)?.forEach((l) => l(e)) };
  };
  const track = { enabled: true, stopped: false, stop: () => void (track.stopped = true) };
  const channel = { ...listeners(), readyState: 'connecting', sent: [] as any[], send: (s: string) => void channel.sent.push(JSON.parse(s)) };
  const pc = {
    ...listeners(),
    connectionState: 'new',
    closed: false,
    addTrack: vi.fn(),
    createDataChannel: () => channel,
    createOffer: async () => ({ type: 'offer', sdp: 'OFFER' }),
    setLocalDescription: async () => {},
    setRemoteDescription: vi.fn(async (_d: object) => {
      channel.readyState = 'open';
      channel.emit('open');
    }),
    close: () => void (pc.closed = true),
  };
  const webrtc = {
    RTCPeerConnection: function () {
      return pc;
    } as unknown as new () => any,
    mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] })) },
  };
  return { webrtc, pc, channel, track, event: (e: object) => channel.emit('message', { data: JSON.stringify(e) }) };
}
const base = { provider: 'anthropic', apiKey: 'claude-key', model: 'm', system: 'You sell shoes.' } as ChatHandlerOptions;
function openai(options: Partial<ChatHandlerOptions> = {}) {
  const minted: any[] = [];
  const connects: any[] = [];
  const upstream = (async (url: string, init: RequestInit) => {
    minted.push({ url, headers: init.headers, body: JSON.parse(String(init.body)) });
    return Response.json({ value: 'ek_1', expires_at: 1 });
  }) as unknown as typeof fetch;
  const handler = createChatHandler({ ...base, realtime: { apiKey: 'openai-key', userId: () => 'me' }, fetch: upstream, ...options });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === 'http://localhost/chat') return handler(new Request(url, { method: 'POST', body: String(init.body) }));
    connects.push({ url, ...init });
    return new Response('ANSWER', { status: 201 });
  });
  return { minted, connects, handler };
}
const callbacks = () => ({ onState: vi.fn(), onTurns: vi.fn(), onError: vi.fn(), onEnd: vi.fn(), signal: new AbortController().signal });

describe('realtime voice', () => {
  it('connects with a short-lived key and never shows the real one', async () => {
    const { minted, connects } = openai();
    const rtc = fakeWebRTC();
    const call = await createRealtimeVoice({ url: 'http://localhost/chat', webrtc: rtc.webrtc }).start({ ...callbacks(), context: 'User: Size 42' });
    expect(minted[0].url).toBe('https://api.openai.com/v1/realtime/client_secrets');
    expect(minted[0].headers).toMatchObject({ Authorization: 'Bearer openai-key', 'OpenAI-Safety-Identifier': expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(minted[0].body.session).toMatchObject({ type: 'realtime', instructions: expect.stringContaining('You sell shoes.'), audio: { input: { turn_detection: { interrupt_response: true } } } });
    expect(connects).toEqual([expect.objectContaining({ url: 'https://api.openai.com/v1/realtime/calls', body: 'OFFER', headers: { Authorization: 'Bearer ek_1', 'Content-Type': 'application/sdp' } })]);
    expect(rtc.pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'ANSWER' });
    expect(rtc.channel.sent[0].item.content[0].text).toContain('Size 42');
    call.setMuted(true);
    expect(rtc.track.enabled).toBe(false);
    call.interrupt();
    expect(rtc.channel.sent.slice(-2).map((e) => e.type)).toEqual(['response.cancel', 'output_audio_buffer.clear']);
    call.end();
    expect(rtc.pc.closed && rtc.track.stopped).toBe(true);
  });

  it('runs app tools, but not ones that need the user to approve', async () => {
    const { minted } = openai({ appTools: true });
    const rtc = fakeWebRTC();
    const pay = vi.fn();
    const tools = {
      size: defineAppTool({ description: 'Shoe size', execute: () => ({ size: 42 }) }),
      pay: defineAppTool({ description: 'Pay', needsApproval: true, execute: pay }),
    };
    await createRealtimeVoice({ url: 'http://localhost/chat', webrtc: rtc.webrtc, tools }).start(callbacks());
    expect(minted[0].body.session.tools.map((t: any) => [t.type, t.name])).toEqual([['function', 'size'], ['function', 'pay']]);
    const call = (name: string) => ({ type: 'function_call', call_id: `c-${name}`, name, arguments: '{}' });
    rtc.event({ type: 'response.done', response: { status: 'completed', output: [call('size'), call('pay')] } });
    await until(() => rtc.channel.sent.length === 3, 'results');
    expect(rtc.channel.sent[0].item).toEqual({ type: 'function_call_output', call_id: 'c-size', output: '{"size":42}' });
    expect(rtc.channel.sent[1].item.output).toContain('approve');
    expect(rtc.channel.sent[2]).toEqual({ type: 'response.create' });
    expect(pay).not.toHaveBeenCalled();
  });

  it('lets go of the microphone when it cannot start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    openai({ fetch: (async () => new Response('bad key openai-key', { status: 401 })) as unknown as typeof fetch });
    const rtc = fakeWebRTC();
    const voice = createRealtimeVoice({ url: 'http://localhost/chat', webrtc: rtc.webrtc });
    await expect(voice.start(callbacks())).rejects.toThrow('The voice conversation could not start. Try again later.');
    expect(rtc.track.stopped).toBe(true);
    await expect(createRealtimeVoice({ url: 'x' }).start(callbacks())).rejects.toThrow('react-native-webrtc');
  });

  it('is counted and can be off', async () => {
    const { handler } = openai({ rateLimit: { max: 1, store: createMemoryRateLimitStore() } });
    const ask = (h: typeof handler) => h(new Request('http://x/', { method: 'POST', body: '{"realtime":{}}' }));
    expect((await ask(handler)).status).toBe(200);
    expect((await ask(handler)).status).toBe(429);
    expect((await ask(createChatHandler(base))).status).toBe(404);
  });

  it('puts the conversation into the chat', async () => {
    let on!: RealtimeCallbacks;
    const interrupt = vi.fn();
    const end = vi.fn();
    const realtime: RealtimeVoice = { start: async (o) => ((on = o), o.onState('listening'), { interrupt, end, setMuted: () => {} }) };
    let chat!: UseChatResult;
    const App = () => {
      chat = useChat({ transport: createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0 }) });
      return <ChatView {...chat} realtimeVoice={realtime} />;
    };
    const r = await render(<App />);
    const button = (label: RegExp) => r.root.findAll((n: any) => n.type === 'Pressable' && label.test(n.props.accessibilityLabel ?? ''))[0]!;
    await act(async () => button(/^Voice conversation/).props.onPress());
    await act(async () => on.onTurns([{ id: 'u', role: 'user', text: 'Hi', done: true }, { id: 'a', role: 'assistant', text: 'Hel', done: false }]));
    expect(chat.messages.map(getMessageText)).toEqual(['Hi']);
    await act(async () => on.onState('speaking'));
    await act(async () => button(/Tap to interrupt/i).props.onPress());
    expect(interrupt).toHaveBeenCalled();
    await act(async () => button(/^End voice/).props.onPress());
    expect(end).toHaveBeenCalled();
    expect(chat.messages.map(getMessageText)).toEqual(['Hi', 'Hel']);
  });
});
