import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatThemeProvider, useResolvedTheme, type ThemeProps } from '../components/ChatThemeProvider';
import { darkTheme, lightTheme, useChatTheme } from '../theme';
import { render, unmountAll } from './helpers/chat';

// A device in dark mode.
vi.mock('react-native', async (original) => ({ ...(await original<typeof import('react-native')>()), useColorScheme: () => 'dark' }));

afterEach(unmountAll);

describe('dark mode on pages pre-rendered by a server', () => {
  const seen: string[] = [];
  const Probe = (props: ThemeProps) => {
    const { background } = useResolvedTheme(props).colors;
    seen.push(background);
    return <>{background}</>;
  };
  const onServer = (props: ThemeProps = {}) => renderToString(<Probe {...props} />);

  it('is light while matching the server page, whatever the device says', () => {
    // React also uses this render for the first one in the browser, so light is what keeps both in step.
    expect(onServer()).toBe(lightTheme.colors.background);
    expect(onServer({ colorScheme: 'auto' })).toBe(lightTheme.colors.background);
  });

  it('keeps a scheme the app chose itself', () => {
    expect(onServer({ colorScheme: 'dark' })).toBe(darkTheme.colors.background);
    expect(onServer({ colorScheme: 'light' })).toBe(lightTheme.colors.background);
  });

  it('is dark from the very first render in apps, without a flash of light', async () => {
    seen.length = 0;
    await render(<Probe />);
    expect(new Set(seen)).toEqual(new Set([darkTheme.colors.background]));
  });

  it('gives components inside ChatThemeProvider the same theme', async () => {
    let background = '';
    const Child = () => {
      background = useChatTheme().colors.background;
      return null;
    };
    const tree = (
      <ChatThemeProvider>
        <Child />
      </ChatThemeProvider>
    );
    renderToString(tree);
    expect(background).toBe(lightTheme.colors.background);
    await render(tree);
    expect(background).toBe(darkTheme.colors.background);
  });
});
