// Where it's safe to send someone after they sign in.
//
// A return path (Login's location.state.from) comes from the URL the visitor
// opened, so a crafted link controls it. react-router 6 can navigate
// off-site on odd paths (GHSA-wrjc-x8rr-h8h6: a backslash, fixed only in
// 7.18), and "//evil.com" or "https://evil.com" are off-site anyway. So only
// a plain path on this site is accepted; anything else returns null and the
// caller falls back to its own landing page. Use this for any redirect whose
// target isn't a constant in our own code.

// Raw control characters (C0, DEL, C1) and any whitespace, including Unicode
// spaces such as U+00A0.
// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\u0000-\u001f\u007f-\u009f\s]/;
// Percent-encoded backslash (%5C) or control characters (%00-%1F, %7F), any case.
const ENCODED_BACKSLASH_OR_CONTROL = /%(5c|[01][0-9a-f]|7f)/i;
// The login page itself, with or without a trailing slash, query or hash.
const LOGIN_PAGE = /^\/login\/?(?:[?#]|$)/;

export function safeReturnPath(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  if (path.includes('\\')) return null;
  if (path.includes('://')) return null;
  if (CONTROL_OR_SPACE.test(path)) return null;
  if (ENCODED_BACKSLASH_OR_CONTROL.test(path)) return null;
  if (LOGIN_PAGE.test(path)) return null;
  return path;
}
