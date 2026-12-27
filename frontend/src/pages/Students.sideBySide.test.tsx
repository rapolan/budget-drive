// Students, Side by side (docs/ARCHITECTURE.md §115): the list on the left,
// the open student on the right. Over the same fake server as the other tests.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asked, book, btw, call, change, fee, feeFlag, guardian, installSchool, lesson, lessonOn, minor, money, openAt, pay, quiet, removeSchool, row, school, sent, setWidth, writes,
  type Row,
} from '@/test/studentsPage';
import type { HomeRole } from '@/test/homePage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

// The forms have tests of their own: here, only who they are opened for.
vi.mock('@/components/students/StudentModal', () => ({
  StudentModal: ({ student, onClose }: Record<string, any>) => <div data-testid="record"><p>Record of {student?.fullName ?? 'a new student'}</p><button type="button" onClick={onClose}>Close record</button></div>,
}));
vi.mock('@/components/scheduling/SmartBookingForm', () => ({
  SmartBookingForm: ({ preselectedStudent, existingLesson, onBookingComplete, onCancel }: Record<string, any>) => (
    <div data-testid="booking" data-lesson={existingLesson?.id}>
      <p>Booking for {preselectedStudent?.fullName}</p>
      <button type="button" onClick={() => onBookingComplete('l-new')}>Book it</button>
      <button type="button" onClick={onCancel}>Cancel booking</button>
    </div>
  ),
}));
vi.mock('@/components/payments/PaymentModal', () => ({
  PaymentModal: ({ isOpen, student, onClose }: Record<string, any>) => isOpen && <div data-testid="payment"><input aria-label="Amount" /><p>Payment of {student.fullName}</p><button type="button" onClick={onClose}>Close payment</button></div>,
}));
vi.mock('@/components/payments/PaymentHistoryModal', () => ({ PaymentHistoryModal: ({ isOpen, student }: Record<string, any>) => isOpen && <p>Every payment of {student.fullName}</p> }));
vi.mock('@/components/lessons/LessonDetailsPanel', () => ({ LessonDetailsPanel: ({ lesson: l }: Record<string, any>) => <p>Details of {l.id}</p> }));
vi.mock('@/components/guardians/GuardianModal', () => ({ GuardianModal: ({ guardian: g }: Record<string, any>) => <p>Guardian record of {g?.firstName}</p> }));

const pages = { '/students': StudentsPage, '/students/:id': StudentPage };
const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const idOf = (name: string) => `s-${name.toLowerCase().replace(/\W+/g, '-')}`;
const switchTo = (view: string) => press(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: view }));
const views = () => within(screen.getByRole('group', { name: 'View' })).getAllByRole('button').map((b) => b.textContent);
const chosen = () => within(screen.getByRole('group', { name: 'View' })).getByRole('button', { pressed: true }).textContent;

const list = () => screen.getByTestId('side-list');
const right = () => screen.getByTestId('side-student');
const rows = () => [...list().querySelectorAll<HTMLButtonElement>('button[data-student]')];
const names = () => rows().map((r) => within(r).getByTestId('name').textContent);
const picked = () => rows().filter((r) => r.getAttribute('aria-current') === 'true').map((r) => within(r).getByTestId('name').textContent);
const rowOf = (name: string) => rows().find((r) => within(r).getByTestId('name').textContent === name)!;
/** The name on the right, there before anything else of the student is. */
const openName = () => within(right()).getAllByRole('heading', { level: 2 })[0].textContent;
const isOpen = (name: string) => waitFor(() => {
  expect(openName()).toBe(name);
  expect(within(right()).getByTestId('who')).toBeInTheDocument();
});
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"], .animate-pulse')).toBeNull());
/** Whose own data was asked for, in order. */
const loaded = () => school.calls.map((c) => c.call.match(/^GET \/students\/([^/]+)\/overview$/)?.[1]).filter(Boolean);
const about = (id: string) => school.calls.filter((c) => c.call.includes(id));
const key = (name: string, times = 1) => {
  for (let i = 0; i < times; i++) fireEvent.keyDown(document.activeElement!, { key: name });
};
const pause = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const hold = () => {
  let release!: () => void;
  const until = new Promise<void>((r) => (release = r));
  return { until, release: () => act(async () => release()) };
};
const kept = () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, window.location.href, window.history.state]);

