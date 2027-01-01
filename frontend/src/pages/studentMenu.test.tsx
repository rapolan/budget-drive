// The "…" menu of a student (docs/ARCHITECTURE.md §126) in all four places it is, over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  book, btw, call, classroom, enrollment, fee, findCard, finish, guardian, installSchool, menuButton, menuButtons, menuPanel, minor, online, openAt, removeSchool,
  row, school, setWidth, writes, type Row,
} from '@/test/studentsPage';
import type { HomeRole } from '@/test/homePage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
// The record has tests of its own: here, only what it is opened with.
vi.mock('@/components/students/StudentModal', async () => {
  const { FocusTrap } = await import('@/components/home/FocusTrap');
  return {
    StudentModal: ({ student, initialTab, onClose, fallbackRef }: Record<string, any>) => (
      <FocusTrap label={`Record, ${initialTab}: ${student.fullName}`} fallbackRef={fallbackRef}>
        <button type="button" onClick={onClose}>Close record</button>
      </FocusTrap>
    ),
  };
});
vi.mock('@/components/scheduling/SmartBookingForm', async () => {
  const { FocusTrap } = await import('@/components/home/FocusTrap');
  return {
    SmartBookingForm: ({ preselectedStudent, onCancel, fallbackRef }: Record<string, any>) => (
      <FocusTrap label={`Booking for ${preselectedStudent.fullName}`} fallbackRef={fallbackRef}>
        <button type="button" onClick={onCancel}>Cancel booking</button>
      </FocusTrap>
    ),
  };
});

let navigate: ReturnType<typeof useNavigate>;
let path = '';
const followed = (Page: React.ComponentType) => () => {
  navigate = useNavigate();
  path = useLocation().pathname;
  return <Page />;
};
const pages = { '/students': followed(StudentsPage), '/students/:id': followed(StudentPage) };
const phoneBack = () => act(async () => navigate(-1));
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 30)); });

const PLACES = ['Their page', 'Side by side', 'Cards', 'List'] as const;
type Place = (typeof PLACES)[number];
const VIEW = { 'Side by side': 'side', Cards: 'cards', List: 'list' } as const;
const onPage = (place: Place) => place === 'Their page' || place === 'Side by side';

const dots = (name: string) => screen.getAllByRole('button', { name: `More actions for ${name}` }).slice(-1)[0];
const press = (el: HTMLElement) => userEvent.click(el);
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
const link = (name: string) => within(menuPanel()).getByRole('link', { name });

/** Goes to where the student is, with everything loaded, and presses the dots. */
async function openIn(place: Place, student: Row, more: Row[] = []) {
  school.rows = [student, ...more];
  if (place === 'Their page') {
    openAt(pages, `/students/${student.id}`, ['/students']);
    await screen.findByRole('heading', { level: 1, name: student.fullName });
  } else {
    localStorage.setItem('students_view', VIEW[place]);
    sessionStorage.setItem('students-filters', JSON.stringify({ status: student.lifecycleStatus }));
    openAt(pages, '/students');
    if (place === 'Side by side') await screen.findByRole('button', { name: `More actions for ${student.fullName}` });
    else await findCard(student.fullName);
  }
  await settle();
  await press(dots(student.fullName));
}

beforeEach(() => {
  installSchool();
  setWidth(1366);
});
afterEach(() => {
  cleanup();
  removeSchool();
  vi.restoreAllMocks();
});

// ---- What is in it ---------------------------------------------------------------

const gone = (status: string, over: object = {}) => ({ lifecycleStatus: status, group: null, closeOutAvailable: false, ...over });
const DONE = { completed: true, status: 'completed' };
const complete = { ...btw(3, 3), progress: { track: 'completed', percentComplete: 100, displayLabel: 'Completed' }, activeEnrollment: { ...btw(3, 3).activeEnrollment, ...DONE } };

