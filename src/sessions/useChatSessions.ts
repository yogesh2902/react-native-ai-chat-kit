import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useChat, type UseChatOptions, type UseChatResult } from '../useChat';
import { settleReasoning, settleToolCalls } from '../applyChunk';
import { createAppPresence } from '../recovery';
import { getMessageText, type ChatMessage } from '../types';
import { exportChat, messagesContain, type ExportOptions } from './export';
import { derivePreview, deriveTitle, toMeta, type ChatSession, type ChatSessionMeta, type ChatStore } from './store';

export type UseChatSessionsOptions = UseChatOptions & {
  store: ChatStore;
  /** Open the most recent conversation on mount instead of starting a new one. */
  restoreLastSession?: boolean;
  /** How often to save while a reply is streaming, in ms. Default 1500. */
  streamingSaveIntervalMs?: number;
  generateSessionId?: () => string;
  /**
   * Save image/PDF data with each chat so reopened chats can still discuss them.
   * Default true. Set false to keep storage small (old attachments then show
   * as "no longer available" to the model).
   */
  persistAttachmentData?: boolean;
  /** Automatically delete chats not updated in this many days (checked on mount). */
  maxAgeDays?: number;
  /**
   * Name each new chat after its first reply, e.g. `createTitleGenerator({ url })` or your own function.
   * Until then (or if it fails) the title is the start of the first message. Never replaces a name the user gave.
   */
  generateTitle?: (messages: ChatMessage[]) => Promise<string | null | undefined>;
};

