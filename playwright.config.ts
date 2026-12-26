import { defineConfig } from '@playwright/test';

const timing = /timing\.spec\.ts$/;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  timeout: 60_000,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  // The timing tests wait for every other test, then run one at a time, so no other app shares the CPU while they measure.
  projects: [
    { name: 'main', testIgnore: timing },
    // A loaded CI runner spoils single timing samples, so a timing test gets two more tries there; a pass on a retry is listed as flaky.
    { name: 'timing', testMatch: timing, dependencies: ['main'], workers: 1, retries: process.env['CI'] ? 2 : 0 },
  ],
});
