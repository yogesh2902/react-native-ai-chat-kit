import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { useChatLabels } from '../labels';
import { addTurns, chatContext } from '../realtime/transcript';
import type { RealtimeCall, RealtimeState, RealtimeTurn, RealtimeVoice } from '../realtime/types';
import { fontStyle, useChatTheme } from '../theme';
import type { ChatMessage } from '../types';
import { ChatIcon } from './Icon';
import { lastLines, Orb, voiceStyles as styles } from './VoiceMode';

export type RealtimeVoiceModeProps = {
  visible: boolean;
  onClose: () => void;
  realtime: RealtimeVoice;
  messages: ChatMessage[];
  /** `setMessages` from useChat: what was said is added to the chat. Without it, the call leaves no trace. */
  setMessages?: (update: (current: ChatMessage[]) => ChatMessage[]) => void;
  onStateChange?: (state: RealtimeState | 'ended') => void;
};

/** A spoken conversation on the whole screen. Talk over the assistant, or tap the orb, to interrupt it. */
export function RealtimeVoiceMode({ visible, onClose, realtime, messages, setMessages, onStateChange }: RealtimeVoiceModeProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const { colors } = theme;
  const [state, setState] = useState<RealtimeState | 'ended'>('connecting');
  const [turns, setTurns] = useState<RealtimeTurn[]>([]);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const call = useRef<RealtimeCall | null>(null);
  const latest = useRef({ messages, setMessages, onStateChange });
  latest.current = { messages, setMessages, onStateChange };

  const change = useCallback((next: RealtimeState | 'ended') => {
    setState(next);
    latest.current.onStateChange?.(next);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    const callId = `voice_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const active = () => !abort.signal.aborted;
    let said: RealtimeTurn[] = [];
    // Unfinished sentences are only shown here; the chat gets them once they are complete.
    const save = (all: boolean) => {
      const ready = all ? said : said.slice(0, said.findIndex((t) => !t.done) === -1 ? said.length : said.findIndex((t) => !t.done));
      if (ready.length) latest.current.setMessages?.((current) => addTurns(current, ready, callId));
    };
    setTurns([]);
    setMuted(false);
    setError(null);
    change('connecting');
    realtime
      .start({
        signal: abort.signal,
        context: chatContext(latest.current.messages),
        onState: (s) => active() && change(s),
        onTurns: (next) => {
          if (!active()) return;
          said = next;
          setTurns(next);
          save(false);
        },
        onError: (e) => active() && setError(e.message),
        onEnd: () => {
          if (!active()) return;
          call.current = null;
          save(true);
          change('ended');
        },
      })
      .then(
        (started) => {
          if (active()) call.current = started;
          else started.end();
        },
        (e) => {
          if (!active()) return;
          setError(e instanceof Error ? e.message : labels.voiceFailed);
          change('ended');
        },
      );
    return () => {
      save(true);
      abort.abort();
      call.current?.end();
      call.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, realtime, attempt]);

  const last = [...turns].reverse().find((t) => t.text);
  const status = { connecting: labels.connecting, listening: muted ? labels.muted : labels.listening, thinking: labels.thinking, speaking: labels.speaking, ended: labels.voicePaused }[state];
  const hint = state === 'speaking' ? labels.tapToInterrupt : state === 'ended' ? labels.tapToTalk : '';
  const press = state === 'speaking' ? () => call.current?.interrupt() : state === 'ended' ? () => setAttempt((n) => n + 1) : undefined;

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.root, { backgroundColor: colors.background }]} accessibilityViewIsModal>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.status, { color: colors.textMuted }, fontStyle(theme, 'bold')]}>
          {status}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${status}. ${hint}` : status} accessibilityState={{ disabled: !press }} disabled={!press} onPress={press} style={styles.orbWrap}>
          <Orb state={state === 'connecting' ? 'thinking' : state === 'ended' || (muted && state === 'listening') ? 'paused' : state} color={colors.accent} />
        </Pressable>
        <Text numberOfLines={4} style={[styles.caption, { color: last?.role === 'user' ? colors.textMuted : colors.text, fontSize: theme.fontSize * 1.1, lineHeight: theme.fontSize * 1.6 }, fontStyle(theme)]}>
          {last ? lastLines(last.text) : ''}
        </Text>
        {error ? <Text accessibilityLiveRegion="polite" style={[styles.error, { color: colors.danger }, fontStyle(theme)]}>{error}</Text> : null}
        <Text style={[styles.hint, { color: colors.textMuted }, fontStyle(theme)]}>{hint}</Text>
        <View style={styles.buttons}>
          {state !== 'ended' && state !== 'connecting' ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel={labels.mute}
              accessibilityState={{ checked: muted }}
              onPress={() => {
                call.current?.setMuted(!muted);
                setMuted(!muted);
              }}
              style={({ pressed }) => [styles.round, { backgroundColor: muted ? colors.text : colors.inputBackground, opacity: pressed ? 0.8 : 1 }]}
            >
              <ChatIcon name={muted ? 'micOff' : 'mic'} size={26} color={muted ? colors.background : colors.text} />
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={labels.endVoice} onPress={onClose} style={({ pressed }) => [styles.round, { backgroundColor: colors.danger, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={styles.endText}>✕</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
