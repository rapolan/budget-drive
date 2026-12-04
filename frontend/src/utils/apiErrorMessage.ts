/**
 * Extracts the backend's `{ success, error, message }` envelope's error
 * string from an axios rejection, without needing the axios AxiosError
 * type (this codebase doesn't import it anywhere) or a bare `any` cast at
 * every call site. Falls back to the given default when the shape isn't
 * what's expected (a network error, a non-axios throw, etc).
 */
export function apiErrorMessage(err: unknown, fallback: string): string {
  const message = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
  return message || fallback;
}

/**
 * Extracts the backend's optional machine-readable `code` field (e.g.
 * 'DOB_REQUIRED') from the same error envelope apiErrorMessage reads -
 * lets a caller switch on a stable identifier instead of matching the
 * free-text message, which can change wording without notice.
 */
export function apiErrorCode(err: unknown): string | undefined {
  return (err as { response?: { data?: { code?: string } } })?.response?.data?.code;
}

/**
 * The optional structured `meta` the backend sends with some errors (e.g.
 * the §66/§67 blocked-delete 409's { blockers, canArchive, canCloseOut }).
 * Never PII. undefined when absent.
 */
export function apiErrorMeta<T = Record<string, unknown>>(err: unknown): T | undefined {
  return (err as { response?: { data?: { meta?: T } } })?.response?.data?.meta;
}
