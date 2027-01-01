import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ViewSwitch } from '@/components/calendar/CalendarControls';
import { FilterSelect } from './FilterSelect';
import { SearchField } from './SearchField';
import { StatusLabel } from './StatusLabel';
import { TableOrCards } from './TableOrCards';
import { Tabs } from './Tabs';

afterEach(cleanup);

describe('the pieces (docs/ARCHITECTURE.md §134)', () => {
  it('ViewSwitch and Tabs look the same; ViewSwitch stays a group of pressed buttons', () => {
    render(
      <>
        <ViewSwitch view="a" views={[['a', 'Day'], ['b', 'Week']]} onChange={() => {}} />
        <Tabs name="t" aria-label="Tabs" activeValue="a" items={[{ value: 'a', label: 'One' }, { value: 'b', label: 'Two' }]} onChange={() => {}} />
      </>
    );
    const group = screen.getByRole('group', { name: 'View' });
    const list = screen.getByRole('tablist');
    expect(group.className).toBe(list.className);
    expect([...group.children].map((c) => c.className)).toEqual([...list.children].map((c) => c.className));
    expect(screen.getByRole('button', { name: 'Day', pressed: true })).not.toHaveAttribute('role');
    expect(screen.getByRole('button', { name: 'Week', pressed: false })).toBeInTheDocument();
  });

  it('a status label is round, 14px and keeps its word', () => {
    render(<StatusLabel tone="terracotta">Independent Contractor</StatusLabel>);
    expect(screen.getByText('Independent Contractor')).toHaveClass('rounded-full', 'text-sm', 'bg-status-terracotta-bg', 'text-status-terracotta-text');
  });

  it('a search has a name, and an X only where it had one', () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchField value="ann" onChange={onChange} placeholder="Search by name" clearName="Clear search" />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search by name' }), { target: { value: 'anna' } });
    fireEvent.click(screen.getByTitle('Clear search'));
    expect(onChange.mock.calls).toEqual([['anna'], ['']]);
    rerender(<SearchField value="ann" onChange={onChange} placeholder="Search by name" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a list in a row of filters is round and gives its value', () => {
    const onChange = vi.fn();
    render(<FilterSelect label="Status" value="all" options={[['all', 'All'], ['paid', 'Paid']]} onChange={onChange} />);
    const list = screen.getByRole('combobox', { name: 'Status' });
    expect(list).toHaveClass('min-h-[44px]', '!rounded-full');
    fireEvent.change(list, { target: { value: 'paid' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('paid');
  });

  it('table or cards', () => {
    const onChange = vi.fn();
    render(<TableOrCards value="table" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Table view', pressed: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Card view', pressed: false }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('cards');
  });
});
