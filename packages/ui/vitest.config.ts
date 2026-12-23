import { defineConfig } from 'vitest/config';

/**
 * Tests of the shared parts, in a stand-in browser (jsdom): states, keyboard,
 * accessibility. Only parts are tested this way (owner decision OD-12). A page
 * is tested against a running system, never against a false server.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
});
