import React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatView } from '../components/ChatView';
import { FormCard } from '../components/FormCard';
import { formatAnswers, invalidFields, isDate, parseForm, type ChatForm } from '../forms';
import { createMockTransport } from '../transports/mock';
import { toSimpleMessages } from '../transports/stream';
import { getMessageText, type ChatMessage } from '../types';
import { useChat, type UseChatResult } from '../useChat';
import { canned, fakeProvider, render, unmountAll, until } from './helpers/chat';
import { post } from './helpers/server';

afterEach(unmountAll);

const form: ChatForm = {
  title: 'Book',
  fields: [
    { name: 'date', label: 'Date', type: 'date', required: true, min: '2030-05-10', max: '2030-06-20' },
    { name: 'guests', label: 'Guests?', type: 'number', min: 1, max: 8 },
    { name: 'food', label: 'Food', type: 'multiselect', options: ['Vegan', 'Jain', 'Fish'] },
    { name: 'pets', label: 'Pets', type: 'toggle' },
  ],
};

describe('forms', () => {
  it('drops what the model got wrong and keeps the rest', () => {
    expect(parseForm(undefined)).toBeUndefined();
    expect(parseForm({ fields: 'x' })).toBeUndefined();
    expect(parseForm({ fields: [null, { name: 'a', label: 'A', type: 'password' }, { name: 'b', label: 'B', type: 'select', options: [] }] })).toBeUndefined();
    const parsed = parseForm({
      title: ' Trip ',
      fields: [
        { name: 'd', label: 'Day', type: 'date', min: '2030-02-30', max: '2030-03-01', value: '2030-04-01' },
        { name: 'd', label: 'Again', type: 'text' },
        { name: 's', label: 'Seat', type: 'select', options: ['A', 'A', 4, ''], value: 'A', required: true },
      ],
    });
    expect(parsed).toEqual({
      title: 'Trip',
      fields: [
        { name: 'd', label: 'Day', type: 'date', max: '2030-03-01' },
        { name: 's', label: 'Seat', type: 'select', options: ['A', '4'], value: 'A', required: true },
      ],
    });
    expect(parseForm({ fields: Array.from({ length: 40 }, (_, i) => ({ name: `f${i}`, label: 'L', type: 'text' })) })!.fields).toHaveLength(12);
  });

  it('checks answers and writes them as a message', () => {
    expect(isDate('2028-02-29')).toBe(true);
    expect(isDate('2027-02-29')).toBe(false);
    expect(invalidFields(form, {})).toEqual(['date']);
    expect(invalidFields(form, { date: '2030-05-09', guests: 9, food: [] })).toEqual(['date', 'guests']);
    expect(invalidFields(form, { date: '2030-05-10', guests: '2x' })).toEqual(['guests']);
    expect(formatAnswers(form, { date: '2030-05-10', guests: 0, food: ['Vegan', 'Jain'], pets: false })).toBe('Date: 2030-05-10\nGuests: 0\nFood: Vegan, Jain\nPets: No');
  });

  it('tells the model which form an answer belongs to', () => {
    const [m] = toSimpleMessages([{ id: 'a', role: 'assistant', parts: [], status: 'done', createdAt: 1, form } as unknown as ChatMessage]);
    expect(m!.content).toContain('[Showed a form "Book" asking for: Date, Guests?, Food, Pets]');
  });
});

const find = (r: any, test: (props: any) => boolean) => r.root.findAll((n: any) => typeof n.type === 'string' && test(n.props))[0];
const byLabel = (r: any, label: string) => find(r, (p) => p.accessibilityLabel === label && (p.onPress || p.onChangeText));
const withText = (r: any, label: string) => r.root.findAll((n: any) => n.type === 'Pressable' && n.findAll((c: any) => c.type === 'Text' && c.props.children === label).length)[0];
const press = (node: any) => act(async () => node.props.onPress());
const textOf = (r: any) => JSON.stringify(r.toJSON());

