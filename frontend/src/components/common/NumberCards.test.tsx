import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { CreditCard } from 'lucide-react';
import { NumberCards, type NumberCard } from './NumberCards';

// The small number cards (docs/ARCHITECTURE.md §132), as any page can use them.
const realMatchMedia = window.matchMedia;
const width = (px: number) => {
  window.matchMedia = ((media: string) => ({
    matches: px >= Number(media.match(/min-width: (\d+)px/)?.[1] ?? Infinity), media, addEventListener: () => {}, removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
};
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

const CARDS: NumberCard[] = [
  { icon: CreditCard, tone: 'success', label: 'Taken this month', short: 'Taken', value: '$12,345', extra: '+$1,200 on last month', shortExtra: '+$1,200', sentence: '$12,345 taken this month, $1,200 more than by this day last month' },
  { icon: CreditCard, tone: 'violet', label: 'Owed', value: '$0', sentence: 'Nothing owed' },
];
const items = () => within(screen.getByRole('list', { name: 'Payments in numbers' })).getAllByRole('listitem');
/** What is seen, without what only a screen reader hears. */
const seen = (li: HTMLElement) => li.querySelector('[aria-hidden="true"]')!.textContent;
const heard = (li: HTMLElement) => [...li.children].filter((e) => e.getAttribute('aria-hidden') !== 'true').map((e) => e.textContent).join('');

describe.each([['a laptop', 1366], ['a phone', 390]])('number cards on %s', (_name, px) => {
  const phone = px < 1024;

  it('a list with a name; each card is seen in short and heard as a sentence', () => {
    width(px);
    render(<NumberCards label="Payments in numbers" cards={CARDS} state="ready" />);
    expect(items().map(seen)).toEqual(phone ? ['Taken$12,345+$1,200', 'Owed$0'] : ['$12,345Taken this month+$1,200 on last month', '$0Owed']);
    expect(items().map(heard)).toEqual(['$12,345 taken this month, $1,200 more than by this day last month', 'Nothing owed']);
    // An icon on a laptop only.
    expect(items()[0].querySelectorAll('svg')).toHaveLength(phone ? 0 : 1);
  });

  it('nothing to press and nothing to stop at; solid cards; digits of one width', () => {
    width(px);
    render(<NumberCards label="Payments in numbers" cards={CARDS} state="ready" />);
    for (const li of items()) {
      expect(li).toHaveClass('page-card');
      expect(li.className).not.toMatch(/hover|cursor|bg-surface\/|backdrop/);
      expect(li.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
      expect(within(li).getByText(/^\$/, { selector: '.tabular-nums' })).toBeInTheDocument();
    }
  });

  it('loading: the cards are there already, without a number', () => {
    width(px);
    render(<NumberCards label="Payments in numbers" cards={CARDS} state="loading" />);
    expect(items().map(seen)).toEqual(phone ? ['Taken', 'Owed'] : ['Taken this month', 'Owed']);
    expect(items().map(heard)).toEqual(['Taken this month: loading', 'Owed: loading']);
  });

  it('failed: a dash, never a 0', () => {
    width(px);
    render(<NumberCards label="Payments in numbers" cards={CARDS} state="failed" />);
    expect(items().map(seen)).toEqual(phone ? ['Taken–', 'Owed–'] : ['–Taken this month', '–Owed']);
    expect(items().map(heard)).toEqual(["Taken this month: couldn't be loaded", "Owed: couldn't be loaded"]);
  });
});
