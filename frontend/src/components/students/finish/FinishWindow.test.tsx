// The one question before a program is finished (docs/ARCHITECTURE.md §108): what it says, and what one press, two presses and a refusal do.
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BadgeMomentProvider } from '@/contexts/BadgeMomentContext';
import { btw, change, classroom, fee, finish, hours, installSchool, minor, money, online, removeSchool, row, school, writes } from '@/test/studentsPage';
import { FinishWindow } from './FinishWindow';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const COMPLETE = 'POST /enrollments/btw-1/complete';
const birthDate = vi.fn();
const Around: React.FC<{ enrollmentId: string }> = ({ enrollmentId }) => {
  const [open, setOpen] = useState(true);
  return open ? <FinishWindow studentId="s-isla" name="Isla Brown" enrollmentId={enrollmentId} onClose={() => setOpen(false)} onDone={() => setOpen(false)} onBirthDate={birthDate} /> : <p>closed</p>;
};
function open(over: object = {}, enrollmentId = 'btw-1') {
  school.rows = [row('Isla Brown', { ...finish(minor), id: 's-isla', ...over })];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter><BadgeMomentProvider><Around enrollmentId={enrollmentId} /></BadgeMomentProvider></MemoryRouter>
    </QueryClientProvider>
  );
}
const dialog = () => screen.getByRole('dialog', { name: "Finish Isla Brown's program?" });
const follows = () => screen.findByTestId('follows');
const button = (name: string) => within(dialog()).getByRole('button', { name });
const settle = (ms = 20) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
const finishing = (over: object) => ({ finishing: [{ enrollmentId: 'btw-1', lifecycle: 'completed', otherOpen: null, certificateNext: false, ...over }] });
const both = { ...btw(3, 3), deEnrollment: classroom(2).deEnrollment };

