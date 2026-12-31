import React, { memo, useMemo, useRef, useState } from 'react';
import { Animated, Image, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useChatLabels } from '../labels';
import { StreamingMarkdown } from '../markdown/StreamingMarkdown';
import { fontStyle, useChatTheme, withAlpha } from '../theme';
import { replaceCharts } from '../charts/spec';
import { getMessageText, type ChatMessage } from '../types';
import type { ChatFeedbackHandler, ChatLayout, ChatStyles, MessageAction, MessageRenderers, TypingIndicatorStyle } from './customization';
import { FadeIn, usePressScale } from './animations';
import { ReasoningBlock } from './ReasoningBlock';
import { SourceList } from './SourceList';
import type { ChatSource, FilePart } from '../types';
import { readableOn } from './contrast';
import { FormCard } from './FormCard';
import { ChatIcon, isChatIcon, withoutSymbol } from './Icon';
import { canHover } from './hover';
import { UpgradeCard } from './UpgradeCard';
import type { ChatFormAnswers } from '../forms';
import { ToolCallCard } from './ToolCallCard';
import { TypingIndicator } from './TypingIndicator';

export type MessageBubbleProps = MessageRenderers & {
  message: ChatMessage;
  /** Only the latest assistant message shows Retry. */
  isLast?: boolean;
  onRetry?: () => void;
  onCopyMessage?: (text: string) => void;
  onCopyCode?: (code: string) => void;
  onLinkPress?: (url: string) => void;
  styles?: ChatStyles;
  /** Shows a Listen button that reads the reply aloud. */
  onSpeak?: (message: ChatMessage) => void;
  /** This message is being read aloud right now (button shows Stop). */
  speaking?: boolean;
  /** Shows 👍/👎 under assistant replies. Called with the new rating (`null` when un-selected). */
  onFeedback?: (message: ChatMessage, rating: 'up' | 'down' | null) => void;
  /** Shows an Edit action under this (user) message. */
  onEdit?: (message: ChatMessage) => void;
  /** Tapping a follow-up suggestion chip. Chips show only on the latest reply. */
  onSuggestionPress?: (text: string) => void;
  layout?: ChatLayout;
  typingIndicator?: TypingIndicatorStyle;
  /** Character shown at the end of a reply while it streams, e.g. '▍'. */
  streamingCursor?: string;
  /** Custom actions shown as buttons under this (assistant) message. */
  inlineActions?: MessageAction[];
  /** Long-pressing the bubble (opens the message menu in ChatView). */
  onLongPress?: (message: ChatMessage) => void;
  /** Already-formatted time shown under the bubble. */
  timestamp?: string;
  /** Fade/slide in on mount (for messages that just arrived). */
  animateIn?: boolean;
  /** 'icons' (default): compact icon toolbar under replies. 'labels': text buttons. */
  actionsStyle?: 'icons' | 'labels';
  /** How the model's reasoning shows: `true` / 'collapsed' (default), 'expanded', or `false` to hide it. */
  reasoning?: boolean | 'collapsed' | 'expanded';
  /** Show the pages a reply cites. Default true. */
  showSources?: boolean;
  onSourcePress?: (source: ChatSource, index: number) => void;
  /** Shows ‹ 2/3 › to switch between regenerated answers. */
  onSelectVersion?: (message: ChatMessage, index: number) => void;
  /** Enables swipe-to-reply on this message. */
  onReply?: (message: ChatMessage) => void;
  /** Tapping the quote in a reply (scroll to the original). */
  onQuotePress?: (id: string) => void;
  /** Haptics / sounds for swipe, version switch and reasoning toggles. */
  onFeedbackEvent?: ChatFeedbackHandler;
  /**
   * Keep the time and buttons out of the way (an older message). With a mouse they appear on hover;
   * on touch screens they aren't shown, so offer them in `onLongPress`.
   */
  quiet?: boolean;
  /** Shown next to the timestamp, e.g. the model that wrote the reply. */
  modelName?: string;
  /** Turn [1], [2]… in replies into tappable links to their sources. Default true. */
  linkCitations?: boolean;
  /** Tapping a file chip (opens the document preview in ChatView). */
  onFilePress?: (file: FilePart) => void;
  /** Tapping an image (opens the full-screen viewer in ChatView). */
  onImagePress?: (uri: string, alt?: string) => void;
  /** Shows ‹ 1/2 › under edited user messages to switch between wordings. */
  onSelectBranch?: (message: ChatMessage, index: number) => void;
  /** Approve / Deny on tools that need the user's OK. */
  onToolDecision?: (toolCallId: string, approved: boolean) => void;
  /** Shows a Continue button (the reply was cut off). */
  onContinue?: () => void;
  /** Quick replies are active (this is the latest reply): tapping one sends it. */
  onQuickReply?: (text: string) => void;
  /** The quick reply the user already picked, shown highlighted. */
  quickReplyChosen?: string;
  /** The form in this reply can be filled in (it's the latest message). Gets the answers as text. */
  onSubmitForm?: (text: string, answers: ChatFormAnswers) => void;
  /** Keeps half-filled forms while the message is scrolled away. */
  formDrafts?: Map<string, ChatFormAnswers>;
  /** Shows an upgrade card when the user's plan is why the reply failed. */
  onUpgrade?: (message: ChatMessage) => void;
  /** Mirror the swipe direction for right-to-left layouts. */
  rtl?: boolean;
  /** Briefly tint the message (after jumping to it from a quote). */
  highlighted?: boolean;
};

