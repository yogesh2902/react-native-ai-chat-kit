import { useCallback, useEffect, useRef, useState } from 'react';
import { applyChunks, settleReasoning, settleToolCalls } from './applyChunk';
import { isNetworkError } from './adapters/network';
import { appToolDefinitions, executeAppTool, readyAppCalls, toolText, type AppTools } from './appTools';
import { toSpeakableText } from './markdown/plainText';
import { ChatRequestError } from './transports/errors';
import {
  createAppPresence,
  madeProgress,
  MAX_RECOVERIES,
  MIN_AWAY_MS,
  pause,
  planRecovery,
  RECOVERY_DELAYS,
  type AppPresence,
  type RecoveryOptions,
} from './recovery';
import {
  getMessageText,
  type ChatChunk,
  type ChatMessage,
  type ChatQuota,
  type ChatStatus,
  type ChatAttachment,
  type ChatTransport,
  type MessageBranch,
  type MessagePart,
  type MessageVersion,
  type ReplyReference,
  type ToolCallPart,
} from './types';

export type UseChatOptions = {
  transport: ChatTransport;
  initialMessages?: ChatMessage[];
  /** Called once the assistant finishes (including when stopped). */
  onFinish?: (message: ChatMessage) => void;
  onError?: (error: Error) => void;
  generateId?: () => string;
  /** The model to start with (for the model picker). Sent to the transport with every request. */
  model?: string;
  /**
   * Regenerating a reply keeps the earlier answers, so the user can flip between
   * them (‹ 2/3 ›). Default true. Set false to simply replace the reply.
   */
  keepReplyVersions?: boolean;
  /**
   * Editing a message keeps the original wording and the replies that followed it as a
   * branch, so the user can flip back (‹ 1/2 ›). Default true. Set false to simply replace it.
   */
  keepEditBranches?: boolean;
  /**
   * What the model is told when the user taps Continue on a reply that was cut off.
   * It's sent with the request only; it never shows in the chat.
   */
  continuePrompt?: string;
  /**
   * Tools the model can use that run on the phone, inside your app (see `defineAppTool` and
   * `createExpoDeviceTools`). With the built-in server, also turn on its `appTools` option.
   */
  tools?: AppTools;
  /** Which chat this is. Comes back in the notification for a reply (`background`). useChatSessions sets it for you. */
  chatId?: string | (() => string | undefined);
  /**
   * Phones cut connections when the user switches apps. When that happens during a reply, finish
   * it once they're back instead of showing an error. Default true.
   */
  backgroundRecovery?: boolean | RecoveryOptions;
};

/** More rounds of app tools than any sensible reply needs; stops a backend that never stops asking. */
const MAX_TOOL_ROUNDS = 16;

export const DEFAULT_CONTINUE_PROMPT =
  'Your last reply was cut off. Continue it exactly where it stopped, mid-sentence if needed. ' +
  "Don't repeat anything you already wrote and don't add an introduction.";

/**
 * Whether a reply can be continued: it has some text and was cut off by the token
 * limit, stopped by the user, or interrupted by an error (e.g. the connection dropped).
 */
export function canContinue(message: ChatMessage): boolean {
  if (message.role !== 'assistant') return false;
  if (!message.parts.some((p) => p.type === 'text' && p.text.trim())) return false;
  if (message.parts.some((p) => p.type === 'tool-call' && p.approval === 'pending')) return false;
  return message.finishReason === 'length' || message.status === 'stopped' || message.status === 'error';
}

/** The hidden request for the rest of a reply. */
const continueInstruction = (assistantId: string, prompt = DEFAULT_CONTINUE_PROMPT): ChatMessage => ({
  id: `${assistantId}:continue`,
  role: 'user',
  parts: [{ type: 'text', text: prompt }],
  createdAt: Date.now(),
  status: 'done',
});

export type SendOptions = {
  attachments?: ChatAttachment[];
  /** Quote an earlier message in this one (quote reply). Pass the message or a ReplyReference. */
  replyTo?: ChatMessage | ReplyReference;
  /** Sent through a slash command: shown as `/name input`, while `text` (the full prompt) goes to the model. */
  command?: { name: string; input: string };
  /** Offline: add the message as 'queued' without asking for a reply yet. `flushQueue()` sends it later. */
  queue?: boolean;
};

