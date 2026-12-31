/** One short, non-streamed answer from a model: chat titles and summaries. */
import { providerParser, type ProviderConfig } from '../providers';
import { createSSEDecoder } from '../transports/parsers';
import type { ChatUsage } from '../types';
import { startReply } from './fallbacks';
import { createUsageMeter } from './usage';

export async function completeText<T extends ProviderConfig>(input: {
  chain: T[];
  instructions: string;
  prompt: string;
  maxTokens: number;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ text: string; config: T; usage: ChatUsage | undefined } | { error: string }> {
  const chain = input.chain.map((c) => ({
    ...c,
    system: input.instructions,
    maxTokens: input.maxTokens,
    temperature: undefined,
    reasoning: undefined,
    webSearch: undefined,
    charts: undefined,
    promptCaching: false,
  }));
  const reply = await startReply({ chain, messages: [{ role: 'user', content: input.prompt }], fetch: input.fetch, signal: input.signal });
  if ('error' in reply) return reply;

  const parse = providerParser(reply.config.provider);
  const meter = createUsageMeter(reply.config.provider);
  const decoder = createSSEDecoder();
  const textDecoder = new TextDecoder();
  let text = '';
  let error: string | undefined;
  const handle = (events: { event?: string; data: string }[]) => {
    for (const event of events) {
      if (event.data === '[DONE]') continue;
      meter.push(event.data);
      for (const chunk of parse(event.data, event.event)) {
        if (chunk.type === 'text-delta') text += chunk.text;
        else if (chunk.type === 'error') error = chunk.message;
      }
    }
  };
  const reader = reply.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      handle(decoder.push(textDecoder.decode(value, { stream: true })));
    }
  } catch {
    return { error: `The connection to ${reply.config.provider} dropped.` };
  }
  handle(decoder.push(textDecoder.decode()));
  handle(decoder.end());
  if (error) return { error };
  return { text: text.trim(), config: reply.config, usage: meter.result() };
}
