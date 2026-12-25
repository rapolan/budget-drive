import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { NeedsYouRow } from '@/hooks/useNeedsYou';
import { NeedsYou } from './NeedsYou';

// How many rows show, and the way to the rest (docs/ARCHITECTURE.md §104). What
// the rows are is in Dashboard.needsYou.test.tsx.
afterEach(cleanup);

const row = (key: string, urgent = false) => ({ key, title: key, button: 'Open', to: '/', urgent }) as NeedsYouRow;
const show = (rows: NeedsYouRow[], limit?: number) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <NeedsYou data={{ rows, toApprove: 0, loading: false, failed: false, retry: vi.fn() }} limit={limit} />
      </MemoryRouter>
    </QueryClientProvider>
  );
const titles = () => screen.queryAllByRole('listitem').map((li) => within(li).getByRole('button').getAttribute('aria-label')!.replace('Open: ', ''));
const many = (n: number) => Array.from({ length: n }, (_, i) => row(`r${i}`));

describe('Needs you', () => {
  it.each([[0, 0], [3, 3], [4, 3], [10, 3]])('of %i rows %i show', async (all, shown) => {
    show(many(all), 3);
    expect(screen.getByRole('heading', { level: 2, name: 'Needs you' })).toBeInTheDocument();
    expect(titles()).toHaveLength(shown);
    const more = screen.queryByRole('button', { name: /more/ });
    if (all <= 3) return expect(more).toBeNull();
    expect(more).toHaveTextContent(`${all - 3} more`);
    await userEvent.click(more!);
    expect(titles()).toEqual(many(all).map((r) => r.key));
    // In place, and the focus is on what came.
    expect(screen.getAllByRole('listitem')[3]).toHaveFocus();
    expect(screen.queryByRole('button', { name: /more/ })).not.toBeInTheDocument();
  });

  it('shows all of them without a limit', () => {
    show(many(10));
    expect(titles()).toHaveLength(10);
  });

  it('never hides an urgent row, and keeps the order', async () => {
    show([row('a'), row('b'), row('U1', true), row('c'), row('U2', true), row('d')], 3);
    expect(titles()).toEqual(['a', 'U1', 'U2']);
    await userEvent.click(screen.getByRole('button', { name: /3 more/ }));
    expect(titles()).toEqual(['a', 'b', 'U1', 'c', 'U2', 'd']);
    expect(screen.getAllByRole('listitem')[1]).toHaveFocus();
  });

  it('shows all urgent rows, also more than three', () => {
    show([row('U1', true), row('U2', true), row('U3', true), row('U4', true), row('a')], 3);
    expect(titles()).toEqual(['U1', 'U2', 'U3', 'U4']);
    expect(screen.getByRole('button', { name: /1 more/ })).toBeInTheDocument();
  });
});