const formatBytes = (n?: number) =>
  n === undefined ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

function MessageBubbleImpl({
  message,
  isLast,
  onRetry,
  onCopyMessage,
  onCopyCode,
  onLinkPress,
  renderAvatar,
  renderToolCall,
  renderTypingIndicator,
  styles: custom = {},
  onSpeak,
  speaking,
  onFeedback,
  onEdit,
  onSuggestionPress,
  layout = 'minimal',
  typingIndicator,
  streamingCursor,
  inlineActions,
  onLongPress,
  timestamp,
  animateIn = false,
  actionsStyle = 'icons',
  reasoning = 'collapsed',
  showSources = true,
  onSourcePress,
  onSelectVersion,
  onReply,
  onQuotePress,
  onFeedbackEvent,
  modelName,
  rtl = false,
  highlighted = false,
  onToolDecision,
  linkCitations = true,
  onSelectBranch,
  onImagePress,
  onFilePress,
  onContinue,
  onQuickReply,
  quickReplyChosen,
  onSubmitForm,
  formDrafts,
  onUpgrade,
  quiet = false,
}: MessageBubbleProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const isUser = message.role === 'user';
  const streaming = message.status === 'streaming';
  const color = isUser ? theme.colors.userText : theme.colors.assistantText;
  const lastPart = message.parts[message.parts.length - 1];
  const waiting = streaming && (message.parts.length === 0 || (lastPart?.type === 'tool-call' && lastPart.state === 'done'));
  const versionCount = (message.versions?.length ?? 0) + 1;
  const versionIndex = message.versionIndex ?? versionCount - 1;
  const branchCount = (message.branches?.length ?? 0) + 1;
  const branchIndex = message.branchIndex ?? branchCount - 1;
  const [near, setNear] = useState(false);
  const hoverable = quiet && canHover();
  // Older messages: hidden until the mouse or keyboard focus is on them, but still there for screen readers.
  const showDetails = !quiet || hoverable || !!speaking;
  const detailsStyle = quiet && !near && !speaking ? styles.faded : undefined;
  const hoverProps = hoverable
    ? ({ onMouseEnter: () => setNear(true), onMouseLeave: () => setNear(false), onFocus: () => setNear(true), onBlur: () => setNear(false) } as object)
    : undefined;
  const swipe = useSwipeToReply(onReply ? () => onReply(message) : undefined, rtl, onFeedbackEvent);

  if (message.role === 'system') return null;
  const compact = layout === 'compact';
  // Long-press opens the menu; native text selection would swallow it, so Copy moves into the menu.
  const selectable = !onLongPress;
  const lastTextIndex = (() => {
    for (let i = message.parts.length - 1; i >= 0; i--) if (message.parts[i]!.type === 'text') return i;
    return -1;
  })();
  const hasActions = !isUser && !streaming && (onCopyMessage || onSpeak || onFeedback || inlineActions?.length || (isLast && onRetry) || (onSelectVersion && versionCount > 1));
  const details = [timestamp, !isUser && !streaming ? modelName : undefined].filter(Boolean).join(' · ');
  // The icon row has room for the time and model; otherwise they get their own line.
  const inlineDetails = hasActions && actionsStyle === 'icons';
  const avatar = renderAvatar?.(message);
  const upgradable = message.status === 'error' && !!message.limit && !!onUpgrade;

  return (
    <FadeIn animate={animateIn} distance={isUser ? 6 : 10}>
     {swipe.icon}
     <Animated.View {...swipe.handlers} style={[styles.row, compact && styles.rowCompact, isUser && styles.rowUser, custom.messageRow, swipe.style, highlighted && { backgroundColor: withAlpha(theme.colors.accent, 0.08), borderRadius: theme.radius * 0.6 }]}>
      {avatar != null ? (
        <View style={[styles.avatar, isUser ? styles.avatarUser : styles.avatarAssistant, custom.avatar]}>{avatar}</View>
      ) : null}
      <View {...hoverProps} style={[styles.column, isUser ? styles.columnUser : styles.columnAssistant]}>
        <Pressable
          onLongPress={onLongPress ? () => onLongPress(message) : undefined}
          delayLongPress={350}
          disabled={!onLongPress}
          accessibilityHint={onLongPress ? labels.messageOptions : undefined}
          style={[
            isUser ? styles.userBubble : styles.assistantBubble,
            isUser && compact && styles.userBubbleCompact,
            {
              backgroundColor: isUser ? theme.colors.userBubble : theme.colors.assistantBubble,
              borderRadius: theme.radius,
            },
            !isUser && theme.colors.assistantBubble !== 'transparent' && (compact ? styles.assistantPaddedCompact : styles.assistantPadded),
            isUser ? custom.userBubble : custom.assistantBubble,
          ]}
        >
          {/* Screen readers hear who is speaking before the message itself. */}
          <Text style={styles.srOnly} accessibilityRole="text">
            {isUser ? labels.youSaid : labels.assistantSaid}
          </Text>
          {message.replyTo ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${labels.quotedMessage} ${message.replyTo.text}`}
              disabled={!onQuotePress}
              onPress={() => onQuotePress?.(message.replyTo!.id)}
              style={[
                styles.quote,
                {
                  borderLeftColor: theme.colors.accent,
                  backgroundColor: withAlpha(isUser ? theme.colors.userText : theme.colors.text, 0.06),
                  borderRadius: theme.radius * 0.45,
                },
              ]}
            >
              <Text numberOfLines={2} style={[{ color: isUser ? theme.colors.userText : theme.colors.text, fontSize: theme.fontSize * 0.82, opacity: 0.8 }, fontStyle(theme)]}>
                {message.replyTo.text}
              </Text>
            </Pressable>
          ) : null}
          {isUser && message.command ? (
            <View style={styles.commandLine}>
              <View style={[styles.commandChip, { backgroundColor: withAlpha(theme.colors.userText, 0.1) }]}>
                <Text style={[{ color, fontSize: theme.fontSize * 0.82, fontFamily: theme.monoFont }, fontStyle(theme, 'bold')]}>
                  /{message.command.name}
                </Text>
              </View>
              {message.command.input ? (
                <Text selectable={selectable} style={[{ color, fontSize: theme.fontSize, lineHeight: theme.lineHeight }, fontStyle(theme), custom.userText]}>
                  {message.command.input}
                </Text>
              ) : null}
            </View>
          ) : null}
          {message.parts.map((part, i) => {
            if (part.type === 'text' && isUser && message.command) return null; // shown as the command above
            if (part.type === 'reasoning') {
              if (reasoning === false || isUser || !part.text.trim()) return null;
              const thinking = streaming && i === message.parts.length - 1 && part.durationMs === undefined;
              return (
                <ReasoningBlock
                  key={`r${i}`}
                  part={part}
                  thinking={thinking}
                  defaultExpanded={reasoning === 'expanded'}
                  onToggle={() => onFeedbackEvent?.('select')}
                />
              );
            }
            if (part.type === 'text') {
              return isUser ? (
                <Text
                  key={i}
                  selectable={selectable}
                  style={[{ color, fontSize: theme.fontSize, lineHeight: theme.lineHeight }, fontStyle(theme), custom.userText]}
                >
                  {part.text}
                </Text>
              ) : (
                <StreamingMarkdown
                  key={i}
                  streaming={streaming && i === message.parts.length - 1}
                  color={color}
                  onCopyCode={onCopyCode}
                  onLinkPress={onLinkPress}
                  selectable={selectable}
                  citations={linkCitations ? message.sources : undefined}
                  onCitationPress={onSourcePress}
                >
                  {streaming && streamingCursor && i === lastTextIndex && i === message.parts.length - 1
                    ? part.text.replace(/\s+$/, '') + streamingCursor
                    : part.text}
                </StreamingMarkdown>
              );
            }
            if (part.type === 'tool-call') {
              const respond =
                part.state === 'awaiting-approval' && onToolDecision
                  ? (approved: boolean) => {
                      onFeedbackEvent?.('select');
                      onToolDecision(part.id, approved);
                    }
                  : undefined;
              const customCard = renderToolCall?.(part, message, respond);
              return (
                <React.Fragment key={part.id}>
                  {customCard !== undefined ? customCard : <ToolCallCard part={part} onDecision={respond} />}
                </React.Fragment>
              );
            }
            if (part.type === 'image') {
              const ratio = part.width && part.height ? part.width / part.height : 4 / 3;
              // Cache files can be cleaned up by the OS; fall back to the saved data.
              const uri = part.uri || (part.base64 ? `data:${part.mimeType ?? 'image/jpeg'};base64,${part.base64}` : '');
              if (!uri) return null;
              const alt = part.alt ?? part.name ?? labels.image;
              const image = (
                <Image
                  source={{ uri }}
                  accessibilityIgnoresInvertColors
                  accessibilityLabel={alt}
                  style={[styles.image, { aspectRatio: ratio, borderRadius: theme.radius * 0.6, backgroundColor: theme.colors.inputBackground }]}
                />
              );
              return onImagePress ? (
                <Pressable
                  key={part.id ?? i}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={labels.openImage(alt)}
                  onPress={() => onImagePress(uri, part.alt ?? part.name)}
                  onLongPress={onLongPress ? () => onLongPress(message) : undefined}
                >
                  {image}
                </Pressable>
              ) : (
                <React.Fragment key={part.id ?? i}>{image}</React.Fragment>
              );
            }
            if (part.type === 'file') {
              const chip = (
                <View style={[styles.fileChip, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                  <Text style={styles.fileIcon}>📄</Text>
                  <View style={styles.fileText}>
                    <Text numberOfLines={1} style={[{ color: theme.colors.text, fontSize: 13 }, fontStyle(theme, 'bold')]}>
                      {part.name}
                    </Text>
                    <Text style={[{ color: theme.colors.textMuted, fontSize: 11 }, fontStyle(theme)]}>
                      {[part.mimeType === 'application/pdf' ? 'PDF' : part.text !== undefined ? 'Text' : 'File', formatBytes(part.size)]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </View>
              );
              return onFilePress ? (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={labels.openDocument(part.name)}
                  onPress={() => onFilePress(part)}
                  onLongPress={onLongPress ? () => onLongPress(message) : undefined}
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                >
                  {chip}
                </Pressable>
              ) : (
                <React.Fragment key={i}>{chip}</React.Fragment>
              );
            }
            return null;
          })}

          {waiting ? (renderTypingIndicator ? renderTypingIndicator() : <TypingIndicator variant={typingIndicator} />) : null}

          {message.status === 'error' && !upgradable ? (
            <View style={styles.errorRow}>
              <Text style={[{ color: theme.colors.danger, fontSize: theme.fontSize * 0.85, flexShrink: 1 }, fontStyle(theme)]}>
                {message.error ?? labels.errorFallback}
              </Text>
            </View>
          ) : null}

          {message.status === 'stopped' ? (
            <Text style={[{ color: theme.colors.textMuted, fontSize: theme.fontSize * 0.8, marginTop: 6 }, fontStyle(theme)]}>{labels.stopped}</Text>
          ) : null}
        </Pressable>

        {!isUser && !streaming && message.remembered?.length ? (
          <Text style={[styles.timestamp, { color: theme.colors.textMuted, fontSize: theme.fontSize * 0.8 }, fontStyle(theme)]}>
            {labels.remembered(message.remembered.map((m) => m.text).join(' · '))}
          </Text>
        ) : null}

        {upgradable ? <UpgradeCard limit={message.limit!} message={message.error} onUpgrade={() => onUpgrade(message)} /> : null}

        {!isUser && showSources && message.sources?.length ? <SourceList sources={message.sources} onSourcePress={onSourcePress} /> : null}

        {message.status === 'queued' ? (
          <Text accessibilityLiveRegion="polite" style={[styles.timestamp, { color: theme.colors.textMuted }, fontStyle(theme)]}>
            🕒 {labels.queued}
          </Text>
        ) : null}

        {showDetails && details && !inlineDetails ? (
          <Text style={[styles.timestamp, { color: theme.colors.textMuted }, fontStyle(theme), detailsStyle]}>{details}</Text>
        ) : null}

        {isUser && ((onEdit && message.status !== 'streaming') || (onSelectBranch && branchCount > 1)) ? (
          <View style={[styles.actions, styles.userActions]}>
            {onSelectBranch && branchCount > 1 ? (
              <Switcher
                index={branchIndex}
                count={branchCount}
                label={labels.editOf(branchIndex + 1, branchCount)}
                previousLabel={labels.previousEdit}
                nextLabel={labels.nextEdit}
                onSelect={(i) => {
                  onFeedbackEvent?.('select');
                  onSelectBranch(message, i);
                }}
              />
            ) : null}
            {onEdit && message.status !== 'streaming' ? (
              <ActionButton icon="edit" label={labels.edit} onPress={() => onEdit(message)} />
            ) : null}
          </View>
        ) : null}

        {showDetails && hasActions ? (
          <View style={[styles.actions, actionsStyle === 'icons' && styles.iconActions, detailsStyle]}>
            {onSelectVersion && versionCount > 1 ? (
              <Switcher
                index={versionIndex}
                count={versionCount}
                label={labels.versionOf(versionIndex + 1, versionCount)}
                previousLabel={labels.previousVersion}
                nextLabel={labels.nextVersion}
                onSelect={(i) => {
                  onFeedbackEvent?.('select');
                  onSelectVersion(message, i);
                }}
              />
            ) : null}
            {onFeedback && message.status !== 'error' ? (
              <>
                <Action
                  kind={actionsStyle}
                  icon="thumbUp"
                  label={labels.helpful}
                  selected={message.rating === 'up'}
                  onPress={() => onFeedback(message, message.rating === 'up' ? null : 'up')}
                />
                <Action
                  kind={actionsStyle}
                  icon="thumbDown"
                  label={labels.notHelpful}
                  selected={message.rating === 'down'}
                  onPress={() => onFeedback(message, message.rating === 'down' ? null : 'down')}
                />
              </>
            ) : null}
            {onSpeak && getMessageText(message) ? (
              <Action
                kind={actionsStyle}
                icon={speaking ? 'stop' : 'listen'}
                selected={speaking}
                label={withoutSymbol(speaking ? labels.stopSpeaking : labels.listen)}
                onPress={() => onSpeak(message)}
              />
            ) : null}
            {onCopyMessage && getMessageText(message) ? (
              <Action kind={actionsStyle} icon="copy" label={labels.copy} onPress={() => onCopyMessage(replaceCharts(getMessageText(message)))} />
            ) : null}
            {inlineActions?.map((action) => (
              <Action
                key={action.key}
                kind={action.icon ? actionsStyle : 'labels'}
                icon={action.icon}
                label={action.label}
                onPress={() => action.onPress(message)}
              />
            ))}
            {isLast && onRetry ? (
              <Action
                kind={actionsStyle}
                icon="refresh"
                label={message.status === 'error' ? labels.retry : labels.regenerate}
                onPress={onRetry}
              />
            ) : null}
            {inlineDetails && details ? <Text style={[styles.inlineDetails, { color: theme.colors.textMuted }, fontStyle(theme)]}>{details}</Text> : null}
          </View>
        ) : null}

        {!isUser && !streaming && message.quickReplies?.length && (onQuickReply || quickReplyChosen) ? (
          <View style={styles.quickReplies} accessibilityLabel={labels.answerOptions} accessibilityRole="radiogroup">
            {message.quickReplies.map((reply, i) => {
              const chosen = reply === quickReplyChosen;
              if (!onQuickReply && !chosen) return null;
              return (
                <FadeIn key={reply} delay={60 + i * 60} distance={6}>
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected: chosen, disabled: !onQuickReply }}
                    disabled={!onQuickReply}
                    onPress={() => {
                      onFeedbackEvent?.('select');
                      onQuickReply?.(reply);
                    }}
                    style={({ pressed }) => [
                      styles.quickReply,
                      {
                        borderColor: theme.colors.accent,
                        backgroundColor: chosen ? theme.colors.accent : withAlpha(theme.colors.accent, pressed ? 0.16 : 0.07),
                        borderRadius: Math.max(10, theme.radius * 0.7),
                      },
                    ]}
                  >
                    <Text
                      style={[
                        { color: chosen ? readableOn(theme.colors.accent) : theme.colors.accent, fontSize: theme.fontSize * 0.92 },
                        fontStyle(theme, 'bold'),
                      ]}
                    >
                      {chosen ? `✓ ${reply}` : reply}
                    </Text>
                  </Pressable>
                </FadeIn>
              );
            })}
          </View>
        ) : null}

        {!isUser && !streaming && message.form && onSubmitForm ? (
          <FadeIn delay={60} distance={6}>
            <FormCard
              form={message.form}
              draft={formDrafts?.get(message.id)}
              onDraft={(answers) => formDrafts?.set(message.id, answers)}
              onSubmit={(text, answers) => {
                formDrafts?.delete(message.id);
                onSubmitForm(text, answers);
              }}
            />
          </FadeIn>
        ) : null}

        {!isUser && !streaming && onContinue ? (
          <View style={styles.suggestions}>
            <FadeIn delay={80} distance={6}>
              <SuggestionChip text={`▶\uFE0E ${labels.continueGenerating}`} trailing="" onPress={onContinue} />
            </FadeIn>
          </View>
        ) : null}

        {!isUser && isLast && !streaming && onSuggestionPress && message.suggestions?.length ? (
          <View style={styles.suggestions} accessibilityLabel={labels.suggestionsHint}>
            {message.suggestions.map((suggestion, i) => (
              <FadeIn key={suggestion} delay={120 + i * 70} distance={6}>
                <SuggestionChip text={suggestion} onPress={() => onSuggestionPress(suggestion)} />
              </FadeIn>
            ))}
          </View>
        ) : null}
      </View>
     </Animated.View>
    </FadeIn>
  );
}

/**
 * Swipe a message sideways to quote it in a reply (like WhatsApp). The reply
 * arrow fades in as you drag; passing the threshold gives a haptic tick.
 */
function useSwipeToReply(onReply: (() => void) | undefined, rtl: boolean, feedback?: ChatFeedbackHandler) {
  const theme = useChatTheme();
  const dx = useRef(new Animated.Value(0)).current;
  const armed = useRef(false);
  const latest = useRef({ onReply, feedback });
  latest.current = { onReply, feedback };
  const dir = rtl ? -1 : 1;
  const THRESHOLD = 56;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          !!latest.current.onReply && dir * g.dx > 14 && Math.abs(g.dx) > Math.abs(g.dy) * 2.2,
        onPanResponderMove: (_e, g) => {
          const distance = Math.max(0, Math.min(84, dir * g.dx * 0.75));
          dx.setValue(distance * dir);
          if (distance >= THRESHOLD && !armed.current) {
            armed.current = true;
            latest.current.feedback?.('swipeReply');
          } else if (distance < THRESHOLD) armed.current = false;
        },
        onPanResponderRelease: () => {
          if (armed.current) latest.current.onReply?.();
          armed.current = false;
          Animated.spring(dx, { toValue: 0, useNativeDriver: true, speed: 22, bounciness: 6 }).start();
        },
        onPanResponderTerminate: () => {
          armed.current = false;
          Animated.spring(dx, { toValue: 0, useNativeDriver: true, speed: 22, bounciness: 6 }).start();
        },
      }),
    [dx, dir],
  );

  if (!onReply) return { handlers: {}, style: undefined, icon: null };
  const opacity = dx.interpolate({ inputRange: rtl ? [-THRESHOLD, -12, 0] : [0, 12, THRESHOLD], outputRange: rtl ? [1, 0, 0] : [0, 0, 1], extrapolate: 'clamp' });
  const scale = dx.interpolate({ inputRange: rtl ? [-THRESHOLD, 0] : [0, THRESHOLD], outputRange: rtl ? [1, 0.6] : [0.6, 1], extrapolate: 'clamp' });
  return {
    handlers: responder.panHandlers,
    style: { transform: [{ translateX: dx }] },
    icon: (
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.replyIcon, rtl ? styles.replyIconRtl : styles.replyIconLtr, { opacity, transform: [{ scale }], backgroundColor: theme.colors.inputBackground }]}
      >
        <ChatIcon name="reply" size={18} color={theme.colors.textMuted} />
      </Animated.View>
    ),
  };
}

/** ‹ 2/3 › to step through versions of a reply or wordings of an edited message. */
function Switcher({
  index,
  count,
  label,
  previousLabel,
  nextLabel,
  onSelect,
}: {
  index: number;
  count: number;
  label: string;
  previousLabel: string;
  nextLabel: string;
  onSelect: (index: number) => void;
}) {
  const theme = useChatTheme();
  const atStart = index === 0;
  const atEnd = index >= count - 1;
  return (
    <View
      style={styles.versions}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment' && !atEnd) onSelect(index + 1);
        if (e.nativeEvent.actionName === 'decrement' && !atStart) onSelect(index - 1);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={previousLabel}
        disabled={atStart}
        hitSlop={10}
        onPress={() => onSelect(index - 1)}
        style={({ pressed }) => [styles.versionArrow, { opacity: atStart ? 0.3 : pressed ? 0.5 : 1 }]}
      >
        <Text maxFontSizeMultiplier={1.4} style={[styles.versionGlyph, { color: theme.colors.textMuted }]}>‹</Text>
      </Pressable>
      <Text style={[styles.versionText, { color: theme.colors.textMuted }, fontStyle(theme, 'bold')]}>
        {index + 1}/{count}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={nextLabel}
        disabled={atEnd}
        hitSlop={10}
        onPress={() => onSelect(index + 1)}
        style={({ pressed }) => [styles.versionArrow, { opacity: atEnd ? 0.3 : pressed ? 0.5 : 1 }]}
      >
        <Text maxFontSizeMultiplier={1.4} style={[styles.versionGlyph, { color: theme.colors.textMuted }]}>›</Text>
      </Pressable>
    </View>
  );
}

function ActionButton({
  icon,
  label,
  onPress,
  selected,
}: {
  icon?: string;
  label: string;
  onPress: () => void;
  selected?: boolean;
}) {
  const theme = useChatTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        {
          borderColor: selected ? theme.colors.accent : theme.colors.border,
          backgroundColor: selected ? theme.colors.inputBackground : 'transparent',
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      {isChatIcon(icon) ? <ChatIcon name={icon} size={14} color={selected ? theme.colors.accent : theme.colors.textMuted} /> : null}
      <Text style={[{ color: selected ? theme.colors.text : theme.colors.textMuted, fontSize: 12 }, fontStyle(theme, 'bold')]}>
        {icon && !isChatIcon(icon) ? `${icon} ${label}` : label}
      </Text>
    </Pressable>
  );
}

/** One message action, as a compact icon (default) or a labelled pill. */
function Action({
  kind,
  icon,
  label,
  selected,
  onPress,
}: {
  kind: 'icons' | 'labels';
  /** A built-in icon's name, or an emoji / short text. */
  icon?: string;
  label: string;
  selected?: boolean;
  onPress: () => void;
}) {
  const theme = useChatTheme();
  if (kind === 'labels' || !icon) {
    return <ActionButton icon={icon} label={label} selected={selected} onPress={onPress} />;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.iconButton,
        {
          backgroundColor: selected
            ? withAlpha(theme.colors.accent, 0.18)
            : pressed || hovered
              ? theme.colors.inputBackground
              : 'transparent',
        },
      ]}
    >
      {isChatIcon(icon) ? (
        <ChatIcon name={icon} size={17} color={selected ? theme.colors.accent : theme.colors.textMuted} />
      ) : (
        <Text maxFontSizeMultiplier={1.4} style={[styles.iconGlyph, { color: selected ? theme.colors.accent : theme.colors.textMuted }]}>{icon}</Text>
      )}
    </Pressable>
  );
}

function SuggestionChip({ text, onPress, trailing = ' ›' }: { text: string; onPress: () => void; trailing?: string }) {
  const theme = useChatTheme();
  const press = usePressScale(0.95);
  return (
    <Animated.View style={press.style}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[styles.suggestion, { borderColor: theme.colors.accent, backgroundColor: theme.colors.background }]}
      >
        <Text style={[{ color: theme.colors.accent, fontSize: theme.fontSize * 0.85 }, fontStyle(theme, 'bold')]}>{`${text}${trailing}`}</Text>
      </Pressable>
    </Animated.View>
  );
}

export const MessageBubble = memo(MessageBubbleImpl);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 6 },
  rowCompact: { paddingHorizontal: 12, paddingVertical: 3 },
  timestamp: { fontSize: 11, marginTop: 4, marginHorizontal: 4 },
  rowUser: { flexDirection: 'row-reverse' },
  column: { flex: 1 },
  columnUser: { alignItems: 'flex-end' },
  columnAssistant: { alignItems: 'stretch' },
  avatar: { marginTop: 2 },
  avatarUser: { marginLeft: 8 },
  avatarAssistant: { marginRight: 10 },
  userBubble: { maxWidth: '82%', paddingHorizontal: 14, paddingVertical: 9 },
  userBubbleCompact: { paddingHorizontal: 11, paddingVertical: 6 },
  assistantBubble: { maxWidth: '100%' },
  assistantPadded: { paddingHorizontal: 14, paddingVertical: 10, alignSelf: 'flex-start', maxWidth: '92%' },
  assistantPaddedCompact: { paddingHorizontal: 11, paddingVertical: 7, alignSelf: 'flex-start', maxWidth: '92%' },
  image: { width: 220, marginBottom: 6 },
  fileChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginBottom: 6, maxWidth: 260 },
  fileIcon: { fontSize: 20 },
  fileText: { flexShrink: 1 },
  errorRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  faded: { opacity: 0 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: StyleSheet.hairlineWidth, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  quickReplies: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  quickReply: { borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 10 },
  suggestion: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 7 },
  iconActions: { gap: 2, marginTop: 4, marginHorizontal: -6, alignItems: 'center', flexWrap: 'wrap' },
  inlineDetails: { fontSize: 11, marginHorizontal: 6 },
  iconButton: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  versions: { flexDirection: 'row', alignItems: 'center', marginRight: 4 },
  userActions: { alignItems: 'center' },
  versionArrow: { width: 22, height: 32, alignItems: 'center', justifyContent: 'center' },
  versionGlyph: { fontSize: 20, fontWeight: '600', marginTop: -2 },
  versionText: { fontSize: 12, minWidth: 26, textAlign: 'center' },
  commandLine: { gap: 4 },
  commandChip: { alignSelf: 'flex-start', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  srOnly: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
  quote: { borderLeftWidth: 3, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 6 },
  replyIcon: { position: 'absolute', top: '50%', marginTop: -16, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  replyIconLtr: { left: 6 },
  replyIconRtl: { right: 6 },
  iconGlyph: { fontSize: 15, fontWeight: '600' },
});
