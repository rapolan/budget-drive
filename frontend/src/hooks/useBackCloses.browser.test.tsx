// The phone's Back with the browser's own history (docs/ARCHITECTURE.md §116):
// the router draws a new place a moment after it is there, and a Back can come first.
import { Suspense, useRef, useState } from 'react';
import { cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { onceOnThePage, useBackPlaces, useFollowHistory } from './useBackCloses';

const Form = ({ onClose }: { onClose: () => void }) => {
  const [step, setStep] = useState(1);
  const held = useRef(false);
  const back = useRef(() => {});
  back.current = step > 1 ? () => setStep(step - 1) : onClose;
  useBackPlaces(step, held, back);
  return (
    <div role="dialog">
      <p>Step {step}</p>
      <button type="button" onClick={() => setStep(3)}>To the last step</button>
      <button type="button" onClick={() => setStep(1)}>Done</button>
      <button type="button" onClick={onClose}>Close</button>
    </div>
  );
};
/** The router's drawing of this place is held up, as on a slow phone: React keeps what was there. */
let slow: number | null = null;
const never = new Promise<void>(() => {});
const Page = () => {
  useFollowHistory();
  const { state } = useLocation();
  if (slow !== null && (state as { over?: number } | null)?.over === slow) throw never;
  const [open, setOpen] = useState(false);
  return open ? <Form onClose={() => setOpen(false)} /> : <button type="button" onClick={() => setOpen(true)}>Open</button>;
};
const popped = () => new Promise((done) => window.addEventListener('popstate', done, { once: true }));
const over = () => (window.history.state as { usr?: { over?: number } } | null)?.usr?.over ?? 0;
const rest = () => new Promise((done) => setTimeout(done, 60));

// Not in act(): that would draw everything before the next line, which a browser doesn't.
let was: unknown;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeEach(() => {
  was = g.IS_REACT_ACT_ENVIRONMENT;
  g.IS_REACT_ACT_ENVIRONMENT = false;
  configure({ eventWrapper: (cb) => cb() as never });
  window.history.pushState(null, '', '/page');
});
afterEach(() => {
  cleanup();
  slow = null;
  g.IS_REACT_ACT_ENVIRONMENT = was as boolean;
});
const start = async () => {
  render(<BrowserRouter><Suspense><Page /></Suspense></BrowserRouter>);
  fireEvent.click(await screen.findByText('Open'));
  await screen.findByRole('dialog');
};
const closedOnThePage = async () => {
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await rest();
  expect(over()).toBe(0);
  expect(window.location.pathname).toBe('/page');
};

it('Back before the router has drawn the new place closes it all the same', async () => {
  slow = 1;
  await start();
  await waitFor(() => expect(over()).toBe(1));
  window.history.back();
  await popped();
  await closedOnThePage();
});

it('Back together with our own going back over the steps closes it', async () => {
  await start();
  await rest();
  fireEvent.click(screen.getByText('To the last step'));
  await rest();
  expect(over()).toBe(3);
  // Ours is on its way (to 1); the person's comes right after it.
  slow = 1;
  fireEvent.click(screen.getByText('Done'));
  await popped();
  window.history.back();
  await popped();
  await closedOnThePage();
});

it('leaving the page with what is over it: its places go first, and Back never meets the page again', async () => {
  window.history.replaceState(null, '', '/list');
  window.history.pushState(null, '', '/page');
  await start();
  await rest();
  expect(over()).toBe(1);
  onceOnThePage(() => window.history.replaceState(null, '', '/gone-to'));
  // It waits for the window to close.
  await rest();
  expect(window.location.pathname).toBe('/page');
  fireEvent.click(screen.getByText('Close'));
  await rest();
  expect(window.location.pathname).toBe('/gone-to');
  window.history.back();
  await popped();
  expect(window.location.pathname).toBe('/list');
});

it('with nothing open it leaves at once', async () => {
  render(<BrowserRouter><Suspense><Page /></Suspense></BrowserRouter>);
  await rest();
  let left = false;
  onceOnThePage(() => (left = true));
  await rest();
  expect(left).toBe(true);
});
