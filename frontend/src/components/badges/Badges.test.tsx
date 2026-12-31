// The three badges as they are drawn (docs/ARCHITECTURE.md §122).
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { StudentBadge } from '@/types';
import { Badges } from './Badges';

afterEach(cleanup);

const badge = (name: StudentBadge['badge'], over: Partial<StudentBadge> = {}): StudentBadge => ({ badge: name, earned: false, earnedOn: null, toGo: null, ...over });
/** Of each: what is read out, and the words one sees. */
const shown = (badges: StudentBadge[], today = '2026-12-24') => {
  render(<Badges badges={badges} today={today} />);
  return screen.getAllByRole('listitem').map((li) => ({
    spoken: li.querySelector('.sr-only')!.textContent,
    seen: [...li.querySelectorAll('[aria-hidden="true"] > span:not([data-circle])')].map((el) => el.textContent),
    circle: li.querySelector('[data-circle]')!.className,
  }));
};

it('earned with its day, the next one with what is missing, and one after that', () => {
  const [one, two, three] = shown([badge('mile_one', { earned: true, earnedOn: '2026-12-09' }), badge('cali_cruiser', { toGo: 1 }), badge('golden_ticket', { toGo: 'later' })]);
  expect(one).toMatchObject({ spoken: 'Mile One, earned December 9', seen: ['Mile One', 'Dec 9'] });
  expect(two).toMatchObject({ spoken: 'Cali Cruiser, not earned yet, 1 lesson to go', seen: ['Cali Cruiser', '1 lesson to go'] });
  expect(three).toMatchObject({ spoken: 'Golden Ticket, not earned yet', seen: ['Golden Ticket', 'Not yet'] });
  // Not by color alone.
  expect(one.circle).toContain('bg-gold-gradient-from');
  expect(one.circle).not.toContain('border-dashed');
  expect(two.circle).toContain('border-dashed');
});

it('two lessons to go, an adult\'s Golden Ticket, no known day, another year, a program that is over', () => {
  const words = (b: StudentBadge) => {
    cleanup();
    const [{ spoken, seen }] = shown([b], '2027-01-05');
    return [spoken, seen[1]];
  };
  expect(words(badge('golden_ticket', { toGo: 2 }))).toEqual(['Golden Ticket, not earned yet, 2 lessons to go', '2 lessons to go']);
  expect(words(badge('golden_ticket', { toGo: 'completion' }))).toEqual(['Golden Ticket, not earned yet, when the program is completed', 'When completed']);
  expect(words(badge('cali_cruiser', { earned: true }))).toEqual(['Cali Cruiser, earned', 'Earned']);
  expect(words(badge('mile_one', { earned: true, earnedOn: '2026-12-09' }))).toEqual(['Mile One, earned December 9, 2026', 'Dec 9, 2026']);
  expect(words(badge('golden_ticket'))).toEqual(['Golden Ticket, not earned', 'Not earned']);
});
