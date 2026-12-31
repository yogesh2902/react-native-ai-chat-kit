import React, { useRef } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useChatLabels } from '../labels';
import { fontStyle, useChatTheme } from '../theme';
import { ChatIcon, isChatIcon } from './Icon';
import type { ChatMessage } from '../types';

export type MessageMenuItem = {
  key: string;
  label: string;
  /** A built-in icon's name, or an emoji / short text. */
  icon?: string;
  /** Already on, e.g. the rating the user gave. */
  selected?: boolean;
  destructive?: boolean;
  onPress: () => void;
};

/** Bottom sheet opened by long-pressing a message. */
export function MessageMenu({
  message,
  visible,
  title,
  items,
  onClose,
  onCancel,
  heading,
  bottomInset = 0,
}: {
  /** Shows the sheet for this message. */
  message?: ChatMessage | null;
  /** Or show it directly (e.g. for a chat in the history). */
  visible?: boolean;
  /** Read by screen readers as the sheet's name. */
  title?: string;
  items: MessageMenuItem[];
  onClose: () => void;
  /** Called (before onClose) when the sheet is closed without picking an item. */
  onCancel?: () => void;
  /** A visible heading above the items, e.g. "What went wrong?". */
  heading?: string;
  bottomInset?: number;
}) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const { colors } = theme;
  // On iOS a share sheet, alert or another modal can't open while this one is still
  // closing, so the chosen action runs once it has fully dismissed.
  const pending = useRef<(() => void) | null>(null);
  const runPending = () => {
    const action = pending.current;
    pending.current = null;
    action?.();
  };

  const cancel = () => {
    onCancel?.();
    onClose();
  };

  return (
    <Modal
      visible={visible ?? !!message}
      transparent
      animationType="fade"
      onRequestClose={cancel}
      onDismiss={runPending}
      statusBarTranslucent
    >
      <View style={styles.backdrop}>
        {/* Beside the content, not around it: a button hides what's inside it from screen readers. */}
        <Pressable style={StyleSheet.absoluteFill} onPress={cancel} accessibilityRole="button" accessibilityLabel={labels.closeMenu} />
        <View
          accessibilityViewIsModal
          accessibilityLabel={title ?? labels.messageOptions}
          style={[styles.sheet, { backgroundColor: colors.background, paddingBottom: 12 + bottomInset, borderTopLeftRadius: theme.radius, borderTopRightRadius: theme.radius }]}
        >
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          {heading ? (
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.text, fontSize: theme.fontSize * 1.05 }, fontStyle(theme, 'bold')]}>
              {heading}
            </Text>
          ) : null}
          {items.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              accessibilityState={item.selected === undefined ? undefined : { selected: item.selected }}
              onPress={() => {
                if (Platform.OS === 'ios') {
                  pending.current = item.onPress;
                  onClose();
                } else {
                  onClose();
                  item.onPress();
                }
              }}
              style={({ pressed }) => [styles.item, { backgroundColor: pressed ? colors.inputBackground : 'transparent' }]}
            >
              {isChatIcon(item.icon) ? (
                <View style={styles.iconBox}>
                  <ChatIcon name={item.icon} size={20} color={item.destructive ? colors.danger : item.selected ? colors.accent : colors.text} />
                </View>
              ) : item.icon ? (
                <Text style={[styles.icon, { color: item.destructive ? colors.danger : colors.text }]}>{item.icon}</Text>
              ) : null}
              <Text style={[{ color: item.destructive ? colors.danger : colors.text, fontSize: theme.fontSize }, fontStyle(theme)]}>{item.label}</Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={labels.cancel}
            onPress={cancel}
            style={({ pressed }) => [styles.item, styles.cancel, { borderTopColor: colors.border, backgroundColor: pressed ? colors.inputBackground : 'transparent' }]}
          >
            <Text style={[{ color: colors.textMuted, fontSize: theme.fontSize }, fontStyle(theme, 'bold')]}>{labels.cancel}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { paddingTop: 8, paddingHorizontal: 8 },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: 8 },
  heading: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 10 },
  iconBox: { width: 24, alignItems: 'center' },
  icon: { fontSize: 18, width: 24, textAlign: 'center' },
  cancel: { justifyContent: 'center', marginTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderRadius: 0 },
});
