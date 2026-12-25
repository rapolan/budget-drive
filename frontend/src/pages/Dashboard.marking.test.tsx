import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { book, home, installHome, lessonAt, place, removeHome, renderHome } from '@/test/homePage';
import { DashboardPage } from './Dashboard';
import { ReviewQueuePage } from './ReviewQueue';

// "To mark" and what marking does (docs/ARCHITECTURE.md §104).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => installHome());
afterEach(() => {
  cleanup();
  removeHome();
  vi.restoreAllMocks();
});

const list = () => screen.findByRole('list', { name: 'Lessons to mark' });
const rows = async () => within(await list()).getAllByRole('listitem').map((li) => within(li).getAllByText(/./)[0].textContent);
const asked = (call: string) => home.calls.filter((c) => c === call).length;

describe('To mark', () => {
  it('holds what the Review Queue page holds, oldest first, earlier days dated', async () => {
    book(
      lessonAt('Zoe Adams', '08:00', '10:00'),
      lessonAt('Leo Grant', '15:00', '17:00', { date: '2026-08-14' }),
      lessonAt('Nora Hayes', '09:00', '12:00', { date: '2026-08-15', instructorId: 'i2' }),
      lessonAt('Not Yet', '11:00', '13:00'),
      lessonAt('All Done', '07:00', '08:00', { status: 'completed' }),
      lessonAt('Tomorrow Tom', '08:00', '09:00', { date: '2026-08-18' })
    );
    const page = renderHome(<DashboardPage />);
    expect(await rows()).toEqual(['Leo Grant', 'Nora Hayes', 'Zoe Adams']);
    expect(within(await list()).getAllByRole('listitem').map((li) => li.querySelectorAll('p')[1].textContent)).toEqual([
      'Fri, Aug 14, 3:00 PM, Marcus Webb',
      'Sat, Aug 15, 9:00 AM, Devon Ashby',
      '8:00 AM, Marcus Webb',
    ]);
    expect(screen.getByText('3 lessons, 1 done, 3 to mark')).toBeInTheDocument();
    page.unmount();

    const queue = renderHome(<ReviewQueuePage />);
    await screen.findByText('Leo Grant');
    expect([...queue.container.querySelectorAll('.divide-y > div p:first-child')].map((p) => p.textContent)).toEqual(['Leo Grant', 'Nora Hayes', 'Zoe Adams']);
  });

  it('shows three, then the way to all of them', async () => {
    book(...Array.from({ length: 12 }, (_, i) => lessonAt(`Student ${i}`, '08:00', '09:00', { date: `2026-08-0${1 + (i % 9)}` })));
    renderHome(<DashboardPage />);
    expect(await rows()).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'See all 12' }));
    expect(place.path).toBe('/review-queue');
  });

  it('three are three, with nothing more to see', async () => {
    book(...Array.from({ length: 3 }, (_, i) => lessonAt(`Student ${i}`, '08:00', '09:00')));
    renderHome(<DashboardPage />);
    expect(await rows()).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /See all/ })).not.toBeInTheDocument();
  });

  it('says so when all is marked; a list that did not load is never called empty', async () => {
    const page = renderHome(<DashboardPage />);
    expect(await screen.findByText('All lessons are marked')).toBeInTheDocument();
    page.unmount();

    home.fail['GET /dashboard/review-queue'] = 500;
    renderHome(<DashboardPage />);
    expect(await screen.findByText("This list didn't load.")).toBeInTheDocument();
    expect(screen.queryByText('All lessons are marked')).not.toBeInTheDocument();
    home.fail = {};
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('All lessons are marked')).toBeInTheDocument();
  });

  it('on a phone there is no such section with nothing in it', async () => {
    removeHome();
    installHome({ wide: false });
    book(lessonAt('Ava Mitchell', '14:00', '15:00'));
    renderHome(<DashboardPage />);
    await screen.findByText('Ava Mitchell');
    await waitFor(() => expect(screen.getByRole('button', { name: /To mark/ })).toHaveTextContent('0'));
    expect(screen.queryByRole('heading', { name: 'To mark' })).not.toBeInTheDocument();
  });

  it('a lesson that ends while Home is open is asked for at once', async () => {
    book(lessonAt('Ava Mitchell', '11:00', '12:01'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderHome(<DashboardPage />);
      await screen.findByText('All lessons are marked');
      home.tenantNow = { ...home.tenantNow, currentTime: '12:02' };
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await rows()).toEqual(['Ava Mitchell']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe.each([
  ['Completed', 'Mark as completed?', 'Mark completed', 'complete', null],
  ['No-show', 'Mark as a no-show?', 'Mark no-show', 'no-show', /adds a \$50\.00 no-show fee/],
  // The lesson is over: too late for a late-cancellation fee.
  ['Cancel', 'Cancel this lesson?', 'Cancel lesson', 'cancel', null],
])('%s', (button, title, confirm, path, fee) => {
  beforeEach(() => book(lessonAt('Ava Mitchell', '08:00', '10:00', { id: 'x' }), lessonAt('Leo Grant', '09:00', '10:00', { id: 'y' })));
  const call = `POST /lessons/x/${path}`;
  const open = async () => {
    await userEvent.click(await screen.findByRole('button', { name: `${button}: Ava Mitchell` }));
    return screen.getByRole('dialog', { name: title });
  };

  it('asks first in the app itself, with who and when, then makes the one right call and refreshes', async () => {
    const popup = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderHome(<DashboardPage />);
    const dialog = await open();
    expect(dialog).toHaveTextContent('Ava Mitchell');
    expect(dialog).toHaveTextContent('Mon, Aug 17, 8:00 AM to 10:00 AM');
    if (fee) expect(dialog).toHaveTextContent(fee);
    else expect(dialog).not.toHaveTextContent(/fee/);
    expect(asked(call)).toBe(0);

    const reads = ['GET /lessons', 'GET /lessons/date-range', 'GET /dashboard/review-queue', 'GET /dashboard/no-show-alerts'];
    const before = reads.map(asked);
    await userEvent.click(within(dialog).getByRole('button', { name: confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => reads.forEach((read, i) => expect(asked(read), read).toBeGreaterThan(before[i])));
    expect(asked(call)).toBe(1);
    expect(home.bodies).toEqual([{ allowCorrection: false }]);
    expect(popup).not.toHaveBeenCalled();
    expect(await rows()).toEqual(['Leo Grant']);
    expect(screen.getByText(/^Ava Mitchell: lesson /)).toBeInTheDocument();
    if (path === 'no-show') expect(await screen.findByText('No-show follow-up')).toBeInTheDocument();
  });

  it('changing your mind changes nothing', async () => {
    renderHome(<DashboardPage />);
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: /Not now|Keep lesson/ }));
    await open();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(home.bodies).toEqual([]);
    expect(await rows()).toEqual(['Ava Mitchell', 'Leo Grant']);
  });

  it('a double click saves once, and it cannot be closed while saving', async () => {
    let release = () => {};
    home.hold = new Promise((r) => (release = r));
    renderHome(<DashboardPage />);
    const dialog = await open();
    const save = within(dialog).getByRole('button', { name: confirm });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    fireEvent.click(screen.getByTestId('mark-backdrop'));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(dialog).toBeInTheDocument();
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(asked(call)).toBe(1);
  });

  it('a failure keeps the row, says why, and can be tried again', async () => {
    home.fail[call] = 409;
    renderHome(<DashboardPage />);
    const dialog = await open();
    await userEvent.click(within(dialog).getByRole('button', { name: confirm }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Refused 409');
    expect(await rows()).toEqual(['Ava Mitchell', 'Leo Grant']);
    home.fail = {};
    await userEvent.click(within(dialog).getByRole('button', { name: confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(asked(call)).toBe(2);
  });
});

describe('Marking from the day', () => {
  it('a lesson completed today can be corrected from its details', async () => {
    book(lessonAt('Ava Mitchell', '08:00', '10:00', { id: 'x', status: 'completed' }));
    renderHome(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: /^Ava Mitchell, .*, done$/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Correct' }));
    const dialog = screen.getByRole('dialog', { name: 'Correct this lesson' });
    expect(within(dialog).queryByRole('button', { name: 'Completed' })).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'No-show' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark no-show' }));
    await waitFor(() => expect(asked('POST /lessons/x/no-show')).toBe(1));
    expect(home.bodies).toEqual([{ allowCorrection: true }]);
    expect(await screen.findByRole('button', { name: /^Ava Mitchell, .*, no-show$/ })).toBeInTheDocument();
  });

  it('the details have the Lessons page\'s actions: a lesson still to come can be moved, marked and cancelled', async () => {
    book(lessonAt('Ava Mitchell', '14:00', '15:00', { id: 'x' }));
    renderHome(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: /^Ava Mitchell, .*, upcoming$/ }));
    const details = await screen.findByRole('dialog', { name: 'Lesson details' });
    expect(within(details).getByRole('button', { name: /Reschedule/ })).toBeInTheDocument();
    await userEvent.click(within(details).getByRole('button', { name: /Cancel Lesson|^Cancel$/i }));
    const dialog = screen.getByRole('dialog', { name: 'Cancel this lesson?' });
    // Today, still ahead and inside 24 hours: the fee is real.
    expect(dialog).toHaveTextContent(/within 24 hours, this adds a \$50\.00 late-cancellation fee/);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel lesson' }));
    await waitFor(() => expect(asked('POST /lessons/x/cancel')).toBe(1));
  });

  it.each([
    ['11:59', true],
    ['12:00', false],
  ])('at %s a 12:00 lesson can be rescheduled: %s', async (currentTime, can) => {
    home.tenantNow = { ...home.tenantNow, currentTime };
    book(lessonAt('Ava Mitchell', '12:00', '13:00'));
    renderHome(<DashboardPage />);
    await userEvent.click(await screen.findByRole('button', { name: /^Ava Mitchell/ }));
    const details = await screen.findByRole('dialog', { name: 'Lesson details' });
    expect(Boolean(within(details).queryByRole('button', { name: /Reschedule/ }))).toBe(can);
  });

  it('on a phone, Mark opens a sheet with the three choices, one of them confirmed', async () => {
    removeHome();
    installHome({ wide: false });
    book(lessonAt('Ava Mitchell', '08:00', '10:00', { id: 'x' }), lessonAt('Mia Torres', '11:30', '12:30'), lessonAt('Jo Later', '15:00', '16:00'));
    renderHome(<DashboardPage />);
    const today = await screen.findByRole('list', { name: "Today's lessons" });
    expect(within(today).getAllByRole('button', { name: /^Mark / }).map((b) => b.getAttribute('aria-label'))).toEqual(['Mark Ava Mitchell', 'Mark Mia Torres']);
    await userEvent.click(within(today).getByRole('button', { name: 'Mark Ava Mitchell' }));
    const sheet = screen.getByRole('dialog', { name: 'What happened?' });
    expect(['Completed', 'No-show', 'Cancel lesson'].map((name) => within(sheet).getByRole('button', { name }).textContent)).toHaveLength(3);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Completed' }));
    expect(home.bodies).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Mark completed' }));
    await waitFor(() => expect(asked('POST /lessons/x/complete')).toBe(1));
  });

  it('gives the keyboard back to where it was, and keeps it inside meanwhile', async () => {
    book(lessonAt('Ava Mitchell', '08:00', '10:00'));
    renderHome(<DashboardPage />);
    const button = await screen.findByRole('button', { name: 'Completed: Ava Mitchell' });
    await userEvent.click(button);
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveFocus());
  });
});
