import React, { useMemo, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import { applyPalette, ChatThemeContext, darkTheme, lightTheme, mergeTheme, type ChatPalette, type ChatTheme, type ChatThemeOverrides } from '../theme';
import type { ChatLayout } from './customization';
import { presetTheme } from './layoutPresets';

export { presetTheme };

export type ThemeProps = {
  /** 'auto' (default) follows the device setting. */
  colorScheme?: 'light' | 'dark' | 'auto';
  theme?: ChatThemeOverrides;
  /** Built-in color mood: 'neutral' (default), 'violet', 'ocean', 'sunset' or 'forest'. */
  palette?: ChatPalette;
};

const neverChanges = () => () => {};

/**
 * Dark mode on the device. Pages pre-rendered on a server (e.g. Expo's `web.output: "server"`) are
 * always light, because the server can't know the setting. The browser's first render has to match
 * that: React doesn't repair styles that differ, which left light backgrounds behind dark-mode text.
 * So it starts light there and switches right after. Everywhere else it's right from the first render.
 */
function usePrefersDark(): boolean {
  const system = useColorScheme();
  const matchingServer = useSyncExternalStore(neverChanges, () => false, () => true);
  return !matchingServer && system === 'dark';
}

export function useResolvedTheme({ colorScheme, theme, layout, palette }: ThemeProps & { layout?: ChatLayout }): ChatTheme {
  const prefersDark = usePrefersDark();
  const scheme = colorScheme === 'light' || colorScheme === 'dark' ? colorScheme : prefersDark ? 'dark' : 'light';
  return useMemo(
    () => mergeTheme(presetTheme(applyPalette(scheme === 'dark' ? darkTheme : lightTheme, palette, scheme), layout), theme),
    [scheme, theme, layout, palette],
  );
}

/** Share one theme between ChatView, ChatHistory and your own components. */
export function ChatThemeProvider({ children, ...props }: ThemeProps & { layout?: ChatLayout; children: React.ReactNode }) {
  const theme = useResolvedTheme(props);
  return <ChatThemeContext.Provider value={theme}>{children}</ChatThemeContext.Provider>;
}
