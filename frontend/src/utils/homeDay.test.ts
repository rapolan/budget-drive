import { describe, it, expect } from 'vitest';
import type { Lesson } from '@/types';
import { feeNote, groupDay, layoutDay, lessonState, shortTime, stateWord, type HomeLesson } from './homeDay';

const lesson = (startTime: string, endTime: string, more: Partial<Lesson> = {}) =>
  ({ id: `${startTime}-${endTime}-${more.instructorId ?? 'i1'}`, instructorId: 'i1', status: 'scheduled', startTime, endTime, ...more }) as Lesson;
const home = (l: Lesson, instructor = 'Marcus Webb', time = '12:00'): HomeLesson => ({ lesson: l, student: 'Ava', instructor, state: lessonState(l, time) });

describe('lessonState', () => {
  it.each([
    ['11:59', 'upcoming'],
    ['12:00', 'now'],
    ['13:59', 'now'],
    ['14:00', 'mark'],
    ['14:01', 'mark'],
  ])('a 12:00 to 14:00 lesson at %s is %s', (time, state) => {
    expect(lessonState(lesson('12:00:00', '14:00:00'), time)).toBe(state);
  });

  it.each([
    ['completed', 'done'],
    ['cancelled', 'cancelled'],
    ['no_show', 'no_show'],
  ] as const)('%s is %s at any time', (status, state) => {
    for (const time of ['00:00', '13:00', '23:59']) expect(lessonState(lesson('12:00', '14:00', { status }), time)).toBe(state);
  });

  it('a lesson that ends at midnight is on until the day is over', () => {
    expect(lessonState(lesson('23:00', '00:00'), '23:59')).toBe('now');
  });

  it('tells a viewer that it is still to mark, not to mark it', () => {
    expect(stateWord('mark', true)).toBe('Mark this');
    expect(stateWord('mark', false)).toBe('To mark');
  });
});