export type UseChatResult = {
  messages: ChatMessage[];
  status: ChatStatus;
  error: Error | undefined;
  isStreaming: boolean;
  send: (text: string, options?: SendOptions) => void;
  stop: () => void;
  retry: () => void;
  clear: () => void;
  /** Replace the conversation. Pass a function to decide from the very latest messages, like React's setState. */
  setMessages: (messages: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[])) => void;
  /**
   * Save a thumbs up/down on an assistant reply (`null` clears it), with an optional reason.
   * Kept with the message, so chat history keeps it too.
   */
  rateMessage: (id: string, rating: 'up' | 'down' | null, reason?: string) => void;
  /**
   * Replace a user message with new text and get a fresh reply. Everything
   * after that message is dropped (like editing in ChatGPT); its attachments are kept.
   */
  editMessage: (id: string, text: string, options?: { command?: { name: string; input: string } }) => void;
  /** Remove one message. Deleting the reply that is streaming stops it first. */
  deleteMessage: (id: string) => void;
  /** Send messages that were queued while offline, oldest first (one reply at a time). */
  flushQueue: () => void;
  /** Get a new answer to the last question. The old one is kept as a version unless `keepReplyVersions` is false. */
  regenerate: () => void;
  /** Show another version of a reply (0-based index into all its versions). */
  selectVersion: (id: string, index: number) => void;
  /** Switch an edited message to another of its wordings, with the conversation that followed it. */
  selectBranch: (id: string, index: number) => void;
  /** What is left of the user's plan, once the server has said so (`rateLimit.plans`). */
  quota: ChatQuota | undefined;
  /** The active model (see the `model` option). */
  model: string | undefined;
  /** Switch models. Applies from the next reply. */
  setModel: (model: string) => void;
  /**
   * Answer a tool approval request (Approve / Deny). Once every pending tool in the
   * reply is answered, the reply continues: the transport gets the conversation with
   * the decision on the tool part (`approval: 'approved' | 'denied'`).
   */
  respondToTool: (toolCallId: string, approved: boolean) => void;
  /** Continue the last reply where it was cut off (see `canContinue`). New text is added to the same message. */
  continueReply: () => void;
};

/** A short quote of a message for `send(text, { replyTo })`. */
export function toReplyReference(message: ChatMessage, maxLength = 280): ReplyReference {
  // Quote what the user saw, not markdown symbols; code blocks become "(code omitted)".
  const raw = getMessageText(message);
  const text = (message.role === 'assistant' ? toSpeakableText(raw) : raw).replace(/\s+/g, ' ').trim();
  const fallback = message.parts.some((p) => p.type === 'image') ? '📷 Photo' : message.parts.find((p) => p.type === 'file') ? '📄 File' : '';
  return {
    id: message.id,
    role: message.role,
    text: text ? (text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text) : fallback,
  };
}

const snapshot = (m: ChatMessage): MessageVersion => ({
  parts: m.parts,
  createdAt: m.createdAt,
  status: m.status,
  error: m.error,
  rating: m.rating,
  ratingReason: m.ratingReason,
  suggestions: m.suggestions,
  quickReplies: m.quickReplies,
  form: m.form,
  remembered: m.remembered,
  sources: m.sources,
  model: m.model,
});

/** All versions of a reply in order, the current one included. */
export function allVersions(m: ChatMessage): MessageVersion[] {
  const others = m.versions ?? [];
  const at = Math.min(Math.max(m.versionIndex ?? others.length, 0), others.length);
  return [...others.slice(0, at), snapshot(m), ...others.slice(at)];
}

/** Mark tools still waiting for approval as denied (the user moved on). */
function expirePendingApprovals(list: ChatMessage[]): ChatMessage[] {
  let changed = false;
  const next = list.map((m) => {
    if (!m.parts.some((p) => p.type === 'tool-call' && p.approval === 'pending')) return m;
    changed = true;
    return {
      ...m,
      parts: m.parts.map((p) =>
        // Approved ones still waiting for another answer never ran either.
        p.type === 'tool-call' && (p.approval === 'pending' || (p.approval === 'approved' && p.state === 'running'))
          ? { ...p, approval: 'denied' as const, state: 'denied' as const }
          : p,
      ),
    };
  });
  return changed ? next : list;
}

