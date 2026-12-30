/**
 * A window that closes is gone at once, so that nothing waits for a movement. What
 * is seen fading is a picture of it, which can't be pressed, focused or heard.
 */
const MS = 130;

export function fadeAway(root: HTMLElement) {
  if (typeof root.animate !== 'function' || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
  const picture = root.cloneNode(true) as HTMLElement;
  // What is typed or scrolled isn't copied along.
  const [was, now] = [root, picture].map((el) => [...el.querySelectorAll<HTMLElement>('*')]);
  was.forEach((el, i) => {
    const copy = now[i];
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.type !== 'file')) (copy as typeof el).value = el.value;
    // A second set of radio buttons with the same name would take the choice away from a real one.
    for (const attribute of ['id', 'name', 'role', 'aria-modal', 'data-testid']) copy.removeAttribute(attribute);
  });
  picture.removeAttribute('data-modal');
  picture.setAttribute('aria-hidden', 'true');
  picture.inert = true;
  picture.style.pointerEvents = 'none';
  const scrolled = was.map((el) => el.scrollTop);
  // Before the next frame. Still there: React's strict mode only mounted it a second time.
  queueMicrotask(() => {
    if (!root.isConnected) show(picture, now, scrolled);
  });
}

function show(picture: HTMLElement, all: HTMLElement[], scrolled: number[]) {
  document.body.append(picture);
  scrolled.forEach((top, i) => {
    if (top > 0) all[i].scrollTop = top;
  });
  const fade = (el: Element | null, to: Keyframe) => {
    if (!(el instanceof HTMLElement)) return;
    el.style.animation = 'none';
    el.style.pointerEvents = 'none';
    el.animate([{ opacity: 1 }, { opacity: 0, ...to }], { duration: MS, easing: 'ease-in', fill: 'forwards' });
  };
  fade(picture.querySelector('.menu-veil'), {});
  fade(picture.querySelector('.window-glass'), { transform: 'translateY(10px)' });
  setTimeout(() => picture.remove(), MS);
}
