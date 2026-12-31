import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ChatLabelsContext, mergeLabels, useChatLabels, type ChatLabelsOverrides } from '../labels';
import { isRTLLanguage, labelsForLanguage, type ChatLanguage } from '../locales';
import { fontStyle, useChatTheme } from '../theme';
import type { MemoryClient, SavedMemory } from '../userMemory';
import { ChatThemeProvider, type ThemeProps } from './ChatThemeProvider';

export type MemoryListProps = ThemeProps & {
  /** `createMemoryClient({ url, headers })`, or your own. Keep it stable (create it once). */
  client: MemoryClient;
  /** Rendered at the top, e.g. a Close button. */
  header?: React.ReactNode;
  title?: string;
  style?: StyleProp<ViewStyle>;
  labels?: ChatLabelsOverrides;
  language?: ChatLanguage | (string & {});
};

/** A screen where the user sees what the assistant remembers about them, and deletes what they don't want kept. */
export function MemoryList({ colorScheme, theme, palette, labels, language, ...props }: MemoryListProps) {
  const merged = useMemo(() => mergeLabels(labels, labelsForLanguage(language)), [labels, language]);
  return (
    <ChatThemeProvider colorScheme={colorScheme} theme={theme} palette={palette}>
      <ChatLabelsContext.Provider value={merged}>
        <MemoryListInner {...props} rtl={isRTLLanguage(language)} />
      </ChatLabelsContext.Provider>
    </ChatThemeProvider>
  );
}

function MemoryListInner({ client, header, title, style, rtl }: Pick<MemoryListProps, 'client' | 'header' | 'title' | 'style'> & { rtl: boolean }) {
  const theme = useChatTheme();
  const labels = useChatLabels();
  const { colors } = theme;
  const [memories, setMemories] = useState<SavedMemory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const list = await client.list();
      if (mounted.current) setMemories(list);
    } catch {
      if (mounted.current) setFailed(true);
    }
  }, [client]);
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);

  /** Show it gone right away; if the server didn't do it, show what is really there. */
  const change = async (next: SavedMemory[], action: () => Promise<void>) => {
    setMemories(next);
    try {
      await action();
    } catch {
      await load();
      if (mounted.current) setFailed(true);
    }
  };

  const text = [{ color: colors.text, fontSize: theme.fontSize }, fontStyle(theme)];
  const muted = [{ color: colors.textMuted, fontSize: theme.fontSize * 0.9 }, fontStyle(theme)];

  return (
    <View style={[styles.root, { backgroundColor: colors.background, direction: rtl ? 'rtl' : 'ltr' }, style]}>
      {header}
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }, fontStyle(theme, 'bold')]}>
        {title ?? labels.memories}
      </Text>
      {failed ? (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Text style={[muted, { color: colors.danger, flexShrink: 1 }]}>{labels.errorFallback}</Text>
          <Pressable accessibilityRole="button" hitSlop={12} onPress={() => void load()}>
            <Text style={[{ color: colors.link, fontSize: theme.fontSize * 0.9 }, fontStyle(theme, 'bold')]}>{labels.retry}</Text>
          </Pressable>
        </View>
      ) : null}
      {!memories ? (
        failed ? null : <ActivityIndicator color={colors.textMuted} style={styles.loading} />
      ) : memories.length === 0 ? (
        <Text style={[muted, styles.empty]}>{labels.noMemories}</Text>
      ) : (
        <FlatList
          data={memories}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => (
            <View style={[styles.row, { borderBottomColor: colors.border }]}>
              <Text style={[text, styles.fact]}>{item.text}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels.forget(item.text)}
                hitSlop={6}
                onPress={() => void change(memories.filter((m) => m.id !== item.id), () => client.remove(item.id))}
                style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.5 : 1 }]}
              >
                <Text style={{ color: colors.textMuted, fontSize: 16 }}>✕</Text>
              </Pressable>
            </View>
          )}
          ListFooterComponent={
            <Pressable
              accessibilityRole="button"
              accessibilityLiveRegion="polite"
              onPress={() => {
                if (!confirming) return setConfirming(true);
                setConfirming(false);
                void change([], () => client.clear());
              }}
              style={styles.clear}
            >
              <Text style={[{ color: colors.danger, fontSize: theme.fontSize * 0.95 }, fontStyle(theme, 'bold')]}>
                {confirming ? labels.forgetAllConfirm : labels.forgetAll}
              </Text>
            </Pressable>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  title: { fontSize: 22, paddingHorizontal: 16, paddingVertical: 14 },
  notice: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingBottom: 10 },
  loading: { marginTop: 40 },
  empty: { paddingHorizontal: 16, lineHeight: 21 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  fact: { flex: 1, paddingVertical: 14 },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  clear: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
});