export type UseChatSessionsResult = UseChatResult & {
  /** All saved conversations, newest first. */
  sessions: ChatSessionMeta[];
  /** `null` while on a brand-new chat that has no messages yet. */
  activeSessionId: string | null;
  isLoadingSessions: boolean;
  /** Start a fresh conversation. The current one is saved first. */
  newSession: () => void;
  /** Reopen a saved conversation. New replies continue with its full context. */
  openSession: (id: string) => Promise<void>;
  deleteSession: (id: string) => Promise<void>;
  renameSession: (id: string, title: string) => Promise<void>;
  /** Pin a chat to the top of the history (or unpin it). */
  pinSession: (id: string, pinned: boolean) => Promise<void>;
  /** A saved chat as Markdown (or plain text), ready for Share.share({ message }). */
  exportSession: (id: string, options?: ExportOptions) => Promise<string>;
  /** Chats whose title, preview or any message contains `query`, newest first. */
  searchSessions: (query: string) => Promise<ChatSessionMeta[]>;
  /** Delete every saved chat and start a new one. */
  clearSessions: () => Promise<void>;
  /** Delete chats not updated in `days` days. Returns how many were deleted. */
  deleteSessionsOlderThan: (days: number) => Promise<number>;
  refreshSessions: () => Promise<void>;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const defaultSessionId = () => `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** A message still marked as streaming when saved was interrupted; store it as stopped. */
function normalize(messages: ChatMessage[], keepAttachmentData: boolean): ChatMessage[] {
  return messages.map((m) => {
    let next = m.status === 'streaming' ? { ...settleReasoning(settleToolCalls(m, 'error')), status: 'stopped' as const } : m;
    if (!keepAttachmentData && next.parts.some((p) => (p.type === 'image' || p.type === 'file') && p.base64)) {
      next = { ...next, parts: next.parts.map((p) => ((p.type === 'image' || p.type === 'file') && p.base64 ? { ...p, base64: undefined } : p)) };
    }
    return next;
  });
}

/**
 * `useChat` plus conversation history: every chat is saved to `store`
 * automatically, and any past chat can be reopened and continued.
 */
export function useChatSessions(options: UseChatSessionsOptions): UseChatSessionsResult {
  const { store, restoreLastSession = false, streamingSaveIntervalMs = 1500 } = options;
  /** A new chat gets its id with the first question, so a notification about the reply can name it. */
  const chatId = () => {
    if (!activeRef.current) {
      const id = (optionsRef.current.generateSessionId ?? defaultSessionId)();
      activeRef.current = { id, createdAt: Date.now() };
      setActiveSessionId(id);
    }
    return activeRef.current.id;
  };
  const chat = useChat({ ...options, chatId });

  const [sessions, setSessions] = useState<ChatSessionMeta[]>([]);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const chatRef = useRef(chat);
  chatRef.current = chat;
  const storeRef = useRef(store);
  storeRef.current = store;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const activeRef = useRef<{ id: string; createdAt: number; title?: string; pinned?: boolean; titleAsked?: boolean } | null>(null);
  const lastSavedRef = useRef<ChatMessage[]>(chat.messages);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedModelRef = useRef(chat.model);
  /** The open chat changed on another device, and the screen doesn't show it yet. */
  const staleRef = useRef(false);

  const upsertMeta = useCallback((meta: ChatSessionMeta) => {
    setSessions((prev) => [meta, ...prev.filter((s) => s.id !== meta.id)].sort((a, b) => b.updatedAt - a.updatedAt));
  }, []);

  /** Save the current conversation now (no-op if nothing changed). */
  const flushSave = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const messages = chatRef.current.messages;
    if (messages.length === 0 || messages === lastSavedRef.current) return;
    lastSavedRef.current = messages;

    if (!activeRef.current) {
      const id = (optionsRef.current.generateSessionId ?? defaultSessionId)();
      activeRef.current = { id, createdAt: messages[0]?.createdAt ?? Date.now() };
      setActiveSessionId(id);
    }
    const active = activeRef.current;
    const normalized = normalize(messages, optionsRef.current.persistAttachmentData ?? true);
    const session: ChatSession = {
      id: active.id,
      title: active.title ?? deriveTitle(normalized),
      createdAt: active.createdAt,
      updatedAt: Date.now(),
      preview: derivePreview(normalized),
      messageCount: normalized.filter((m) => m.role !== 'system').length,
      ...(chatRef.current.model ? { model: chatRef.current.model } : {}),
      ...(active.pinned ? { pinned: true } : {}),
      messages: normalized,
    };
    upsertMeta(toMeta(session));
    try {
      await storeRef.current.save(session);
    } catch (e) {
      optionsRef.current.onError?.(e instanceof Error ? e : new Error(String(e)));
    }
  }, [upsertMeta]);

  // Auto-save: immediately when idle, throttled while tokens stream in.
  useEffect(() => {
    if (chat.messages.length === 0 || chat.messages === lastSavedRef.current) return;
    if (!chat.isStreaming) {
      void flushSave();
    } else if (!timerRef.current) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flushSave();
      }, streamingSaveIntervalMs);
    }
  }, [chat.messages, chat.isStreaming, flushSave, streamingSaveIntervalMs]);

  /** Ask for a title once, after a new chat's first reply. */
  const nameChat = useCallback(async () => {
    const { generateTitle, onError } = optionsRef.current;
    const active = activeRef.current;
    const messages = chatRef.current.messages;
    const last = messages[messages.length - 1];
    if (!generateTitle || !active || active.title !== undefined || active.titleAsked) return;
    if (last?.role !== 'assistant' || last.status === 'error' || !getMessageText(last).trim()) return;
    active.titleAsked = true;
    const { id } = active;
    const placeholder = deriveTitle(messages);
    try {
      const title = (await generateTitle(messages))?.trim();
      if (!title) return;
      // Meanwhile the user may have renamed, left, reopened or deleted this chat.
      const current = activeRef.current;
      if (current?.id === id) {
        if (current.title !== undefined && current.title !== placeholder) return;
        current.title = title;
        lastSavedRef.current = [];
        await flushSave();
        return;
      }
      const session = await storeRef.current.load(id);
      if (!session || session.title !== placeholder) return;
      const updated = { ...session, title };
      upsertMeta(toMeta(updated));
      await storeRef.current.save(updated);
    } catch (e) {
      onError?.(e instanceof Error ? e : new Error(String(e)));
    }
  }, [flushSave, upsertMeta]);

  useEffect(() => {
    if (!chat.isStreaming) void nameChat();
  }, [chat.messages, chat.isStreaming, nameChat]);

  // Picking another model in an open chat saves that choice with it.
  useEffect(() => {
    if (savedModelRef.current === chat.model) return;
    savedModelRef.current = chat.model;
    if (!activeRef.current || chat.isStreaming || chatRef.current.messages.length === 0) return;
    lastSavedRef.current = [];
    void flushSave();
  }, [chat.model, chat.isStreaming, flushSave]);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await storeRef.current.list());
    } finally {
      setIsLoadingSessions(false);
    }
  }, []);

  const switchTo = useCallback((session: ChatSession | null) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    staleRef.current = false;
    if (session) storeRef.current.opened?.(session);
    activeRef.current = session ? { id: session.id, createdAt: session.createdAt, title: session.title, pinned: session.pinned } : null;
    setActiveSessionId(session?.id ?? null);
    const messages = session?.messages ?? [];
    lastSavedRef.current = messages;
    chatRef.current.setMessages(messages);
    // A reopened chat continues with the model it used; a new chat keeps the current pick.
    if (session?.model && session.model !== chatRef.current.model) {
      savedModelRef.current = session.model; // restoring, not a change to save
      chatRef.current.setModel(session.model);
    }
  }, []);

  const newSession = useCallback(() => {
    chatRef.current.stop();
    void flushSave();
    switchTo(null);
  }, [flushSave, switchTo]);

  const openSession = useCallback(
    async (id: string) => {
      if (activeRef.current?.id === id) return;
      chatRef.current.stop();
      await flushSave();
      const session = await storeRef.current.load(id);
      if (!session) {
        setSessions((prev) => prev.filter((s) => s.id !== id));
        return;
      }
      switchTo(session);
    },
    [flushSave, switchTo],
  );

  const deleteSession = useCallback(
    async (id: string) => {
      if (activeRef.current?.id === id) {
        chatRef.current.stop();
        switchTo(null);
      }
      setSessions((prev) => prev.filter((s) => s.id !== id));
      await storeRef.current.remove(id);
    },
    [switchTo],
  );

  const renameSession = useCallback(
    async (id: string, title: string) => {
      const clean = title.trim();
      if (!clean) return;
      if (activeRef.current?.id === id) activeRef.current.title = clean;
      const session = await storeRef.current.load(id);
      if (!session) return;
      const updated = { ...session, title: clean };
      upsertMeta(toMeta(updated));
      await storeRef.current.save(updated);
    },
    [upsertMeta],
  );

  const pinSession = useCallback(
    async (id: string, pinned: boolean) => {
      if (activeRef.current?.id === id) activeRef.current.pinned = pinned;
      setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, pinned } : s)));
      const session = await storeRef.current.load(id);
      if (!session) return;
      const { pinned: _old, ...rest } = session;
      await storeRef.current.save(pinned ? { ...rest, pinned: true } : rest);
    },
    [],
  );

  const exportSession = useCallback(async (id: string, exportOptions?: ExportOptions) => {
    const live = activeRef.current?.id === id ? chatRef.current.messages : undefined;
    const session = live ? null : await storeRef.current.load(id);
    const messages = live ?? session?.messages ?? [];
    const title = activeRef.current?.id === id ? activeRef.current.title ?? deriveTitle(messages) : session?.title;
    return exportChat(messages, { title, ...exportOptions });
  }, []);

  const searchSessions = useCallback(async (query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return storeRef.current.list();
    const out: ChatSessionMeta[] = [];
    for (const meta of await storeRef.current.list()) {
      if (meta.title.toLowerCase().includes(q) || meta.preview.toLowerCase().includes(q)) {
        out.push(meta);
        continue;
      }
      const session = await storeRef.current.load(meta.id);
      if (session && messagesContain(session.messages, q)) out.push(meta);
    }
    return out;
  }, []);

  const deleteSessionsOlderThan = useCallback(
    async (days: number) => {
      const cutoff = Date.now() - days * DAY_MS;
      const old = (await storeRef.current.list()).filter((s) => s.updatedAt < cutoff);
      if (old.length === 0) return 0;
      const ids = new Set(old.map((s) => s.id));
      if (activeRef.current && ids.has(activeRef.current.id)) {
        chatRef.current.stop();
        switchTo(null);
      }
      setSessions((prev) => prev.filter((s) => !ids.has(s.id)));
      for (const id of ids) await storeRef.current.remove(id);
      return ids.size;
    },
    [switchTo],
  );

  const clearSessions = useCallback(async () => {
    chatRef.current.stop();
    switchTo(null);
    setSessions([]);
    const store = storeRef.current;
    if (store.clear) await store.clear();
    else for (const s of await store.list()) await store.remove(s.id);
  }, [switchTo]);

  // Load the history list on mount (and optionally reopen the latest chat).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const maxAgeDays = optionsRef.current.maxAgeDays;
        if (maxAgeDays !== undefined && maxAgeDays > 0) {
          const cutoff = Date.now() - maxAgeDays * DAY_MS;
          for (const s of await storeRef.current.list()) if (s.updatedAt < cutoff) await storeRef.current.remove(s.id);
        }
        const list = await storeRef.current.list();
        if (cancelled) return;
        setSessions(list);
        const latest = list[0];
        if (restoreLastSession && latest && !activeRef.current && chatRef.current.messages.length === 0) {
          const session = await storeRef.current.load(latest.id);
          if (!cancelled && session && !activeRef.current) switchTo(session);
        }
      } catch (e) {
        optionsRef.current.onError?.(e instanceof Error ? e : new Error(String(e)));
      } finally {
        if (!cancelled) setIsLoadingSessions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Stores shared with other devices: follow their changes.
  const showLatest = useCallback(async () => {
    const id = activeRef.current?.id;
    const settled = () => activeRef.current?.id === id && !chatRef.current.isStreaming && chatRef.current.messages === lastSavedRef.current;
    if (!id || !staleRef.current || !settled()) return; // tried again once the reply is done
    const session = await storeRef.current.load(id);
    if (!session || !settled()) return;
    // A message sent this very moment isn't rendered yet, so ask the chat itself whether anything is unsaved.
    let current = false;
    chatRef.current.setMessages((messages) => {
      current = messages === lastSavedRef.current;
      return current ? session.messages : messages;
    });
    if (current) switchTo(session);
  }, [switchTo]);

  useEffect(() => {
    if (!store.subscribe && !store.sync) return;
    const unsubscribe = store.subscribe?.((ids) => {
      void refreshSessions().catch(() => {});
      if (activeRef.current && ids.includes(activeRef.current.id)) {
        staleRef.current = true;
        void showLatest();
      }
    });
    const sync = () => void store.sync?.().catch((e) => optionsRef.current.onError?.(e instanceof Error ? e : new Error(String(e))));
    sync();
    const presence = createAppPresence();
    const stopPresence = presence.start();
    const stopListening = presence.onReturn(sync);
    return () => {
      unsubscribe?.();
      stopListening();
      stopPresence();
    };
  }, [store, refreshSessions, showLatest]);

  useEffect(() => {
    if (!chat.isStreaming) void showLatest();
  }, [chat.messages, chat.isStreaming, showLatest]);

  // The app may be closed for good once it is in the background: save what's there now.
  useEffect(() => {
    const subscription = AppState?.addEventListener?.('change', (state) => {
      if (state === 'background') void flushSave();
    });
    return () => subscription?.remove();
  }, [flushSave]);

  // Save on unmount so nothing typed is lost.
  useEffect(() => () => void flushSave(), [flushSave]);

  return {
    ...chat,
    // `clear` on a sessions chat means "start a new chat", not "wipe history".
    clear: newSession,
    sessions,
    activeSessionId,
    isLoadingSessions,
    newSession,
    openSession,
    deleteSession,
    renameSession,
    pinSession,
    exportSession,
    searchSessions,
    clearSessions,
    deleteSessionsOlderThan,
    refreshSessions,
  };
}
