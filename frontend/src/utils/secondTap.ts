/**
 * A double tap where one was asked for: the first opened something, and the
 * second lands on whatever is there by then. For a moment a press on the same
 * spot does nothing. iPhones don't count taps (`detail`), so the spot is looked
 * at too; the keyboard presses at 0,0 and is left alone.
 */
export function ignoreSecondTap({ clientX, clientY, detail }: MouseEvent) {
  if (detail === 0) return;
  const onClick = (event: MouseEvent) => {
    const same = (clientX !== 0 || clientY !== 0) && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 24;
    if (event.detail < 2 && !(event.detail === 1 && same)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // Kept, as the timer can outlast a test's window.
  const page = window;
  page.addEventListener('click', onClick, true);
  setTimeout(() => page.removeEventListener('click', onClick, true), 400);
}
