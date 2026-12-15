import { buildProviderRequest, providerParser, validateProviderConfig, type ProviderConfig } from '../providers';
import { appToolOutput, createTurnCollector, toolResultTurns, type ToolCallRequest, type ToolOutput } from '../server/turns';
import type { ChatMessage, ChatTransport } from '../types';
import { createStreamTransport, toSimpleMessages } from './stream';

declare const __DEV__: boolean | undefined;

export type ProviderTransportOptions = ProviderConfig & {
  /**
   * The API key ships inside your app, where anyone can extract it and run up
   * your bill. That's fine while prototyping, so this transport refuses to run
   * in production builds unless you set this to true. For production, deploy
   * the server handler from 'react-native-ai-chat-kit/server' instead.
   */
  dangerouslyAllowApiKeyInApp?: boolean;
};

const isProductionBuild = () => typeof __DEV__ !== 'undefined' && __DEV__ === false;
let warned = false;

/**
 * Talk to OpenAI, Anthropic (Claude) or Google Gemini directly from the app.
 * Fastest way to prototype: just a provider, an API key and a model.
 *
 * ```ts
 * const transport = createProviderTransport({
 *   provider: 'anthropic',
 *   apiKey: process.env.EXPO_PUBLIC_ANTHROPIC_KEY!,
 *   model: 'claude-sonnet-5-5',
 *   system: 'You are a friendly travel assistant.',
 * });
 * ```
 */
export function createProviderTransport(options: ProviderTransportOptions): ChatTransport {
  validateProviderConfig(options);
  const { dangerouslyAllowApiKeyInApp, ...config } = options;

  if (isProductionBuild() && !dangerouslyAllowApiKeyInApp) {
    throw new Error(
      '[react-native-ai-chat-kit] createProviderTransport puts your API key inside the app, where it can be extracted. ' +
        "It's disabled in production builds. Deploy the server from 'react-native-ai-chat-kit/server' and use " +
        'createStreamTransport({ url }), or pass dangerouslyAllowApiKeyInApp: true if you accept the risk.',
    );
  }
  if (!isProductionBuild() && !warned) {
    warned = true;
    console.warn(
      '[react-native-ai-chat-kit] createProviderTransport is for prototyping: your API key is bundled into the app. ' +
        "Use the server handler ('react-native-ai-chat-kit/server') before you ship.",
    );
  }

  // The model picker can switch models per chat; the request is rebuilt for whichever model is active.
  const withModel = (model?: string) => (model ? { ...config, model } : config);
  const base = {
    url: ({ model }: { model?: string }) => buildProviderRequest(withModel(model), []).url,
    headers: buildProviderRequest(config, []).headers,
  };
  const parse = providerParser(config.provider);
  const plain = createStreamTransport({
    ...base,
    body: (messages, { model }) => buildProviderRequest(withModel(model), toSimpleMessages(messages)).body,
    parser: parse,
  });

  return async function* providerTransport(request) {
    const { messages, signal, tools } = request;
    const last = messages[messages.length - 1];
    const paused = last?.role === 'assistant' ? readPaused(last) : undefined;
    if (!tools?.length && !paused) {
      yield* plain(request);
      return;
    }

    // The app's own tools: remember the model's turn, let the app run the calls, then send the results back.
    const history = paused ? messages.slice(0, -1) : messages;
    const turns = paused ? [...paused.turns, ...toolResultTurns(config.provider, toolOutputs(paused.calls, last!))] : [];
    const steps = paused?.steps ?? 0;
    const collector = createTurnCollector(config.provider);
    const stream = createStreamTransport({
      ...base,
      body: (_messages, { model }) =>
        buildProviderRequest(withModel(model), toSimpleMessages(history), {
          tools: tools ?? [],
          continuation: turns,
          ...(steps >= MAX_STEPS - 1 ? { toolChoice: 'none' as const } : {}),
        }).body,
      parser: (data, event) => {
        if (data !== '[DONE]') collector.push(data);
        return parse(data, event);
      },
    });
    for await (const chunk of stream(request)) {
      yield chunk;
      if (chunk.type === 'error') return;
    }
    if (signal.aborted) return;
    const { assistant, toolCalls } = collector.finish();
    if (!toolCalls.length) return;
    const resumeToken = LOCAL_TOKEN + JSON.stringify({ turns: [...turns, assistant], calls: toolCalls, steps: steps + 1 } satisfies Paused);
    for (const call of toolCalls) yield { type: 'app-tool-call', id: call.id, name: call.name, args: call.args, resumeToken };
  };
}

/** Most model calls in one reply when the app's tools are used. */
const MAX_STEPS = 8;
const LOCAL_TOKEN = 'local:';
type Paused = { turns: unknown[]; calls: ToolCallRequest[]; steps: number };

/** The state of a reply waiting for app tools. It stays on the device (no server here), so it isn't signed. */
function readPaused(message: ChatMessage): Paused | undefined {
  for (const part of [...message.parts].reverse()) {
    if (part.type !== 'tool-call' || !part.resumeToken?.startsWith(LOCAL_TOKEN)) continue;
    try {
      return JSON.parse(part.resumeToken.slice(LOCAL_TOKEN.length)) as Paused;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function toolOutputs(calls: ToolCallRequest[], message: ChatMessage): ToolOutput[] {
  return calls.map((call) => {
    const part = message.parts.find((p) => p.type === 'tool-call' && p.id === call.id);
    const answer = part?.type === 'tool-call' ? part : undefined;
    return { id: call.id, name: call.name, ...(call.providerId ? { providerId: call.providerId } : {}), ...appToolOutput(answer) };
  });
}
