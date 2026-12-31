import { appToolDefinitions, executeAppTool, type AppTools } from '../appTools';
import { createEventReader, type RealtimeToolCall } from './events';
import type { RealtimeVoice } from './types';

/** The parts of WebRTC this uses: `react-native-webrtc` in apps, built into browsers. */
export type WebRTC = {
  RTCPeerConnection: new (config?: any) => any;
  mediaDevices: { getUserMedia: (constraints: any) => Promise<any> };
};

export type RealtimeVoiceOptions = {
  /** Your chat endpoint: the server handler answers on the same URL when `realtime` is on. */
  url: string;
  headers?: Record<string, string> | (() => Record<string, string> | Promise<Record<string, string>>);
  /**
   * `import { RTCPeerConnection, mediaDevices } from 'react-native-webrtc'` and pass both.
   * Not needed on the web.
   */
  webrtc?: WebRTC;
  /**
   * Tools the voice model can use in the app, as in `useChat({ tools })` (also needs `appTools` on the server).
   * Ones that need the user's OK aren't run during a call; the assistant asks the user to do that in the chat.
   */
  tools?: AppTools;
};

const CONNECT_TIMEOUT_MS = 20_000;

/** Natural spoken conversation the user can interrupt, over WebRTC. Pass it to `<ChatView realtimeVoice={…}>`. */
export function createRealtimeVoice(options: RealtimeVoiceOptions): RealtimeVoice {
  return {
    async start({ context, signal, onState, onTurns, onError, onEnd }) {
      const g = globalThis as any;
      const webrtc: WebRTC | undefined = options.webrtc ?? (g.RTCPeerConnection && g.navigator?.mediaDevices ? { RTCPeerConnection: g.RTCPeerConnection, mediaDevices: g.navigator.mediaDevices } : undefined);
      if (!webrtc) throw new Error('Realtime voice needs WebRTC. In apps, pass `webrtc` from react-native-webrtc.');

      let ended = false;
      let mic: any;
      let pc: any;
      let speaker: any;
      const abort = new AbortController();
      const close = () => {
        if (ended) return;
        ended = true;
        abort.abort();
        signal.removeEventListener('abort', close);
        for (const track of mic?.getTracks?.() ?? []) track.stop();
        if (speaker) speaker.srcObject = null;
        pc?.close();
      };
      const check = () => {
        if (ended || signal.aborted) throw new Error('Stopped');
      };
      const lost = () => {
        if (ended) return;
        close();
        onEnd();
      };
      signal.addEventListener('abort', close);

      try {
        check();
        // The microphone first: without it there is no point in starting (and paying for) a session.
        mic = await webrtc.mediaDevices.getUserMedia({ audio: true });
        if (ended) for (const track of mic.getTracks()) track.stop();
        check();
        const headers = typeof options.headers === 'function' ? await options.headers() : options.headers ?? {};
        const definitions = appToolDefinitions(options.tools);
        const res = await fetch(options.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ realtime: {}, ...(definitions ? { tools: definitions } : {}) }),
        });
        const session = (await res.json().catch(() => null)) as { key?: string; url?: string; error?: unknown } | null;
        if (!res.ok || !session?.key || !session.url) throw new Error(typeof session?.error === 'string' ? session.error : `The voice conversation could not start (${res.status}).`);
        check();

        pc = new webrtc.RTCPeerConnection();
        // Phones play the remote track by themselves; browsers need an element for it.
        pc.addEventListener('track', (e: any) => {
          if (typeof g.document?.createElement !== 'function') return;
          speaker = g.document.createElement('audio');
          speaker.autoplay = true;
          speaker.srcObject = e.streams?.[0] ?? null;
        });
        for (const track of mic.getAudioTracks()) pc.addTrack(track, mic);
        const channel = pc.createDataChannel('oai-events');
        const send = (event: unknown) => {
          if (!ended && channel.readyState === 'open') channel.send(JSON.stringify(event));
        };

        const reader = createEventReader();
        let shownState = '';
        let shownTurns: unknown;
        const report = () => {
          if (reader.state() !== shownState) onState((shownState = reader.state()) as ReturnType<typeof reader.state>);
          if (reader.turns() !== shownTurns) onTurns((shownTurns = reader.turns()) as ReturnType<typeof reader.turns>);
        };
        const runTools = async (calls: RealtimeToolCall[]) => {
          for (const call of calls) {
            let output: unknown;
            try {
              const args = call.args ? JSON.parse(call.args) : {};
              const tool = options.tools && Object.prototype.hasOwnProperty.call(options.tools, call.name) ? options.tools[call.name] : undefined;
              const ask = typeof tool?.needsApproval === 'function' ? await tool.needsApproval(args) : tool?.needsApproval;
              if (ask) output = { error: 'This needs the user to approve it on screen, which is not possible during a voice call. Tell them to ask for it in the text chat.' };
              else {
                const outcome = await executeAppTool(tool, { type: 'tool-call', id: call.id, name: call.name, args, state: 'running' }, abort.signal);
                output = 'error' in outcome ? outcome : outcome.result;
              }
            } catch {
              output = { error: 'The arguments could not be read.' };
            }
            send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: call.id, output: typeof output === 'string' ? output : JSON.stringify(output) } });
          }
          send({ type: 'response.create' });
        };
        channel.addEventListener('message', (message: any) => {
          if (ended) return;
          let event: unknown;
          try {
            event = JSON.parse(message.data);
          } catch {
            return;
          }
          const { calls, error } = reader.read(event);
          report();
          if (error) onError(new Error(error));
          if (calls) void runTools(calls);
        });
        channel.addEventListener('close', lost);
        pc.addEventListener('connectionstatechange', () => {
          // 'disconnected' often recovers by itself; 'failed' doesn't.
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost();
        });

        const opened = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Network request failed')), CONNECT_TIMEOUT_MS);
          channel.addEventListener('open', () => (clearTimeout(timer), resolve()));
          abort.signal.addEventListener('abort', () => (clearTimeout(timer), reject(new Error('Stopped'))));
        });
        opened.catch(() => {}); // the steps before it may fail first
        const offer = await pc.createOffer({});
        await pc.setLocalDescription(offer);
        const answer = await fetch(session.url, { method: 'POST', headers: { Authorization: `Bearer ${session.key}`, 'Content-Type': 'application/sdp' }, body: offer.sdp });
        if (!answer.ok) throw new Error(`The voice conversation could not connect (${answer.status}).`);
        const sdp = await answer.text();
        check();
        await pc.setRemoteDescription({ type: 'answer', sdp });
        await opened;

        if (context) {
          send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `<chat_so_far>\n${context}\n</chat_so_far>\nWe now go on by voice.` }] } });
        }
        report();
        return {
          interrupt() {
            send({ type: 'response.cancel' });
            send({ type: 'output_audio_buffer.clear' });
          },
          setMuted(muted) {
            for (const track of mic.getAudioTracks()) track.enabled = !muted;
          },
          end: close,
        };
      } catch (e) {
        close();
        throw e instanceof Error ? e : new Error(String(e));
      }
    },
  };
}
