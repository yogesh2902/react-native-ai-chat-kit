import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('./helpers/reactNativeMock'));

import { Text, Pressable } from 'react-native';
import { applyChunk } from '../applyChunk';
import { ChatView } from '../components/ChatView';
import type { ToolRendererProps } from '../components/customization';
import { createMockTransport } from '../transports/mock';
import { parseNative } from '../transports/parsers';
import type { ChatMessage, ToolCallPart } from '../types';
import { useChat, type UseChatResult } from '../useChat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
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

const tool = (extra: Partial<ToolCallPart>): ToolCallPart => ({ type: 'tool-call', id: 't1', name: 'get_weather', state: 'done', ...extra });
const reply = (part: ToolCallPart): ChatMessage => ({ id: 'a1', role: 'assistant', parts: [part, { type: 'text', text: 'Sunny.' }], createdAt: 0, status: 'done' });
const question: ChatMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Weather?' }], createdAt: 0, status: 'done' };

function WeatherCard({ result, state, defaultCard, send, args }: ToolRendererProps<{ city: string }, { temp: number }>) {
  if (state !== 'done' || !result) return defaultCard;
  return (
    <Pressable onPress={() => send(`Plan a beach day in ${args.city}`)}>
      <Text>{`Card: ${args.city} ${result.temp}°`}</Text>
    </Pressable>
  );
}

describe('toolRenderers', () => {
  it('renders your component with the arguments and result', async () => {
    const send = vi.fn();
    const r = await render(
      <ChatView
        messages={[question, reply(tool({ args: { city: 'Goa' }, result: { temp: 31 } }))]}
        send={send}
        stop={() => {}}
        isStreaming={false}
        toolRenderers={{ get_weather: (p) => <WeatherCard {...p} /> }}
      />,
    );
    expect(textOf(r)).toContain('Card: Goa 31°');
    // Tapping the card sends a message as the user.
    const card = r.root.findAll((n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.children === 'Card: Goa 31°').length > 0).pop()!;
    await act(async () => card.props.onPress());
    expect(send).toHaveBeenCalledWith('Plan a beach day in Goa', undefined);
  });

  it('shows the built-in card while running, and for tools without a renderer', async () => {
    const r = await render(
      <ChatView
        messages={[question, reply(tool({ state: 'running', label: 'Checking the weather…', args: { city: 'Goa' } }))]}
        send={() => {}}
        stop={() => {}}
        isStreaming={false}
        toolRenderers={{ get_weather: (p) => <WeatherCard {...p} />, other: () => undefined }}
      />,
    );
    expect(textOf(r)).toContain('Checking the weather…');
    expect(textOf(r)).not.toContain('Card:');
  });

  it('passes respond for tools waiting for approval', async () => {
    const respondToTool = vi.fn();
    let got: ToolRendererProps | undefined;
    await render(
      <ChatView
        messages={[question, reply(tool({ name: 'pay', state: 'awaiting-approval', approval: 'pending' }))]}
        send={() => {}}
        stop={() => {}}
        isStreaming={false}
        respondToTool={respondToTool}
        toolRenderers={{
          pay: (p) => {
            got = p;
            return <Text>Pay?</Text>;
          },
        }}
      />,
    );
    await act(async () => got!.respond!(true));
    expect(respondToTool).toHaveBeenCalledWith('t1', true);
  });

  it('falls back to renderToolCall when a renderer returns undefined', async () => {
    const r = await render(
      <ChatView
        messages={[question, reply(tool({ name: 'search' }))]}
        send={() => {}}
        stop={() => {}}
        isStreaming={false}
        toolRenderers={{ search: () => undefined }}
        renderToolCall={(part) => <Text>{`custom ${part.name}`}</Text>}
      />,
    );
    expect(textOf(r)).toContain('custom search');
  });
});

describe('weather demo and usage', () => {
  it('the demo transport returns weather data for a custom card', async () => {
    let chat!: UseChatResult;
    function Harness() {
      chat = useChat({ transport: createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0 }) });
      return <ChatView {...chat} toolRenderers={{ get_weather: (p) => <WeatherCard {...(p as ToolRendererProps<{ city: string }, { temp: number }>)} /> }} />;
    }
    const r = await render(<Harness />);
    await act(async () => chat.send("What's the weather in Goa?"));
    await until(() => chat.status === 'idle' && textOf(r).includes('Card: Goa 31°'), 'weather card');
    const part = chat.messages[1]!.parts.find((p) => p.type === 'tool-call') as ToolCallPart;
    expect(part.result).toMatchObject({ city: 'Goa', temp: 31, forecast: expect.any(Array) });
  });

  it('keeps usage the server sends on the message', () => {
    const chunks = parseNative(JSON.stringify({ type: 'usage', usage: { inputTokens: 54, outputTokens: 14, cachedInputTokens: 4 } }));
    expect(chunks).toEqual([{ type: 'usage', usage: { inputTokens: 54, outputTokens: 14, cachedInputTokens: 4 } }]);
    const m = applyChunk({ id: 'a', role: 'assistant', parts: [], createdAt: 0 }, chunks[0]!);
    expect(m.usage).toEqual({ inputTokens: 54, outputTokens: 14, cachedInputTokens: 4 });
  });
});
