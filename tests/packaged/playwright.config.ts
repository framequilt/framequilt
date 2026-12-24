import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results/packaged',
  timeout: 60_000,
  reporter: 'list',
  use: { trace: 'retain-on-failure' },
});