/** Four to do, two on track, one quiet; each with a phone number of their own. */
const cast = (): Row[] => [
  row('Jordan Vance', { ...call({ code: 'no_show', date: '2026-12-22' }), phone: '(555) 010-0101' }),
  row('Samuel Ward', { ...pay(450, true), phone: '(555) 010-0102' }),
  row('Priya Anand', {
    ...minor, ...btw(1, 3), ...fee(50), balance: money({ credit: 300 }), phone: '(555) 010-0103',
    nextLesson: { ...lessonOn('2026-12-26', '09:00:00'), id: 'l-2026-12-26' }, scheduledLessons: 1,
  }),
  row('Layla Cook', { ...book(), phone: '(555) 010-0104' }),
  row('Tia Track', { phone: '(555) 010-0105' }),
  row('Theo Track', { phone: '(555) 010-0106' }),
  row('Quinn Quiet', { ...quiet(), phone: '(555) 010-0107' }),
];
const open = async (at: Parameters<typeof openAt>[1] = '/students') => {
  localStorage.setItem('students_view', 'side');
  const view = openAt(pages, at);
  await screen.findByTestId('side-list');
  return view;
};

beforeEach(() => {
  installSchool();
  setWidth(1366);
  school.rows = cast();
  school.guardians[idOf('Priya Anand')] = [guardian('Asha', '(555) 010-0009', { isPrimary: true })];
  school.fees[idOf('Priya Anand')] = [feeFlag(50)];
  school.lessons[idOf('Priya Anand')] = [lesson('2026-12-26', 'scheduled'), lesson('2026-12-19', 'completed')];
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.useRealTimers();
});

describe('the view switch', () => {
  it('Cards, Side by side, List; the first time it is Cards', async () => {
    openAt(pages, '/students');
    await screen.findByText('Jordan Vance');
    expect(views()).toEqual(['Cards', 'Side by side', 'List']);
    expect(chosen()).toBe('Cards');
    await switchTo('Side by side');
    expect(chosen()).toBe('Side by side');
    expect(list()).toBeInTheDocument();
  });

  it('is offered from 1200px, not at 1199px', async () => {
    setWidth(1199);
    openAt(pages, '/students');
    await screen.findByText('Jordan Vance');
    expect(views()).toEqual(['Cards', 'List']);
    cleanup();
    setWidth(1200);
    openAt(pages, '/students');
    expect(views()).toEqual(['Cards', 'Side by side', 'List']);
  });

  it('is remembered; Cards while it is narrower, without forgetting it, and Side by side again when wide', async () => {
    openAt(pages, '/students');
    await screen.findByText('Jordan Vance');
    await switchTo('Side by side');
    const remembered = localStorage.getItem('students_view');
    cleanup();
    openAt(pages, '/students');
    await screen.findByTestId('side-list');
    act(() => setWidth(1100));
    expect(screen.queryByTestId('side-list')).toBeNull();
    expect(chosen()).toBe('Cards');
    expect(localStorage.getItem('students_view')).toBe(remembered);
    act(() => setWidth(375));
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    act(() => setWidth(1366));
    expect(await screen.findByTestId('side-list')).toBeInTheDocument();
    expect(chosen()).toBe('Side by side');
  });

  it('a narrower window does not take a panel away with what was typed in it', async () => {
    await open();
    await isOpen('Jordan Vance');
    await press(within(right()).getByRole('button', { name: 'Edit notes' }));
    const notes = within(await screen.findByRole('dialog', { name: /notes/i })).getByRole('textbox');
    await user().type(notes, 'Call after six');
    act(() => setWidth(1024));
    expect(screen.getByRole('textbox', { name: /notes/i })).toHaveValue('Call after six');
  });
});

