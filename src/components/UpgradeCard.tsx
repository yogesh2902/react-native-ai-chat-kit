import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useChatLabels } from '../labels';
import { fontStyle, useChatTheme, withAlpha } from '../theme';
import type { ChatLimit } from '../types';
import { readableOn } from './contrast';

export type UpgradeCardProps = {
  limit: ChatLimit;
  /** What the server said, e.g. when messages are available again. */
  message?: string;
  onUpgrade: () => void;
};

/** Shown instead of an error when the user's plan is the reason a reply didn't come. */
export function UpgradeCard({ limit, message, onUpgrade }: UpgradeCardProps) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: withAlpha(theme.colors.accent, 0.07), borderColor: withAlpha(theme.colors.accent, 0.25), borderRadius: theme.radius },
      ]}
    >
      <Text accessibilityRole="header" style={[{ color: theme.colors.text, fontSize: theme.fontSize }, fontStyle(theme, 'bold')]}>
        {limit === 'model' ? labels.modelNotIncluded : labels.limitReached}
      </Text>
      {message ? <Text style={[{ color: theme.colors.textMuted, fontSize: theme.fontSize * 0.88, lineHeight: theme.lineHeight * 0.9 }, fontStyle(theme)]}>{message}</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={onUpgrade}
        style={({ pressed }) => [styles.button, { backgroundColor: theme.colors.accent, opacity: pressed ? 0.8 : 1, borderRadius: Math.max(10, theme.radius * 0.7) }]}
      >
        <Text style={[{ color: readableOn(theme.colors.accent), fontSize: theme.fontSize * 0.94 }, fontStyle(theme, 'bold')]}>{labels.upgrade}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, gap: 6, marginTop: 4, maxWidth: 420 },
  button: { alignSelf: 'flex-start', paddingHorizontal: 18, minHeight: 44, justifyContent: 'center', marginTop: 6 },
});
