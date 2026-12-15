import React from 'react';
import { act, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatLauncher, type ChatLauncherProps } from '../components/ChatLauncher';
import { defaultLabels } from '../labels';
import { chatLabelPacks } from '../locales';
import type { ChatMessage } from '../types';
import { useUnreadReplies } from '../useUnreadReplies';
import { render, unmountAll } from './helpers/chat';

afterEach(unmountAll);

const msg = (id: string, role: 'user' | 'assistant' = 'assistant', status: ChatMessage['status'] = 'done'): ChatMessage => ({ id, role, status, createdAt: 0, parts: [{ type: 'text', text: id }] });
const press = (r: ReactTestRenderer, label: string | RegExp) =>
  act(async () => r.root.findAll((n) => (n.type as unknown) === 'Pressable' && (typeof label === 'string' ? n.props.accessibilityLabel === label : label.test(n.props.accessibilityLabel ?? '')))[0]!.props.onPress());
const has = (r: ReactTestRenderer, label: string) => r.root.findAllByProps({ accessibilityLabel: label }).length > 0;
const input = (r: ReactTestRenderer) => r.root.findAll((n) => (n.type as unknown) === 'TextInput')[0];

describe('useUnreadReplies', () => {
  async function counter(first: ChatMessage[], open = false) {
    let count = -1;
    const Probe = ({ m, o }: { m: ChatMessage[]; o: boolean }) => {
      count = useUnreadReplies(m, o);
      return null;
    };
    const r = await render(<Probe m={first} o={open} />);
    return async (m: ChatMessage[], o = false) => {
      await act(async () => r.update(<Probe m={m} o={o} />));
      return count;
    };
  }

  it('counts replies that finish while the chat is closed, until it opens', async () => {
    const next = await counter([msg('old')]);
    const asked = [msg('old'), msg('u', 'user')];
    expect(await next([...asked, msg('a', 'assistant', 'streaming')])).toBe(0);
    expect(await next([...asked, msg('a')])).toBe(1);
    expect(await next([...asked, msg('a')])).toBe(1); // once
    expect(await next([...asked, msg('a'), msg('b')])).toBe(2); // a message from support
    expect(await next([...asked, msg('a'), msg('b')], true)).toBe(0);
    expect(await next([...asked, msg('a'), msg('b')], false)).toBe(0);
  });
  it('counts a reply that was still being written when the chat closed, but not one read while open', async () => {
    const next = await counter([], true);
    await next([msg('u', 'user'), msg('a', 'assistant', 'streaming')], true);
    expect(await next([msg('u', 'user'), msg('a', 'assistant', 'streaming')], false)).toBe(0);
    expect(await next([msg('u', 'user'), msg('a')], false)).toBe(1);
    const other = await counter([], true);
    await other([msg('a', 'assistant', 'streaming')], true);
    await other([msg('a')], true);
    expect(await other([msg('a')], false)).toBe(0);
  });
  it("doesn't count restored conversations, stopped replies or cleared chats", async () => {
    const next = await counter([]);
    expect(await next([msg('1', 'user'), msg('2'), msg('3', 'user'), msg('4')])).toBe(0);
    expect(await next([msg('x', 'user'), msg('y')])).toBe(0); // another conversation
    await next([msg('x', 'user'), msg('y'), msg('z', 'assistant', 'streaming')]);
    expect(await next([msg('x', 'user'), msg('y'), msg('z', 'assistant', 'stopped')])).toBe(0);
    await next([msg('x', 'user'), msg('y'), msg('w', 'assistant', 'streaming')]);
    expect(await next([msg('x', 'user'), msg('y'), msg('w')])).toBe(1);
    expect(await next([])).toBe(0);
  });
});

describe('ChatLauncher', () => {
  const props = (more: Partial<ChatLauncherProps> = {}): ChatLauncherProps => ({ messages: [], send: vi.fn(), title: 'Support', ...more });

  it('opens and closes the chat, keeping the text being typed', async () => {
    const onOpenChange = vi.fn();
    const r = await render(<ChatLauncher {...props({ onOpenChange })} />);
    expect(input(r)).toBeUndefined();
    await press(r, 'Open chat');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await act(async () => input(r)!.props.onChangeText('half a thou'));
    await press(r, 'Close chat');
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(input(r)).toBeUndefined();
    await press(r, 'Open chat');
    expect(input(r)!.props.value).toBe('half a thou');
  });

  it('shows how many replies are waiting', async () => {
    const r = await render(<ChatLauncher {...props()} />);
    let messages: ChatMessage[] = [];
    for (let i = 0; i < 11; i++) {
      messages = [...messages, msg(`m${i}`)];
      await act(async () => r.update(<ChatLauncher {...props({ messages })} />));
      if (i === 0) expect(has(r, 'Open chat, 1 new message')).toBe(true);
    }
    expect(has(r, 'Open chat, 11 new messages')).toBe(true);
    expect(r.root.findAll((n) => (n.type as unknown) === 'Text' && n.props.children === '9+')).toHaveLength(1);
    await press(r, /^Open chat/);
    expect(has(r, 'Open chat')).toBe(true);
  });

  it('can be controlled, translated and given its own button', async () => {
    const onOpenChange = vi.fn();
    const r = await render(<ChatLauncher {...props({ open: false, onOpenChange, language: 'es' })} />);
    await press(r, 'Abrir chat');
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(input(r)).toBeUndefined(); // the parent decides
    await act(async () => r.update(<ChatLauncher {...props({ open: true, onOpenChange, language: 'es' })} />));
    expect(input(r)).toBeDefined();

    const renderButton = vi.fn(() => null);
    await render(<ChatLauncher {...props({ renderButton })} />);
    expect(renderButton).toHaveBeenCalledWith({ open: false, unread: 0, onPress: expect.any(Function) });
  });

  it('has every label in every language', () => {
    for (const [code, pack] of Object.entries(chatLabelPacks)) {
      expect(Object.keys(defaultLabels).filter((k) => !(k in pack)), code).toEqual([]);
      expect(pack.unreadMessages(3), code).toContain('3');
    }
  });
});