describe('the list', () => {
  it('has the groups, counts and order of the cards, Quiet folded, from the one query', async () => {
    await open();
    await isOpen('Jordan Vance');
    expect(within(list()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Next step 4', 'On track 2', expect.stringMatching(/^Quiet 1/)]);
    expect(names()).toEqual(['Jordan Vance', 'Samuel Ward', 'Priya Anand', 'Layla Cook', 'Tia Track', 'Theo Track']);
    expect(asked()).toHaveLength(1);
    await press(within(list()).getByRole('button', { name: /^Quiet/ }));
    await waitFor(() => expect(names()).toContain('Quinn Quiet'));
    expect(asked().slice(-1)[0]).toMatchObject({ group: 'quiet' });
  });

  it('a row is the ring, the name, the line and the money; amber is on the words, never on the row', async () => {
    await open();
    await isOpen('Jordan Vance');
    const jordan = rowOf('Jordan Vance');
    expect(within(jordan).getByRole('img', { name: '2 of 6 driving hours' })).toHaveTextContent(/^2\/6$/);
    // No room for "hours" in the small ring: the row names them.
    expect(within(jordan).getByTestId('lessons')).toHaveTextContent('2 of 6 hours, 1 lesson done, 2 to go');
    expect(within(jordan).getByTestId('line')).toHaveTextContent('No-show Dec 22');
    expect(within(jordan).getByTestId('line').className).toContain('status-warning-text');
    expect(within(jordan).getByTestId('money').className).not.toContain('warning');
    expect(within(rowOf('Samuel Ward')).getByTestId('money').className).toContain('status-warning-text');
    for (const r of rows()) expect(r.className + r.closest('li')!.className).not.toContain('warning');
    // One button to a row: what to do is on the right.
    for (const li of within(list()).getAllByRole('listitem')) expect(within(li).getAllByRole('button')).toHaveLength(1);
    expect(jordan.className).toMatch(/min-h-\[(4[4-9]|[5-9]\d)px\]/);
  });

  it('the open one has the accent background and aria-current', async () => {
    await open();
    await isOpen('Jordan Vance');
    expect(picked()).toEqual(['Jordan Vance']);
    expect(rowOf('Jordan Vance').className).toContain('bg-accent-soft');
    expect(rowOf('Samuel Ward').className).not.toContain('bg-accent-soft');
  });

  it('Show more brings the next ones', async () => {
    school.rows = Array.from({ length: 60 }, (_, i) => row(`Nina ${i + 1}`, book()));
    await open();
    await isOpen('Nina 1');
    expect(rows()).toHaveLength(50);
    await press(within(list()).getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(rows()).toHaveLength(60));
    expect(openName()).toBe('Nina 1');
  });
});

describe('opening a student', () => {
  it('the first in the list is open by itself; nobody in the list: "Choose a student"', async () => {
    await open();
    await isOpen('Jordan Vance');
    expect(loaded()).toEqual([idOf('Jordan Vance')]);
    cleanup();
    school.rows = [];
    await open();
    expect(await within(right()).findByText('Choose a student')).toBeInTheDocument();
    expect(await within(list()).findByRole('heading', { name: 'No students yet' })).toBeInTheDocument();
  });

  it('a click opens at once, and takes the focus nowhere else', async () => {
    await open();
    await isOpen('Jordan Vance');
    fireEvent.click(rowOf('Layla Cook'));
    expect(openName()).toBe('Layla Cook');
    await act(async () => undefined);
    expect(loaded()).toEqual([idOf('Jordan Vance'), idOf('Layla Cook')]);
    cleanup();
    await open();
    await isOpen('Jordan Vance');
    await press(rowOf('Layla Cook'));
    await isOpen('Layla Cook');
    await settled();
    expect(rowOf('Layla Cook')).toHaveFocus();
    expect(picked()).toEqual(['Layla Cook']);
  });

  it('Down, Up, End and Home move and open; at the ends they stay', async () => {
    await open();
    await isOpen('Jordan Vance');
    act(() => rowOf('Jordan Vance').focus());
    const at = (name: string) => {
      expect(rowOf(name)).toHaveFocus();
      expect(picked()).toEqual([name]);
      expect(openName()).toBe(name);
    };
    key('ArrowUp'); at('Jordan Vance');
    key('ArrowDown'); at('Samuel Ward');
    key('ArrowDown', 3); at('Tia Track'); // over the heading in between
    key('ArrowUp'); at('Layla Cook');
    key('End'); at('Theo Track');
    key('ArrowDown'); at('Theo Track');
    key('Home'); at('Jordan Vance');
    key('End');
    await isOpen('Theo Track');
    expect(rowOf('Theo Track')).toHaveFocus();
  });

  it('Tab leaves the list: one stop for all the rows', async () => {
    await open();
    await isOpen('Jordan Vance');
    await press(rowOf('Priya Anand'));
    expect(rows().filter((r) => r.tabIndex === 0)).toEqual([rowOf('Priya Anand')]);
    await user().tab();
    expect(rows()).not.toContain(document.activeElement);
  });

  it('ten fast Down presses load only the last one, after the last key', async () => {
    school.rows = Array.from({ length: 12 }, (_, i) => row(`Nina ${i + 1}`, book()));
    await open();
    await isOpen('Nina 1');
    await settled();
    const before = school.calls.length;
    act(() => rowOf('Nina 1').focus());
    for (let i = 0; i < 10; i++) {
      key('ArrowDown');
      await pause(20);
    }
    expect(openName()).toBe('Nina 11');
    await pause(150);
    expect(school.calls.length).toBe(before);
    await isOpen('Nina 11');
    await settled();
    expect(loaded()).toEqual([idOf('Nina 1'), idOf('Nina 11')]);
    for (let n = 2; n <= 10; n++) expect(about(`${idOf(`Nina ${n}`)}`).filter((c) => c.call.split('/').includes(idOf(`Nina ${n}`)))).toEqual([]);
  });

  it('a click right after a key does not wait', async () => {
    await open();
    await isOpen('Jordan Vance');
    act(() => rowOf('Jordan Vance').focus());
    key('ArrowDown');
    fireEvent.click(rowOf('Layla Cook'));
    await act(async () => undefined);
    expect(loaded()).toEqual([idOf('Jordan Vance'), idOf('Layla Cook')]);
    await pause(400);
    expect(loaded()).toHaveLength(2);
  });

  it('a click on the row the keys are on opens it at once', async () => {
    await open();
    await isOpen('Jordan Vance');
    act(() => rowOf('Jordan Vance').focus());
    key('ArrowDown');
    fireEvent.click(rowOf('Samuel Ward'));
    await act(async () => undefined);
    expect(loaded()).toEqual([idOf('Jordan Vance'), idOf('Samuel Ward')]);
  });

  it('a screen reader hears who opened, once', async () => {
    await open();
    await isOpen('Jordan Vance');
    const said = () => screen.getByTestId('opened').textContent;
    expect(screen.getByTestId('opened')).toHaveAttribute('role', 'status');
    expect(said()).toContain('Jordan Vance');
    act(() => rowOf('Jordan Vance').focus());
    key('ArrowDown', 2);
    expect(said()).toBe('');
    await isOpen('Priya Anand');
    expect(said()).toContain('Priya Anand');
  });
});

describe('never one student under the name of another', () => {
  /** Looks after every change of the page, also the ones that last only a moment. */
  const watch = () => {
    const wrong: string[] = [];
    const look = () => {
      const detail = screen.queryByTestId('side-student');
      const name = detail?.querySelector('h2')?.textContent;
      for (const r of school.rows) if (name && name !== r.fullName && detail!.textContent!.includes(r.phone!)) wrong.push(`${r.fullName}'s number under ${name}`);
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    return { wrong, stop: () => observer.disconnect() };
  };

  it('a slow answer for the first, after choosing the second', async () => {
    await open();
    await isOpen('Jordan Vance');
    const seen = watch();
    const slow = hold();
    school.holdWhen = (called) => (called.includes(idOf('Samuel Ward')) ? slow.until : undefined);
    fireEvent.click(rowOf('Samuel Ward'));
    await pause(20);
    // The name from the list, and nothing of anybody.
    expect(openName()).toBe('Samuel Ward');
    expect(within(right()).getByRole('status', { name: 'Loading the student' })).toBeInTheDocument();
    expect(right()).not.toHaveTextContent('(555) 010');
    fireEvent.click(rowOf('Layla Cook'));
    await isOpen('Layla Cook');
    await slow.release();
    await pause(50);
    expect(openName()).toBe('Layla Cook');
    expect(right()).toHaveTextContent('(555) 010-0104');
    expect(right()).not.toHaveTextContent('(555) 010-0102');
    // And back to the first: now it is here.
    fireEvent.click(rowOf('Samuel Ward'));
    await isOpen('Samuel Ward');
    expect(right()).toHaveTextContent('(555) 010-0102');
    seen.stop();
    expect(seen.wrong).toEqual([]);
  });

  it('through the whole list with the keys, there and back', async () => {
    await open();
    await isOpen('Jordan Vance');
    const seen = watch();
    act(() => rowOf('Jordan Vance').focus());
    key('ArrowDown', 3);
    await isOpen('Layla Cook');
    key('ArrowUp', 3);
    await isOpen('Jordan Vance');
    seen.stop();
    expect(seen.wrong).toEqual([]);
  });
});

describe('the student, beside the list', () => {
  const pick = async (name: string) => {
    await open();
    await isOpen('Jordan Vance');
    fireEvent.click(rowOf(name));
    await isOpen(name);
    await settled();
  };
  const part = (name: string) => within(right()).getByRole('region', { name });

  it('the one h1 is Students; the name is an h2 and the parts are h3', async () => {
    await pick('Priya Anand');
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Students']);
    expect(within(right()).getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Priya Anand']);
    const h3 = within(right()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(h3).toEqual(['Next lesson', 'Balance', 'Mother', 'Lessons', 'Notes', 'Payments', 'History', 'Contact and address', 'Permit and DMV', 'Programs']);
    expect(within(part('Lessons')).getAllByRole('heading', { level: 4 }).length).toBeGreaterThan(0);
  });

  it('no Back; "Open the full page" goes there', async () => {
    await pick('Priya Anand');
    expect(within(right()).queryByRole('button', { name: 'Back' })).toBeNull();
    const full = within(right()).getByRole('button', { name: 'Open the full page' });
    expect(full).toHaveAttribute('title', 'Open the full page');
    await press(full);
    expect(await screen.findByRole('heading', { level: 1, name: 'Priya Anand' })).toBeInTheDocument();
  });

  it('Reschedule is under the next lesson and not in its row; on the full page it stays in the row', async () => {
    await pick('Priya Anand');
    expect(within(part('Lessons')).queryByRole('button', { name: /Reschedule/ })).toBeNull();
    await press(within(part('Next lesson')).getByRole('button', { name: /^Reschedule/ }));
    expect(await screen.findByTestId('booking')).toHaveAttribute('data-lesson', 'l-2026-12-26');
    await press(button('Cancel booking'));
    await press(button('Open the full page'));
    await screen.findByRole('heading', { level: 1, name: 'Priya Anand' });
    await settled();
    expect(within(screen.getByRole('region', { name: 'Next lesson' })).queryByRole('button', { name: /^Reschedule/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Lessons' })).getByRole('button', { name: /^Reschedule/ })).toBeInTheDocument();
  });

  it('a later lesson keeps its own Reschedule', async () => {
    school.lessons[idOf('Priya Anand')].push(lesson('2026-12-30', 'scheduled'));
    await pick('Priya Anand');
    expect(within(part('Lessons')).getAllByRole('button', { name: /^Reschedule/ })).toHaveLength(1);
    expect(within(part('Lessons')).getByRole('button', { name: /^Reschedule, Wed, Dec 30/ })).toBeInTheDocument();
  });

  it('payment, fee, all payments, call and the lesson open for the student who is open', async () => {
    await pick('Priya Anand');
    await press(within(right()).getByRole('button', { name: 'Take a payment' }));
    expect(await screen.findByText('Payment of Priya Anand')).toBeInTheDocument();
    await press(button('Close payment'));
    await press(within(right()).getByRole('button', { name: 'See fee' }));
    expect(await screen.findByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    await press(button('Close'));
    expect(within(right()).getByRole('link', { name: 'Call Asha Lee' })).toHaveAttribute('href', 'tel:5550100009');
    expect(within(right()).getByRole('link', { name: 'Text Asha Lee' })).toBeInTheDocument();
    await press(within(right()).getByRole('button', { name: /^Open lesson/ }));
    expect(await screen.findByText('Details of l-2026-12-26')).toBeInTheDocument();
  });

  it.each<[HomeRole, string[], string[]]>([
    ['owner', ['Take a payment', 'Book a lesson', 'Edit notes', 'Refund credit'], ['Delete', 'Waive fees', 'Mark fees paid', 'Edit']],
    ['admin', ['Take a payment', 'Book a lesson', 'Edit notes', 'Refund credit'], ['Delete', 'Waive fees', 'Mark fees paid', 'Edit']],
    ['staff', ['Take a payment', 'Book a lesson', 'Edit notes', 'Request credit refund'], ['Mark fees paid', 'Edit']],
  ])('%s sees what they may do', async (role, buttons, menu) => {
    school.role = role;
    await pick('Priya Anand');
    for (const name of buttons) expect(within(right()).getByRole('button', { name })).toBeInTheDocument();
    await press(within(right()).getByRole('button', { name: 'More actions for Priya Anand' }));
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent);
    expect(items).toEqual(expect.arrayContaining(menu));
    if (role === 'staff') for (const no of ['Delete', 'Waive fees', 'Drop student']) expect(items).not.toContain(no);
    expect(school.refused).toEqual([]);
  });

  it('a viewer reads, and nothing is refused', async () => {
    school.role = 'viewer';
    await pick('Priya Anand');
    for (const name of [/^Take a payment/, /^Book/, /^Edit/, /^Reschedule/]) expect(within(right()).queryByRole('button', { name })).toBeNull();
    expect(within(right()).queryByRole('region', { name: 'Balance' })).toBeNull();
    expect(school.refused).toEqual([]);
  });

  it('unsaved words in a panel: it still asks', async () => {
    await pick('Layla Cook');
    await press(within(right()).getByRole('button', { name: 'Edit notes' }));
    const panel = await screen.findByRole('dialog', { name: /notes/i });
    await user().type(within(panel).getByRole('textbox'), 'Hello');
    await press(within(panel).getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeInTheDocument();
    expect(openName()).toBe('Layla Cook');
  });

  it('a double click on Save sends one request, and both sides show the new state', async () => {
    school.after[`PUT /students/${idOf('Layla Cook')}`] = (body) => change('Layla Cook', body);
    await pick('Layla Cook');
    await press(within(right()).getByRole('button', { name: 'Edit contact and address' }));
    const panel = await screen.findByRole('dialog', { name: 'Edit contact and address' });
    const [first] = within(panel).getAllByRole('textbox', { name: /first name/i });
    await user().clear(first);
    await user().type(first, 'Leila');
    const save = within(panel).getByRole('button', { name: 'Save' });
    act(() => {
      save.click();
      save.click();
    });
    await waitFor(() => expect(names()).toContain('Leila Cook'));
    await waitFor(() => expect(openName()).toBe('Leila Cook'));
    expect(writes()).toEqual([`PUT /students/${idOf('Layla Cook')}`]);
  });

  it('a double click on "Mark as contacted" sends one request', async () => {
    await pick('Jordan Vance');
    const mark = within(right()).getByRole('button', { name: 'Mark as contacted' });
    act(() => {
      mark.click();
      mark.click();
    });
    await waitFor(() => expect(writes()).toHaveLength(1));
    await settled();
    expect(writes()).toHaveLength(1);
  });
});

describe('who stays open', () => {
  const bookLayla = async () => {
    await press(within(right()).getByRole('button', { name: 'Book a lesson' }));
    await screen.findByText('Booking for Layla Cook');
    change('Layla Cook', { nextStep: null, reason: null, group: 'track', fits: {}, nextLesson: lessonOn('2026-12-28'), scheduledLessons: 1 });
    await press(button('Book it'));
  };

  it('booked under "To book": the row goes, the counts are right, and the student stays', async () => {
    await open();
    await press(await screen.findByRole('button', { name: 'To book 2' }));
    await waitFor(() => expect(names()).toEqual(['Jordan Vance', 'Layla Cook']));
    fireEvent.click(rowOf('Layla Cook'));
    await isOpen('Layla Cook');
    await bookLayla();
    await waitFor(() => expect(names()).toEqual(['Jordan Vance']));
    expect(button('To book 1')).toHaveAttribute('aria-pressed', 'true');
    expect(within(list()).getByRole('heading', { level: 2 })).toHaveTextContent('To book 1');
    await waitFor(() => expect(within(right()).getByRole('region', { name: 'Next lesson' })).toHaveTextContent('Mon, Dec 28'));
    expect(openName()).toBe('Layla Cook');
    expect(picked()).toEqual([]);
    // Also after the list was read once more, and there is still a way in with Tab.
    await pause(50);
    expect(openName()).toBe('Layla Cook');
    expect(rowOf('Jordan Vance').tabIndex).toBe(0);
    await press(rowOf('Jordan Vance'));
    await isOpen('Jordan Vance');
  });

  it('also when they were the last one there', async () => {
    school.rows = [cast()[3]];
    await open();
    await press(await screen.findByRole('button', { name: 'To book 1' }));
    await isOpen('Layla Cook');
    await bookLayla();
    expect(await within(list()).findByRole('heading', { name: 'Nobody to book' })).toBeInTheDocument();
    expect(openName()).toBe('Layla Cook');
  });

  it('another filter keeps them if they are in it, and opens the first one if not', async () => {
    await open();
    await isOpen('Jordan Vance');
    fireEvent.click(rowOf('Priya Anand'));
    await isOpen('Priya Anand');
    await press(button(/^To pay/));
    await waitFor(() => expect(names()).toEqual(['Samuel Ward', 'Priya Anand']));
    expect(openName()).toBe('Priya Anand');
    await press(button(/^Follow up/));
    await isOpen('Jordan Vance');
    expect(picked()).toEqual(['Jordan Vance']);
  });

  it('nobody in the new filter: "Choose a student"', async () => {
    school.rows = school.rows.filter((r) => !r.fits.book);
    await open();
    await waitFor(() => expect(right().querySelector('h2')).not.toBeNull());
    await press(button(/^To book/));
    expect(await within(right()).findByText('Choose a student')).toBeInTheDocument();
  });

  const remove = async (name: string) => {
    school.after[`DELETE /students/${idOf(name)}`] = () => { school.rows = school.rows.filter((r) => r.fullName !== name); };
    await press(button(`More actions for ${name}`));
    await press(screen.getByRole('menuitem', { name: 'Delete' }));
    await press(await screen.findByRole('button', { name: /^Delete/ }));
  };

  it('deleted: the next one in the list, and at the end the one before', async () => {
    await open();
    await isOpen('Jordan Vance');
    fireEvent.click(rowOf('Samuel Ward'));
    await isOpen('Samuel Ward');
    await remove('Samuel Ward');
    await isOpen('Priya Anand');
    expect(names()).not.toContain('Samuel Ward');
    expect(rowOf('Priya Anand')).toHaveFocus();
    fireEvent.click(rowOf('Theo Track'));
    await isOpen('Theo Track');
    await remove('Theo Track');
    await isOpen('Tia Track');
  });

  it('deleted on the full page: the next one is open on the way back', async () => {
    await open();
    await isOpen('Jordan Vance');
    fireEvent.click(rowOf('Samuel Ward'));
    await isOpen('Samuel Ward');
    await press(button('Open the full page'));
    await screen.findByRole('heading', { level: 1, name: 'Samuel Ward' });
    await remove('Samuel Ward');
    await screen.findByTestId('side-list');
    await waitFor(() => expect(names()).not.toContain('Samuel Ward'));
    expect(right()).not.toHaveTextContent('Samuel Ward');
    await waitFor(() => expect(within(right()).getByTestId('who')).toBeInTheDocument());
  });

  it('deleted by somebody else meanwhile: it says so, and nobody else opens under it', async () => {
    await open();
    await isOpen('Jordan Vance');
    school.rows = school.rows.filter((r) => r.fullName !== 'Samuel Ward');
    fireEvent.click(rowOf('Samuel Ward'));
    expect(await within(right()).findByText("This student wasn't found")).toBeInTheDocument();
    await waitFor(() => expect(names()).not.toContain('Samuel Ward'));
    expect(within(right()).getByText("This student wasn't found")).toBeInTheDocument();
  });
});

describe('the way back', () => {
  let places = 0;
  const browser = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <BrowserRouter>
          <main>
            <Routes>
              <Route path="/students" element={<StudentsPage />} />
              <Route path="/students/:id" element={<StudentPage />} />
            </Routes>
          </main>
        </BrowserRouter>
      </QueryClientProvider>
    );
  /** jsdom draws nothing, so nothing can scroll there. */
  const top = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
  beforeEach(() => {
    const at = new WeakMap<Element, number>();
    Object.defineProperty(Element.prototype, 'scrollTop', { configurable: true, get() { return at.get(this) ?? 0; }, set(y: number) { at.set(this, y); } });
    // A place in the history that no test before was at.
    places += 10;
    window.history.replaceState({ key: `place-${places}`, idx: places }, '', '/students');
  });
  afterEach(() => {
    Object.defineProperty(Element.prototype, 'scrollTop', top);
    window.history.replaceState(null, '', '/');
  });

  it('choosing adds nothing to the history, the address or the browser’s storage', async () => {
    localStorage.setItem('students_view', 'side');
    browser();
    await isOpen('Jordan Vance');
    const [length, before] = [window.history.length, kept()];
    fireEvent.click(rowOf('Samuel Ward'));
    await isOpen('Samuel Ward');
    act(() => rowOf('Samuel Ward').focus());
    key('ArrowDown');
    await isOpen('Priya Anand');
    expect(window.history.length).toBe(length);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/students');
    expect(kept()).toBe(before);
    expect(kept()).not.toMatch(/priya|samuel|jordan/i);
  });

  it('from the full page: the same view, student and place, with Quiet still open', async () => {
    localStorage.setItem('students_view', 'side');
    browser();
    await isOpen('Jordan Vance');
    await press(within(list()).getByRole('button', { name: /^Quiet/ }));
    await waitFor(() => expect(names()).toContain('Quinn Quiet'));
    fireEvent.click(rowOf('Quinn Quiet'));
    await isOpen('Quinn Quiet');
    screen.getByTestId('side-scroll').scrollTop = 340;
    await press(button('Open the full page'));
    await screen.findByRole('heading', { level: 1, name: 'Quinn Quiet' });
    await press(button('Back'));
    await screen.findByTestId('side-list');
    expect(openName()).toBe('Quinn Quiet');
    expect(picked()).toEqual(['Quinn Quiet']);
    expect(screen.getByTestId('side-scroll').scrollTop).toBe(340);
    await isOpen('Quinn Quiet');
    expect(rowOf('Quinn Quiet')).toHaveFocus();
  });

  it('a student who no longer fits the filter is still the one who is open', async () => {
    localStorage.setItem('students_view', 'side');
    browser();
    await isOpen('Jordan Vance');
    await press(button(/^To book/));
    await waitFor(() => expect(names()).toEqual(['Jordan Vance', 'Layla Cook']));
    fireEvent.click(rowOf('Layla Cook'));
    await isOpen('Layla Cook');
    await press(button('Open the full page'));
    await screen.findByRole('heading', { level: 1, name: 'Layla Cook' });
    change('Layla Cook', { nextStep: null, reason: null, group: 'track', fits: {} });
    await press(button('Back'));
    await waitFor(() => expect(names()).toEqual(['Jordan Vance']));
    await pause(50);
    expect(openName()).toBe('Layla Cook');
  });
});

describe('search', () => {
  const find = async () => {
    school.people = [
      { type: 'student', id: idOf('Theo Track'), name: 'Theo Track', email: 'theo@example.com', phone: '(555) 010-0106', archivedAt: null },
      { type: 'guardian', id: 'g-Asha', name: 'Asha Lee', email: null, phone: '(555) 010-0009', archivedAt: null },
    ];
    school.answers['GET /guardians/g-Asha'] = guardian('Asha', '(555) 010-0009');
    await open();
    await isOpen('Jordan Vance');
    await user().type(screen.getByRole('textbox', { name: 'Search students and guardians' }), 'the');
    await within(list()).findByText('Asha Lee');
  };

  it('shows on the left; a student opens on the right, and the results stay', async () => {
    await find();
    expect(openName()).toBe('Jordan Vance');
    await press(within(list()).getByRole('button', { name: /Theo Track/ }));
    await isOpen('Theo Track');
    expect(within(list()).getByRole('button', { name: /Theo Track/ })).toHaveAttribute('aria-current', 'true');
    expect(within(list()).getByText('Asha Lee')).toBeInTheDocument();
    await press(button('Clear search'));
    await waitFor(() => expect(picked()).toEqual(['Theo Track']));
    expect(openName()).toBe('Theo Track');
  });

  it('a guardian opens their record as before', async () => {
    await find();
    await press(within(list()).getByRole('button', { name: /Asha Lee/ }));
    expect(await screen.findByText('Guardian record of Asha')).toBeInTheDocument();
    expect(openName()).toBe('Jordan Vance');
  });
});

describe('what does not load', () => {
  it('the list: it says so on the left, and "Try again" brings it and opens the first', async () => {
    school.fail['GET /students/overview'] = 500;
    await open();
    expect(await within(list()).findByText(/The students didn't load/)).toBeInTheDocument();
    expect(within(right()).getByText('Choose a student')).toBeInTheDocument();
    school.fail = {};
    await press(within(list()).getByRole('button', { name: 'Try again' }));
    await isOpen('Jordan Vance');
  });

  it('the student: it says so under their name, the list still works, and "Try again" brings them', async () => {
    await open();
    await isOpen('Jordan Vance');
    school.fail[`GET /students/${idOf('Samuel Ward')}/overview`] = 500;
    fireEvent.click(rowOf('Samuel Ward'));
    expect(await within(right()).findByText(/This student didn't load/)).toBeInTheDocument();
    expect(openName()).toBe('Samuel Ward');
    expect(right()).not.toHaveTextContent('(555) 010-0101');
    fireEvent.click(rowOf('Layla Cook'));
    await isOpen('Layla Cook');
    fireEvent.click(rowOf('Samuel Ward'));
    await within(right()).findByText(/This student didn't load/);
    school.fail = {};
    await press(within(right()).getByRole('button', { name: 'Try again' }));
    await isOpen('Samuel Ward');
  });
});

it('Guardians is still there, and comes back to the same student', async () => {
  await open();
  await isOpen('Jordan Vance');
  fireEvent.click(rowOf('Layla Cook'));
  await isOpen('Layla Cook');
  await press(button('Guardians'));
  expect(await screen.findByRole('heading', { level: 1, name: 'Guardians' })).toBeInTheDocument();
  expect(screen.queryByTestId('side-student')).toBeNull();
  await press(button('Back to Students'));
  await isOpen('Layla Cook');
});

it('opening one student asks for no more than nine things', async () => {
  await open();
  await isOpen('Jordan Vance');
  await settled();
  const before = school.calls.length;
  fireEvent.click(rowOf('Priya Anand'));
  await isOpen('Priya Anand');
  await settled();
  expect(school.calls.length - before).toBeLessThanOrEqual(9);
  expect(sent('GET /students/overview')).toHaveLength(1);
});
