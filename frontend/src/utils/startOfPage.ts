/**
 * After a lesson is booked or moved, the page under the form is at its start, as
 * if it had just been opened (docs/ARCHITECTURE.md §120).
 */

/** Sent to a page that goes to its start: whatever else was going to place it lets go (useSamePlace). */
export const STARTS_OVER = 'startsover';

/** What goes to its start: the page, or the part of it that has the student (Side by side, §115). */
const areaNow = () => document.querySelector<HTMLElement>('main [data-starts-over]') ?? document.querySelector<HTMLElement>('main');

/** The address of the page that still has to get the focus: a dialog over it may be open. */
let waiting: string | null = null;
let heading: HTMLElement | null = null;

/** Called while the form is being taken away, so the old place is never drawn without it. */
export function startPageOver() {
  const area = areaNow();
  if (!area) return;
  area.scrollTop = 0;
  area.dispatchEvent(new Event(STARTS_OVER));
  waiting = window.location.pathname;
}

/**
 * Whoever gives the focus back after a dialog asks this first. True: the page
 * started over and its heading has the focus, so there is nothing to give back.
 */
export function focusedOnStart(): boolean {
  if (heading && document.activeElement === heading) return true;
  // Gone on to another page.
  if (waiting !== window.location.pathname) waiting = null;
  if (waiting === null || document.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  waiting = null;
  const area = areaNow();
  heading = area?.querySelector<HTMLElement>('h1') ?? area?.querySelector<HTMLElement>('h2') ?? null;
  heading?.focus({ preventScroll: true });
  return heading !== null && document.activeElement === heading;
}
