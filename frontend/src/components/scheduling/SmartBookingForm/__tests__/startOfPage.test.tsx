import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusTrap } from '@/components/home/FocusTrap';
import { useSamePlace } from '@/hooks/useSamePlace';
import { at, cancelled, done, INSTRUCTORS, mia, openForm, phoneBack, pick, press, setOpen, settle } from '@/test/booking';
import { installSchool, lesson, removeSchool, school, setWidth } from '@/test/studentsPage';
import type { Lesson } from '@/types';
import { focusedOnStart, startPageOver } from '@/utils/startOfPage';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// Where the page is after the form is gone (docs/ARCHITECTURE.md §120). jsdom
// doesn't scroll by itself: start-of-page.spec.ts does the same in a browser.
let page: HTMLElement;
const draw = (html: string) => {
  page.innerHTML = html;
  page.scrollTop = 640;
};
/** Everything that gets the focus on the page. */
let focused: string[];
const note = ({ target }: FocusEvent) => {
  if (page.contains(target as Node)) focused.push((target as HTMLElement).textContent!);
};

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  setOpen([at('2026-12-29', '10:00'), at('2026-12-30', '17:00')]);
  setWidth(375);
  page = document.body.appendChild(document.createElement('main'));
  draw('<h1 tabindex="-1">The page</h1>');
  focused = [];
  document.addEventListener('focusin', note);
});
afterEach(() => {
  document.removeEventListener('focusin', note);
  cleanup();
  removeSchool();
  // Nothing is left over for the next one.
  page.remove();
  focusedOnStart();
});

const open = async (props: Parameters<typeof openForm>[0] = {}) => {
  await openForm({ preselectedStudent: mia(), ...props });
  page.scrollTop = 640;
};
const book = async (time: RegExp) => {
  await pick(time);
  await press('Continue');
  await press('Book without payment');
  await settle();
};
const escape = () => act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
const atItsStart = async () => {
  expect(page.scrollTop).toBe(0);
  await settle();
  expect(page.scrollTop).toBe(0);
  expect(screen.getByRole('heading', { name: 'The page' })).toHaveFocus();
  expect(focused).toEqual(['The page']);
};

describe('the form is closed', () => {
  it.each([
    ['Done', () => press('Done'), 375],
    ['the X', () => press('Close'), 800],
    ['Escape', escape, 375],
    ["the phone's Back", phoneBack, 375],
  ])('after a booking, with %s: at the start, with the focus on the heading, once', async (_, leave, width) => {
    setWidth(width);
    await open();
    await book(/^10:00/);
    expect(page.scrollTop).toBe(640);
    await leave();
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    await atItsStart();
  });

  it.each([['Escape', escape], ["the phone's Back", phoneBack], ['the X', () => press('Close')]])(
    'without a booking, with %s: where it was, and the focus is not on the heading', async (_, leave) => {
      await open();
      await leave();
      await settle();
      expect(cancelled).toHaveBeenCalledTimes(1);
      expect(page.scrollTop).toBe(640);
      expect(focused).toEqual([]);
    }
  );

  it('after "Book another lesson" that is then given up: at the start, and nobody is told of a second one', async () => {
    await open();
    await book(/^10:00/);
    await press('Book another');
    await settle();
    expect(page.scrollTop).toBe(640);
    await escape();
    await settle();
    expect([done.mock.calls.length, cancelled.mock.calls.length]).toEqual([0, 1]);
    await atItsStart();
  });

  it('after a booking that was refused: where it was', async () => {
    await open();
    school.answers['POST /lessons'] = () => { throw new Error('refused'); };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    await book(/^10:00/);
    quiet.mockRestore();
    await act(async () => screen.getByRole('button', { name: 'Back' }).click());
    await act(async () => screen.getByRole('button', { name: 'Close' }).click());
    await act(async () => screen.getByRole('button', { name: 'Leave' }).click());
    await settle();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(page.scrollTop).toBe(640);
  });

  it('after a move', async () => {
    const existingLesson = lesson('2026-12-28', 'scheduled', { studentId: mia().id }) as unknown as Lesson;
    await open({ existingLesson });
    await pick(/^10:00/);
    await press('Move the lesson');
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    await atItsStart();
  });
});

describe('what goes to its start', () => {
  it('Side by side: the student, not the list or the page', () => {
    draw('<h1 tabindex="-1">Students</h1><div id="list"></div><div id="student" data-starts-over><h2 tabindex="-1">Mia</h2></div>');
    const [list, student] = ['list', 'student'].map((id) => document.getElementById(id)!);
    list.scrollTop = student.scrollTop = 300;
    startPageOver();
    expect([page.scrollTop, list.scrollTop, student.scrollTop]).toEqual([640, 300, 0]);
    expect(focusedOnStart()).toBe(true);
    expect(focused).toEqual(['Mia']);
  });

  it('a dialog that stays open keeps the focus; the heading gets it when that one closes', () => {
    startPageOver();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    expect([page.scrollTop, focusedOnStart(), focused]).toEqual([0, false, []]);
    dialog.remove();
    expect([focusedOnStart(), focused]).toEqual([true, ['The page']]);
  });

  it('once: the next dialog gives the focus back as always', () => {
    startPageOver();
    focusedOnStart();
    (document.activeElement as HTMLElement).blur();
    expect(focusedOnStart()).toBe(false);
  });

  it('not on another page than the one it was booked from', () => {
    startPageOver();
    const before = window.location.pathname;
    window.history.pushState(null, '', '/another');
    expect(focusedOnStart()).toBe(false);
    window.history.replaceState(null, '', before);
    expect(focusedOnStart()).toBe(false);
  });
});

it('useSamePlace, still on its way to the old place, lets go', async () => {
  page.remove();
  const Page = () => {
    const ref = useRef<HTMLDivElement>(null);
    const [n, setN] = useSamePlace(ref, 0);
    return <main><div ref={ref}><h1 tabIndex={-1}>The page</h1><button onClick={() => setN(n + 1)}>Loaded</button></div></main>;
  };
  // Too short to be as far down as it was, until its lists are in.
  let longest = 5000;
  const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
  const tops = new WeakMap<Element, number>();
  Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get() { return tops.get(this) ?? 0; }, set(y) { tops.set(this, Math.min(y, longest)); } });
  const show = () => render(<MemoryRouter><Page /></MemoryRouter>);
  const first = show();
  page = screen.getByRole('main');
  page.scrollTop = 640;
  first.unmount();
  longest = 100;
  show();
  page = screen.getByRole('main');
  expect(page.scrollTop).toBe(100);
  startPageOver();
  longest = 5000;
  // Not with the pointer on the page: that alone would let go.
  await act(async () => screen.getByRole('button', { name: 'Loaded' }).click());
  expect(page.scrollTop).toBe(0);
  Object.defineProperty(Element.prototype, 'scrollTop', own);
});

it('opening any dialog leaves the page where it is, and only a "still" one does so when it closes', async () => {
  const button = document.body.appendChild(document.createElement('button'));
  const calls = vi.spyOn(HTMLElement.prototype, 'focus');
  for (const still of [true, false]) {
    button.focus();
    calls.mockClear();
    const Dialog = () => <FocusTrap label="A dialog" fallbackRef={useRef(null)} still={still}>words</FocusTrap>;
    render(<Dialog />).unmount();
    await settle();
    expect(calls.mock.calls).toEqual([[{ preventScroll: true }], [{ preventScroll: still }]]);
  }
  calls.mockRestore();
  button.remove();
});
