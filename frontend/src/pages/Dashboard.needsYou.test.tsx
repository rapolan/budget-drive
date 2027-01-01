import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { book, home, installHome, lessonAt, place, removeHome, renderHome, student, type HomeRole } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// "Needs you": every warning Home had, one list (docs/ARCHITECTURE.md §104).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  removeHome();
});

const section = () => screen.findByRole('region', { name: 'Needs you' });
const settled = async () => {
  const box = await section();
  await waitFor(() => expect(within(box).queryByText('Checking...')).not.toBeInTheDocument());
  await waitFor(() => expect(home.calls.length).toBeGreaterThan(5));
  return box;
};
const rows = async () => within(await section()).queryAllByRole('listitem').map((li) => [...li.querySelectorAll('p')].map((p) => p.textContent));
const permit = (days: string) => ({ learnerPermitExpiration: days });
const underBooked = { progress: { track: 'hours', hoursCompleted: 1, hoursScheduled: 0, hoursRequired: 6, hoursToBook: 5, displayLabel: '', percentComplete: 17, needsDateOfBirth: false } };
const license = (instructorName: string, daysUntilExpiry: number) => ({ instructorId: instructorName, instructorName, expirationDate: '', daysUntilExpiry, severity: 'warning' });

// Enrolled over a week ago with nothing booked: computeStudentStatus's own rule.
const forgotten = { activeEnrollment: { status: 'active', completed: false, enrollmentDate: '2026-08-01' } };

/** One of everything Home warns about. */
function everything() {
  home.held = { count: 2, days: 45, instructors: [{ instructorId: 'm', instructorName: 'Maria Lopez', count: 2 }] };
  home.licenses = [license('Devon Ashby', 12), license('Luis Ortega', 30)];
  home.approvals = { waiting: 2, myPending: 1 };
  home.students = [
    student('Pam Permit', permit('2026-08-20')),
    student('Tia Eighteen', { dateOfBirth: '2008-08-17', ...underBooked }),
    student('Fay Forgotten', forgotten),
  ];
  home.noShows = [{ studentId: 's', studentName: 'Jane Doe', noShowDate: '2026-08-10', notificationId: 'n1' }];
  home.payments = [{ id: 'p1', status: 'pending', amount: '125.00' }, { id: 'p2', status: 'completed', amount: '80.00' }];
}

const STUDENTS = '/students';
const OFFICE: [string, RegExp, string, unknown][] = [
  ['2 certificate forms held over 45 days', /Maria Lopez \(2\)/, '/certificates?section=stock', null],
  ['2 requests to approve', /^$/, '/approvals', null],
  ['Permit expiring', /Pam Permit/, '/students/s-Pam Permit', null],
  ['2 instructor licenses expiring', /Devon Ashby, Luis Ortega/, '/instructors', null],
  ['No-show follow-up', /Jane Doe/, STUDENTS, { filter: 'no_show_followup' }],
  ['1 student turning 18', /Tia Eighteen/, STUDENTS, { filter: 'turning_18' }],
  ['1 student to follow up', /Fay Forgotten/, STUDENTS, { filter: 'needs_attention' }],
  ['1 pending payment', /^$/, '/payments', null],
];
const MINE: (typeof OFFICE)[number] = ['1 of your requests is waiting', /An owner or admin decides/, '/approvals', null];
const EXPECTED: Record<HomeRole, typeof OFFICE> = {
  owner: OFFICE,
  admin: OFFICE,
  staff: [...OFFICE.slice(0, 2), MINE, ...OFFICE.slice(2)],
  viewer: [['2 certificate forms held over 45 days', /Maria Lopez/, '/certificate-stock', null], ...OFFICE.slice(2, 7)],
};

