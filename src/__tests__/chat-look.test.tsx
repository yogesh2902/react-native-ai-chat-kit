import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('./helpers/reactNativeMock'));

import { ChatSidebar, type ChatSidebarState } from '../components/ChatSidebar';
import { ChatView, type ChatViewProps } from '../components/ChatView';
import { withoutSymbol } from '../components/Icon';
import { mergeLabels } from '../labels';
import { labelsForLanguage, CHAT_LANGUAGES } from '../locales';
import { derivePreview, readableMath } from '../sessions/store';
import type { ChatMessage } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let r: ReactTestRenderer;
afterEach(async () => {
  await act(async () => r?.unmount());
});
async function render(element: React.ReactElement) {
  await act(async () => {
    r = create(element);
  });
}
const byLabel = (label: string) => r.root.findAll((n: ReactTestInstance) => typeof n.type === 'string' && n.props.accessibilityLabel === label);
const text = () => JSON.stringify(r.toJSON());
const msg = (id: string, role: 'user' | 'assistant', value: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, role, parts: [{ type: 'text', text: value }], status: 'done', createdAt: new Date(2026, 0, 5, 9, 41).getTime(), ...extra,
});
const chat = [msg('u1', 'user', 'One'), msg('a1', 'assistant', 'First'), msg('u2', 'user', 'Two'), msg('a2', 'assistant', 'Second')];
const base: ChatViewProps = { messages: chat, send: () => {}, stop: () => {}, retry: () => {}, isStreaming: false, formatTime: () => '9:41' } as unknown as ChatViewProps;
const bubble = (value: string) =>
  r.root.findAll((n) => typeof n.type === 'string' && !!n.props.onLongPress && n.findAll((c) => c.props?.children === value).length > 0)[0]!;

describe('messageDetails', () => {
  it('shows the time and buttons on the newest messages only', async () => {
    await render(<ChatView {...base} showTimestamps onFeedback={() => {}} onCopyMessage={() => {}} />);
    expect(byLabel('Helpful')).toHaveLength(1);
    expect(byLabel('Copy')).toHaveLength(1);
    expect(text().match(/9:41/g)).toHaveLength(2);
  });

  it("'all' keeps them on every message", async () => {
    await render(<ChatView {...base} messageDetails="all" showTimestamps onFeedback={() => {}} onCopyMessage={() => {}} />);
    expect(byLabel('Helpful')).toHaveLength(2);
    expect(text().match(/9:41/g)).toHaveLength(4);
  });

  it('offers the hidden buttons in the menu of an older reply on touch screens', async () => {
    const onFeedback = vi.fn();
    const speak = vi.fn();
    await render(<ChatView {...base} showTimestamps onFeedback={onFeedback} onCopyMessage={() => {}} speech={{ speak, stop: () => {} }} />);
    const open = async () => act(async () => bubble('First').props.onLongPress());
    await open();
    expect(text().match(/9:41/g)).toHaveLength(3); // the time is the menu's heading
    await act(async () => byLabel('Helpful').at(-1)!.props.onPress());
    expect(onFeedback).toHaveBeenCalledWith(chat[1], 'up');
    await open();
    await act(async () => byLabel('Listen').at(-1)!.props.onPress());
    expect(speak).toHaveBeenCalledWith('First', expect.anything());
    expect(byLabel('Stop').length).toBeGreaterThan(0); // reading aloud: its Stop button shows
  });

  it('leaves the text selectable when there is nothing to offer', async () => {
    await render(<ChatView {...base} />);
    expect(r.root.findAll((n) => typeof n.type === 'string' && !!n.props.onLongPress)).toHaveLength(0);
  });
});

describe('ChatSidebar', () => {
  let state: ChatSidebarState;
  const ui = (
    <ChatSidebar sidebar="HISTORY">
      {(s) => {
        state = s;
        return 'CHAT';
      }}
    </ChatSidebar>
  );
  const resize = (width: number) => act(async () => r.root.findAll((n) => typeof n.type === 'string' && !!n.props.onLayout)[0]!.props.onLayout({ nativeEvent: { layout: { width } } }));

  it('slides over the chat on phones', async () => {
    await render(ui);
    expect(state).toMatchObject({ wide: false, open: false });
    expect(text()).not.toContain('HISTORY');
    await act(async () => state.toggle());
    expect(text()).toContain('HISTORY');
    await act(async () => state.dismiss());
    expect(text()).not.toContain('HISTORY');
  });

  it('sits beside the chat on wide screens, and stays after picking a chat', async () => {
    await render(ui);
    await resize(1200);
    expect(state).toMatchObject({ wide: true, open: true });
    await act(async () => state.dismiss());
    expect(text()).toContain('HISTORY');
    await act(async () => state.toggle());
    expect(text()).not.toContain('HISTORY');
    await resize(500);
    expect(state).toMatchObject({ wide: false, open: false });
  });
});

describe('previews', () => {
  const preview = (value: string) => derivePreview([msg('a', 'assistant', value)]);
  it('writes formulas as text', () => {
    expect(preview('Solve $ax^2 + bx = 0$ now')).toBe('Solve ax² + bx = 0 now');
    expect(preview('So \\(x^2\\) and $$\\sqrt{2}$$')).toBe('So x² and √2');
    expect(readableMath('Roots of $ax^2 + b…')).toBe('Roots of ax² + b…');
    expect(readableMath('So $$x = \\frac{1}{2}$…')).toBe('So x = ½…'); // cut inside the closing $$
  });
  it('leaves money and hyphens alone, and shows links by their text', () => {
    expect(preview('It costs $5 and $10.')).toBe('It costs $5 and $10.');
    expect(preview('A well-known [guide](https://x.dev)\n- one\n- two')).toBe('A well-known guide one two');
    expect(readableMath('It costs $5 and more…')).toBe('It costs $5 and more…');
  });
});

it('drops the symbol, never the word, in every language', () => {
  expect(CHAT_LANGUAGES).toHaveLength(9);
  for (const code of CHAT_LANGUAGES) {
    const labels = mergeLabels(undefined, labelsForLanguage(code));
    const word = withoutSymbol(labels.listen);
    expect(word.length).toBeGreaterThan(1);
    expect(labels.listen.endsWith(word)).toBe(true);
    expect(word).not.toContain('🔊');
  }
});
