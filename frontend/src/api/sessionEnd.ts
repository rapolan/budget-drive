/**
 * "Your session ended" plumbing (fix/session-tokens, docs/ARCHITECTURE.md
 * section 64). The server now refuses a token as soon as it is cancelled -
 * logout on another device, a password change, deactivation - not only when
 * it expires. When a request's token is refused (401), the API client calls
 * markSessionEnded(): AuthContext hears the event and signs this tab out
 * straight away (instead of leaving a signed-in screen whose every request
 * fails), and the login page shows a one-time notice.
 *
 * The notice flag lives in sessionStorage (this tab only, gone when the tab
 * closes) and is separate from the credentials in localStorage.
 */

export const SESSION_ENDED_EVENT = 'bdp:session-ended';
export const NOTICE_KEY = 'session_ended_notice';

export const SESSION_ENDED_MESSAGE = 'Your session ended. Please sign in again.';

export function markSessionEnded(): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, '1');
  } catch {
    // storage unavailable (private mode quota) - the sign-out still happens
  }
  window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
}

export function hasSessionEndedNotice(): boolean {
  try {
    return sessionStorage.getItem(NOTICE_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearSessionEndedNotice(): void {
  try {
    sessionStorage.removeItem(NOTICE_KEY);
  } catch {
    // nothing to clear
  }
}
