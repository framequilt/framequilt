import { defineConfig } from '@playwright/test';

const timing = /timing\.spec\.ts$/;

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  timeout: 60_000,
  // On CI each failure is printed as it happens, so its text survives a run that is cancelled.
  reporter: process.env['CI'] ? [['list', { printFailuresInline: true }], ['html', { open: 'never' }]] : 'list',
  // A broken machine fails every later test, each after the full timeout. This many failures end the run there.
  maxFailures: process.env['CI'] ? 20 : 0,
  use: { trace: 'retain-on-failure' },
  // The timing tests wait for every other test, then run one at a time, so no other app shares the CPU while they measure.
  projects: [
    { name: 'main', testIgnore: timing },
    // A loaded CI runner spoils single timing samples, so a timing test gets two more tries there; a pass on a retry is listed as flaky.
    { name: 'timing', testMatch: timing, dependencies: ['main'], workers: 1, retries: process.env['CI'] ? 2 : 0 },
  ],
});
