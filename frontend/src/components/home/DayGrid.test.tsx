import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Lesson } from '@/types';
import { lessonState, type HomeLesson } from '@/utils/homeDay';
import { DayGrid } from './DayGrid';

afterEach(cleanup);

const item = (student: string, startTime: string, endTime: string, instructor = 'Marcus Webb', status = 'scheduled', time = '13:00'): HomeLesson => {
  const lesson = { id: `${student}-${startTime}`, instructorId: instructor, startTime: `${startTime}:00`, endTime: `${endTime}:00`, status } as Lesson;
  return { lesson, student, instructor, state: lessonState(lesson, time) };
};
const show = (lessons: HomeLesson[], { time = '13:00', canMark = true, onOpen = vi.fn() } = {}) => {
  render(<DayGrid home="laptop" lessons={lessons} time={time} canMark={canMark} onOpen={onOpen} calendar={{ label: "Today's lessons", instructors: [], isToday: true, open: [], onBook: vi.fn() }} />);
  return onOpen;
};
const names = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
const place = (student: RegExp) => screen.getByRole('button', { name: student }).closest('li')!.style;
/** Percent along an 8-to-5 day. */
const percent = (hour: number) => ((hour - 8) / 9) * 100;

// As Home draws it on a laptop; Lessons' Day is in Lessons.day.test.tsx.
describe('DayGrid', () => {
  it('is one list in time order, each lesson said in full', () => {
    show([
      item('Jordan Vance', '14:45', '16:45'),
      item('Priya Shah', '10:15', '12:15', 'Devon Ashby'),
      item('Ava Mitchell', '08:00', '10:00', 'Marcus Webb', 'completed'),
      item('Mia Torres', '12:30', '14:30'),
      item('Cal Out', '09:00', '10:00', 'Devon Ashby', 'cancelled'),
      item('Nat Gone', '09:30', '10:00', 'Devon Ashby', 'no_show'),
    ]);
    expect(within(screen.getByRole('list', { name: "Today's lessons" })).getAllByRole('listitem')).toHaveLength(6);
    expect(names()).toEqual([
      'Ava Mitchell, 8:00 AM to 10:00 AM, Marcus Webb, done',
      'Cal Out, 9:00 AM to 10:00 AM, Devon Ashby, cancelled',
      'Nat Gone, 9:30 AM to 10:00 AM, Devon Ashby, no-show',
      'Priya Shah, 10:15 AM to 12:15 PM, Devon Ashby, mark this',
      'Mia Torres, 12:30 PM to 2:30 PM, Marcus Webb, now',
      'Jordan Vance, 2:45 PM to 4:45 PM, Marcus Webb, upcoming',
    ]);
  });

  it('shows the state in words on the block', () => {
    show([item('A', '08:00', '09:00', 'M', 'completed'), item('B', '09:00', '10:00'), item('C', '12:30', '14:00'), item('D', '15:00', '16:00'), item('E', '16:00', '17:00', 'M', 'cancelled'), item('F', '11:00', '12:00', 'M', 'no_show')]);
    // One-hour blocks: the time stands above, so a closed one has only its word.
    // Done is a check, and an upcoming one has its color and its time.
    expect(screen.getAllByTestId('block-state').map((b) => b.textContent)).toEqual(['8:00', '9:00, Mark', 'No-show', '12:30, Now', '3:00', 'Cancelled']);
    expect(screen.getAllByTestId('block-state')[0].querySelector('svg')).toBeInTheDocument();
  });

  it('places a block by its real start and end', () => {
    show([item('Ava', '10:15', '12:15')]);
    expect(parseFloat(place(/^Ava/).left)).toBeCloseTo(percent(10.25), 3);
    expect(parseFloat(place(/^Ava/).width)).toBeCloseTo((2 / 9) * 100, 3);
  });

  it('a lesson after 5 PM lengthens the day, inside a box that scrolls by itself', () => {
    show([item('Late', '19:00', '20:30')]);
    // 8 AM to 9 PM; only the first hour and noon say AM or PM.
    expect(screen.getAllByText(/^(\d+|\d+ [AP]M)$/).map((h) => h.textContent)).toEqual(['8 AM', '9', '10', '11', '12 PM', '1', '2', '3', '4', '5', '6', '7', '8']);
    const { left, width } = place(/^Late/);
    expect(parseFloat(left) + parseFloat(width)).toBeLessThanOrEqual(100);
    expect(screen.getByTestId('day-grid')).toHaveClass('overflow-x-auto');
    expect(screen.getByText('Marcus Webb').closest('.sticky')).toHaveClass('left-0');
  });

  it('overlapping lessons of one instructor lie on separate lines', () => {
    show([item('One', '09:00', '11:00'), item('Two', '10:00', '12:00'), item('Three', '11:00', '12:00')]);
    expect(place(/^One/).top).not.toBe(place(/^Two/).top);
    expect(place(/^Three/).top).toBe(place(/^One/).top);
    expect(screen.getAllByTestId('grid-row')).toHaveLength(1);
  });

  it('a 15-minute lesson with a very long name keeps the whole name within reach, and shows its real length', () => {
    const long = 'Maximiliana Featherstonehaugh-Cholmondeley de la Vega';
    show([item(long, '09:00', '09:15')]);
    const button = screen.getByRole('button', { name: new RegExp(long) });
    expect(button).toHaveAttribute('title', long);
    expect(screen.getByText(long)).toHaveClass('truncate');
    expect(screen.getByTestId('real-length').style.width).toBe('25%');
  });

  it.each([
    ['07:59', false],
    ['08:00', true],
    ['12:30', true],
    ['17:00', true],
    ['17:01', false],
  ])('the line for the present at %s: %s', (time, shown) => {
    show([item('Ava', '09:00', '10:00')], { time });
    const line = screen.queryByTestId('now-line');
    if (!shown) return expect(line).toBeNull();
    const [h, m] = time.split(':').map(Number);
    expect(parseFloat(line!.style.left)).toBeCloseTo(percent(h + m / 60), 3);
  });

  it('opens a lesson by click or by keyboard, in time order', async () => {
    const onOpen = show([item('Second', '10:00', '11:00', 'Ann'), item('First', '09:00', '10:00', 'Zed')]);
    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onOpen.mock.calls[0][0].student).toBe('First');
    await userEvent.click(screen.getByRole('button', { name: /^Second/ }));
    expect(onOpen.mock.calls[1][0].student).toBe('Second');
  });

  it('20 lessons are 20 blocks, and a viewer is not told to mark any', () => {
    show(Array.from({ length: 20 }, (_, i) => item(`S${i}`, `${String(8 + (i % 4)).padStart(2, '0')}:00`, '12:00', `Teacher ${i % 5}`)), { canMark: false });
    expect(screen.getAllByRole('button')).toHaveLength(20);
    expect(screen.getAllByTestId('grid-row')).toHaveLength(5);
    expect(screen.getAllByText(/To mark$/)).toHaveLength(20);
    expect(screen.queryByText(/Mark this/)).not.toBeInTheDocument();
  });
});
