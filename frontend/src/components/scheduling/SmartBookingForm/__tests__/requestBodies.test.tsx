import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { at, choose, details, INSTRUCTORS, mia, openForm, pick, press, searches, setOpen, settle, type } from '@/test/booking';
import { installSchool, lesson, removeSchool, school, sent, setWidth } from '@/test/studentsPage';
import type { Instructor, Lesson } from '@/types';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

/**
 * What the form sends, held against what the form before it (§117) sent for the
 * same choices. BEFORE is not written by hand: the old form was filled in over
 * this same school, and these are its requests. One thing is different on
 * purpose: moving a lesson names no car any more, the server decides (§118).
 */
const BEFORE = {
  'plain': {
    search: { studentId: "s-mia-minor", pickupZip: "92101", duration: 120 },
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "10:00:00", endTime: "12:00:00", duration: 120, lessonType: "behind_wheel", cost: 150, pickupAddress: "342 Test Ave, San Diego, CA, 92101", studentId: "s-mia-minor", lessonNumber: 2 },
  },
  'other instructor': {
    search: { studentId: "s-mia-minor", pickupZip: "92101", duration: 120 },
    sent: { instructorId: "i-ben", vehicleId: null, date: "2026-12-29", startTime: "10:00:00", endTime: "12:00:00", duration: 120, lessonType: "behind_wheel", cost: 150, pickupAddress: "342 Test Ave, San Diego, CA, 92101", studentId: "s-mia-minor", lessonNumber: 2 },
  },
  'everything': {
    search: { studentId: "s-mia-minor", pickupZip: "92102", duration: 90 },
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "10:00:00", endTime: "11:30:00", duration: 90, lessonType: "road_test", cost: 99.5, pickupAddress: "Bayview High, front gate, San Diego, CA 92102", notes: "Gate code 12", studentId: "s-mia-minor", lessonNumber: 7 },
  },
  'emptied': {
    search: { studentId: "s-mia-minor", pickupZip: "92101", duration: 120 },
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "10:00:00", endTime: "12:00:00", duration: 120, lessonType: "behind_wheel", cost: 0, pickupAddress: "342 Test Ave, San Diego, CA, 92101", studentId: "s-mia-minor", lessonNumber: null },
  },
  'again': {
    search: { studentId: "s-mia-minor", pickupZip: "92102", duration: 90, instructorId: "i-dana" },
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "10:00:00", endTime: "11:30:00", duration: 90, lessonType: "observation", cost: 150, pickupAddress: "9 School Rd, San Diego, CA 92102", studentId: "s-mia-minor", lessonNumber: 2 },
  },
  'clicked': {
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "13:15:00", endTime: "14:30:00", duration: 75, lessonType: "behind_wheel", cost: 150, pickupAddress: "342 Test Ave, San Diego, CA, 92101", studentId: "s-mia-minor", lessonNumber: 2 },
  },
  'clicked, no student': {
    sent: { instructorId: "i-dana", vehicleId: null, date: "2026-12-29", startTime: "13:15:00", endTime: "14:30:00", duration: 75, lessonType: "behind_wheel", cost: 150, pickupAddress: "342 Test Ave, San Diego, CA, 92101", studentId: "s-mia-minor", lessonNumber: 2 },
  },
  'moved': {
    search: { studentId: "s-mia-minor", pickupZip: "92102", duration: 90, instructorId: "i-dana", excludeLessonId: "l-2026-12-30" },
    sent: { instructorId: "i-dana", date: "2026-12-29", startTime: "10:00:00", endTime: "11:30:00", duration: 90, lessonType: "classroom", cost: 150, pickupAddress: "9 School Rd, San Diego, CA 92102" },
  },
  'moved with changes': {
    search: { studentId: "s-mia-minor", pickupZip: "92101", duration: 120, instructorId: "i-dana", excludeLessonId: "l-2026-12-30" },
    sent: { instructorId: "i-ben", date: "2026-12-29", startTime: "10:00:00", endTime: "12:00:00", duration: 120, lessonType: "road_test", cost: 75, pickupAddress: "342 Test Ave, San Diego, CA, 92101", notes: "Ring twice" },
  },
} as const;

const student = () => mia();
const clicked = { preselectedInstructor: { id: 'i-dana', fullName: 'Dana Kim' } as Instructor, preselectedDate: new Date(2026, 11, 29), preselectedTime: { start: '13:15', end: '14:30' }, prefilledDuration: 75 };
const moved = { prefilledInstructorId: 'i-dana', prefilledDuration: 90, prefilledLessonType: 'classroom' as const, prefilledPickupAddress: '9 School Rd, San Diego, CA 92102' };
const existing = (over: object = {}) => lesson('2026-12-30', 'scheduled', { cost: '75.00', duration: '90.00', lessonType: 'classroom', lessonNumber: 3, vehicleId: 'v-9', pickupAddress: moved.prefilledPickupAddress, ...over }) as unknown as Lesson;

