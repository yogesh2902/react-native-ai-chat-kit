import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { mergeLabels } from '../labels';
import { isRTLLanguage, labelsForLanguage } from '../locales';
import { fontStyle } from '../theme';
import { useUnreadReplies } from '../useUnreadReplies';
import { useReducedMotion } from './animations';
import { useResolvedTheme } from './ChatThemeProvider';
import { ChatView, type ChatViewProps } from './ChatView';

export type LauncherButtonProps = { open: boolean; unread: number; onPress: () => void };

export type ChatLauncherProps = ChatViewProps & {
  /** Heading of the chat sheet, e.g. 'Support'. */
  title?: string;
  /** A line under the title, e.g. 'Replies right away'. */
  subtitle?: string;
  /** The corner the button sits in. Default 'right'. */
  position?: 'left' | 'right';
  /** Distance from the screen edges, on top of `bottomInset`. Raise `bottom` above a tab bar. Default 20 and 16. */
  offset?: { bottom?: number; side?: number };
  /** What the button shows: an emoji or your own icon. Default a chat bubble. */
  icon?: React.ReactNode;
  /** Replace the button. Call `onPress` to open the chat. */
  renderButton?: (props: LauncherButtonProps) => React.ReactNode;
  buttonStyle?: StyleProp<ViewStyle>;
  /** Control the sheet yourself; leave out to let the button do it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Safe-area inset at the top, so the sheet stays clear of the status bar. */
  topInset?: number;
};

const useNativeDriver = Platform.OS !== 'web';
/** Pass as `floatingButtonSpace` to a ChatView that this button floats over, just above its input, so nothing hides behind it. */
export const LAUNCHER_SPACE = 84;
/** From this width on, the chat is a card in the corner instead of a sheet over the screen. */
const WIDE = 700;

/**
 * A floating chat button that opens the chat over any screen. Put it once at the root of your app:
 *
 *   const chat = useChat({ transport });
 *   <ChatLauncher {...chat} title="Support" />
 *
 * Takes everything ChatView takes. Replies that finish while it's closed show as a badge.
 */
