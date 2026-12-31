import React from 'react';
import { Image, Platform, View } from 'react-native';
import { ICON_DATA } from './iconData';

/** Icons that come with the library. Use one by name in `messageActions`, e.g. `icon: 'share'`. */
export type ChatIconName = keyof typeof ICON_DATA;

export function isChatIcon(name: string | undefined): name is ChatIconName {
  return !!name && Object.prototype.hasOwnProperty.call(ICON_DATA, name);
}

/** One of the built-in icons, in any color. Decorative: the button around it carries the label. */
export function ChatIcon({ name, size = 18, color }: { name: ChatIconName; size?: number; color: string }) {
  const uri = `data:image/png;base64,${ICON_DATA[name]}`;
  if (Platform.OS === 'web') {
    const mask = { maskImage: `url(${uri})`, maskSize: '100% 100%', WebkitMaskImage: `url(${uri})`, WebkitMaskSize: '100% 100%' } as object;
    return <View aria-hidden style={[{ width: size, height: size, backgroundColor: color }, mask]} />;
  }
  return <Image accessible={false} fadeDuration={0} source={{ uri }} style={{ width: size, height: size, tintColor: color }} />;
}

/** "🔊 Listen" → "Listen". Only symbols go, so it is safe for every language. */
export function withoutSymbol(label: string): string {
  return label.replace(/^(?:[+＋\u2190-\u2BFF\uFE0E\uFE0F]|[\uD83C-\uD83E][\uDC00-\uDFFF])+\s*/, '');
}
