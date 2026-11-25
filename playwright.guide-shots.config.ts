import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: 'guide-shots.spec.ts',
  timeout: 180_000,
  workers: 1,
  reporter: [['list']],
  use: { screenshot: 'only-on-failure', channel: process.env.ACC_E2E_BROWSER_CHANNEL ?? 'chrome' },
});
