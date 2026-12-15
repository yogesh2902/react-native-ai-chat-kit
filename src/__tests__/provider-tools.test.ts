import { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineAppTool } from '../appTools';
import { createMemoryStore } from '../sessions/store';
import { useChatSessions, type UseChatSessionsResult } from '../sessions/useChatSessions';
import { createProviderTransport } from '../transports/provider';
import { getMessageText, type ChatTransport } from '../types';
import React from 'react';
import { canned, mountChat, render, toolsOf, unmountAll, until } from './helpers/chat';

/** Just enough XMLHttpRequest for the stream transport. */
let responses: string[] = [];
let bodies: any[] = [];
class FakeXHR {
  status = 200;
  readyState = 0;
  responseText = '';
  onreadystatechange?: () => void;
  onprogress?: () => void;
  onload?: () => void;
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  open() {}
  setRequestHeader() {}
  getResponseHeader() {
    return 'text/event-stream';
  }
  abort() {}
  send(body: string) {
    bodies.push(JSON.parse(body));
    const text = responses.shift() ?? '';
    setTimeout(() => {
      this.responseText = text;
      this.readyState = 3;
      this.onreadystatechange?.();
      this.onprogress?.();
      this.readyState = 4;
      this.onreadystatechange?.();
      this.onload?.();
    }, 0);
  }
}
beforeEach(() => {
  bodies = [];
  vi.stubGlobal('XMLHttpRequest', FakeXHR);
});
afterEach(async () => {
  await unmountAll();
  vi.unstubAllGlobals();
});

describe('app tools without a server', () => {
  for (const provider of ['anthropic', 'openai', 'gemini'] as const) {
    it(`runs them and sends the results straight to ${provider}`, async () => {
      responses = [canned[provider].calls(['c1', 'get_location', {}]), canned[provider].calls(['c2', 'get_location', {}]), canned[provider].text('You are in Goa.')];
      const execute = vi.fn(() => ({ city: 'Goa' }));
      const transport = createProviderTransport({ provider, apiKey: 'k', model: 'm' });
      const chat = await mountChat({ transport, tools: { get_location: defineAppTool({ description: 'Where', needsApproval: true, execute }) } });
      await act(async () => chat.current.send('Where am I?'));
      for (let i = 0; i < 2; i++) {
        await until(() => !chat.current.isStreaming && toolsOf(chat.current.messages[1]).at(-1)?.approval === 'pending', 'asked');
        const call = toolsOf(chat.current.messages[1]).at(-1)!;
        await act(async () => chat.current.respondToTool(call.id, true));
      }
      await until(() => !chat.current.isStreaming, 'answered');
      expect(getMessageText(chat.current.messages[1]!)).toBe('You are in Goa.');
      expect(chat.current.messages[1]!.error).toBeUndefined();
      expect(execute).toHaveBeenCalledTimes(2);
      expect(bodies).toHaveLength(3);
      expect(JSON.stringify(bodies[0])).toContain('Where');
      // The last request holds both steps, each once.
      expect(JSON.stringify(bodies[2]).match(/Goa/g)).toHaveLength(2);
    });
  }

  it('sends exactly the same requests as before when the app has no tools', async () => {
    responses = [canned.openai.text('Hi')];
    const chat = await mountChat({ transport: createProviderTransport({ provider: 'openai', apiKey: 'k', model: 'm' }) });
    await act(async () => chat.current.send('Hello'));
    await until(() => !chat.current.isStreaming, 'answered');
    expect(getMessageText(chat.current.messages[1]!)).toBe('Hi');
    expect(bodies[0]).not.toHaveProperty('tools');
  });
});

describe('saved conversations', () => {
  it("don't keep a tool spinning forever after the app was closed mid-reply", async () => {
    const store = createMemoryStore();
    const transport: ChatTransport = async function* () {
      yield { type: 'tool-call-start', id: 't', name: 'search' };
      await new Promise(() => {});
    };
    const ref: { current: UseChatSessionsResult | null } = { current: null };
    const Harness = () => {
      ref.current = useChatSessions({ transport, store });
      return null;
    };
    await render(React.createElement(Harness));
    await until(() => !!ref.current, 'ready');
    await act(async () => ref.current!.send('go'));
    await until(() => toolsOf(ref.current!.messages[1])[0]?.state === 'running', 'running');
    let saved: any;
    for (let i = 0; i < 200 && !toolsOf(saved?.messages[1]).length; i++) {
      await act(() => new Promise<void>((r) => setTimeout(r, 10)));
      const [meta] = await store.list();
      saved = meta ? await store.load(meta.id) : undefined;
    }
    expect(toolsOf(saved.messages[1])[0]!.state).toBe('error');
  });
});