interface Case {
  over: Record<string, unknown>;
  /** The cards on top, as "title / under it". */
  tasks?: string[];
  /** Their buttons: for the owner and the admins, and for the staff. */
  todo?: [manager: string[], staff: string[]];
  /** Book is in the menu of the cards and the list. */
  book?: boolean;
  archive?: boolean;
  noShow?: boolean;
  drop?: boolean;
}
const CASES: Record<string, Case> = {
  'a new student with nothing on record': { over: { ...book(), ...btw(0, 3), canDelete: true }, drop: true },
  'a minor in the middle': { over: { ...minor, ...btw(1, 3) }, book: true, drop: true },
  'a minor with all hours done': { over: { ...minor, ...finish() }, tasks: ['All 6 hours done / Behind the wheel'], todo: [['Finish program'], ['Finish program']], book: true, drop: true },
  'an adult who may be done': { over: { ...book(), ...btw(2, 2, 'lessons') }, tasks: ['Lessons done / Behind the wheel'], todo: [['Mark complete'], ['Mark complete']], drop: true },
  'driver education in class, every day attended': { over: { ...minor, ...classroom(4) }, tasks: ['All class days attended / Driver education'], todo: [['Mark complete'], ['Mark complete']], book: true, drop: true },
  'driver education in class, half way': { over: { ...minor, ...classroom(2) }, book: true, drop: true },
  'driver education online': { over: { ...minor, ...online('5.5') }, tasks: ['Online class, 5.5 hours / Driver education'], todo: [['Mark complete'], ['Mark complete']], book: true, drop: true },
  'both programs': {
    over: { ...minor, ...online(null), ...btw(3, 3) },
    tasks: ['All 6 hours done / Behind the wheel', 'Online class / Driver education'],
    todo: [['Finish program, behind the wheel', 'Mark complete, driver education'], ['Finish program, behind the wheel', 'Mark complete, driver education']], book: true, drop: true,
  },
  'one with a fee': { over: { ...minor, ...fee(50) }, tasks: ['$50 owed / No-show fee'], todo: [['Waive', 'Mark paid'], ['Mark paid']], book: true, drop: true },
  'one with a late fee': { over: { ...minor, ...fee(37.5, {}, ['late_cancellation']) }, tasks: ['$37.50 owed / Late cancel fee'], todo: [['Waive', 'Mark paid'], ['Mark paid']], book: true, drop: true },
  'one with two fees': { over: { ...minor, ...fee(100, {}, ['no_show', 'late_cancellation']) }, tasks: ['$100 owed / 2 fees'], todo: [['Waive', 'Mark paid'], ['Mark paid']], book: true, drop: true },
  'a dropped one': { over: gone('dropped', { noShowAlert: { notificationId: 'n-1', date: '2026-12-14' } }), book: true, noShow: true },
  'a completed one': { over: gone('completed', complete), book: true, archive: true },
  'an archived one': { over: gone('archived', { ...complete, archivedAt: '2026-01-15T00:00:00.000Z' }) },
};

describe.each(PLACES)('what is in it: %s', (place) => {
  describe.each(Object.entries(CASES))('%s', (_who, { over, tasks = [], todo = [[], []], book: mayBook, archive, noShow, drop }) => {
    it.each(['owner', 'admin', 'staff', 'viewer'] as HomeRole[])('%s', async (role) => {
      school.role = role;
      const student = row('Sam Student', over);
      if (archive || over.archivedAt) school.enrollments[student.id] = [enrollment(DONE)];
      await openIn(place, student);
      const manager = role === 'owner' || role === 'admin';
      const writer = role !== 'viewer';
      const when = (yes: unknown, name: string) => (yes ? [name] : []);
      expect(menuButtons()).toEqual([
        ...(manager ? todo[0] : writer ? todo[1] : []),
        'Call', 'Text', 'Email',
        // On their page Book has a button, until "Finish program" is there.
        ...when(writer && mayBook && (!onPage(place) || over.nextStep === 'finish'), 'Book a lesson'),
        ...when(writer, 'Edit contact info'),
        ...when(writer, 'Full record'),
        ...when(writer && noShow, 'No-show follow-up'),
        ...when(writer && archive && onPage(place), 'Archive or hold'),
        ...when(manager && drop, 'Drop student'),
        ...when(manager && over.canDelete, 'Delete'),
      ]);
      const cards = within(menuPanel()).getAllByRole('group').map((g) => g.getAttribute('aria-label')).filter((name) => name !== 'Contact');
      expect(cards).toEqual((writer ? tasks : []).map((t) => t.replace(' / ', ', ')));
      // Money is not for a viewer, in no words.
      if (!writer) expect(menuPanel()).not.toHaveTextContent('$');
      expect(school.refused).toEqual([]);
      expect(writes()).toEqual([]);
    });
  });
});

