import { API_CONFIG } from '@/config/api';
import { NOTICE_KEY, markSessionEnded } from './sessionEnd';

/**
 * Whose page this tab is showing (docs/ARCHITECTURE.md section 101).
 *
 * The session token is in localStorage, which every tab shares: when someone
 * signs in from another tab, this one still shows the last person. So each tab
 * remembers who it opened for, and the API client asks checkTabSession()
 * before it sends anything and before it uses any answer.
 *
 * "Who" is the user id and school id read from the token. Reading them only
 * notices a change; the server alone decides what a token may do. The token
 * itself is never kept here.
 */
const { AUTH_TOKEN, TENANT_ID } = API_CONFIG.STORAGE_KEYS;

/** The person this browser tab last showed, kept over a reload. */
const LAST_PERSON_KEY = 'tab_last_person';

/** null: nobody is signed in here. undefined: the app hasn't opened (a part of it under test). */
let who: string | null | undefined;
/** Someone else took over the browser. Only a reload ends this. */
let takenOver = false;
/** Goes up each time the tab changes hands, so an older request can be told apart. */
let turn = 0;
let reads = new AbortController();

const leaveListeners = new Set<() => void>();
const takeoverListeners = new Set<() => void>();

export function storedToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN);
  } catch {
    return null; // blocked: nobody can be signed in, but the public pages still open
  }
}

function personIn(token: string): string {
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (claims.userId && claims.tenantId) return `${claims.userId}|${claims.tenantId}`;
  } catch {
    // not a token this app was given
  }
  // All alike, which is safe: the server refuses every one of them.
  return 'unreadable';
}

function trySession<T>(action: (storage: Storage) => T, otherwise: T): T {
  try {
    return action(window.sessionStorage);
  } catch {
    return otherwise;
  }
}

/** Who this tab last showed; null when it has shown nobody. */
export const lastPersonHere = (): string | null => trySession((s) => s.getItem(LAST_PERSON_KEY), null);

/** Drops what the last person left in this tab's sessionStorage: filters, open views. */
function clearLeftovers(next: string | null): void {
  if (lastPersonHere() === next) return;
  trySession((s) => {
    for (const key of Object.keys(s)) if (key !== NOTICE_KEY) s.removeItem(key);
    if (next !== null) s.setItem(LAST_PERSON_KEY, next);
  }, undefined);
}

/** The tab changes hands: nothing of the last person's may be left or still arrive. */
function handOver(next: string | null): void {
  who = next;
  turn += 1;
  reads.abort();
  reads = new AbortController();
  // Not on sign-out: the same person may come back to their own filters.
  if (next !== null) clearLeftovers(next);
  leaveListeners.forEach((listener) => listener());
}

/** Page load: this tab is for whoever is signed in now. */
export function openTabSession(): void {
  const token = storedToken();
  takenOver = false;
  handOver(token === null ? null : personIn(token));
  if (who === null) clearLeftovers(null);
}

/** Someone signed in, or signed up, in this tab. */
export function startTabSession(token: string, tenantId: string): void {
  // The token last: it is what the other tabs react to.
  localStorage.setItem(TENANT_ID, tenantId);
  localStorage.setItem(AUTH_TOKEN, token);
  handOver(personIn(token));
}

/**
 * Is the stored session still that of the person on this screen? Notices a
 * change by itself: a removed session signs this tab out, and someone else's
 * puts the message up.
 */
export function checkTabSession(): boolean {
  if (takenOver || who === null) return false;
  if (who === undefined) return true;
  const token = storedToken();
  if (token !== null && personIn(token) === who) return true;
  handOver(null);
  if (token === null) {
    markSessionEnded();
  } else {
    takenOver = true;
    takeoverListeners.forEach((listener) => listener());
  }
  return false;
}

/**
 * Ends this tab's own session. It leaves the stored one alone when that is
 * someone else's, or, given `onlyToken`, when it is no longer that token.
 */
export function endTabSession(onlyToken?: string): void {
  const token = storedToken();
  if (onlyToken !== undefined && token !== onlyToken) return;
  if (who === null) return;
  if (who !== undefined && token !== null && personIn(token) !== who) {
    checkTabSession(); // says so on the screen
    return;
  }
  localStorage.removeItem(AUTH_TOKEN);
  localStorage.removeItem(TENANT_ID);
  if (who) handOver(null);
}

/** The same person's new token, after they changed their password. */
export function renewTabSession(token: string): void {
  if (checkTabSession()) localStorage.setItem(AUTH_TOKEN, token);
}

export const isSignedOutTab = () => who === null && !takenOver;
export const isTakenOver = () => takenOver;
export const currentTurn = () => turn;
/** Cancelled when the tab changes hands. */
export const readsSignal = () => reads.signal;

/** Called each time the tab changes hands, before anything is drawn. */
export function onHandOver(listener: () => void): () => void {
  leaveListeners.add(listener);
  return () => void leaveListeners.delete(listener);
}

export function subscribeTakenOver(listener: () => void): () => void {
  takeoverListeners.add(listener);
  return () => void takeoverListeners.delete(listener);
}

/** Looks again whenever another tab writes, or the person comes back to this one. */
export function watchTabSession(): () => void {
  const look = () => {
    if (who) checkTabSession();
  };
  // pageshow: coming Back to a page the browser kept whole. visibilitychange:
  // phones, where changing tab may give no focus.
  const events = ['storage', 'focus', 'pageshow'] as const;
  events.forEach((name) => window.addEventListener(name, look));
  document.addEventListener('visibilitychange', look);
  return () => {
    events.forEach((name) => window.removeEventListener(name, look));
    document.removeEventListener('visibilitychange', look);
  };
}