describe('FormCard', () => {
  it('is filled in with a calendar, numbers and choices', async () => {
    const onSubmit = vi.fn();
    const r = await render(<FormCard form={form} onSubmit={onSubmit} />);
    await press(withText(r, 'Send'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textOf(r)).toContain('Please fill this in');

    await press(byLabel(r, 'Date. Pick a date'));
    expect(textOf(r)).toContain('2030'); // opens at the first possible month
    const day = (key: RegExp) => find(r, (p) => p.accessibilityRole === 'button' && key.test(p.accessibilityLabel ?? ''));
    expect(day(/\b9\b.*2030/).props.disabled).toBe(true);
    expect(byLabel(r, 'Previous month').props.disabled).toBe(true);
    await press(byLabel(r, 'Next month'));
    expect(byLabel(r, 'Next month').props.disabled).toBe(true);
    await press(day(/\b12\b.*2030/));

    await act(async () => byLabel(r, 'Guests?').props.onChangeText('99'));
    await press(withText(r, 'Send'));
    expect(textOf(r)).toContain('Please check this');
    await act(async () => byLabel(r, 'Guests?').props.onChangeText('4'));
    await press(withText(r, 'Fish'));
    await press(withText(r, 'Vegan'));
    await press(withText(r, 'Yes'));
    await press(withText(r, 'Send'));
    expect(onSubmit).toHaveBeenCalledWith('Date: 2030-06-12\nGuests: 4\nFood: Vegan, Fish\nPets: Yes', { date: '2030-06-12', guests: 4, food: ['Vegan', 'Fish'], pets: true });
  });

  it.each([['1930', '19:30'], ['20', '20:00'], ['930', '09:30'], ['1:30', '01:30'], ['99', null], ['19:7', null]])('reads the time %s as %s', async (typed, time) => {
    const onSubmit = vi.fn();
    const r = await render(<FormCard form={{ fields: [{ name: 't', label: 'Time', type: 'time' }] }} onSubmit={onSubmit} />);
    await act(async () => byLabel(r, 'Time').props.onChangeText(typed));
    await act(async () => byLabel(r, 'Time').props.onBlur());
    if (time) expect(byLabel(r, 'Time').props.value).toBe(time);
    await press(withText(r, 'Send'));
    if (time) expect(onSubmit).toHaveBeenCalledWith(`Time: ${time}`, { t: time });
    else expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('forms in the chat', () => {
  it('work end to end with the demo, and close once answered', async () => {
    let chat!: UseChatResult;
    const onFormSubmit = vi.fn();
    function Harness() {
      chat = useChat({ transport: createMockTransport({ tokenDelayMs: 0, initialDelayMs: 0 }) });
      return <ChatView {...chat} onFormSubmit={onFormSubmit} />;
    }
    const r = await render(<Harness />);
    await act(async () => chat.send('Book a table for dinner'));
    await until(() => chat.status === 'idle' && textOf(r).includes('Find a table'), 'form');
    await press(byLabel(r, 'Date. Pick a date'));
    await press(byLabel(r, 'Next month'));
    await press(r.root.findAll((n: any) => n.type === 'Pressable' && n.findAll((c: any) => c.type === 'Text' && c.props.children === 15).length)[0]);
    await act(async () => byLabel(r, 'Time').props.onChangeText('2000'));
    await press(withText(r, 'Find a table'));
    await until(() => chat.status === 'idle' && chat.messages.length === 4, 'answer');
    expect(getMessageText(chat.messages[2]!)).toMatch(/^Date: \d{4}-\d\d-15\nTime: 20:00\nGuests: 2$/);
    expect(getMessageText(chat.messages[3]!)).toContain('at 20:00');
    expect(onFormSubmit).toHaveBeenCalledWith(expect.objectContaining({ guests: 2, time: '20:00' }), expect.objectContaining({ role: 'assistant' }));
    expect(textOf(r)).not.toContain('Find a table');
  });

  it('can be turned off', async () => {
    const m = { id: 'a', role: 'assistant', parts: [{ type: 'text', text: 'When?' }], status: 'done', createdAt: 1, form } as unknown as ChatMessage;
    const props = { messages: [m], send: () => {}, stop: () => {}, isStreaming: false };
    expect(textOf(await render(<ChatView {...props} />))).toContain('Guests?');
    expect(textOf(await render(<ChatView {...props} forms={false} />))).not.toContain('Guests?');
  });
});

describe('forms (server)', () => {
  const base = { provider: 'openai' as const, apiKey: 'k', model: 'm' };
  const messages = [{ role: 'user', content: 'Book a table' }];

  it.each(['openai', 'anthropic', 'gemini'] as const)('sends the form and ends the reply (%s)', async (provider) => {
    const p = fakeProvider([canned[provider].calls(['c1', 'show_form', { fields: [{ name: 'd', label: 'Date', type: 'date' }] }])]);
    const chunks = await post({ ...base, provider, forms: true, fetch: p.fetch }, { messages });
    expect(p.bodies).toHaveLength(1);
    expect(chunks).toContainEqual({ type: 'form', form: { fields: [{ name: 'd', label: 'Date', type: 'date' }] } });
    expect(chunks.some((c) => c.type === 'tool-call-start')).toBe(false);
  });

  it('lets the model try again when nothing in the form is usable', async () => {
    const p = fakeProvider([canned.openai.calls(['c1', 'show_form', { fields: [] }]), canned.openai.text('Which day?')]);
    const chunks = await post({ ...base, forms: true, fetch: p.fetch }, { messages });
    expect(chunks.some((c) => c.type === 'form')).toBe(false);
    expect(JSON.stringify(p.bodies[1].messages.at(-1))).toContain('nothing could be shown');
    expect(chunks).toContainEqual({ type: 'text-delta', text: 'Which day?' });
  });

  it('is not offered unless turned on', async () => {
    const p = fakeProvider([canned.openai.text('Hi')]);
    await post({ ...base, fetch: p.fetch }, { messages });
    expect(p.bodies[0].tools).toBeUndefined();
  });
});
