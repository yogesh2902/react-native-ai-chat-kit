import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Tests run in Node, where the real react-native can't load.
  resolve: { alias: { 'react-native': fileURLToPath(new URL('./src/__tests__/helpers/reactNativeMock.ts', import.meta.url)) } },
  test: { include: ['src/__tests__/**/*.test.{ts,tsx}'], environment: 'node' },
});