describe('layoutDay', () => {
  const hours = (...lessons: Lesson[]) => {
    const { fromHour, toHour } = layoutDay(lessons.map((l) => home(l)));
    return [fromHour, toHour];
  };

  it('is 8 AM to 5 PM, and longer in whole hours when a lesson needs it', () => {
    expect(hours(lesson('08:00', '17:00'))).toEqual([8, 17]);
    expect(hours(lesson('07:45', '09:00'))).toEqual([7, 17]);
    expect(hours(lesson('16:00', '17:01'))).toEqual([8, 18]);
    expect(hours(lesson('19:00', '20:30'))).toEqual([8, 21]);
    expect(hours(lesson('23:45', '00:00'))).toEqual([8, 24]);
    expect(hours()).toEqual([8, 17]);
  });

  it('one row per instructor with a lesson, by name; two with one name stay apart', () => {
    const { rows } = layoutDay([
      home(lesson('09:00', '10:00', { instructorId: 'b' }), 'Zed'),
      home(lesson('09:00', '10:00', { instructorId: 'a' }), 'Ann'),
      home(lesson('11:00', '12:00', { instructorId: 'c' }), 'Ann'),
    ]);
    expect(rows.map((r) => r.instructorId)).toEqual(['a', 'c', 'b']);
  });

  const lanes = (...lessons: Lesson[]) => {
    const { rows, blocks } = layoutDay(lessons.map((l) => home(l)));
    return { lanes: rows[0].lanes, of: Object.fromEntries(blocks.map((b) => [b.lesson.startTime, b.lane])) };
  };

  it('puts overlapping lessons on separate lines, back-to-back ones on one', () => {
    expect(lanes(lesson('09:00', '11:00'), lesson('11:00', '12:00'))).toEqual({ lanes: 1, of: { '09:00': 0, '11:00': 0 } });
    expect(lanes(lesson('09:00', '11:00'), lesson('10:59', '12:00'))).toEqual({ lanes: 2, of: { '09:00': 0, '10:59': 1 } });
    // The third fits after the first.
    expect(lanes(lesson('09:00', '11:00'), lesson('10:00', '12:00'), lesson('11:00', '13:00'))).toEqual({ lanes: 2, of: { '09:00': 0, '10:00': 1, '11:00': 0 } });
  });

  it('15-minute lessons are drawn an hour wide and still never cover each other', () => {
    const { blocks, rows } = layoutDay(['09:00', '09:15', '09:30', '09:45'].map((t, i) => home(lesson(t, ['09:15', '09:30', '09:45', '10:00'][i]))));
    expect(rows[0].lanes).toBe(4);
    expect(blocks.map((b) => [b.end - b.start, b.drawEnd - b.drawStart])).toEqual(Array(4).fill([15, 60]));
  });

  it('a cancelled lesson gives the first line to the one booked in its place', () => {
    const { blocks } = layoutDay([home(lesson('09:00', '10:00', { id: 'old', status: 'cancelled' })), home(lesson('09:00', '10:00', { id: 'new' }))]);
    expect(Object.fromEntries(blocks.map((b) => [b.lesson.id, b.lane]))).toEqual({ new: 0, old: 1 });
  });

  it('20 lessons at once: no two share a place, and the list is in time order', () => {
    const many = Array.from({ length: 20 }, (_, i) => home(lesson(`${String(8 + (i % 7)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, `${String(10 + (i % 7)).padStart(2, '0')}:00`, { id: `x${i}`, instructorId: `i${i % 3}` })));
    const { blocks } = layoutDay(many);
    expect(blocks).toHaveLength(20);
    for (const a of blocks) for (const b of blocks) {
      if (a !== b && a.row === b.row && a.lane === b.lane) expect(a.drawEnd <= b.drawStart || b.drawEnd <= a.drawStart).toBe(true);
    }
    const starts = blocks.map((b) => b.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

it('shortTime drops the seconds and the AM', () => {
  expect(['08:00:00', '12:30', '00:15:00', '19:05'].map(shortTime)).toEqual(['8:00', '12:30', '12:15', '7:05']);
});

// lessonService: noShowLesson flags a fee whenever an amount is set;
// cancelLesson only from inside the window and before the start.
describe('feeNote', () => {
  const clock = { today: '2026-08-17', time: '12:00' };
  const fees = { cancellationFeeAmount: '50.00', cancellationFeeWindowHours: 24 } as never;
  const note = (action: 'complete' | 'noShow' | 'cancel', startTime: string, settings = fees, date = '2026-08-17') =>
    feeNote(action, { date, startTime }, clock, settings);

  it('names the fee for a no-show, and for a cancel that is still ahead', () => {
    expect(note('noShow', '09:00')).toMatch(/adds a \$50\.00 no-show fee/);
    expect(note('cancel', '15:00')).toMatch(/within 24 hours.*\$50\.00 late-cancellation fee/);
    expect(note('cancel', '09:00', fees, '2026-08-19')).toMatch(/within 24 hours/);
  });

  it('says nothing where the server adds nothing', () => {
    expect(note('complete', '15:00')).toBeNull();
    expect(note('cancel', '09:00')).toBeNull();
    expect(note('cancel', '15:00', fees, '2026-08-16')).toBeNull();
    for (const action of ['noShow', 'cancel'] as const) {
      expect(note(action, '15:00', { cancellationFeeAmount: 0, cancellationFeeWindowHours: 24 } as never)).toBeNull();
      expect(note(action, '15:00', null as never)).toBeNull();
    }
    expect(note('cancel', '15:00', { cancellationFeeAmount: 50, cancellationFeeWindowHours: 0 } as never)).toBeNull();
  });
});

describe('groupDay: home on a phone', () => {
  const one = (id: string, startTime: string, endTime: string, status: Lesson['status'], time: string): HomeLesson => {
    const lesson = { id, startTime, endTime, status } as Lesson;
    return { lesson, student: id, instructor: '', state: lessonState(lesson, time) };
  };

  it('puts every state and start time in exactly one group, at any time of the day', () => {
    const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
    for (let now = 0; now < 24; now += 1) {
      const day = (['scheduled', 'completed', 'no_show', 'cancelled'] as const).flatMap((status) =>
        Array.from({ length: 24 }, (_, h) => one(`${status}-${h}`, hour(h), hour((h + 1) % 24), status, hour(now)))
      );
      const { now: going, next, later, earlier } = groupDay(day);
      const ids = [going, next, later, earlier].flat().map((l) => l.lesson.id);
      expect(ids.length, hour(now)).toBe(day.length);
      expect(new Set(ids).size).toBe(day.length);
      expect(going.map((l) => l.lesson.id)).toEqual([`scheduled-${now}`]);
      expect(next.map((l) => l.lesson.id)).toEqual(now === 23 ? [] : [`scheduled-${now + 1}`]);
    }
  });

  it('takes 14:45 and 14:45:00 for the same start', () => {
    const { next, later } = groupDay([one('a', '14:45', '15:45', 'scheduled', '12:00'), one('b', '14:45:00', '16:00', 'scheduled', '12:00')]);
    expect([next.length, later.length]).toEqual([2, 0]);
  });
});
