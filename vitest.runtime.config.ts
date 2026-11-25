import { defineConfig } from 'vitest/config';

// Real Claude Code and Codex runs: signed-in CLIs required, and each test spends a few model calls.
export default defineConfig({
  test: {
    include: ['tests/runtime/**/*.test.ts'],
    testTimeout: 300_000,
    hookTimeout: 180_000,
    fileParallelism: false,
  },
});
