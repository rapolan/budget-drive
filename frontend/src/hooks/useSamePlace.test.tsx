import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSamePlace } from './useSamePlace';

// Back on Home where it was left (docs/ARCHITECTURE.md §104), with the real
// browser history: it numbers the places, which a MemoryRouter doesn't.
let navigate: ReturnType<typeof useNavigate>;
/** How far the page can scroll: jsdom draws nothing. */
let longest = 5000;

const Page = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useSamePlace(ref, false);
  return (
    <div ref={ref}>
      <button onClick={() => setOpen(true)}>{open ? 'open' : 'closed'}</button>
    </div>
  );
};
/** Another page that keeps something of its own: words, and not true or false. */
const Payments = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [typed] = useSamePlace(ref, 'nothing typed');
  return <div ref={ref}><p>{typed}</p></div>;
};
const Shell = ({ children }: { children?: React.ReactNode }) => {
  navigate = useNavigate();
  return <main>{children}</main>;
};
const App = () => (
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Shell key="home"><Page /></Shell>} />
      <Route path="/payments" element={<Shell key="payments"><Payments /></Shell>} />
      <Route path="*" element={<Shell key="other" />} />
    </Routes>
  </BrowserRouter>
);

const top = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
beforeEach(() => {
  longest = 5000;
  const at = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get() { return at.get(this) ?? 0; },
    set(y: number) { at.set(this, Math.min(y, longest)); },
  });
  window.history.replaceState(null, '', '/');
  render(<App />);
});
afterEach(() => {
  cleanup();
  Object.defineProperty(Element.prototype, 'scrollTop', top);
});

const main = () => screen.getByRole('main');
const go = (to: string) => act(async () => void navigate(to));
const back = () =>
  act(async () => {
    const popped = new Promise((r) => window.addEventListener('popstate', r, { once: true }));
    navigate(-1);
    await popped;
  });
const leaveAt = async (y: number, to = '/students') => {
  fireEvent.click(screen.getByRole('button'));
  main().scrollTop = y;
  await go(to);
};

describe('useSamePlace', () => {
  it('with Back: as far down, and with the same line open', async () => {
    await leaveAt(640);
    await back();
    expect(main().scrollTop).toBe(640);
    expect(screen.getByRole('button')).toHaveTextContent('open');
  });

  it('with Back over several pages too', async () => {
    await leaveAt(640);
    await go('/payments');
    await back();
    await back();
    expect(main().scrollTop).toBe(640);
  });

  it('with the Home link from the page that was opened from it, but not from further away', async () => {
    await leaveAt(640);
    await go('/');
    expect(main().scrollTop).toBe(640);
    await go('/students');
    await go('/payments');
    await go('/');
    expect(main().scrollTop).toBe(0);
    expect(screen.getByRole('button')).toHaveTextContent('closed');
  });

  it.each([
    ['waits for lists that make the page long enough', () => {}, 640],
    ['but not once somebody has touched the page', () => void fireEvent.pointerDown(main()), 100],
  ])('%s', async (_, touch, ends) => {
    main().scrollTop = 640;
    await go('/students');
    longest = 100;
    await back();
    expect(main().scrollTop).toBe(100);
    longest = 5000;
    touch();
    // Any change of the page.
    fireEvent.click(screen.getByRole('button'));
    expect(main().scrollTop).toBe(ends);
  });

  // Students, a student, and then Payments in the menu: the page crashed on what Students had kept.
  it('one page never gets what another one kept', async () => {
    await leaveAt(640);
    await go('/payments');
    expect(screen.getByText('nothing typed')).toBeInTheDocument();
    expect(main().scrollTop).toBe(0);
  });

  it('with Back from another page that keeps its place too', async () => {
    await leaveAt(640, '/payments');
    await back();
    expect(main().scrollTop).toBe(640);
    expect(screen.getByRole('button')).toHaveTextContent('open');
  });
});
