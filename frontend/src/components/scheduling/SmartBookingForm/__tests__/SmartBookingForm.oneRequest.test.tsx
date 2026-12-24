import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SmartBookingForm } from '../index';
import type { Student, Instructor, Lesson } from '@/types';

/**
 * The final button sends one request, however fast it is pressed
 * (docs/ARCHITECTURE.md section 106).
 */
const { create, update, findRanked } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), findRanked: vi.fn() }));
vi.mock('@/api', () => ({
  schedulingApi: { findRankedAvailableSlots: findRanked, getDatePresets: vi.fn().mockResolvedValue(null) },
  lessonsApi: { create, update, getByStudent: vi.fn().mockResolvedValue({ data: [] }) },
  studentsApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  instructorsApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
}));
vi.mock('../PaymentNeededBanner', () => ({ PaymentNeededBanner: () => null }));
vi.mock('../SetupStep', async (original) => ({
  ...(await original<typeof import('../SetupStep')>()),
  OutstandingFeeFlagsBanner: () => null,
}));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ settings: { defaultLessonCost: 150 } }) }));

const student = { id: 's1', tenantId: 't1', fullName: 'Aisha Williams', zipCode: '90008', address: '555 Maple Ave, Los Angeles, CA 90008' } as Student;
const instructor = { id: 'i1', tenantId: 't1', fullName: 'John Smith', zipCode: '90008' } as Instructor;
const slot = (start: string, end: string) => ({
  date: '2027-05-03', startTime: start, endTime: end, startTimeLocal: start, endTimeLocal: end, instructorId: 'i1', available: true,
  proximityScore: 100, instructorName: 'John Smith', instructorZip: '90008', comingFrom: 'home', outsideServiceArea: false,
});
const lesson = {
  id: 'l1', tenantId: 't1', studentId: 's1', instructorId: 'i1', vehicleId: 'v1', date: '2027-05-01' as unknown as Date,
  startTime: '09:00:00', endTime: '11:00:00', duration: 120, lessonType: 'behind_wheel', status: 'scheduled', cost: 75,
} as Lesson;

const refused = (status: number, data: object) => Object.assign(new Error('refused'), { response: { status, data } });
const button = () => screen.getByRole('button', { name: /Confirm Booking|Booking\.\.\./ }) as HTMLButtonElement;

/** A click that lands before React has drawn anything new. */
const pressTwiceAtOnce = (press: (b: HTMLButtonElement) => void) => {
  const b = button();
  act(() => { press(b); press(b); });
};

function open(props: Partial<React.ComponentProps<typeof SmartBookingForm>>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const done = vi.fn();
  render(<QueryClientProvider client={client}><SmartBookingForm preselectedStudent={student} onBookingComplete={done} {...props} /></QueryClientProvider>);
  return done;
}
const atThisTime = { preselectedInstructor: instructor, preselectedDate: new Date(2027, 4, 3), preselectedTime: { start: '10:00', end: '12:00' } };

async function searchAndPick(name: RegExp) {
  const user = userEvent.setup();
  const find = await screen.findByRole('button', { name: /find available/i });
  await waitFor(() => expect(find).toBeEnabled());
  await user.click(find);
  await pick(name);
}
/** Opens the instructor's group, then takes the time. */
async function pick(name: RegExp) {
  const user = userEvent.setup();
  await screen.findByText('Available Time Slots');
  const names = await screen.findAllByText('John Smith');
  await user.click(names[names.length - 1]);
  await user.click(await screen.findByText(name));
}

describe('the final booking button sends one request', () => {
  beforeEach(() => {
    create.mockReset().mockResolvedValue({ data: { id: 'new-lesson' } });
    update.mockReset().mockResolvedValue({ data: { id: 'l1' } });
    findRanked.mockReset().mockResolvedValue({ slots: [slot('10:00', '12:00')], failedInstructors: [] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('double click', async () => {
    const done = open(atThisTime);
    pressTwiceAtOnce((b) => b.click());
    await waitFor(() => expect(done).toHaveBeenCalledWith('new-lesson'));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('Enter pressed twice', async () => {
    const done = open(atThisTime);
    // jsdom does not turn Enter into a click by itself; a browser does.
    pressTwiceAtOnce((b) => { if (fireEvent.keyDown(b, { key: 'Enter' })) b.click(); });
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);

    cleanup();
    create.mockClear();
    const doneAgain = open(atThisTime);
    button().focus();
    await userEvent.setup().keyboard('{Enter}{Enter}');
    await waitFor(() => expect(doneAgain).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a late click after it was saved, before the form closes', async () => {
    const done = open(atThisTime);
    await act(async () => { button().click(); });
    expect(done).toHaveBeenCalledTimes(1);
    await act(async () => { button().click(); });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('double click on a reschedule', async () => {
    open({ existingLesson: lesson, prefilledInstructorId: 'i1' });
    await searchAndPick(/10:00 AM - 12:00 PM/);
    pressTwiceAtOnce((b) => b.click());
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('works again after a failure, and again sends one', async () => {
    const done = open(atThisTime);
    create.mockRejectedValueOnce(refused(500, { error: 'Server hiccup' }));
    pressTwiceAtOnce((b) => b.click());
    expect(await screen.findByText('Server hiccup')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button()).toBeEnabled());

    pressTwiceAtOnce((b) => b.click());
    await waitFor(() => expect(done).toHaveBeenCalledWith('new-lesson'));
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('works again after the time was taken, also when the new search fails', async () => {
    for (const searchWorks of [true, false]) {
      create.mockClear();
      open({ prefilledInstructorId: 'i1' });
      await searchAndPick(/10:00 AM - 12:00 PM/);
      create.mockRejectedValueOnce(refused(409, { error: 'Scheduling conflict', conflictType: 'instructor_busy' }));
      if (searchWorks) findRanked.mockResolvedValueOnce({ slots: [slot('14:00', '16:00')], failedInstructors: [] });
      else findRanked.mockRejectedValueOnce(refused(500, { error: 'Search failed' }));
      pressTwiceAtOnce((b) => b.click());
      if (searchWorks) {
        expect(await screen.findByText(/was just taken/)).toBeInTheDocument();
        await pick(/2:00 PM - 4:00 PM/);
      } else {
        expect(await screen.findByText('Search failed')).toBeInTheDocument();
      }
      expect(create).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(button()).toBeEnabled());
      pressTwiceAtOnce((b) => b.click());
      await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
      cleanup();
    }
  });

  it('"Book another" can book again', async () => {
    open({ prefilledInstructorId: 'i1' });
    const user = userEvent.setup();
    await searchAndPick(/10:00 AM - 12:00 PM/);
    pressTwiceAtOnce((b) => b.click());
    await user.click(await screen.findByRole('button', { name: /book another/i }));
    await searchAndPick(/10:00 AM - 12:00 PM/);
    pressTwiceAtOnce((b) => b.click());
    await screen.findByRole('button', { name: /book another/i });
    expect(create).toHaveBeenCalledTimes(2);
  });
});