describe('the student on top', () => {
  it.each([
    ['a minor', { ...minor, ...btw(1, 3) }, '2 of 6 driving hours'],
    ['an adult', btw(2, 2, 'lessons'), '2 lessons done'],
    ['a completed one', gone('completed', complete), 'Program completed'],
  ])('on a phone the circle, the name and the words of the card, and X: %s', async (_who, over, words) => {
    setWidth(375);
    await openIn('Their page', row('Sam Student', over));
    expect(within(menuPanel()).getByText('Sam Student')).toBeInTheDocument();
    expect(within(menuPanel()).getByText(words)).toBeInTheDocument();
    await press(menuButton('Close'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dots('Sam Student')).toHaveFocus();
  });

  it.each(PLACES)('on a laptop only the name, and only where many students are near: %s', async (place) => {
    await openIn(place, row('Sam Student'));
    expect(within(menuPanel()).queryAllByText('Sam Student')).toHaveLength(onPage(place) ? 0 : 1);
    expect(menuPanel().querySelector('svg circle')).toBeNull();
    expect(within(menuPanel()).queryByRole('button', { name: 'Close' })).toBeNull();
  });

  it('nothing comes in under the finger: Delete waits for the next time it opens', async () => {
    await openIn('Cards', row('Sam Student'));
    expect(menuButtons()).not.toContain('Delete');
    school.rows = [row('Sam Student', { canDelete: true })];
    // Coming back to the window reads the list again.
    await act(async () => { window.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(menuButtons()).not.toContain('Delete');
  });
});

// ---- Call, Text and Email -----------------------------------------------------------

const people = () => within(menuPanel()).queryAllByRole('listitem').map((li) => li.textContent).filter((t) => /student|mother|father|guardian/i.test(t ?? '') && !/^Drop/.test(t ?? ''));
const mia = (over: object = {}) => row('Mia Stone', { ...minor, ...btw(1, 3), email: 'mia@example.com', phone: '(555) 010-0181', ...over });
const PARENTS = [
  guardian('Bert', '(555) 010-0008', { relationship: 'father', email: 'bert@example.com' }),
  guardian('Asha', '(555) 010-0009', { isPrimary: true, email: 'asha@example.com' }),
];

describe.each([['a phone', 375], ['a laptop', 1366]] as const)('Call, Text and Email on %s', (_what, width) => {
  const phone = width < 1024;
  beforeEach(() => setWidth(width));

  it('opens the people right there: a minor, the guardians first, the primary one on top; the links as they always were', async () => {
    school.guardians['s-mia-stone'] = PARENTS;
    await openIn('Their page', mia());
    expect(menuButton('Call')).toHaveAttribute('aria-expanded', 'false');
    await press(menuButton('Call'));
    expect(menuButton('Call')).toHaveAttribute('aria-expanded', 'true');
    expect(menuButton('Call').className).toMatch(/!bg-primary/);
    const who = phone ? ['AshaMother, (555) 010-0009', 'BertFather, (555) 010-0008', 'MiaStudent, (555) 010-0181'] : ['Asha, mother(555) 010-0009CopyCall', 'Bert, father(555) 010-0008CopyCall', 'Mia, student(555) 010-0181CopyCall'];
    expect(people()).toEqual(who);
    expect(['Call Asha Lee', 'Call Bert Lee', 'Call Mia Stone'].map((n) => link(n).getAttribute('href'))).toEqual(['tel:5550100009', 'tel:5550100008', 'tel:5550100181']);

    await press(menuButton('Text'));
    expect(menuButton('Call')).toHaveAttribute('aria-expanded', 'false');
    expect(['Text Asha Lee', 'Text Mia Stone'].map((n) => link(n).getAttribute('href'))).toEqual(['sms:5550100009', 'sms:5550100181']);
    await press(menuButton('Email'));
    expect(['Email Asha Lee', 'Email Mia Stone'].map((n) => link(n).getAttribute('href'))).toEqual(['mailto:asha@example.com', 'mailto:mia@example.com']);
    // Pressed again: closed, and the menu still there.
    await press(menuButton('Email'));
    expect(within(menuPanel()).queryAllByRole('link')).toEqual([]);
    expect(writes()).toEqual([]);
  });

  it('an adult: only they, and nobody asks for guardians', async () => {
    await openIn('Their page', row('Ada Adult'));
    school.calls = [];
    await press(menuButton('Call'));
    expect(within(menuPanel()).getAllByRole('link')).toHaveLength(1);
    expect(link('Call Ada Adult')).toHaveAttribute('href', 'tel:5550100001');
    expect(school.calls.filter((c) => c.call.endsWith('/guardians'))).toEqual([]);
  });

  it('one without a number is still named, without a button', async () => {
    school.guardians['s-mia-stone'] = [guardian('Asha', null, { email: 'asha@example.com' })];
    await openIn('Cards', mia());
    await press(menuButton('Text'));
    await waitFor(() => expect(people()[0]).toMatch(/Asha.*no phone number/i));
    expect(within(menuPanel()).getAllByRole('link')).toHaveLength(1);
  });

  it.each([
    ['Call', { phone: null }, 'No phone number for the student or a guardian.'],
    ['Email', { email: null }, 'No email address for the student or a guardian.'],
  ])('nobody has one (%s): one line, and Edit contact info beside it', async (way, over, words) => {
    await openIn('Their page', mia(over));
    await press(menuButton(way));
    const line = await within(menuPanel()).findByText(words);
    await press(within(line.parentElement!).getByRole('button', { name: 'Edit contact info' }));
    expect(await dialog('Edit contact and address')).toBeInTheDocument();
  });

  it('nobody has one, for a viewer: the line alone', async () => {
    school.role = 'viewer';
    await openIn('Their page', mia({ phone: null }));
    await press(menuButton('Call'));
    expect(await within(menuPanel()).findByText('No phone number for the student or a guardian.')).toBeInTheDocument();
    expect(menuButtons()).toEqual(['Call', 'Text', 'Email']);
  });

  it('while the guardians load, and when they fail, the student is there already; trying again brings them', async () => {
    let release!: () => void;
    const until = new Promise<void>((r) => (release = r));
    school.guardians['s-mia-stone'] = PARENTS;
    school.holdWhen = (called) => (called === 'GET /students/s-mia-stone/guardians' ? until : undefined);
    school.fail['GET /students/s-mia-stone/guardians'] = 500;
    await openIn('Cards', mia());
    await press(menuButton('Call'));
    expect(link('Call Mia Stone')).toBeInTheDocument();
    expect(within(menuPanel()).getByText('Loading the guardians')).toBeInTheDocument();
    await act(async () => release());
    expect(await within(menuPanel()).findByRole('alert')).toHaveTextContent("The guardians didn't load.");
    expect(link('Call Mia Stone')).toBeInTheDocument();
    school.fail = {};
    await press(menuButton('Try again'));
    await waitFor(() => expect(link('Call Asha Lee')).toBeInTheDocument());
    expect(within(menuPanel()).queryByRole('alert')).toBeNull();
  });

  it('two with the same first name get their full names', async () => {
    school.guardians['s-mia-stone'] = [guardian('mia', '(555) 010-0009'), guardian('Bert', '(555) 010-0008')];
    await openIn('Cards', mia());
    await press(menuButton('Call'));
    await waitFor(() => expect(people()).toHaveLength(3));
    expect(people().map((t) => t!.match(/^(.*?)(,|Mother|Student)/)![1])).toEqual(['mia Lee', 'Bert', 'Mia Stone']);
  });

  it("another student's menu never shows the first one's people", async () => {
    school.guardians['s-mia-stone'] = PARENTS;
    await openIn('Cards', mia(), [row('Noah Quist', { ...minor, phone: '(555) 010-0555' })]);
    await press(menuButton('Call'));
    await waitFor(() => expect(link('Call Asha Lee')).toBeInTheDocument());
    await userEvent.keyboard('{Escape}');
    school.holdWhen = (called) => (called.endsWith('/guardians') ? new Promise(() => undefined) : undefined);
    await press(dots('Noah Quist'));
    // Closed again, too: whoever comes next presses for themselves.
    expect(within(menuPanel()).queryAllByRole('link')).toEqual([]);
    await press(menuButton('Call'));
    expect(within(menuPanel()).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['tel:5550100555']);
  });
});

describe('Copy, on a laptop', () => {
  const copying = async (writeText: () => Promise<void>) => {
    await openIn('Their page', row('Ada Adult'));
    const spy = vi.fn(writeText);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: spy } });
    await act(async () => fireEvent.click(menuButton('Call')));
    await act(async () => fireEvent.click(menuButton('Copy (555) 010-0001')));
    return spy;
  };

  it('copies the number as it stands there, and says so on the button and to screen readers', async () => {
    const spy = await copying(async () => undefined);
    expect(spy).toHaveBeenCalledWith('(555) 010-0001');
    expect(menuButton('Copied (555) 010-0001')).toHaveTextContent('Copied');
    expect(within(menuPanel()).getByRole('status')).toHaveTextContent('Copied (555) 010-0001');
  });

  it('says it plainly when the browser refuses', async () => {
    await copying(async () => { throw new Error('NotAllowedError'); });
    expect(within(menuPanel()).getByRole('alert')).toHaveTextContent('Not copied');
    expect(menuButton('Copy (555) 010-0001')).toHaveTextContent('Copy');
    expect(within(menuPanel()).getByRole('status')).toHaveTextContent('');
  });

  it('is not there on a phone', async () => {
    setWidth(375);
    await openIn('Their page', row('Ada Adult'));
    await press(menuButton('Call'));
    expect(within(menuPanel()).queryByRole('button', { name: /^Cop/ })).toBeNull();
  });
});

