import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { vi } from 'vitest';
import type { ChatMessage, ChatTransport, ToolCallPart } from '../../types';
import { useChat, type UseChatOptions, type UseChatResult } from '../../useChat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: ReactTestRenderer[] = [];
export async function unmountAll() {
  await act(async () => mounted.splice(0).forEach((r) => r.unmount()));
}
export const settle = (ms = 30) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
export async function until(check: () => boolean, label: string) {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await settle(10);
  }
  throw new Error(`Timed out: ${label}`);
}
export async function render(element: React.ReactElement) {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(element);
  });
  mounted.push(renderer);
  return renderer;
}
export async function mountChat(options: Partial<UseChatOptions> & { transport: ChatTransport }) {
  const ref: { current: UseChatResult | null } = { current: null };
  function Harness() {
    ref.current = useChat(options);
    return null;
  }
  await render(React.createElement(Harness));
  return ref as { current: UseChatResult };
}
export const toolsOf = (m: ChatMessage | undefined) => (m?.parts.filter((p) => p.type === 'tool-call') ?? []) as ToolCallPart[];

export const sse = (events: unknown[]) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');

/** Canned provider replies: one tool step (calls) or one text step, per provider. */
export const canned = {
  openai: {
    calls: (...calls: [id: string, name: string, args: unknown][]) =>
      sse([
        { choices: [{ delta: { tool_calls: calls.map(([id, name, args], index) => ({ index, id, function: { name, arguments: JSON.stringify(args) } })) } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ]),
    text: (text: string) => sse([{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]']),
  },
  anthropic: {
    calls: (...calls: [id: string, name: string, args: unknown][]) =>
      sse([
        { type: 'message_start', message: { id: 'm' } },
        ...calls.flatMap(([id, name, args], index) => [
          { type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } },
          { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) } },
          { type: 'content_block_stop', index },
        ]),
        { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
        { type: 'message_stop' },
      ]),
    text: (text: string) =>
      sse([
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' },
      ]),
  },
  gemini: {
    calls: (...calls: [id: string, name: string, args: unknown][]) =>
      sse([{ candidates: [{ content: { role: 'model', parts: calls.map(([, name, args]) => ({ functionCall: { name, args } })) }, finishReason: 'STOP' }] }]),
    text: (text: string) => sse([{ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }]),
  },
};

export function fakeProvider(responses: string[]) {
  const bodies: any[] = [];
  const fetchFn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const body = responses.shift();
    if (body === undefined) throw new Error('No more canned responses');
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  });
  return { fetch: fetchFn as unknown as typeof fetch, bodies };
}
