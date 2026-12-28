import { describe, expect, it } from 'vitest';
import { bookingLockKeys, type BookingLockTarget } from '../services/bookingLocks';

/**
 * Bookings of several lessons (docs/ARCHITECTURE.md §128) can't wait for each
 * other: whatever they share, they lock it in the same order.
 */
const lesson = (date: string, instructorId: string, studentId: string, vehicleIds: string[] = []): BookingLockTarget => ({ date, instructorId, studentId, vehicleIds });
const A = lesson('2026-12-29', 'i-1', 's-1', ['v-1', 'v-2']);
const B = lesson('2026-12-29', 'i-2', 's-1', ['v-2', 'v-3']);
const C = lesson('2026-12-31', 'i-1', 's-1', ['v-3', 'v-1']);

describe('bookingLockKeys for several lessons', () => {
  it('one ascending list, each lock once, the same whatever the order of the lessons and the cars', () => {
    const keys = bookingLockKeys('t', [A, B, C]);
    // 29th: two instructors, one student, three cars. 31st: one, one, two.
    expect(keys).toHaveLength(6 + 4);
    expect(new Set(keys).size).toBe(10);
    expect(keys.every((key, i) => i === 0 || keys[i - 1] < key)).toBe(true);
    expect(bookingLockKeys('t', [C, { ...B, vehicleIds: ['v-3', 'v-2'] }, A])).toEqual(keys);
  });

  it('what two students share comes in the same order in both', () => {
    const others = bookingLockKeys('t', [C, B, A].map((l) => ({ ...l, studentId: 's-2' })));
    const mine = bookingLockKeys('t', [A, B, C]);
    const shared = mine.filter((key) => others.includes(key));
    expect(shared).toHaveLength(8);
    expect(others.filter((key) => mine.includes(key))).toEqual(shared);
  });

  it('one lesson locks what it always did; another school shares nothing', () => {
    expect(bookingLockKeys('t', [A])).toEqual(bookingLockKeys('t', A));
    expect(bookingLockKeys('other', A).some((key) => bookingLockKeys('t', A).includes(key))).toBe(false);
  });
});