// ---- Opening, choosing and closing ----------------------------------------------------

const everything = (over: object = {}) =>
  row('Sam Student', { ...minor, ...fee(50), ...btw(3, 3), canDelete: true, noShowAlert: { notificationId: 'n-1', date: '2026-12-14' }, ...over });
/** What each opens, and what closes that again. */
const OPENS: [string, string | RegExp][] = [
  ['Finish program', "Finish Sam Student's program?"],
  ['Waive', 'Record, progress: Sam Student'],
  ['Mark paid', 'Mark fees paid'],
  ['Edit contact info', 'Edit contact and address'],
  ['Full record', 'Record, details: Sam Student'],
  ['No-show follow-up', 'Contact Sam Student'],
  ['Drop student', 'Drop Sam Student'],
  ['Delete', /Delete/],
];
const CLOSE = /^(Close|Close record|Cancel|Cancel booking|Not yet|Keep student|Close modal)$/;

describe.each([['a phone', 375], ['a laptop', 1366]] as const)('with the keyboard only, on %s', (_what, width) => {
  it.each([...OPENS, ['Book a lesson', 'Booking for Sam Student'] as [string, string]])('from the dots into %s, and back to the dots', async (name, opens) => {
    setWidth(width);
    school.rows = [everything()];
    localStorage.setItem('students_view', 'cards');
    openAt(pages, '/students');
    await findCard('Sam Student');
    const keys = userEvent.setup();
    dots('Sam Student').focus();
    await keys.keyboard('{Enter}');
    const to = menuButton(name);
    for (let i = 0; i < 25 && document.activeElement !== to; i++) await keys.tab();
    expect(to).toHaveFocus();
    await keys.keyboard('{Enter}');
    const opened = await dialog(opens);
    await settle();
    expect(screen.queryByRole('dialog', { name: /^More actions/ })).toBeNull();
    expect(opened).toContainElement(document.activeElement as HTMLElement);
    expect(writes()).toEqual([]);

    const close = within(opened).getAllByRole('button', { name: CLOSE })[0];
    close.focus();
    await keys.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(dots('Sam Student')).toHaveFocus());
  });
});