/** All wordings of an edited message in order, the current one (with `following`) included. */
export function allBranches(m: ChatMessage, following: ChatMessage[]): MessageBranch[] {
  const others = m.branches ?? [];
  const at = Math.min(Math.max(m.branchIndex ?? others.length, 0), others.length);
  const current: MessageBranch = {
    parts: m.parts,
    createdAt: m.createdAt,
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    ...(m.command ? { command: m.command } : {}),
    following,
  };
  return [...others.slice(0, at), current, ...others.slice(at)];
}

const keepsAsVersion = (m: ChatMessage) =>
  (m.status === 'done' || m.status === 'stopped') && m.parts.some((p) => (p.type === 'text' && p.text.trim()) || p.type === 'tool-call');

const defaultId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const scheduleFrame: (cb: () => void) => unknown =
  typeof requestAnimationFrame === 'function'
    ? (cb) => requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 16);

export function useChat(options: UseChatOptions): UseChatResult {
  const [messages, setMessagesState] = useState<ChatMessage[]>(options.initialMessages ?? []);
  const [status, setStatus] = useState<ChatStatus>('idle');
  const [error, setError] = useState<Error | undefined>();
  const [model, setModelState] = useState<string | undefined>(options.model);
  const modelRef = useRef(model);
  const [quota, setQuota] = useState<ChatQuota | undefined>();

  // The ref is the source of truth so async stream code never sees stale state.
  const messagesRef = useRef(messages);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const controllerRef = useRef<AbortController | null>(null);
  const pendingRef = useRef<ChatChunk[]>([]);
  // Which assistant message pending chunks belong to. A frame scheduled by a
  // previous reply may fire late, so flush must never use a captured id.
  const pendingTargetRef = useRef<string | null>(null);
  const frameScheduledRef = useRef(false);
  const mountedRef = useRef(true);

  const newAssistant = (id: string): ChatMessage => ({
    id,
    role: 'assistant',
    parts: [],
    createdAt: Date.now(),
    status: 'streaming',
    ...(modelRef.current ? { model: modelRef.current } : {}),
  });

  const commit = useCallback((next: ChatMessage[]) => {
    messagesRef.current = next;
    if (mountedRef.current) setMessagesState(next);
  }, []);

  const updateMessage = useCallback(
    (id: string, fn: (m: ChatMessage) => ChatMessage) => {
      const list = messagesRef.current;
      const index = list.findIndex((m) => m.id === id);
      const current = list[index];
      if (!current) return;
      const updated = fn(current);
      if (updated === current) return;
      const next = list.slice();
      next[index] = updated;
      commit(next);
    },
    [commit],
  );

  const flush = useCallback(() => {
    frameScheduledRef.current = false;
    const chunks = pendingRef.current;
    const target = pendingTargetRef.current;
    if (chunks.length === 0 || !target) return;
    pendingRef.current = [];
    updateMessage(target, (m) => applyChunks(m, chunks));
  }, [updateMessage]);

  const presenceRef = useRef<AppPresence | null>(null);
  const presence = (presenceRef.current ??= createAppPresence());

  /** Replies on the server this hook has followed, so each is picked up by itself only once. */
  const followedRef = useRef(new Set<string>());

  /** Stream one request into the message. Resolves with what went wrong, if anything. */
  const streamOnce = useCallback(
    async (request: ChatMessage[], outer: AbortSignal, resume?: ChatMessage['reply']): Promise<{ failure?: Error; lost?: boolean }> => {
      const { transport, tools, chatId, backgroundRecovery = true } = optionsRef.current;
      const inner = new AbortController();
      const forward = () => inner.abort();
      if (outer.aborted) inner.abort();
      else outer.addEventListener('abort', forward, { once: true });

      const tripsBefore = presence.trips();
      const startedAway = presence.isAway();
      let chunks = 0;
      let stalled = false;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const stopWatching = !backgroundRecovery
        ? undefined
        : presence.onReturn((awayMs) => {
            if (awayMs < MIN_AWAY_MS) return;
            const seen = chunks;
            if (stallTimer) clearTimeout(stallTimer);
            stallTimer = setTimeout(
              () => {
                // Still silent: the connection died without an error. (A server tool may just be slow, so leave those alone.)
                const target = messagesRef.current.find((m) => m.id === pendingTargetRef.current);
                const working = target?.parts.some((p) => p.type === 'tool-call' && p.state === 'running' && !p.runsInApp);
                if (chunks !== seen || working || presence.isAway()) return;
                stalled = true;
                inner.abort();
              },
              (typeof backgroundRecovery === 'object' ? backgroundRecovery.stallAfterMs : undefined) ?? 8000,
            );
          });

      let failure: Error | undefined;
      let replyId: string | undefined;
      try {
        const definitions = appToolDefinitions(tools);
        const stream = transport({
          messages: request,
          signal: inner.signal,
          ...(modelRef.current ? { model: modelRef.current } : {}),
          ...(definitions ? { tools: definitions } : {}),
          ...(resume ? { resume } : {}),
          ...(transport.background && chatId ? { chatId: typeof chatId === 'function' ? chatId() : chatId } : {}),
        });
        // Stop waiting as soon as it's aborted, even if the transport doesn't watch the signal.
        const aborted = new Promise<undefined>((resolve) => inner.signal.addEventListener('abort', () => resolve(undefined), { once: true }));
        const iterator = stream[Symbol.asyncIterator]();
        while (!inner.signal.aborted) {
          const step = await Promise.race([iterator.next(), aborted]);
          if (!step) void Promise.resolve(iterator.return?.(undefined)).catch(() => {});
          if (!step || step.done || inner.signal.aborted) break;
          const chunk = step.value;
          if (chunk.type === 'reply') {
            replyId = chunk.id;
            followedRef.current.add(chunk.id);
          } else chunks++;
          if (chunk.type === 'quota') {
            if (mountedRef.current) setQuota(chunk.quota);
            continue;
          }
          if (chunk.type === 'error') {
            failure = new Error(chunk.message);
            void Promise.resolve(iterator.return?.(undefined)).catch(() => {});
            break;
          }
          pendingRef.current.push(chunk);
          // Batch token updates to one render per frame instead of one per token.
          if (!frameScheduledRef.current) {
            frameScheduledRef.current = true;
            scheduleFrame(flush);
          }
        }
      } catch (e) {
        if (!inner.signal.aborted) failure = e instanceof Error ? e : new Error(String(e));
      } finally {
        outer.removeEventListener('abort', forward);
        stopWatching?.();
        if (stallTimer) clearTimeout(stallTimer);
      }
      if (outer.aborted) return { failure };
      // The user has the reply in front of them: no notification needed.
      if (replyId && !failure && !stalled && !presence.isAway()) transport.background?.seen(replyId);
      if (stalled) return { failure: new Error('Network request failed'), lost: true };
      const wentAway = startedAway || presence.trips() !== tripsBefore;
      return { failure, lost: !!failure && wentAway && isNetworkError(failure.message) };
    },
    [flush, presence],
  );

  /** Run the app's own tools the reply is waiting for. 'waiting': the user has to approve something first. */
  const runAppTools = useCallback(
    async (assistantId: string, signal: AbortSignal): Promise<'none' | 'ran' | 'waiting'> => {
      const current = () => messagesRef.current.find((m) => m.id === assistantId);
      const patch = (id: string, fields: Partial<ToolCallPart>) =>
        updateMessage(assistantId, (m) => ({
          ...m,
          parts: m.parts.map((p) => (p.type === 'tool-call' && p.id === id ? { ...p, ...fields } : p)),
        }));
      let ran = false;
      const calls = readyAppCalls(current() ?? ({ parts: [] } as unknown as ChatMessage));
      const allowed: ToolCallPart[] = [];
      // Ask about every call that needs it first, so all the cards show at once.
      for (const call of calls) {
        const tool = optionsRef.current.tools?.[call.name];
        const label = call.label ?? toolText(tool?.label, call.args);
        if (label && !call.label) patch(call.id, { label });
        let ask = false;
        if (tool && call.approval !== 'approved') {
          try {
            ask = typeof tool.needsApproval === 'function' ? await tool.needsApproval(call.args ?? {}) : !!tool.needsApproval;
          } catch {
            ask = true; // when in doubt, ask
          }
        }
        if (signal.aborted) return 'none';
        if (ask) patch(call.id, { state: 'awaiting-approval', approval: 'pending', approvalMessage: toolText(tool?.approvalMessage, call.args) });
        else allowed.push(call);
      }
      // One at a time: two permission prompts can't be on screen together.
      for (const call of allowed) {
        const outcome = await executeAppTool(optionsRef.current.tools?.[call.name], call, signal);
        if (signal.aborted) return 'none';
        patch(call.id, 'error' in outcome ? { state: 'error', error: outcome.error } : { state: 'done', result: outcome.result });
        ran = true;
      }
      if (current()?.parts.some((p) => p.type === 'tool-call' && p.approval === 'pending')) return 'waiting';
      return ran ? 'ran' : 'none';
    },
    [updateMessage],
  );

  const run = useCallback(
    async (history: ChatMessage[], assistantId: string, pickUp?: ChatMessage['reply']) => {
      const controller = new AbortController();
      const { signal } = controller;
      controllerRef.current = controller;
      setStatus('streaming');
      setError(undefined);
      pendingRef.current = [];
      pendingTargetRef.current = assistantId;
      const current = () => messagesRef.current.find((m) => m.id === assistantId);
      const flushNow = () => {
        if (pendingTargetRef.current === assistantId) flush();
      };

      // The conversation before this reply's latest state (which goes last when the reply is resumed).
      const base = history[history.length - 1]?.id === assistantId ? history.slice(0, -1) : history;
      let request = history;
      let failure: Error | undefined;
      let retries = 0; // recovery attempts since anything new arrived
      let resume = pickUp;
      let expired = false;
      const forget = () =>
        updateMessage(assistantId, (m) => {
          const { reply: _reply, ...rest } = m;
          return m.reply ? rest : m;
        });

      for (let round = 0; ; ) {
        // Tools the user just approved run before the first request; others when the model asks for them.
        const tools = await runAppTools(assistantId, signal);
        const message = current();
        if (signal.aborted || !message || tools === 'waiting') break;
        if (tools === 'none' && round > 0) break; // the reply is complete
        if (round >= MAX_TOOL_ROUNDS) {
          failure = new Error('The assistant kept asking for tools without answering.');
          break;
        }
        if (tools === 'ran') request = [...base, message];
        round++;

        // One request, sent again if the phone drops it while the app is in the background.
        while (true) {
          const before = current();
          if (!before) break;
          const result = await streamOnce(request, signal, resume);
          flushNow();
          failure = result.failure;
          const now = current();
          if (!failure || signal.aborted || !now) break;
          if (madeProgress(before, now)) retries = 0;
          // The server has this reply and may still be writing it: go on where the connection broke.
          if (now.reply && isNetworkError(failure.message) && retries < MAX_RECOVERIES) {
            await presence.whenBack(signal);
            await pause(RECOVERY_DELAYS[retries] ?? 0, signal);
            retries++;
            if (signal.aborted) break;
            resume = current()?.reply;
            if (resume) continue;
          }
          const refusedResume = !!resume && failure instanceof ChatRequestError && [400, 404, 410].includes(failure.status);
          if (refusedResume) {
            // It isn't there (any more). What we have is all there is; a dropped one is recovered the ordinary way.
            forget();
            resume = undefined;
            if (pickUp) {
              failure = undefined;
              expired = true;
              break;
            }
            result.lost = true;
          }
          const recover = optionsRef.current.backgroundRecovery !== false;
          const lost = result.lost || (retries > 0 && isNetworkError(failure.message));
          if (!recover || !lost || retries >= MAX_RECOVERIES) break;
          const plan = planRecovery(before, now);
          if (plan.kind === 'give-up') break;
          if (plan.kind === 'complete') {
            failure = undefined;
            break;
          }
          await presence.whenBack(signal);
          await pause(RECOVERY_DELAYS[retries] ?? 0, signal);
          retries++;
          if (signal.aborted) break;
          updateMessage(assistantId, () => plan.message);
          if (plan.kind === 'continue') {
            const earlier = history.filter((m) => m.id !== assistantId && m.id !== `${assistantId}:continue`);
            request = [...earlier, plan.message, continueInstruction(assistantId, optionsRef.current.continuePrompt)];
          }
        }
        if (failure || signal.aborted || expired) break;
        resume = undefined;
      }

      flushNow();
      const stopped = signal.aborted;
      if (stopped) failure = undefined;
      const refused = failure instanceof ChatRequestError ? failure : undefined;
      if (refused?.quota && mountedRef.current) setQuota(refused.quota);
      // Only worth picking up later if the connection was the problem, not the reply itself.
      if (failure && !isNetworkError(failure.message) && !(refused && resume)) forget();
      updateMessage(assistantId, (m) => {
        const settled = settleReasoning(settleToolCalls(m, failure ? 'error' : 'done'));
        return failure
          ? { ...settled, status: 'error', error: failure.message, ...(refused?.limit ? { limit: refused.limit } : {}) }
          : { ...settled, status: stopped || expired ? 'stopped' : 'done' };
      });

      if (controllerRef.current === controller) controllerRef.current = null;
      if (!mountedRef.current) return;
      setStatus(failure ? 'error' : 'idle');
      setError(failure);
      if (failure) optionsRef.current.onError?.(failure);
      const finished = current();
      if (finished && !failure) optionsRef.current.onFinish?.(finished);
    },
    [flush, updateMessage, streamOnce, runAppTools, presence],
  );

  const send = useCallback(
    (text: string, sendOptions?: SendOptions) => {
      const trimmed = text.trim();
      const attachments = sendOptions?.attachments ?? [];
      if (!trimmed && attachments.length === 0) return;
      if (controllerRef.current && !sendOptions?.queue) return; // one response at a time

      const makeId = optionsRef.current.generateId ?? defaultId;
      const parts: MessagePart[] = attachments.map((a): MessagePart =>
        a.kind === 'image'
          ? { type: 'image', uri: a.uri, width: a.width, height: a.height, mimeType: a.mimeType, base64: a.base64, name: a.name }
          : { type: 'file', name: a.name, mimeType: a.mimeType, size: a.size, uri: a.uri, base64: a.base64, text: a.text },
      );
      if (trimmed) parts.push({ type: 'text', text: trimmed });

      const quoted = sendOptions?.replyTo;
      const replyTo = quoted ? ('parts' in quoted ? toReplyReference(quoted) : quoted) : undefined;
      const userMessage: ChatMessage = {
        id: makeId(),
        role: 'user',
        parts,
        createdAt: Date.now(),
        status: sendOptions?.queue ? 'queued' : 'done',
        ...(replyTo ? { replyTo } : {}),
        ...(sendOptions?.command ? { command: sendOptions.command } : {}),
      };
      if (sendOptions?.queue) {
        // Offline: keep it in the chat, waiting; flushQueue() asks for the reply later.
        commit([...messagesRef.current, userMessage]);
        return;
      }
      const assistant = newAssistant(makeId());
      // A new question replaces any approval still waiting for an answer.
      const history = [...expirePendingApprovals(messagesRef.current), userMessage];
      commit([...history, assistant]);
      void run(history, assistant.id);
    },
    [commit, run],
  );

  /** End the running reply, also on the server. (Just leaving the screen doesn't.) */
  const stop = useCallback(() => {
    if (!controllerRef.current) return;
    flush();
    const id = pendingTargetRef.current;
    const running = messagesRef.current.find((m) => m.id === id)?.reply;
    if (id && running) {
      optionsRef.current.transport.background?.stop(running.id);
      updateMessage(id, ({ reply: _reply, ...rest }) => rest);
    }
    controllerRef.current.abort();
  }, [flush, updateMessage]);

  // A chat was opened whose last reply the server went on with: pick it up.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last?.reply || last.role !== 'assistant' || controllerRef.current || followedRef.current.has(last.reply.id)) return;
    if (!optionsRef.current.transport.background) return;
    followedRef.current.add(last.reply.id);
    const { error: _error, ...rest } = last;
    const resumed: ChatMessage = { ...rest, status: 'streaming' };
    const history = [...messages.slice(0, -1), resumed];
    commit(history);
    void run(history, resumed.id, last.reply);
  }, [messages, commit, run]);

  // Retry and Regenerate: answer the last question again. A finished reply is
  // kept as a version (‹ 1/2 ›); a failed one is simply replaced.
  const retry = useCallback(() => {
    if (controllerRef.current) return;
    const list = messagesRef.current;
    let lastUser = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i]?.role === 'user') {
        lastUser = i;
        break;
      }
    }
    if (lastUser === -1) return;
    const makeId = optionsRef.current.generateId ?? defaultId;
    const history = list.slice(0, lastUser + 1);
    const previous = list.slice(lastUser + 1).find((m) => m.role === 'assistant');
    let assistant = newAssistant(makeId());
    if (previous && optionsRef.current.keepReplyVersions !== false) {
      const kept = (keepsAsVersion(previous) ? allVersions(previous) : previous.versions ?? []).filter(
        (v) => v.status !== 'streaming',
      );
      if (kept.length) assistant = { ...assistant, id: previous.id, versions: kept, versionIndex: kept.length };
    }
    commit([...history, assistant]);
    void run(history, assistant.id);
  }, [commit, run]);

  const selectVersion = useCallback(
    (id: string, index: number) => {
      if (controllerRef.current) return;
      updateMessage(id, (m) => {
        if (!m.versions?.length) return m;
        const all = allVersions(m);
        const current = m.versionIndex ?? m.versions.length;
        const target = all[index];
        if (!target || index === current) return m;
        const { rating: _r, ratingReason: _rr, suggestions: _s, quickReplies: _q, form: _f, remembered: _rem, sources: _src, error: _e, limit: _l, model: _m, ...base } = m;
        return {
          ...base,
          ...target,
          versions: all.filter((_, i) => i !== index),
          versionIndex: index,
        };
      });
    },
    [updateMessage],
  );

  const flushQueue = useCallback(() => {
    if (controllerRef.current) return;
    const list = messagesRef.current;
    const index = list.findIndex((m) => m.role === 'user' && m.status === 'queued');
    if (index === -1) return;
    const makeId = optionsRef.current.generateId ?? defaultId;
    const sent: ChatMessage = { ...list[index]!, status: 'done' };
    const history = [...list.slice(0, index), sent];
    const assistant = newAssistant(makeId());
    // Later queued messages stay after this reply and are sent next.
    commit([...history, assistant, ...list.slice(index + 1)]);
    void run(history, assistant.id);
  }, [commit, run]);

  const selectBranch = useCallback(
    (id: string, index: number) => {
      if (controllerRef.current) return;
      const list = messagesRef.current;
      const at = list.findIndex((m) => m.id === id);
      const message = list[at];
      if (!message?.branches?.length) return;
      const all = allBranches(message, list.slice(at + 1));
      const current = message.branchIndex ?? message.branches.length;
      const target = all[index];
      if (!target || index === current) return;
      const { replyTo: _r, command: _c, ...base } = message;
      const switched: ChatMessage = {
        ...base,
        parts: target.parts,
        createdAt: target.createdAt,
        ...(target.replyTo ? { replyTo: target.replyTo } : {}),
        ...(target.command ? { command: target.command } : {}),
        branches: all.filter((_, i) => i !== index),
        branchIndex: index,
      };
      commit([...list.slice(0, at), switched, ...target.following]);
    },
    [commit],
  );

  const respondToTool = useCallback(
    (toolCallId: string, approved: boolean) => {
      if (controllerRef.current) return;
      const list = messagesRef.current;
      const index = list.findIndex((m) => m.parts.some((p) => p.type === 'tool-call' && p.id === toolCallId && p.approval === 'pending'));
      const target = list[index];
      if (!target) return;
      const decided: ChatMessage = {
        ...target,
        parts: target.parts.map((p) =>
          p.type === 'tool-call' && p.id === toolCallId
            ? { ...p, approval: approved ? ('approved' as const) : ('denied' as const), state: approved ? ('running' as const) : ('denied' as const) }
            : p,
        ),
      };
      const stillPending = decided.parts.some((p) => p.type === 'tool-call' && p.approval === 'pending');
      // Continue the same reply once nothing else is waiting, if it's still the latest message.
      if (stillPending || index !== list.length - 1) {
        const next = list.slice();
        next[index] = decided;
        commit(next);
        return;
      }
      const resumed: ChatMessage = { ...decided, status: 'streaming' };
      const history = [...list.slice(0, index), resumed];
      commit(history);
      void run(history, resumed.id);
    },
    [commit, run],
  );

  const continueReply = useCallback(() => {
    if (controllerRef.current) return;
    const list = messagesRef.current;
    const last = list[list.length - 1];
    if (!last || !canContinue(last)) return;
    const { error: _error, finishReason: _finish, limit: _limit, ...rest } = last;
    const resumed: ChatMessage = { ...rest, status: 'streaming' };
    commit([...list.slice(0, -1), resumed]);
    // The instruction rides along with this request only; the chat itself doesn't show it.
    const instruction = continueInstruction(resumed.id, optionsRef.current.continuePrompt);
    void run([...list.slice(0, -1), resumed, instruction], resumed.id);
  }, [commit, run]);

  const setModel = useCallback((next: string) => {
    modelRef.current = next;
    setModelState(next);
  }, []);

  const rateMessage = useCallback(
    (id: string, rating: 'up' | 'down' | null, reason?: string) => {
      updateMessage(id, (m) => {
        if (m.role !== 'assistant') return m;
        const { rating: _old, ratingReason: _oldReason, ...rest } = m;
        if (rating === null) return m.rating === undefined ? m : rest;
        if (m.rating === rating && m.ratingReason === reason) return m;
        return { ...rest, rating, ...(reason ? { ratingReason: reason } : {}) };
      });
    },
    [updateMessage],
  );

  const editMessage = useCallback(
    (id: string, text: string, editOptions?: { command?: { name: string; input: string } }) => {
      const trimmed = text.trim();
      if (controllerRef.current) return; // wait for the current reply to finish or be stopped
      const list = messagesRef.current;
      const index = list.findIndex((m) => m.id === id);
      const original = list[index];
      if (!original || original.role !== 'user') return;
      const keptParts = original.parts.filter((p) => p.type !== 'text');
      if (!trimmed && keptParts.length === 0) return;

      const makeId = optionsRef.current.generateId ?? defaultId;
      const parts: MessagePart[] = trimmed ? [...keptParts, { type: 'text', text: trimmed }] : keptParts;
      const branches = optionsRef.current.keepEditBranches === false ? undefined : allBranches(original, list.slice(index + 1));
      const { command: _oldCommand, ...rest } = original;
      const base = editOptions?.command ? { ...rest, command: editOptions.command } : rest;
      const edited: ChatMessage = branches
        ? // Same message, new wording; the old one and its replies stay as a branch.
          { ...base, parts, createdAt: Date.now(), status: 'done', branches, branchIndex: branches.length }
        : { ...base, id: makeId(), parts, createdAt: Date.now(), status: 'done' };
      const history = [...list.slice(0, index), edited];
      const assistant = newAssistant(makeId());
      commit([...history, assistant]);
      void run(history, assistant.id);
    },
    [commit, run],
  );

  const deleteMessage = useCallback(
    (id: string) => {
      const list = messagesRef.current;
      const target = list.find((m) => m.id === id);
      if (!target) return;
      if (target.status === 'streaming') stop();
      commit(messagesRef.current.filter((m) => m.id !== id));
    },
    [commit, stop],
  );

  const clear = useCallback(() => {
    stop();
    commit([]);
    setError(undefined);
    setStatus('idle');
  }, [commit, stop]);

  const setMessages = useCallback(
    (next: ChatMessage[] | ((current: ChatMessage[]) => ChatMessage[])) => {
      const list = typeof next === 'function' ? next(messagesRef.current) : next;
      if (list !== messagesRef.current) commit(list);
    },
    [commit],
  );

  useEffect(() => {
    mountedRef.current = true;
    const stopPresence = presence.start();
    return () => {
      stopPresence();
      mountedRef.current = false;
      controllerRef.current?.abort();
    };
  }, [presence]);

  return {
    messages,
    status,
    error,
    isStreaming: status === 'streaming',
    send,
    stop,
    retry,
    clear,
    rateMessage,
    editMessage,
    deleteMessage,
    setMessages,
    regenerate: retry,
    selectVersion,
    selectBranch,
    flushQueue,
    quota,
    model,
    setModel,
    respondToTool,
    continueReply,
  };
}
