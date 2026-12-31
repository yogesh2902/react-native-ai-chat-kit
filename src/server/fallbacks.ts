/**
 * Backup models: when a provider is down, overloaded or out of quota, try the next one.
 * Only before the reply starts, so the user never sees two half answers.
 */
import { buildProviderRequest, type ProviderConfig, type ProviderMessage, type ProviderRequestOptions } from '../providers';

/**
 * A backup model. Without `provider` it uses the main provider, key and base URL.
 * Another provider needs its own `apiKey`. Other settings (system prompt, temperature…) are
 * the main ones unless set here.
 */
export type FallbackModel = Partial<ProviderConfig> & { model: string };

/** The settings to try, in order: the main model, then each backup. */
export function modelChain<T extends ProviderConfig>(main: T, fallbacks: FallbackModel[] = []): T[] {
  const chain = [main];
  for (const f of fallbacks) {
    const provider = f.provider ?? main.provider;
    const own = provider !== main.provider ? { apiKey: '', baseUrl: undefined } : {};
    const next = { ...main, ...own, ...f, provider } as T;
    const known = chain.some((c) => c.provider === next.provider && c.model === next.model && c.baseUrl === next.baseUrl && c.apiKey === next.apiKey);
    if (!known) chain.push(next);
  }
  return chain;
}

/** Worth trying another model: timeouts, rate limits and server errors. Bad requests and bad keys are not. */
const isOutage = (status: number) => status === 408 || status === 429 || status >= 500;

async function errorDetail(upstream: Response): Promise<string> {
  const detail = (await upstream.text().catch(() => '')).slice(0, 500);
  try {
    const j = JSON.parse(detail);
    return j?.error?.message ?? j?.message ?? detail;
  } catch {
    return detail; // not JSON
  }
}

/** Start a streaming reply with the first model in `chain` that answers. */
export async function startReply<T extends ProviderConfig>(input: {
  chain: T[];
  messages: ProviderMessage[];
  request?: ProviderRequestOptions;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ config: T; body: ReadableStream<Uint8Array> } | { error: string }> {
  const doFetch = input.fetch ?? fetch;
  let error = 'No model is configured.';
  for (const [i, config] of input.chain.entries()) {
    const upstreamRequest = buildProviderRequest(config, input.messages, input.request);
    let retryable: boolean;
    try {
      const upstream = await doFetch(upstreamRequest.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...upstreamRequest.headers },
        body: JSON.stringify(upstreamRequest.body),
        signal: input.signal,
      });
      if (upstream.ok && upstream.body) return { config, body: upstream.body };
      // Pass the provider's message through (it never contains your key) so developers can see e.g. "model not found".
      const message = await errorDetail(upstream);
      console.error(`[react-native-ai-chat-kit/server] ${config.provider} error ${upstream.status}: ${message}`);
      error = `${config.provider} returned ${upstream.status}${message ? `: ${message}` : ''}`;
      retryable = isOutage(upstream.status);
    } catch (e) {
      error = `Could not reach ${config.provider}.`;
      if (input.signal?.aborted) break; // the user tapped Stop
      console.error('[react-native-ai-chat-kit/server] provider unreachable:', e);
      retryable = true;
    }
    const next = input.chain[i + 1];
    if (!retryable || !next || input.signal?.aborted) break;
    console.warn(`[react-native-ai-chat-kit/server] trying the backup model ${next.provider}/${next.model}`);
  }
  return { error };
}
