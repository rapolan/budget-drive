import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { book, home, installHome, lessonAt, place, pressBack, removeHome, renderHome } from '@/test/homePage';
import { DashboardPage } from './Dashboard';

// Marking lessons one after another, below 1024px (docs/ARCHITECTURE.md §104).
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/homePage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/homePage')).tenantContext);

beforeEach(() => {
  installHome({ wide: false });
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  removeHome();
});

const NAMES = ['Leo Grant', 'Nora Hayes', 'Zoe Adams', 'Eli Foster', 'Joy Lane', 'Sam Doyle'];
/** `n` lessons to mark, a day apart, the oldest first: ids m0, m1, ... */
const toMark = (n: number) => book(...NAMES.slice(0, n).map((name, i) => lessonAt(name, '10:15', '12:15', { id: `m${i}`, date: `2026-08-1${i}`, instructorId: i % 2 ? 'i2' : 'i1' })));

const panel = () => screen.getByRole('dialog', { name: 'Mark lessons' });
/** What is darker behind the window. */
const beside = () => document.querySelector<HTMLElement>('.window-veil')!;
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
const rest = () => act(() => vi.advanceTimersByTimeAsync(500));
/** A tap by someone who has looked at what is there. */
const tap = async (name: string | RegExp) => {
  await rest();
  fireEvent.click(within(panel()).getByRole('button', { name }));
};
const student = () => within(panel()).getByRole('heading', { level: 3 }).textContent;
const says = () => within(panel()).getByRole('status').textContent;
const writes = () => home.calls.filter((c) => c.startsWith('POST'));
const start = async () => {
  renderHome(<DashboardPage />);
  const button = await screen.findByRole('button', { name: /^Mark \d+ lessons?$/ });
  button.focus();
  fireEvent.click(button);
  return button;
};
const complete = async () => {
  await tap('Completed');
  await tap('Mark completed');
};
const next = (name: string) => waitFor(() => expect(student()).toBe(name));

