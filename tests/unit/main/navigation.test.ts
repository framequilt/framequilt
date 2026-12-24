import { describe, expect, it } from 'vitest';
import { isAllowedNavigation } from '../../../src/main/navigation';

describe('isAllowedNavigation', () => {
  const fileApp = 'file:///Applications/Framequilt.app/Contents/Resources/app/out/renderer/index.html';
  const devApp = 'http://localhost:5173/';

  it.each([
    ['the packaged app page', fileApp, fileApp],
    ['the app page with a hash', `${fileApp}#/settings`, fileApp],
    ['the dev server page', 'http://localhost:5173/', devApp],
  ])('allows %s', (_name, target, appUrl) => {
    expect(isAllowedNavigation(target, appUrl)).toBe(true);
  });

  it.each([
    ['a remote https page', 'https://example.com/', fileApp],
    ['another local file', 'file:///etc/passwd', fileApp],
    ['a different dev server port', 'http://localhost:5174/', devApp],
    ['a different host in dev', 'http://evil.test:5173/', devApp],
    ['a javascript URL', 'javascript:alert(1)', fileApp],
    ['a malformed URL', 'not a url', fileApp],
  ])('blocks %s', (_name, target, appUrl) => {
    expect(isAllowedNavigation(target, appUrl)).toBe(false);
  });
});