export function ChatLauncher({
  title,
  subtitle,
  position = 'right',
  offset,
  icon,
  renderButton,
  buttonStyle,
  open: controlled,
  onOpenChange,
  topInset,
  style,
  ...chat
}: ChatLauncherProps) {
  const theme = useResolvedTheme({ colorScheme: chat.colorScheme, theme: chat.theme, palette: chat.palette, layout: chat.layout });
  const labels = useMemo(() => mergeLabels(chat.labels, labelsForLanguage(chat.language)), [chat.labels, chat.language]);
  const rtl = chat.direction === 'rtl' || (chat.direction === undefined && isRTLLanguage(chat.language));
  const { colors } = theme;
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const unread = useUnreadReplies(chat.messages, open);
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlled === undefined) setOwn(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  const window = useWindowDimensions();
  const wide = window.width >= WIDE;
  const bottomInset = chat.bottomInset ?? 0;
  const bottom = (offset?.bottom ?? 20) + bottomInset;
  const side = offset?.side ?? 16;
  const top = topInset ?? (Platform.OS === 'ios' ? 54 : Platform.OS === 'web' ? 24 : (StatusBar.currentHeight ?? 24));

  // The sheet leaves the screen before the Modal goes away.
  const [mounted, setMounted] = useState(open);
  const shown = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (open) {
      setMounted(true);
      drag.setValue(0);
    }
    const animation = Animated.timing(shown, {
      toValue: open ? 1 : 0,
      duration: reduced ? 0 : open ? 280 : 200,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver,
    });
    animation.start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
    return () => animation.stop();
  }, [open, reduced, shown, drag]);

  const close = useCallback(() => setOpen(false), [setOpen]);
  const closeRef = useRef(close);
  closeRef.current = close;
  // Pull the sheet down by its heading to close it.
  const pan = useRef(
    PanResponder.create({
      // The close button is deeper, so it still gets its own taps.
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && g.dy > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 110 || g.vy > 0.8) closeRef.current();
        else Animated.spring(drag, { toValue: 0, useNativeDriver, bounciness: 4 }).start();
      },
      onPanResponderTerminate: () => Animated.spring(drag, { toValue: 0, useNativeDriver }).start(),
    }),
  ).current;

  // The text being typed survives closing the sheet.
  const draft = useRef<string | null>(null);
  const { onTextChange, defaultText } = chat.composerProps ?? {};
  const composerProps = useMemo(
    () => ({
      ...chat.composerProps,
      defaultText: draft.current ?? defaultText,
      onTextChange: (text: string) => {
        draft.current = text;
        onTextChange?.(text);
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chat.composerProps, mounted],
  );

  const openChat = useCallback(() => setOpen(true), [setOpen]);
  const edge = position === 'left' ? { left: side } : { right: side };
  const travel = wide ? 40 : window.height;
  const translateY = Animated.add(shown.interpolate({ inputRange: [0, 1], outputRange: [travel, 0] }), drag);

  return (
    <>
      <View pointerEvents="box-none" style={[styles.anchor, edge, { bottom }]}>
        {renderButton ? (
          renderButton({ open, unread, onPress: openChat })
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={unread ? `${labels.openChat}, ${labels.unreadMessages(unread)}` : labels.openChat}
            accessibilityState={{ expanded: open }}
            onPress={openChat}
            style={({ pressed }) => [styles.button, { backgroundColor: colors.accent, transform: [{ scale: pressed ? 0.94 : 1 }] }, buttonStyle]}
          >
            {icon === undefined ? (
              <ChatIcon color={colors.onAccent} dots={colors.accent} />
            ) : typeof icon === 'string' ? (
              <Text style={styles.emoji}>{icon}</Text>
            ) : (
              icon
            )}
            {unread ? (
              <View pointerEvents="none" style={[styles.badge, { backgroundColor: colors.danger, borderColor: colors.background }]}>
                <Text maxFontSizeMultiplier={1.2} style={[styles.badgeText, fontStyle(theme, 'bold')]}>
                  {unread > 9 ? '9+' : unread}
                </Text>
              </View>
            ) : null}
          </Pressable>
        )}
      </View>

      <Modal
        visible={mounted}
        transparent
        animationType="none"
        onRequestClose={close}
        statusBarTranslucent
        navigationBarTranslucent
        supportedOrientations={['portrait', 'landscape']}
      >
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, wide && styles.backdropWide, { opacity: shown }]}>
          {/* Screen readers use the close button instead of a screen-sized one. */}
          <Pressable style={styles.fill} onPress={close} accessible={false} importantForAccessibility="no" />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            wide
              ? [styles.card, edge, { bottom, height: Math.min(680, window.height - bottom - top - 16), borderColor: colors.border, opacity: shown }]
              : [styles.sheet, { top: top + 8 }],
            { backgroundColor: colors.background, transform: [{ translateY }] },
          ]}
        >
          <View {...(wide ? {} : pan.panHandlers)} style={[styles.header, { borderBottomColor: colors.border }, { direction: rtl ? 'rtl' : 'ltr' }]}>
            {wide ? null : <View style={[styles.handle, { backgroundColor: colors.border }]} />}
            <View style={styles.heading}>
              <View style={styles.titles}>
                {title ? (
                  <Text accessibilityRole="header" numberOfLines={1} style={[{ color: colors.text, fontSize: theme.fontSize * 1.1 }, fontStyle(theme, 'bold')]}>
                    {title}
                  </Text>
                ) : null}
                {subtitle ? (
                  <Text numberOfLines={1} style={[{ color: colors.textMuted, fontSize: theme.fontSize * 0.8, marginTop: 1 }, fontStyle(theme)]}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.closeChat}
                hitSlop={10}
                onPress={close}
                style={({ pressed }) => [styles.close, { backgroundColor: colors.inputBackground, opacity: pressed ? 0.6 : 1 }]}
              >
                <Text style={{ color: colors.textMuted, fontSize: 14, fontWeight: '700' }}>✕</Text>
              </Pressable>
            </View>
          </View>
          <ChatView {...chat} bottomInset={wide ? 0 : bottomInset} composerProps={composerProps} style={style} />
        </Animated.View>
      </Modal>
    </>
  );
}

function ChatIcon({ color, dots }: { color: string; dots: string }) {
  return (
    <View style={styles.icon}>
      <View style={[styles.tail, { backgroundColor: color }]} />
      <View style={[styles.bubble, { backgroundColor: color }]}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={[styles.dot, { backgroundColor: dots }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  anchor: { position: 'absolute', zIndex: 1000 },
  button: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 6,
  },
  emoji: { fontSize: 26 },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 22, height: 22, borderRadius: 11, borderWidth: 2, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 11, lineHeight: 14 },
  icon: { width: 28, height: 25 },
  bubble: { width: 28, height: 21, borderRadius: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3 },
  tail: { position: 'absolute', left: 6, top: 14, width: 9, height: 9, borderRadius: 2, transform: [{ rotate: '45deg' }] },
  dot: { width: 4, height: 4, borderRadius: 2 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.45)' },
  backdropWide: { backgroundColor: 'rgba(0,0,0,0.12)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden' },
  card: {
    position: 'absolute',
    width: 400,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10 },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginTop: 8, marginBottom: 2 },
  heading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  titles: { flex: 1 },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
