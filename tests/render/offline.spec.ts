import { expect, test } from '@playwright/test';
import { caseRequest, goldenCases, startHarness, type RunningHarness } from './harness';

let harness: RunningHarness;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  harness = await startHarness();
});

test.afterAll(async () => {
  await harness.app.close();
});

test('renders every golden case without a network request', async () => {
  test.setTimeout(240_000);
  for (const golden of goldenCases) {
    const { png } = await harness.render({ ...(await caseRequest(golden)), width: 1080, height: 1920, sizeId: 'android-phone', path: 'export' });
    expect(png.length).toBeGreaterThan(0);
  }
  expect(await harness.blockedRequests()).toEqual([]);
  expect(await harness.securityViolations()).toEqual([]);
});

test('records a page fetch that the content security policy blocks', async () => {
  const url = 'https://offline-check.invalid/';
  await harness.attemptFetch(url);
  await expect.poll(() => harness.securityViolations()).toEqual([`connect-src ${url}`]);
});

test('blocks and records a request that leaves the machine', async () => {
  const url = 'http://offline-check.invalid/';
  const outcome = await harness.app.evaluate(({ net }, target) => net.fetch(target).then(() => 'loaded', () => 'failed'), url);
  expect(outcome).toBe('failed');
  expect(await harness.blockedRequests()).toEqual([url]);
});
