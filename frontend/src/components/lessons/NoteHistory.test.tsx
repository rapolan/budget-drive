import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { LessonNoteWindow } from '@/components/instructors/today/LessonNoteWindow';
import { installSchool, removeSchool, school, writes } from '@/test/studentsPage';
import type { Lesson } from '@/types';
import { LessonBesidePanel } from './LessonBesidePanel';
import { LessonDetailsPanel } from './LessonDetailsPanel';

/** The after-lesson note and its history on the screen (docs/ARCHITECTURE.md §72). */
const who = { id: 'u', role: 'owner', instructorId: 'i-dana', fullName: 'Dana Kim' };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: who }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PATH = '/lessons/l-1/instructor-note/versions';
const lesson = {
  id: 'l-1', studentId: 's-sam', studentName: 'Sam Student', instructorId: 'i-dana', instructorName: 'Dana Kim', vehicleId: null, enrollmentId: 'e', status: 'completed', lessonType: 'behind_wheel',
  date: '2026-12-14T00:00:00.000Z', startTime: '09:00', endTime: '11:00', duration: 120, cost: '150.00', instructorNote: 'Newest text', instructorNoteUpdatedAt: '2026-12-15T10:00:00.000Z',
} as unknown as Lesson;
const version = (n: number, over: object = {}) => ({
  id: `v-${n}`, version: n, kind: 'text', note: `Text ${n}`, writtenOn: `2026-12-1${n}`, writtenByName: 'Dana Kim', removedOn: null, removedByName: null, removedReason: null, isNewest: false, ...over,
});
const NEWEST = version(3, { note: 'Newest text', isNewest: true });
const THREE = [NEWEST, version(2), version(1, { writtenOn: '2025-12-30' })];
const nothing = () => {};

const PLACES: Record<string, (l: Lesson) => React.ReactElement> = {
  'the window of the office': (l) => <LessonDetailsPanel lesson={l} onClose={nothing} canReschedule={false} onReschedule={nothing} onComplete={nothing} onNoShow={nothing} onCancel={nothing} onBookAgain={nothing} onCorrect={nothing} />,
  'the panel beside the day': (l) => (
    <LessonBesidePanel
      {...({ lesson: l, item: { lesson: l, student: 'Sam Student', instructor: 'Dana Kim', state: 'done' }, state: 'done', day: 'Mon, Dec 14', vehicles: [], canWrite: true, onClose: nothing, onOpen: nothing, onEdit: nothing, onReschedule: nothing, onComplete: nothing, onNoShow: nothing, onCancel: nothing, onCorrect: nothing, onBookAgain: nothing } as unknown as React.ComponentProps<typeof LessonBesidePanel>)}
    />
  ),
  "the instructor's own lesson": (l) => <InstructorLessonDetail lesson={l} studentName="Sam Student" onClose={nothing} />,
};
const draw = (element: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>{element}</MemoryRouter>
    </QueryClientProvider>
  );
const office = (over: Partial<Lesson> = {}) => draw(PLACES['the window of the office']({ ...lesson, ...over }));
const asked = () => school.calls.filter((c) => c.call === `GET ${PATH}`).length;

