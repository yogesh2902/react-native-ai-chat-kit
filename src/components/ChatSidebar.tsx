import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, I18nManager, Platform, Pressable, StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { useReducedMotion } from './animations';

export type ChatSidebarState = {
  /** The history is showing. */
  open: boolean;
  /** There is room for the history beside the chat. */
  wide: boolean;
  /** Show or hide it, e.g. from a menu button. */
  toggle: () => void;
  /** Close it if it covers the chat; beside the chat it stays. Call it after picking a chat. */
  dismiss: () => void;
};

type Slot = React.ReactNode | ((state: ChatSidebarState) => React.ReactNode);

export type ChatSidebarProps = {
  /** What goes in the sidebar, usually `<ChatHistory />`. */
  sidebar: Slot;
  /** The chat. */
  children: Slot;
  /** Width beside the chat. Default 300. */
  width?: number;
  /** From this width on, the sidebar sits beside the chat; below it, it slides over. Default 820. */
  breakpoint?: number;
  /** Mirror for right-to-left languages. Defaults to the app's setting. */
  rtl?: boolean;
  /** The line between sidebar and chat. */
  borderColor?: string;
  style?: StyleProp<ViewStyle>;
};

/** Below this, the open sidebar covers the whole screen. */
const PHONE = 600;
const useNativeDriver = Platform.OS !== 'web';

/**
 * Chat history beside the chat on wide screens, and sliding over it on phones:
 *
 *   <ChatSidebar sidebar={({ dismiss }) => <ChatHistory {...history} onSelect={(id) => { chat.openSession(id); dismiss(); }} />}>
 *     {({ toggle }) => <ChatView {...chat} header={<MenuButton onPress={toggle} />} />}
 *   </ChatSidebar>
 */
export function ChatSidebar({ sidebar, children, width = 300, breakpoint = 820, rtl = I18nManager.isRTL, borderColor = 'rgba(127,127,127,0.25)', style }: ChatSidebarProps) {
  // Its own width, not the window's: it may be part of a bigger screen.
  const window = useWindowDimensions();
  const [measured, setMeasured] = useState<number>();
  const total = measured ?? window.width;
  const wide = total >= breakpoint;

  // Beside the chat it starts open; over the chat, closed. Each remembers its own state.
  const [beside, setBeside] = useState(true);
  const [over, setOver] = useState(false);
  const open = wide ? beside : over;
  const toggle = useCallback(() => (wide ? setBeside((v) => !v) : setOver((v) => !v)), [wide]);
  const dismiss = useCallback(() => setOver(false), []);

  const shown = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(false); // stays until it has slid out
  const reduced = useReducedMotion();
  useEffect(() => {
    if (over) setMounted(true);
    const animation = Animated.timing(shown, {
      toValue: over ? 1 : 0,
      duration: reduced ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    });
    animation.start(({ finished }) => {
      if (finished && !over) setMounted(false);
    });
    return () => animation.stop();
  }, [over, reduced, shown]);

  const covering = !wide && over;
  useEffect(() => {
    if (!covering) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOver(false);
      return true;
    });
    return () => sub.remove();
  }, [covering]);

  const state: ChatSidebarState = { open, wide, toggle, dismiss };
  const show = (slot: Slot) => (typeof slot === 'function' ? slot(state) : slot);
  const panelWidth = wide || total >= PHONE ? width : total;
  const translateX = shown.interpolate({ inputRange: [0, 1], outputRange: [rtl ? panelWidth : -panelWidth, 0] });
  // Explicit sides: react-native-web ignores `direction` for start / end. Native apps in a
  // right-to-left language swap left and right by themselves.
  const onRight = rtl && !(Platform.OS !== 'web' && I18nManager.isRTL);
  const visible = wide ? beside : over || mounted;

  return (
    <View
      style={[styles.root, { direction: rtl ? 'rtl' : 'ltr' }, style]}
      onLayout={(e) => {
        const next = Math.round(e.nativeEvent.layout.width);
        if (next > 0) setMeasured(next);
      }}
    >
      {/* The chat keeps its place in the tree, so resizing never resets it. */}
      <View
        style={[styles.main, wide && beside ? (onRight ? { marginRight: width } : { marginLeft: width }) : undefined]}
        aria-hidden={covering || undefined}
        accessibilityElementsHidden={covering}
        importantForAccessibility={covering ? 'no-hide-descendants' : 'auto'}
      >
        {show(children)}
      </View>
      {!wide && visible && total >= PHONE ? (
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: shown }]}>
          <Pressable style={styles.main} onPress={dismiss} accessible={false} importantForAccessibility="no" />
        </Animated.View>
      ) : null}
      {visible ? (
        <Animated.View
          accessibilityViewIsModal={covering}
          style={[
            styles.panel,
            onRight ? styles.right : styles.left,
            { width: panelWidth, borderColor, transform: [{ translateX: wide ? 0 : translateX }] },
            panelWidth < total && (onRight ? styles.lineLeft : styles.lineRight),
          ]}
        >
          {show(sidebar)}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  main: { flex: 1 },
  backdrop: { backgroundColor: 'rgba(0,0,0,0.4)' },
  panel: { position: 'absolute', top: 0, bottom: 0 },
  left: { left: 0 },
  right: { right: 0 },
  lineLeft: { borderLeftWidth: StyleSheet.hairlineWidth },
  lineRight: { borderRightWidth: StyleSheet.hairlineWidth },
});