describe('opening and closing', () => {
  it('is a labelled dialog with plain buttons, and its button says so', async () => {
    await openIn('Cards', everything());
    expect(dots('Sam Student')).toHaveAttribute('aria-haspopup', 'dialog');
    expect(dots('Sam Student')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
    await press(dots('Sam Student'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dots('Sam Student')).toHaveAttribute('aria-expanded', 'false');
    expect(dots('Sam Student')).toHaveFocus();
  });

  it('Up and Down go round it too', async () => {
    await openIn('Cards', row('Ada Adult'));
    expect(menuButton('Call')).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(menuButton('Text')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(menuButton('Drop student')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dots('Ada Adult')).toHaveFocus();
  });

  it('on a laptop Tab past the end closes it and goes on after the dots; Shift+Tab goes back to them', async () => {
    await openIn('Cards', row('Ada Adult'), [row('Bea Adult')]);
    menuButton('Drop student').focus();
    await userEvent.tab();
    expect(screen.queryByRole('dialog')).toBeNull();
    const after = document.activeElement!;
    expect(dots('Ada Adult').compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('main')).toContainElement(after as HTMLElement);
    await press(dots('Ada Adult'));
    await userEvent.tab({ shift: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(dots('Ada Adult')).toHaveFocus();
  });

  it('on a laptop a press outside closes it, and nothing covers the page', async () => {
    await openIn('Cards', row('Ada Adult'));
    expect(screen.queryByTestId('menu-veil')).toBeNull();
    await press(screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(path).toBe('/students');
  });

  it.each([['Escape', () => userEvent.keyboard('{Escape}')], ['beside it', () => press(screen.getByTestId('menu-veil'))], ["the phone's Back", phoneBack]])(
    'on a phone %s closes it, and the page stays; the next Back leaves the page',
    async (_how, close) => {
      setWidth(375);
      await openIn('Their page', row('Ada Adult'));
      await settle();
      await close();
      await settle();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(path).toBe('/students/s-ada-adult');
      expect(dots('Ada Adult')).toHaveFocus();
      await phoneBack();
      await settle();
      expect(path).toBe('/students');
    }
  );

  it.each([375, 1366])('a double tap opens one dialog, and doesn\'t press what is in it (%s)', async (width) => {
    setWidth(width);
    // Not where the run before it pressed last.
    const at = width / 2;
    await openIn('Cards', everything());
    const it = menuButton('Finish program');
    // The second tap lands on what is there by then: here, the button that would do it.
    await act(async () => { fireEvent.click(it, { detail: 1, clientX: at, clientY: 300 }); });
    const confirm = within(await dialog("Finish Sam Student's program?")).getByRole('button', { name: 'Finish program' });
    await screen.findByTestId('follows');
    await act(async () => { fireEvent.click(confirm, { detail: 2, clientX: at, clientY: 300 }); });
    // An iPhone doesn't count them.
    await act(async () => { fireEvent.click(confirm, { detail: 1, clientX: at + 3, clientY: 301 }); });
    // And after that moment presses count again.
    await act(async () => { await new Promise((done) => setTimeout(done, 420)); });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(writes()).toEqual([]);
    await act(async () => { fireEvent.click(confirm, { detail: 1, clientX: at + 3, clientY: 301 }); });
    await waitFor(() => expect(writes()).toEqual(['POST /enrollments/btw-1/complete']));
  });

  it('a press in it is no press on the row it belongs to', async () => {
    await openIn('List', row('Ada Adult'));
    await press(within(menuPanel()).getByText('Ada Adult'));
    expect(path).toBe('/students');
  });

  it('every target is at least 44px on a phone and 40px on a laptop', async () => {
    for (const width of [375, 1366]) {
      cleanup();
      setWidth(width);
      await openIn('Cards', everything());
      await press(menuButton('Call'));
      for (const el of within(menuPanel()).getAllByRole('button').concat(within(menuPanel()).getAllByRole('link'))) {
        const sizes = [...el.className.matchAll(/(?:^|\s)!?(?:min-)?h-\[(\d+)px\]/g)].map((m) => Number(m[1]));
        expect(Math.max(...sizes), el.textContent!).toBeGreaterThanOrEqual(width < 1024 ? 44 : 40);
      }
    }
  });
});

describe('the no-show follow-up can still be dismissed by whoever could', () => {
  const alert = { noShowAlert: { notificationId: 'n-1', date: '2026-12-14' } };
  it('from the menu, where the next step is something else', async () => {
    school.role = 'staff';
    await openIn('Cards', row('Sam Student', { ...book(), ...alert }));
    await press(menuButton('No-show follow-up'));
    await press(within(await dialog('Contact Sam Student')).getByRole('button', { name: 'Dismiss no-show follow-up' }));
    await waitFor(() => expect(writes()).toEqual(['POST /dashboard/alerts/n-1/dismiss']));
  });
  it.each(['Their page', 'Cards'] as const)('where Call is the next step, "Mark as contacted" does it: %s', async (place) => {
    await openIn(place, row('Sam Student', call({ code: 'no_show', date: '2026-12-14' }, alert)));
    expect(menuButtons()).not.toContain('No-show follow-up');
    await userEvent.keyboard('{Escape}');
    if (place === 'Cards') await press(screen.getByRole('button', { name: 'Call Sam Student' }));
    expect(await screen.findByRole('button', { name: 'Mark as contacted' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss no-show follow-up' })).toBeNull();
  });
});
