import { Platform } from 'react-native';

/** True on the web with a mouse or trackpad. Phones and tablets can't hover. */
export function canHover(): boolean {
  if (Platform.OS !== 'web') return false;
  const { matchMedia } = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
  return !!matchMedia?.('(hover: hover)').matches;
}