it('one lesson at a time, in the order of the Review Queue: who, when, with whom, how far', async () => {
  toMark(6);
  await start();
  expect(student()).toBe('Leo Grant');
  expect(panel()).toHaveTextContent('1 of 6');
  expect(panel()).toHaveTextContent('Mon, Aug 10, 10:15 AM to 12:15 PM');
  expect(panel()).toHaveTextContent('Marcus Webb');
  expect(within(panel()).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Completed', 'No-show', 'Cancelled', 'Skip for now']);
  expect(home.bodies).toEqual([]);
});

it('all six in a row, each confirmed, then All done; the counts follow', async () => {
  toMark(6);
  await start();
  for (const [i, name] of NAMES.entries()) {
    await next(name);
    expect(panel()).toHaveTextContent(`${i + 1} of 6`);
    await complete();
    await waitFor(() => expect(says()).toContain(`${name}: lesson marked completed`));
    if (NAMES[i + 1]) expect(says()).toContain(`Next: ${NAMES[i + 1]}, ${i + 2} of 6`);
  }
  expect(student()).toBe('All done');
  expect(writes()).toEqual(NAMES.map((_, i) => `POST /lessons/m${i}/complete`));
  expect(home.bodies).toEqual(NAMES.map(() => ({ allowCorrection: false })));
  await rest();
  fireEvent.click(within(panel()).getByText('Close'));
  await gone();
  expect(await screen.findByText('Nothing needs you right now')).toBeInTheDocument();
  // The Mark button went with its row.
  await waitFor(() => expect(screen.getByRole('heading', { name: 'To do' })).toHaveFocus());
  expect(place).toEqual({ path: '/', state: null });
});

it('Skip for now changes nothing; at the end it says how many are left', async () => {
  toMark(3);
  const button = await start();
  await tap('Skip for now');
  expect(student()).toBe('Nora Hayes');
  await complete();
  await next('Zoe Adams');
  await tap('Skip for now');
  expect(student()).toBe('2 lessons still to mark');
  expect(writes()).toEqual(['POST /lessons/m1/complete']);
  await rest();
  fireEvent.click(within(panel()).getByText('Close'));
  await gone();
  expect(await screen.findByText('2 lessons to mark')).toBeInTheDocument();
  await waitFor(() => expect(button).toHaveFocus());
});

describe.each([
  ['Completed', 'Mark as completed?', 'Mark completed', 'complete', 'marked completed', null],
  ['No-show', 'Mark as a no-show?', 'Mark no-show', 'no-show', 'marked as a no-show', /adds a \$50\.00 no-show fee/],
  ['Cancelled', 'Cancel this lesson?', 'Cancel lesson', 'cancel', 'cancelled', null],
])('%s', (choice, title, confirm, path, words, fee) => {
  it('is confirmed in the same panel first, with the fee it costs, and can be taken back', async () => {
    toMark(2);
    await start();
    await tap(choice);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(panel()).toHaveTextContent(title);
    expect(student()).toBe('Leo Grant');
    if (fee) expect(panel()).toHaveTextContent(fee);
    else expect(panel()).not.toHaveTextContent(/fee/);
    await tap('Back');
    expect(within(panel()).getByRole('button', { name: 'Skip for now' })).toBeInTheDocument();
    expect(writes()).toEqual([]);
    await tap(choice);
    await tap(confirm);
    await next('Nora Hayes');
    expect(writes()).toEqual([`POST /lessons/m0/${path}`]);
    expect(says()).toContain(`Leo Grant: lesson ${words}`);
    // The fee sentence was that lesson's, not this one's.
    expect(panel()).not.toHaveTextContent(/fee/);
  });

  it('a double tap marks one lesson, and never the next one', async () => {
    toMark(3);
    await start();
    await rest();
    const button = within(panel()).getByRole('button', { name: choice });
    fireEvent.click(button);
    // The second tap lands on whatever is there now.
    for (const b of within(panel()).getAllByRole('button')) fireEvent.click(b);
    expect(panel()).toHaveTextContent(title);
    expect(writes()).toEqual([]);
    await rest();
    const save = within(panel()).getByRole('button', { name: confirm });
    fireEvent.click(save);
    fireEvent.click(save);
    await next('Nora Hayes');
    for (const b of within(panel()).getAllByRole('button')) fireEvent.click(b);
    expect(student()).toBe('Nora Hayes');
    expect(within(panel()).getByRole('button', { name: 'Skip for now' })).toBeInTheDocument();
    expect(writes()).toEqual([`POST /lessons/m0/${path}`]);
  });
});

it('a no-show and then a completed one: the fee is only said for the no-show', async () => {
  toMark(2);
  await start();
  await tap('No-show');
  await tap('Mark no-show');
  await next('Nora Hayes');
  await tap('Completed');
  expect(panel()).not.toHaveTextContent(/fee/);
  await tap('Back');
  await tap('No-show');
  expect(panel()).toHaveTextContent(/adds a \$50\.00 no-show fee/);
});

it('a double tap on Skip skips one, and on Mark does not close the panel', async () => {
  toMark(3);
  const button = await start();
  fireEvent.click(beside());
  fireEvent.click(button);
  expect(student()).toBe('Leo Grant');
  await rest();
  fireEvent.click(within(panel()).getByRole('button', { name: 'Skip for now' }));
  fireEvent.click(within(panel()).getByRole('button', { name: 'Skip for now' }));
  expect(student()).toBe('Nora Hayes');
});

it('a save that fails keeps the lesson, says why, and can be tried again', async () => {
  toMark(2);
  home.fail['POST /lessons/m0/complete'] = 500;
  await start();
  await complete();
  expect(await within(panel()).findByRole('alert')).toHaveTextContent('Refused 500');
  await rest();
  expect(student()).toBe('Leo Grant');
  expect(panel()).toHaveTextContent('1 of 2');
  home.fail = {};
  await tap('Mark completed');
  await next('Nora Hayes');
  expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
});

describe('a lesson somebody else marked meanwhile', () => {
  const elsewhere = (id: string) => (home.lessons = home.lessons.map((l) => (l.id === id ? { ...l, status: 'completed' as const } : l)));

  it('is passed over with a message, and never marked again', async () => {
    toMark(4);
    await start();
    await rest();
    elsewhere('m1');
    elsewhere('m2');
    await complete();
    await next('Eli Foster');
    expect(within(panel()).getByText('2 lessons no longer need marking')).toBeInTheDocument();
    expect(panel()).toHaveTextContent('4 of 4');
    expect(writes()).toEqual(['POST /lessons/m0/complete']);
  });

  it('is found out by the server when this phone did not know', async () => {
    toMark(2);
    await start();
    await rest();
    elsewhere('m0');
    await complete();
    await next('Nora Hayes');
    expect(within(panel()).getByText('Leo Grant no longer needs marking')).toBeInTheDocument();
    expect(says()).toContain('Leo Grant no longer needs marking');
    expect(home.lessons.find((l) => l.id === 'm0')!.status).toBe('completed');
  });

  it('is passed over also when the news came while its save was on its way', async () => {
    toMark(2);
    const refused = 'POST /lessons/m0/complete';
    let release = () => {};
    home.holdWhen = (call) => (call === refused ? new Promise((r) => (release = r)) : undefined);
    await start();
    await complete();
    await waitFor(() => expect(home.calls).toContain(refused));
    elsewhere('m0');
    // The queue is read, without m0, before the server has answered the save.
    const page = home.calls.filter((c) => c === 'GET /dashboard/review-queue').length;
    book(lessonAt('Just Ended', '08:00', '09:00', { id: 'now' }));
    home.tenantNow = { ...home.tenantNow, currentTime: '12:01' };
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(student()).toBe('Leo Grant');
    await act(async () => release());
    await next('Nora Hayes');
    expect(home.calls.filter((c) => c === 'GET /dashboard/review-queue').length).toBeGreaterThan(page);
    expect(within(panel()).getByText('Leo Grant no longer needs marking')).toBeInTheDocument();
  });

  it('and one that ends meanwhile waits for the next time', async () => {
    toMark(1);
    await start();
    book(lessonAt('Just Ended', '08:00', '09:00'));
    await complete();
    await waitFor(() => expect(student()).toBe('1 lesson still to mark'));
  });
});

describe('closing', () => {
  const ways: [string, () => void][] = [
    ['Close', () => fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))],
    ['Escape', () => fireEvent.keyDown(panel(), { key: 'Escape' })],
    ['Back', () => act(() => pressBack.now())],
  ];

  it.each(ways)('%s keeps what was saved, stays on Home, and gives the focus back', async (_, close) => {
    toMark(3);
    const button = await start();
    await complete();
    await next('Nora Hayes');
    await tap('No-show');
    await rest();
    close();
    await gone();
    await waitFor(() => expect(place).toEqual({ path: '/', state: null }));
    expect(writes()).toEqual(['POST /lessons/m0/complete']);
    expect(await screen.findByText('2 lessons to mark')).toBeInTheDocument();
    await waitFor(() => expect(button).toHaveFocus());
    // Back now leaves Home, as it should: nothing was left behind.
    act(() => pressBack.now());
    expect(place.path).toBe('/before');
  });

  it.each(ways)('%s does nothing during a save, also twice', async (_, close) => {
    toMark(2);
    let release = () => {};
    home.hold = new Promise((r) => (release = r));
    await start();
    await complete();
    await rest();
    close();
    await rest();
    close();
    await rest();
    expect(student()).toBe('Leo Grant');
    expect(place.path).toBe('/');
    await act(async () => release());
    await next('Nora Hayes');
    expect(writes()).toEqual(['POST /lessons/m0/complete']);
    // And after it, Back closes the panel and not Home.
    await rest();
    act(() => pressBack.now());
    await gone();
    expect(place.path).toBe('/');
  });
});
