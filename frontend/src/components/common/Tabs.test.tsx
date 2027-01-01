import { describe, it, expect, afterEach, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { Tabs } from './Tabs';
import { tabPanel } from './tabPanel';

afterEach(cleanup);

const ITEMS = [
  { value: 'btw' as const, label: 'Behind-the-Wheel', count: 12 },
  { value: 'de' as const, label: 'Driver Education', count: 5 },
  { value: 'all' as const, label: 'All', count: 17 },
];
type Value = (typeof ITEMS)[number]['value'];

const Page = ({ onChange }: { onChange?: (value: Value) => void }) => {
  const [tab, setTab] = useState<Value>('btw');
  return (
    <>
      <Tabs name="test" items={ITEMS} activeValue={tab} onChange={(value) => { onChange?.(value); setTab(value); }} aria-label="Program" />
      <div {...tabPanel('test', tab)}>{tab}</div>
    </>
  );
};
const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('Tabs', () => {
  it('are real tabs: only the open one is selected, and it names what it shows', () => {
    render(<Page />);
    expect(screen.getByRole('tablist', { name: 'Program' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    const panel = screen.getByRole('tabpanel', { name: /Behind-the-Wheel/ });
    expect(tab(/Behind-the-Wheel/)).toHaveAttribute('aria-controls', panel.id);
    expect(tab(/Driver Education/)).not.toHaveAttribute('aria-controls');
  });

  it('a click opens one', () => {
    const onChange = vi.fn();
    render(<Page onChange={onChange} />);
    fireEvent.click(tab(/Driver Education/));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('de');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('de');
  });

  it('the arrows, Home and End go along them, and don\'t open one: what was typed stays', () => {
    const onChange = vi.fn();
    render(<Page onChange={onChange} />);
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    tab(/Behind-the-Wheel/).focus();
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    press('ArrowRight');
    expect(tab(/Driver Education/)).toHaveFocus();
    press('End');
    expect(tab(/^All/)).toHaveFocus();
    press('ArrowRight');
    expect(tab(/Behind-the-Wheel/)).toHaveFocus();
    press('ArrowLeft');
    expect(tab(/^All/)).toHaveFocus();
    press('Home');
    expect(tab(/Behind-the-Wheel/)).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('look like the black switch, with the count', () => {
    render(<Page />);
    expect(tab(/Behind-the-Wheel/)).toHaveClass('bg-action', 'text-on-action', 'min-h-[44px]', 'rounded-full');
    expect(tab(/Driver Education/)).not.toHaveClass('bg-action');
    expect(tab(/Driver Education/)).toHaveTextContent('Driver Education (5)');
  });
});