beforeEach(() => {
  installSchool();
  birthDate.mockClear();
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('what it says', () => {
  it.each<[string, object, string[]]>([
    ['the program, the hours and the lessons', {}, ['Behind the wheel', '6 of 6 hours, 3 lessons done']],
    ['a school that asks 10 hours', hours(10, 10, 5), ['10 of 10 hours, 5 lessons done']],
    ['more than asked', hours(7, 6, 4), ['7 hours, 4 lessons done']],
    ['credit', { balance: money({ credit: 200 }) }, ['$200 credit on the account']],
    ['owed', { balance: money({ owed: 150 }) }, ['Owes $150']],
    ['an unpaid fee', fee(50), ['Fee due $50']],
    ['owed and a fee', { ...fee(50), balance: money({ owed: 150 }) }, ['Owes $150', 'Fee due $50']],
    ['an adult: the lessons, no hours', btw(4, 4, 'lessons'), ['4 lessons done']],
  ])('%s', async (_what, over, said) => {
    open(over);
    await follows();
    for (const words of said) expect(within(dialog()).getByText(words)).toBeInTheDocument();
  });

  it.each<[string, object, string]>([
    ['classroom', classroom(4), 'All class days attended'],
    ['online', online(30), 'Online class, 30 hours'],
  ])('driver education, %s', async (_what, over, words) => {
    open({ ...over, reason: { code: 'class_done' } }, 'de-1');
    await follows();
    expect(within(dialog()).getByText('Driver education')).toBeInTheDocument();
    expect(within(dialog()).getByText(words)).toBeInTheDocument();
  });

  it.each<[string, object, string]>([
    ['the last program', {}, 'Isla moves from Active to Completed.'],
    ['with a certificate', finishing({ certificateNext: true }), 'Isla moves from Active to Completed. Next comes the certificate.'],
    ['another one is open', both, 'Isla stays Active: driver education is still open.'],
    ['another one, and a certificate', { ...both, ...finishing({ lifecycle: 'active', otherOpen: 'driver_education', certificateNext: true }) }, 'Isla stays Active: driver education is still open. Next comes the certificate.'],
    ['one was left before its end', finishing({ lifecycle: 'dropped' }), 'Isla moves from Active to Dropped, because another program was left before its end.'],
  ])('what follows: %s', async (_what, over, words) => {
    open(over);
    expect((await follows()).textContent).toBe(words);
  });

  // Finish isn't offered below the hours; a lesson corrected meanwhile can still leave somebody here (§122).
  it.each<[string, object, string | null, string]>([
    ['3 of 6', hours(3, 6, 3), "Isla has 3 of 6 driving hours.A minor can't get the DMV certificate before 6 hours.", 'Finish with 3 of 6 hours'],
    ["the student's own hours", hours(4.5, 10, 3), "Isla has 4.5 of 10 driving hours.A minor can't get the DMV certificate before 10 hours.", 'Finish with 4.5 of 10 hours'],
    ['no required hours', hours(4, 0, 2), "Isla has 4 driving hours.The required hours aren't set.", 'Finish with 4 hours'],
    ['reached', hours(6, 6, 6), null, 'Finish program'],
  ])('too few hours: %s', async (_what, over, words, label) => {
    open(over);
    await follows();
    expect(screen.queryByTestId('short-hours')?.textContent ?? null).toBe(words);
    expect(button(label)).toBeEnabled();
  });

  it('without a birth date it says so before the button, and goes to where it is filled in', async () => {
    open({ dateOfBirth: null });
    await follows();
    expect(dialog()).toHaveTextContent("Add this student's date of birth to continue.");
    fireEvent.click(button('Add birth date'));
    expect(birthDate).toHaveBeenCalledOnce();
    expect(writes()).toEqual([]);
  });

  it('asks the server when it opens, and nothing can be pressed until that is in', async () => {
    let come = () => {};
    school.holdWhen = (call) => (call === 'GET /students/s-isla/overview' ? new Promise<void>((done) => { come = done; }) : undefined);
    open();
    await settle();
    expect(button('Finish program')).toBeDisabled();
    await act(async () => come());
    await follows();
    expect(button('Finish program')).toBeEnabled();
  });

  it("can't load: says so and tries again, and nothing was sent", async () => {
    school.fail['GET /students/s-isla/overview'] = 500;
    open();
    await screen.findByText("This program didn't load.");
    expect(button('Finish program')).toBeDisabled();
    school.fail = {};
    fireEvent.click(button('Try again'));
    await follows();
    expect(writes()).toEqual([]);
  });
});

describe('what it does', () => {
  it('Cancel saves nothing', async () => {
    open();
    await follows();
    fireEvent.click(button('Cancel'));
    await screen.findByText('closed');
    expect(writes()).toEqual([]);
  });

  it('a double press saves once, and shows the badges once', async () => {
    school.answers[COMPLETE] = {};
    school.beside[COMPLETE] = { badges: [{ studentId: 's-isla', firstName: 'Isla', hoursRequired: 6, badges: [{ badge: 'golden_ticket', how: 'program' }], textTo: null }] };
    open();
    await follows();
    fireEvent.click(button('Finish program'));
    fireEvent.click(button('Finish program'));
    expect(await screen.findByRole('dialog', { name: 'Program completed' })).toHaveTextContent('Isla completed the program.');
    await settle();
    expect(writes()).toEqual([COMPLETE]);
    expect(screen.getAllByText('The Golden Ticket')).toHaveLength(1);
  });

  it('a refusal shows in the window, which stays open; then it can be pressed again', async () => {
    school.fail[COMPLETE] = 400;
    school.failWith = { error: 'This program has a lesson that is not marked yet' };
    open();
    await follows();
    fireEvent.click(button('Finish program'));
    expect(await within(dialog()).findByText('This program has a lesson that is not marked yet')).toBeInTheDocument();
    await settle();
    school.fail = {};
    fireEvent.click(button('Finish program'));
    await screen.findByText('closed');
    expect(writes()).toEqual([COMPLETE, COMPLETE]);
  });

  it('finished in another tab before it opened: says so, and sends nothing', async () => {
    open({ lifecycleStatus: 'completed', group: null, nextStep: null, reason: null, activeEnrollment: null, progress: undefined, finishing: [] });
    expect(await within(dialog()).findByText('Already finished')).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Finish program' })).toBeNull();
    fireEvent.click(button('Done'));
    await screen.findByText('closed');
    expect(writes()).toEqual([]);
  });

  it('finished in another tab while it was open: the server says it was, and nothing is celebrated', async () => {
    school.answers[COMPLETE] = {};
    school.beside[COMPLETE] = { alreadyComplete: true };
    open();
    await follows();
    change('Isla Brown', { lifecycleStatus: 'completed', activeEnrollment: null, finishing: [] });
    const before = school.calls.length;
    fireEvent.click(button('Finish program'));
    expect(await within(dialog()).findByText('Already finished')).toBeInTheDocument();
    // What is behind it is asked again.
    await waitFor(() => expect(school.calls.slice(before).map((c) => c.call)).toContain('GET /students/s-isla/overview'));
    expect(writes()).toEqual([COMPLETE]);
  });

  it('withdrawn meanwhile: it says that, not that it was finished', async () => {
    open({ activeEnrollment: null, progress: undefined, lifecycleStatus: 'dropped', finishing: [] });
    expect(await within(dialog()).findByText('This program is not open any more')).toBeInTheDocument();
  });
});
