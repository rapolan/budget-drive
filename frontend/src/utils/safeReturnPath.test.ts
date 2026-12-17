import { describe, it, expect } from 'vitest';
import { safeReturnPath } from './safeReturnPath';

describe('safeReturnPath', () => {
  it.each([
    ['/settings'],
    ['/payments/123/receipt?x=1'],
    ['/accept-invite?token=abc123'],
    ['/students?q=ann%20lee'], // encoded space is fine, it isn't whitespace
    ['/'],
    ['/login-help'], // not /login itself
  ])('keeps %j', (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    // not exactly one leading slash
    ['//evil.com'],
    ['///evil.com'],
    ['evil.com'],
    ['javascript:alert(1)'],
    ['https://evil.com'],
    [''],
    // backslash, raw or percent-encoded in any case
    ['/\\evil.com'],
    ['/a\\b'],
    ['/%5Cevil.com'],
    ['/%5cevil.com'],
    ['/x?next=%5Cevil.com'],
    // a scheme separator anywhere
    ['/x?next=https://evil.com'],
    // control characters and whitespace, raw or percent-encoded controls
    ['/\tevil'],
    ['/\nevil'],
    ['/a b'],
    ['/a b'],
    ['/a\u0000b'],
    ['/a\u007fb'],
    ['/%09evil'],
    ['/%0aevil'],
    ['/%0D%0Aevil'],
    ['/%00'],
    ['/%7f'],
    // the login page itself, with or without trailing slash, query or hash
    ['/login'],
    ['/login/'],
    ['/login?x=1'],
    ['/login#top'],
  ])('rejects %j', (path) => {
    expect(safeReturnPath(path)).toBeNull();
  });

  it.each([[null], [undefined], [42], [{}], [['/settings']]])('rejects a non-string (%j)', (value) => {
    expect(safeReturnPath(value)).toBeNull();
  });
});