const WIDTHS = [375, 1366];
let wide = false;
const open = () => (wide ? press(/^Lesson details/) : press('Change the lesson details'));
const more = () => press(/^More/, details());
const shut = async () => { await press('Show times'); await settle(); };
const time = () => pick(/10:00 AM/);
const note = async (text: string) => {
  if (wide) await press('Add a note for the instructor');
  await type(screen.getByRole('textbox', { name: 'Note for the instructor' }), text);
};
const goOn = async () => { if (!wide) { await press('Continue'); await settle(); } };
const send = async () => { await act(async () => screen.getByRole('button', { name: /^(Book|Move the) lesson$/ }).click()); await settle(); };
const typeAddress = async (address: string) => {
  await choose(/^Another place/);
  await type(screen.getByRole('textbox', { name: 'Address of the other place' }), address);
};

beforeEach(() => {
  installSchool();
  school.instructors = INSTRUCTORS;
  school.rows = [student() as never];
  school.people = [{ type: 'student', id: 's-mia-minor', name: 'Mia Minor', phone: null, email: null, status: 'active', archivedAt: null }];
  school.lessons['s-mia-minor'] = [lesson('2026-12-01', 'completed'), lesson('2026-12-08', 'cancelled')];
  setOpen([at('2026-12-29', '10:00'), at('2026-12-29', '10:00', 'ben')]);
});
afterEach(() => {
  cleanup();
  removeSchool();
  document.documentElement.style.overflow = '';
});

const WAYS: Record<keyof typeof BEFORE, () => Promise<void>> = {
  plain: async () => {
    await openForm({ preselectedStudent: student() });
    await time();
    await goOn();
  },
  'other instructor': async () => {
    await openForm({ preselectedStudent: student() });
    await time();
    await goOn();
    await choose(/^Ben Ortiz/);
  },
  everything: async () => {
    await openForm({ preselectedStudent: student() });
    await open();
    await typeAddress('Bayview High, front gate, San Diego, CA 92102');
    await choose('1.5 hours');
    await more();
    await type(screen.getByRole('spinbutton', { name: 'Price ($)' }), '99.5');
    await type(screen.getByRole('combobox', { name: 'Lesson number' }), '7');
    await choose('Road test');
    await shut();
    await time();
    await goOn();
    await note('Gate code 12');
  },
  emptied: async () => {
    await openForm({ preselectedStudent: student() });
    await open();
    await more();
    await type(screen.getByRole('spinbutton', { name: 'Price ($)' }), '');
    await type(screen.getByRole('combobox', { name: 'Lesson number' }), '');
    await shut();
    await time();
    await goOn();
  },
  again: async () => {
    await openForm({ preselectedStudent: student(), ...moved, prefilledLessonType: 'observation' });
    await time();
    await goOn();
  },
  clicked: () => openForm({ preselectedStudent: student(), ...clicked }),
  'clicked, no student': async () => {
    await openForm(clicked);
    await type(screen.getByRole('textbox'), 'mia');
    await settle(450);
    await settle();
    await press(/^Mia Minor/);
    await settle();
  },
  moved: async () => {
    await openForm({ preselectedStudent: student(), ...moved, existingLesson: existing() });
    await time();
  },
  'moved with changes': async () => {
    // Everything that can be changed, on a lesson that isn't a classroom one.
    await openForm({ preselectedStudent: student(), ...moved, prefilledLessonType: 'behind_wheel', existingLesson: existing({ lessonType: 'behind_wheel' }) });
    await open();
    await choose(/^Home/);
    await choose('2 hours');
    await more();
    await type(screen.getByRole('spinbutton', { name: 'Price ($)' }), '75');
    await choose('Road test');
    if (!wide) await note('Ring twice');
    await shut();
    // One for the pickup and the length; the old form only had the lesson's instructor until one was chosen.
    await type(within(document.body).getAllByRole('combobox', { name: 'Instructor' })[0], '');
    await settle();
    await time();
    if (wide) {
      await note('Ring twice');
      await choose(/^Ben Ortiz/);
    } else await type(screen.getAllByRole('combobox', { name: 'Instructor' })[1], 'i-ben');
  },
};

it.each(WIDTHS.flatMap((width) => (Object.keys(BEFORE) as (keyof typeof BEFORE)[]).map((way) => [way, width] as const)))('%s, at %ipx: the same request as before', async (way, width) => {
  wide = width === 1366;
  setWidth(width);
  await WAYS[way]();
  await send();
  const moving = way.startsWith('moved');
  expect(sent('POST /lessons')).toEqual(moving ? [] : [BEFORE[way].sent]);
  expect(sent('PUT /lessons/l-2026-12-30')).toEqual(moving ? [BEFORE[way].sent] : []);
  // null would take the car off.
  expect('vehicleId' in (sent(moving ? 'PUT /lessons/l-2026-12-30' : 'POST /lessons')[0] as object)).toBe(!moving);
  const before = BEFORE[way];
  if (!('search' in before)) expect(searches()).toEqual([]);
  // The days are the week's now, and the time of day is not asked for any more.
  else expect(searches()).toContainEqual({ ...before.search, startDate: expect.any(String), endDate: expect.any(String) });
});
