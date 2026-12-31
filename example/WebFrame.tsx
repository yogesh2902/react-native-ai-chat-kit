import React from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

const GITHUB_URL = 'https://github.com/yogesh2902/react-native-ai-chat-kit';

// react-native-web turns a Text with `href` into a real <a>, which search engines can follow. React Native's types don't know it.
const AUTHOR_LINK = { href: 'https://yogeshbuilds.vercel.app', hrefAttrs: { target: '_blank', rel: 'noopener' } } as object;

// Set by the demo workflow while the version on main isn't on npm yet, e.g. "0.6.0".
const PREVIEW_VERSION = process.env.EXPO_PUBLIC_PREVIEW_VERSION;

/** Web demo only: a slim bar that says what this is, and a readable width on large screens. */
export function WebFrame({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.page}>
      <View style={styles.bar}>
        <Text numberOfLines={1} style={styles.name}>
          react-native-ai-chat-kit
          {PREVIEW_VERSION ? <Text style={styles.note}>{`  ·  ${PREVIEW_VERSION} preview`}</Text> : null}
        </Text>
        <View style={styles.links}>
          <Text {...AUTHOR_LINK} style={styles.link}>
            Yogesh Bansal
          </Text>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(GITHUB_URL)} hitSlop={8}>
            <Text style={styles.link}>GitHub ↗</Text>
          </Pressable>
        </View>
      </View>
      <View style={styles.app}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#0B0B10' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 16, paddingVertical: 9 },
  name: { flexShrink: 1, color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  note: { color: '#B9B9C6', fontWeight: '400' },
  links: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  link: { color: '#B9A3FF', fontSize: 13, fontWeight: '600' },
  // overflow: hidden keeps the history panel inside the frame while it slides in.
  app: { flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center', overflow: 'hidden' },
});
