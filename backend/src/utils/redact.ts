/**
 * Log redaction helpers.
 *
 * redactSensitive: redacts likely-sensitive values out of an arbitrary
 * object before it's logged. Built for the old errorLoggingMiddleware, which
 * passed req.body/req.query/req.params into the log on every error (a failed
 * login logged the submitted password). Request bodies are no longer logged
 * at all (docs/ARCHITECTURE.md §95); this stays for any object a caller does
 * choose to log.
 *
 * A key is redacted if it exactly matches one of the known sensitive
 * field names this codebase actually uses, or matches /pass|token|secret|code/i
 * generically (to catch a future field this list doesn't yet know about).
 * zipCode/zip_code/postalCode are explicitly exempted from the generic
 * pattern - "code" in a key name is a false positive for a ZIP code, an
 * ordinary address field with no secrecy value.
 */

const EXPLICIT_SENSITIVE_KEYS = new Set([
  'password', 'ownerPassword', 'currentPassword', 'newPassword',
  'code', 'token', 'authorization', 'secret',
]);

const SENSITIVE_KEY_PATTERN = /pass|token|secret|code/i;

const ZIP_KEY_ALLOWLIST = new Set(['zipcode', 'zip_code', 'postalcode', 'postal_code']);

function isSensitiveKey(key: string): boolean {
  if (ZIP_KEY_ALLOWLIST.has(key.toLowerCase())) return false;
  return EXPLICIT_SENSITIVE_KEYS.has(key) || SENSITIVE_KEY_PATTERN.test(key);
}

/**
 * An email shortened for a log line: the first character, "***", and the
 * domain ("jordan.rivera@school.example" -> "j***@school.example"). Enough
 * to tell one person's failed sign-ins apart from another's, not enough to
 * read the address back. Anything that isn't a plausible address -> "***".
 */
export function maskEmail(email: unknown): string {
  if (typeof email !== 'string') return '***';
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at < 1 || at === trimmed.length - 1) return '***';
  return `${trimmed[0]}***@${trimmed.slice(at + 1)}`;
}

/**
 * The request's path as written to the log: never the query string (Google's
 * OAuth callback carries `code` and `state` there), and the ICS feed token,
 * which is the feed's only credential, replaced.
 */
export function logPath(originalUrl: string): string {
  const path = originalUrl.split('?')[0].split('#')[0];
  return path.replace(/(\/calendar-feed\/)[^/]+\.ics$/i, '$1[redacted].ics');
}

export function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      result[key] = isSensitiveKey(key) ? '[REDACTED]' : redactSensitive(val);
    }
    return result;
  }
  return value;
}
