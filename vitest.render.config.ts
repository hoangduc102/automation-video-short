import { defineConfig } from 'vitest/config';

/**
 * Opt-in suite (`npm run test:render`) that drives the real Renderer and Encoder adapters:
 * Remotion with its managed browser, FFmpeg and FFprobe. Not part of `npm test` (spec,
 * Testing Decisions: secondary suites).
 */
export default defineConfig({
  test: {
    include: ['test/render/**/*.render.ts'],
    pool: 'forks',
    testTimeout: 10 * 60 * 1000,
    hookTimeout: 10 * 60 * 1000,
  },
});
