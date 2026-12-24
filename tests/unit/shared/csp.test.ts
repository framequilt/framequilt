import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from '../../../src/shared/csp';

const directives = (policy: string): Map<string, string[]> =>
  new Map(
    policy
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .filter((tokens) => tokens[0])
      .map(([name = '', ...sources]) => [name, sources]),
  );

describe('contentSecurityPolicy', () => {
  it('denies everything not listed in production', () => {
    expect(directives(contentSecurityPolicy(false)).get('default-src')).toEqual(["'none'"]);
  });

  it('allows only same-origin scripts in production', () => {
    expect(directives(contentSecurityPolicy(false)).get('script-src')).toEqual(["'self'"]);
  });

  it('names no remote origin or wildcard in production', () => {
    expect(contentSecurityPolicy(false)).not.toMatch(/https?:|wss?:|\*|'unsafe-/);
  });

  it('allows inline scripts only in development', () => {
    expect(directives(contentSecurityPolicy(true)).get('script-src')).toContain("'unsafe-inline'");
  });
});
