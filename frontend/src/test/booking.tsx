import React, { useState } from 'react';
import { expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { SmartBookingForm, type SmartBookingFormProps } from '@/components/scheduling/SmartBookingForm';
import * as history from '@/hooks/useBackCloses';
import type { Instructor, Student } from '@/types';
import { minor, row, school, sent } from './studentsPage';

/** The booking form over the fake school: its open times, and how the tests go through it. */

export const SLOTS = 'POST /availability/find-slots-ranked';
export const HOME = { addressLine1: '342 Test Ave', city: 'San Diego', state: 'CA', zipCode: '92101' };
export const mia = (over: Record<string, unknown> = {}) => row('Mia Minor', { ...minor, ...HOME, ...over }) as unknown as Student;

const NAMES: Record<string, string> = { dana: 'Dana Kim', ben: 'Ben Ortiz', cleo: 'Cleo Park' };
export const INSTRUCTORS = Object.entries(NAMES).map(([id, fullName]) => ({ id: `i-${id}`, fullName, status: 'active' }));
interface Open { date: string; start: string; who?: string; score?: number; outside?: boolean; zip?: string | null }
export const at = (date: string, start: string, who = 'dana', over: Partial<Open> = {}): Open => ({ date, start, who, ...over });
const later = (start: string, minutes: number) => {
  const [h, m] = start.split(':').map(Number);
  const all = h * 60 + m + minutes;
  return `${String(Math.floor(all / 60)).padStart(2, '0')}:${String(all % 60).padStart(2, '0')}`;
};

interface Asked { startDate: string; endDate: string; duration: number; instructorId?: string; picked?: { date: string; startTime: string; endTime: string; instructorId: string }[] }
/**
 * What the server finds: these, in this order, within the days and for the
 * instructor that were asked for. What is picked counts as booked (§128): no
 * second lesson at that time, and not more than `perDay` on one day. The time of
 * a pick itself is judged by the other picks.
 */
export function setOpen(open: Open[], perDay = 9) {
  school.answers[SLOTS] = ({ body }: { body: Asked }) =>
    open
      .filter((o) => o.date >= body.startDate && o.date <= body.endDate && (!body.instructorId || `i-${o.who}` === body.instructorId))
      .filter(({ date, start }) => {
        const others = (body.picked ?? []).filter((p) => p.date === date && p.startTime.slice(0, 5) !== start);
        return others.length < perDay && !others.some((p) => p.startTime.slice(0, 5) < later(start, body.duration) && start < p.endTime.slice(0, 5));
      })
      .map(({ date, start, who = 'dana', score = who === 'dana' ? 100 : 70, outside = false, zip = '92101' }) => ({
        // The instants are UTC and another hour: only the local ones are the school's.
        date, startTime: `${date}T${start}:00.000Z`, endTime: `${date}T${later(start, body.duration)}:00.000Z`,
        startTimeLocal: start, endTimeLocal: later(start, body.duration),
        instructorId: `i-${who}`, vehicleId: null, available: true, proximityScore: score, instructorName: NAMES[who], instructorZip: zip, comingFrom: 'home', outsideServiceArea: outside,
      }));
}

export const done = vi.fn();
export const cancelled = vi.fn();
let navigate: ReturnType<typeof useNavigate>;
/** The phone's own Back button. */
export const phoneBack = () => act(async () => navigate(-1));

const Host: React.FC<{ props: SmartBookingFormProps }> = ({ props }) => {
  const [open, setOpen] = useState(false);
  history.useFollowHistory?.();
  navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open the form</button>
      {open && (
        <SmartBookingForm {...props} onBookingComplete={(id) => { done(id); setOpen(false); }} onCancel={() => { cancelled(); setOpen(false); }} />
      )}
    </>
  );
};

export const settle = (ms = 20) => act(async () => { await new Promise((ready) => setTimeout(ready, ms)); });
export async function openForm(props: SmartBookingFormProps = {}) {
  done.mockClear();
  cancelled.mockClear();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter initialEntries={['/before', '/page']} initialIndex={1}>
        <Host props={props} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Open the form' })));
  await settle();
}

export const press = (name: string | RegExp, inside: HTMLElement = document.body) => act(async () => fireEvent.click(within(inside).getByRole('button', { name })));
export const type = (el: HTMLElement, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
export const choose = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole('radio', { name })));
/** The lesson details, from wherever they are: with one lesson on a phone's "Check and book" they are behind its "Change" (§129). */
export const openDetails = async () => {
  const direct = screen.queryByRole('button', { name: /^(Change the lesson details|Lesson details.*)$/ });
  if (direct) return act(async () => fireEvent.click(direct));
  await press(/^Change lesson 1/);
  await press('Length, price and lesson number');
};
/** One of the free instructors: listed, or in the "Change" of the only lesson on a phone (§129). */
export const chooseInstructor = async (name: string | RegExp) => {
  if (screen.queryByRole('radio', { name })) return choose(name);
  await press(/^Change lesson 1/);
  await choose(name);
  await press('Done');
};
/** "9:00 AM, 3 instructors, picked", as they are read out. */
export const times = () => [...document.querySelectorAll('[data-time]')].map((el) => el.getAttribute('aria-label'));
/** Presses a time; when it asks who teaches (§130), the first one, as the server has them. */
export const pick = async (name: string | RegExp) => {
  await waitFor(() => expect(screen.getByRole('button', { name })).toBeInTheDocument());
  await press(name);
  const asks = screen.queryByRole('dialog', { name: /^Who teaches\?/ });
  if (asks) await act(async () => fireEvent.click(within(within(asks).getByRole('list')).getAllByRole('button')[0]));
  await settle();
};
export const searches = () => sent(SLOTS).filter((s) => !s.picked);
/** The searches of one day that know what is picked (§128). */
export const daySearches = () => sent(SLOTS).filter((s) => s.picked);
export const details = () => screen.getByRole('dialog', { name: 'Lesson details' });
/** What a screen reader is told: loading, results, a notice. */
export const status = () => screen.getAllByRole('status', { hidden: true }).map((el) => el.textContent).join(' ').trim();
/** A time in somebody's row of the calendar, as Home and Lessons hand it to the form. */
export const clickedAt = (id: string, fullName: string, date: string, start: string, end: string) => ({ clicked: { instructor: { id, fullName } as Instructor, date, start, end } });
