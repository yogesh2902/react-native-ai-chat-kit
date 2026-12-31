/**
 * Realtime voice: the app talks to the voice model directly over WebRTC. The server only hands out a key
 * that works for a minute and for one session, so the real one never leaves it.
 */
import type { ToolDefinition } from '../providers';
import { jsonError, json } from './http';

export type RealtimeOptions = {
  /** Your OpenAI key. Realtime voice uses OpenAI, whatever provider answers the chat. */
  apiKey: string;
  /** Default `gpt-realtime-2.1`. */
  model?: string;
  /** e.g. `marin` (default), `cedar`, `alloy`. */
  voice?: string;
  /** Default: the handler's `system`, plus a note to keep spoken answers short. */
  instructions?: string;
  /** Writes down what the user says. Default `gpt-transcribe`. */
  transcriptionModel?: string;
  /** Who is calling. Sent to OpenAI as a hash, so abuse is traced to one user instead of your whole account. */
  userId?: (request: Request) => string | null | undefined | Promise<string | null | undefined>;
  baseUrl?: string;
};

const SPOKEN =
  'You are talking with the user by voice. Answer in one to three short spoken sentences unless they ask for more. ' +
  'Never use Markdown, lists, tables, code or links; say things the way a person would. Speak the language the user speaks.';

async function hash(text: string): Promise<string | undefined> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) return undefined;
  const bytes = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `{ realtime: { tools? } }` from the app's `createRealtimeVoice` → `{ key, expiresAt, url }`. */
export async function startRealtime(input: {
  options: RealtimeOptions;
  system?: string;
  /** What is remembered about the user, if anything. */
  facts?: string;
  tools: ToolDefinition[];
  request: Request;
  fetch?: typeof fetch;
  cors: Record<string, string>;
}): Promise<Response> {
  const { options, system, facts, tools, request, cors } = input;
  const base = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  try {
    if (!options.apiKey) throw new Error('realtime needs an apiKey.');
    const userId = await options.userId?.(request);
    const safetyId = userId ? await hash(userId) : undefined;
    const res = await (input.fetch ?? fetch)(`${base}/realtime/client_secrets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.apiKey}`, ...(safetyId ? { 'OpenAI-Safety-Identifier': safetyId } : {}) },
      body: JSON.stringify({
        expires_after: { anchor: 'created_at', seconds: 60 },
        session: {
          type: 'realtime',
          model: options.model ?? 'gpt-realtime-2.1',
          instructions: options.instructions ?? [system, SPOKEN, facts].filter(Boolean).join('\n\n'),
          audio: {
            input: {
              transcription: { model: options.transcriptionModel ?? 'gpt-transcribe' },
              turn_detection: { type: 'semantic_vad', create_response: true, interrupt_response: true },
            },
            output: { voice: options.voice ?? 'marin' },
          },
          ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters ?? { type: 'object', properties: {} } })), tool_choice: 'auto' } : {}),
        },
      }),
      signal: request.signal,
    });
    if (!res.ok) throw new Error(`OpenAI answered ${res.status}: ${(await res.text()).slice(0, 500)}`);
    const secret = (await res.json()) as { value?: unknown; expires_at?: unknown };
    if (typeof secret.value !== 'string') throw new Error('OpenAI sent no client secret.');
    return json(200, { key: secret.value, expiresAt: secret.expires_at, url: `${base}/realtime/calls` }, { 'Cache-Control': 'no-store', ...cors });
  } catch (e) {
    console.error('[react-native-ai-chat-kit/server] realtime voice:', e);
    return jsonError(502, 'The voice conversation could not start. Try again later.', cors);
  }
}