describe.each(['owner', 'admin', 'staff', 'viewer'] as const)('%s', (role) => {
  beforeEach(() => {
    // Below 1600px three show at first.
    installHome({ width: 1600 });
    home.role = role;
    everything();
  });

  it('sees every warning Home had, in order, each opening the page it always opened', async () => {
    const page = renderHome(<DashboardPage />);
    await waitFor(async () => expect((await rows()).map((r) => r[0])).toEqual(EXPECTED[role].map((r) => r[0])));
    (await rows()).forEach((r, i) => expect(r[1] ?? '').toMatch(EXPECTED[role][i][1]));
    page.unmount();

    for (const [title, , path, state] of EXPECTED[role]) {
      const again = renderHome(<DashboardPage />);
      await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^(Open|Review): ${title}$`) }));
      expect(place, title).toEqual({ path, state });
      again.unmount();
    }
  });

  it('causes no refused call, and never asks for revenue', async () => {
    book(lessonAt('Ava Mitchell', '08:00', '10:00'));
    renderHome(<DashboardPage />);
    await settled();
    await waitFor(async () => expect(await rows()).toHaveLength(EXPECTED[role].length));
    expect(home.refused).toEqual([]);
    expect(home.calls.filter((c) => /summary/.test(c) && !/approvals/.test(c))).toEqual([]);
    expect(screen.queryByText(/revenue|\$/i)).not.toBeInTheDocument();
    expect(home.calls.includes('GET /payments')).toBe(role !== 'viewer');
  });

  it('can dismiss a no-show alert, unless they only look', async () => {
    renderHome(<DashboardPage />);
    await screen.findByText('No-show follow-up');
    const dismiss = screen.queryByRole('button', { name: 'Dismiss no-show alert' });
    if (role === 'viewer') return expect(dismiss).toBeNull();
    await userEvent.click(dismiss!);
    await waitFor(() => expect(screen.queryByText('No-show follow-up')).not.toBeInTheDocument());
    expect(home.calls).toContain('POST /dashboard/alerts/n1/dismiss');
  });
});

describe('Needs you', () => {
  it('on a laptop: three, then the rest in place; forms held too long and an expired license are always there', async () => {
    home.role = 'staff';
    everything();
    home.licenses = [license('Devon Ashby', -3)];
    renderHome(<DashboardPage />);
    const more = await screen.findByRole('button', { name: '6 more' });
    expect((await rows()).map((r) => r[0])).toEqual(['2 certificate forms held over 45 days', '1 instructor license expired', '2 requests to approve']);
    await userEvent.click(more);
    expect(await rows()).toHaveLength(9);
    expect(within(await section()).getAllByRole('listitem')[3]).toHaveFocus();
  });

  it('an expired license goes up, behind forms held too long, and says how many more are close', async () => {
    everything();
    home.licenses = [license('Devon Ashby', -3), license('Luis Ortega', 30)];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect((await rows()).slice(0, 3)).toEqual([
      ['2 certificate forms held over 45 days', 'Maria Lopez (2)'],
      ['1 instructor license expired', 'Devon Ashby; 1 more expiring'],
      ['2 requests to approve'],
    ]));
  });

  it.each([
    [0, 'Devon Ashby, today'],
    [1, 'Devon Ashby, in 1 day'],
    [-1, 'Devon Ashby'],
  ])('a license with %i days left', async (days, detail) => {
    home.licenses = [license('Devon Ashby', days)];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await rows()).toEqual([[days < 0 ? '1 instructor license expired' : '1 instructor license expiring', detail]]));
  });

  it('permits: from today to 30 days, and several open the list', async () => {
    home.students = [student('Gone', permit('2026-08-16')), student('First', permit('2026-08-17')), student('Last', permit('2026-09-16')), student('Later', permit('2026-09-17'))];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await rows()).toEqual([['2 permits expiring', 'First, Last']]));
    await userEvent.click(screen.getByRole('button', { name: 'Open: 2 permits expiring' }));
    expect(place).toEqual({ path: '/students', state: null });
  });

  it('a student with enough hours booked is not turning 18 with hours to go', async () => {
    home.students = [student('Fully Booked', { dateOfBirth: '2008-08-17', progress: { ...underBooked.progress, hoursCompleted: 2, hoursScheduled: 4, hoursToBook: 0 } })];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(within(await section()).getByText('Nothing needs you right now')).toBeInTheDocument());
  });

  it('follow-up goes by each student\'s own lessons: one with a booking is not on it', async () => {
    home.students = [student('Fay Forgotten', forgotten), student('Bea Booked', forgotten)];
    book(lessonAt('Bea Booked', '09:00', '10:00', { date: '2026-08-20' }));
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await rows()).toEqual([['1 student to follow up', 'Fay Forgotten']]));
  });

  it('all hours done: not to follow up, whatever the last lesson or the permit; with a no-show follow-up they are, until it is dismissed (§108)', async () => {
    const allDone = { ...forgotten, lifecycleStatus: 'active', progress: { ...underBooked.progress, hoursCompleted: 6, hoursToBook: 0, percentComplete: 100 }, learnerPermitExpiration: '2026-08-01' };
    home.students = [student('Fay Finished', allDone), student('Nia Noshow', allDone)];
    book(...['Fay Finished', 'Nia Noshow'].flatMap((name) => ['2026-05-01', '2026-08-03'].map((date) => lessonAt(name, '09:00', '11:00', { date, status: 'completed' }))));
    book(lessonAt('Nia Noshow', '09:00', '11:00', { date: '2026-08-10', status: 'no_show' }));
    home.noShows = [{ studentId: 's-Nia Noshow', studentName: 'Nia Noshow', noShowDate: '2026-08-10', notificationId: 'n1' }];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await rows()).toEqual([['No-show follow-up', 'Nia Noshow'], ['1 student to follow up', 'Nia Noshow']]));
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss no-show alert' }));
    expect(await screen.findByText('Nothing needs you right now')).toBeInTheDocument();
  });

  it('several no-shows are followed up on the list, not dismissed from here', async () => {
    home.noShows = ['Jane', 'June', 'Jill'].map((studentName, i) => ({ studentId: `${i}`, studentName, noShowDate: '', notificationId: `n${i}` }));
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await rows()).toEqual([['3 no-shows to follow up', 'Jane, June and 1 more']]));
    expect(screen.queryByRole('button', { name: 'Dismiss no-show alert' })).not.toBeInTheDocument();
  });

  it('a school with certificates off never asks about forms', async () => {
    home.settings.enableCertificates = false;
    everything();
    renderHome(<DashboardPage />);
    await screen.findByText('Permit expiring');
    expect(home.calls).not.toContain('GET /certificate-stock/held-too-long');
    expect(screen.queryByText(/certificate forms/)).not.toBeInTheDocument();
  });

  it('is never called empty when part of it did not load', async () => {
    home.fail['GET /dashboard/license-expiry-alerts'] = 500;
    renderHome(<DashboardPage />);
    expect(await screen.findByText("Part of this list didn't load.")).toBeInTheDocument();
    expect(screen.queryByText('Nothing needs you right now')).not.toBeInTheDocument();
    home.fail = {};
    await userEvent.click(within(await section()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing needs you right now')).toBeInTheDocument();
  });

  it('a Dismiss that fails keeps the row and says so', async () => {
    home.noShows = [{ studentId: 's', studentName: 'Jane Doe', noShowDate: '', notificationId: 'n1' }];
    home.fail['POST /dashboard/alerts/n1/dismiss'] = 500;
    renderHome(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss no-show alert' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That didn't save");
    expect(screen.getByText('No-show follow-up')).toBeInTheDocument();
  });
});

describe('ready to finish (§108)', () => {
  const ROW = /ready to finish/;
  const line = async () => (await rows()).find(([title]) => ROW.test(title));

  it.each<[string[], string, string, string, unknown]>([
    [['Isla Brown'], '1 student ready to finish', 'Isla Brown', '/students/s-Isla Brown', null],
    [['Isla Brown', 'Owen Castillo'], '2 students ready to finish', 'Isla Brown, Owen Castillo', STUDENTS, { filter: 'to_finish' }],
    [['Isla Brown', 'Owen Castillo', 'Theo Grant', 'Ivy Delgado'], '4 students ready to finish', 'Isla Brown, Owen Castillo and 2 more', STUDENTS, { filter: 'to_finish' }],
  ])('%j', async (who, title, detail, path, state) => {
    home.toFinish = who;
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await line()).toEqual([title, detail]));
    await userEvent.click(screen.getByRole('button', { name: `Open: ${title}` }));
    expect(place).toEqual({ path, state: state ?? null });
  });

  it('nobody is ready: no line', async () => {
    renderHome(<DashboardPage />);
    await settled();
    expect(screen.queryByText(ROW)).toBeNull();
  });

  it('stands right after what is urgent, and so never behind "more" on a laptop', async () => {
    everything();
    home.licenses = [license('Devon Ashby', -3)];
    home.toFinish = ['Isla Brown'];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect((await rows()).map((r) => r[0]).slice(0, 3)).toEqual(['2 certificate forms held over 45 days', '1 instructor license expired', '1 student ready to finish']));
  });

  it('on a phone it is in "To do"', async () => {
    installHome({ wide: false });
    everything();
    home.toFinish = ['Isla Brown'];
    renderHome(<DashboardPage />);
    const todo = await screen.findByRole('region', { name: 'To do' });
    await userEvent.click(await within(todo).findByRole('button', { name: /1 student ready to finish/ }));
    expect(place.path).toBe('/students/s-Isla Brown');
  });

  it.each(['admin', 'staff'] as const)('%s sees it too', async (role) => {
    home.role = role;
    home.toFinish = ['Isla Brown'];
    renderHome(<DashboardPage />);
    await waitFor(async () => expect(await line()).toBeDefined());
  });

  it('a viewer never asks, and sees nothing', async () => {
    home.role = 'viewer';
    home.toFinish = ['Isla Brown'];
    renderHome(<DashboardPage />);
    await settled();
    expect(screen.queryByText(ROW)).toBeNull();
    expect(home.calls).not.toContain('GET /students/overview');
    expect(home.refused).toEqual([]);
  });
});