beforeEach(() => {
  installSchool();
  who.role = 'owner';
  school.answers[`GET ${PATH}`] = THREE;
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe.each(Object.keys(PLACES))('%s', (place) => {
  beforeEach(() => { who.role = place.startsWith('the instructor') ? 'instructor' : 'staff'; });

  it('the newest, and below it "Earlier versions", which opens in place: date, who, text, newest first', async () => {
    draw(PLACES[place](lesson));
    const toggle = await screen.findByRole('button', { name: 'Earlier versions (2)' });
    expect(screen.getByText('Newest text')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Text 2')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const items = within(document.getElementById(toggle.getAttribute('aria-controls')!)!).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual(['Dec 12, Dana KimText 2', 'Dec 30, 2025, Dana KimText 1']);
    fireEvent.click(toggle);
    expect(screen.queryByText('Text 2')).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('one version: nothing more than the text', async () => {
    school.answers[`GET ${PATH}`] = [NEWEST];
    draw(PLACES[place](lesson));
    await waitFor(() => expect(asked()).toBe(1));
    expect(await screen.findByText('Newest text')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Earlier/ })).toBeNull();
  });

  it('cleared: says so, with date and name', async () => {
    school.answers[`GET ${PATH}`] = [version(3, { kind: 'cleared', note: null, isNewest: true }), version(2)];
    draw(PLACES[place]({ ...lesson, instructorNote: null }));
    expect(await screen.findByText('Note cleared on Dec 13 by Dana Kim')).toBeInTheDocument();
    expect(screen.queryByText('No note.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier version' }));
    expect(screen.getByText('Text 2')).toBeInTheDocument();
  });

  it('removed: says when, by whom and why', async () => {
    const gone = { kind: 'removed', note: null, removedOn: '2026-12-30', removedByName: 'Olive Owner', removedReason: 'wrong_student' };
    school.answers[`GET ${PATH}`] = [version(3, { ...gone, isNewest: true }), version(2, { ...gone, removedByName: null, removedReason: 'private_information' })];
    draw(PLACES[place]({ ...lesson, instructorNote: null }));
    expect(await screen.findByText('Text removed on Dec 30 by Olive Owner. Wrong student.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier version' }));
    expect(screen.getByText('Text removed on Dec 30. Private information.')).toBeInTheDocument();
  });

  it('a lesson that never had a note asks for nothing', async () => {
    draw(PLACES[place]({ ...lesson, instructorNote: null, instructorNoteUpdatedAt: null }));
    expect((await screen.findAllByText(/completed/i)).length).toBeGreaterThan(0);
    expect(asked()).toBe(0);
    expect(screen.queryByRole('button', { name: /Earlier/ })).toBeNull();
  });
});

it('without a known name or date it says that, and makes nothing up', async () => {
  school.answers[`GET ${PATH}`] = [NEWEST, version(2, { writtenOn: null, writtenByName: null })];
  office();
  fireEvent.click(await screen.findByRole('button', { name: 'Earlier version' }));
  expect(screen.getByText('Date not known, name not known')).toBeInTheDocument();
});

it('a viewer isn\'t even asked for: the newest text only', async () => {
  who.role = 'viewer';
  office();
  expect(await screen.findByText('Newest text')).toBeInTheDocument();
  await screen.findAllByText(/Sam Student/);
  expect(asked()).toBe(0);
});

it('if the versions can\'t be read, the lesson\'s own note is still there', async () => {
  school.fail[`GET ${PATH}`] = 500;
  office();
  await waitFor(() => expect(asked()).toBe(1));
  expect(screen.getByText('Newest text')).toBeInTheDocument();
});

it('while writing, the instructor sees the earlier ones too', async () => {
  who.role = 'instructor';
  draw(<LessonNoteWindow lesson={lesson as never} when="today" onClose={nothing} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Earlier versions (2)' }));
  expect(screen.getByText('Text 1')).toBeInTheDocument();
});

describe('removing a text', () => {
  const ask = async (name: RegExp) => {
    fireEvent.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name: 'Remove this text?' });
  };

  it.each(['admin', 'staff', 'viewer', 'instructor'])('not for %s', async (role) => {
    who.role = role;
    office();
    if (role !== 'viewer') fireEvent.click(await screen.findByRole('button', { name: 'Earlier versions (2)' }));
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });

  it('asks first, in plain words, and needs a reason; "Keep it" sends nothing', async () => {
    office();
    const dialog = await ask(/^Remove this text, Dec 13, Dana Kim/);
    expect(dialog).toHaveTextContent('Newest text');
    expect(dialog).toHaveTextContent("Nobody will see it in the app again. This can't be undone.");
    expect(dialog).toHaveTextContent("The lesson will have no note. It doesn't go back to an earlier version.");
    expect(dialog).toHaveTextContent('Copies can remain in backups, in calendar events of lessons that are over, and in older entries of the logbook.');
    expect(within(dialog).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['Private information', 'Wrong student', 'Other']);
    expect(within(dialog).getByRole('button', { name: 'Remove text' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove this text?' })).toBeNull());
    expect(writes()).toEqual([]);
  });

  it('sends the version and the reason once, and then the text is gone from the screen', async () => {
    office();
    const dialog = await ask(/^Remove this text, Dec 13, Dana Kim/);
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Private information' }));
    school.after[`POST ${PATH}/v-3/remove-text`] = () => {
      school.answers[`GET ${PATH}`] = [version(3, { kind: 'removed', note: null, isNewest: true, removedOn: '2026-12-30', removedByName: 'Olive Owner', removedReason: 'private_information' }), version(2)];
    };
    const remove = within(dialog).getByRole('button', { name: 'Remove text' });
    fireEvent.click(remove);
    fireEvent.click(remove);
    // The lesson this window was opened with still has the text; the versions know better.
    expect(await screen.findByText('Text removed on Dec 30 by Olive Owner. Private information.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Newest text')).toBeNull());
    expect(school.calls.filter((c) => !c.call.startsWith('GET')).map((c) => [c.call, c.body])).toEqual([[`POST ${PATH}/v-3/remove-text`, { reason: 'private_information' }]]);
  });

  it('of an earlier one: says nothing about the lesson\'s own note, and can fail', async () => {
    office();
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier versions (2)' }));
    const dialog = await ask(/^Remove this text, Dec 12, Dana Kim/);
    expect(dialog).not.toHaveTextContent('The lesson will have no note');
    school.fail[`POST ${PATH}/v-2/remove-text`] = 409;
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Other' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove text' }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Newest text')).toBeInTheDocument();
  });
});
