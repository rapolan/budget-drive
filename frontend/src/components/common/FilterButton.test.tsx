import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { FilterButton } from './FilterButton';
import { DateRangeFilter } from './DateRangeFilter';

afterEach(cleanup);

const CHOSEN = ['bg-accent-soft', 'text-primary', 'border-primary'];
const ALWAYS = ['rounded-full', 'min-h-[44px]'];

describe('FilterButton', () => {
  it('is a pill, in the soft color when chosen, and says so', () => {
    const onClick = vi.fn();
    const { rerender } = render(<FilterButton label="Active" count={4} isActive onClick={onClick} />);
    const button = screen.getByRole('button', { name: 'Active 4' });
    expect(button).toHaveClass(...ALWAYS, ...CHOSEN);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(button.className).not.toMatch(/bg-status|text-white/);
    rerender(<FilterButton label="Active" count={4} isActive={false} onClick={onClick} />);
    expect(button).toHaveClass(...ALWAYS, 'text-tx-primary');
    expect(button).not.toHaveClass('bg-accent-soft');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});

describe('DateRangeFilter', () => {
  const show = (preset: 'custom' | 'all', start = '') => {
    const onChange = vi.fn();
    render(
      <DateRangeFilter value={{ preset, start, end: '' }} onChange={onChange} tenantToday="2026-03-04" tenantWeekStart="2026-03-02" tenantWeekEnd="2026-03-08" tenantMonthStart="2026-03-01" tenantMonthEnd="2026-03-31" />
    );
    return onChange;
  };

  it('has the same pills, and the same ranges as before', () => {
    const onChange = show('all');
    expect(screen.getByRole('button', { name: 'All Time' })).toHaveClass(...ALWAYS, ...CHOSEN);
    for (const name of ['Today', 'This Week', 'This Month', 'Custom']) fireEvent.click(screen.getByRole('button', { name }));
    expect(onChange.mock.calls.map(([range]) => range)).toEqual([
      { preset: 'today', start: '2026-03-04', end: '2026-03-04' },
      { preset: 'this_week', start: '2026-03-02', end: '2026-03-08' },
      { preset: 'this_month', start: '2026-03-01', end: '2026-03-31' },
      { preset: 'custom', start: '', end: '' },
    ]);
  });

  it('its dates are round and 44px; the X empties them', () => {
    const onChange = show('custom', '2026-03-01');
    expect(screen.getByTitle('Start date')).toHaveClass(...ALWAYS);
    fireEvent.click(screen.getByTitle('Clear dates'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ preset: 'all', start: '', end: '' });
  });
});
