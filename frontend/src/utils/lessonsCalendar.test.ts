import { afterEach, describe, expect, it } from 'vitest';
import { bookableTimes, datesOf, dayFullness, monthSheet, pickupCity, weekOf } from './lessonsCalendar';

describe('weekOf', () => {
  const realTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = realTz;
  });
  // Every day of three years, worked out in UTC and without the page's helpers.
  const days = Array.from({ length: 3 * 365 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)));
  const text = (d: Date) => d.toISOString().slice(0, 10);
  const plus = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

  it.each(['UTC', 'America/Los_Angeles', 'Europe/London', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    'is Sunday to Saturday, as tenantNow.weekStart and weekEnd are, browser in %s',
    (zone) => {
      process.env.TZ = zone;
      for (const day of days) {
        const sunday = plus(day, -day.getUTCDay());
        expect(weekOf(text(day)), text(day)).toEqual({ start: text(sunday), end: text(plus(sunday, 6)) });
      }
      // Seven days each, whatever the clocks do.
      expect(datesOf(weekOf('2027-03-14'))).toEqual(['2027-03-14', '2027-03-15', '2027-03-16', '2027-03-17', '2027-03-18', '2027-03-19', '2027-03-20']);
      expect(datesOf(weekOf('2027-11-07'))).toHaveLength(7);
    }
  );
});

describe('monthSheet', () => {
  const realTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = realTz;
  });
  it.each(['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati'])('whole weeks, only those the month needs, for ten years (browser in %s)', (zone) => {
    process.env.TZ = zone;
    const text = (d: Date) => d.toISOString().slice(0, 10);
    const seen = new Set<number>();
    for (let m = 0; m < 120; m += 1) {
      const first = new Date(Date.UTC(2026, m, 1));
      const last = new Date(Date.UTC(2026, m + 1, 0));
      const start = new Date(first.getTime() - first.getUTCDay() * 86_400_000);
      const end = new Date(last.getTime() + (6 - last.getUTCDay()) * 86_400_000);
      expect(monthSheet(text(last)), text(first)).toEqual({ start: text(start), end: text(end) });
      seen.add(datesOf(monthSheet(text(first))).length / 7);
    }
    expect([...seen].sort()).toEqual([4, 5, 6]);
  });
});

describe('pickupCity', () => {
  it.each([
    ['512 Third Ave, Chula Vista, CA 91910', 'Chula Vista'],
    ['512 Third Ave, Chula Vista, CA, 91910', 'Chula Vista'],
    ['8 Main St, Apt 2, Coeur d\'Alene, ID 83814-1234, USA', "Coeur d'Alene"],
    ['1 A St, San Diego, California', 'San Diego'],
    ['9 Rue X, Piñon Hills, CA 92372', 'Piñon Hills'],
  ])('%s: %s', (address, city) => expect(pickupCity(address)).toBe(city));

  it.each([null, undefined, '', 'Chula Vista', '512 Third Ave', '512 Third Ave, Chula Vista', '512 Third Ave, CA 91910', 'Ocean View Ave, CA', 'by the school gate, call first'])(
    'no city rather than a wrong one: %s',
    (address) => expect(pickupCity(address)).toBeNull()
  );
});

describe('bookableTimes', () => {
  const day = '2027-01-15';
  const slot = (startTimeLocal: string, endTimeLocal: string, date = day) => ({ instructorId: 'i', date, startTimeLocal, endTimeLocal });
  const facts = {
    lessons: [{ instructorId: 'i', date: day, startTime: '10:00:00', endTime: '12:00:00', status: 'scheduled' }] as never[],
    timeOff: [],
    buffer: 15,
    range: { start: day, end: day },
    clock: { today: day, time: '08:00' },
  };
  const starts = (slots: ReturnType<typeof slot>[], more = {}) => bookableTimes(slots, { ...facts, ...more }).map((t) => t.start);

  it('keeps exactly the buffer, and nothing closer, before and after a lesson', () => {
    expect(starts([slot('08:45', '09:45'), slot('08:46', '09:46'), slot('12:14', '13:14'), slot('12:15', '13:15')])).toEqual(['08:45', '12:15']);
  });

  it('a time that starts this minute has started', () => {
    expect(starts([slot('08:00', '09:00'), slot('08:01', '09:01')])).toEqual(['08:01']);
  });

  it('a cancelled lesson and a no-show free their time', () => {
    for (const status of ['cancelled', 'no_show'])
      expect(starts([slot('10:00', '12:00')], { lessons: [{ ...(facts.lessons[0] as object), status }] })).toEqual(['10:00']);
  });

  it('time off counts only when approved, and only its own hours', () => {
    const off = { instructorId: 'i', startDate: day, endDate: day, startTime: '14:00:00', endTime: '16:00:00', isApproved: true };
    const slots = [slot('13:00', '14:00'), slot('13:30', '14:30'), slot('16:00', '17:00')];
    expect(starts(slots, { timeOff: [off] })).toEqual(['13:00', '16:00']);
    expect(starts(slots, { timeOff: [{ ...off, isApproved: false }] })).toHaveLength(3);
    expect(starts(slots, { timeOff: [{ ...off, startTime: null, endTime: null }] })).toEqual([]);
  });

  it('nothing outside the days asked for', () => {
    expect(starts([slot('13:00', '14:00', '2027-01-14'), slot('13:00', '14:00', '2027-01-16')])).toEqual([]);
  });
});

describe('dayFullness', () => {
  it.each([
    [17, 3, 'nearly', 0.85],
    [14, 6, 'open', 0.7],
    [3, 1, 'nearly', 0.75], // exactly a quarter
    [2, 1, 'open', 2 / 3],
    [4, 0, 'full', 1],
    [0, 12, 'open', 0],
    [299, 100, 'open', 299 / 399], // 25.06% open: whole numbers, not rounded ones
    [300, 100, 'nearly', 0.75],
  ])('%i taken, %i open: %s', (taken, open, level, filled) => {
    expect(dayFullness({ taken, open, works: true })).toEqual({ level, filled });
  });
  it('nothing taken and nothing open is nothing', () => {
    expect(dayFullness({ taken: 0, open: 0, works: true })).toBeNull();
  });
  it('full only where somebody works', () => {
    expect(dayFullness({ taken: 4, open: 0, works: false })).toBeNull();
  });
  it('open times that are not known are never a guess', () => {
    expect(dayFullness({ taken: 4, open: null, works: true })).toBeNull();
  });
});
