import React from 'react';
import { SwitchRow } from './SwitchRow';
import { tabIds } from './tabPanel';

export interface TabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface TabsProps<T extends string> {
  /** Ties the tabs to what they show: the same name goes in `tabPanel(name, value)`. */
  name: string;
  items: readonly TabItem<T>[];
  activeValue: T;
  onChange: (value: T) => void;
  'aria-label': string;
}

/**
 * Tabs: each shows another part of the page (docs/ARCHITECTURE.md §134). Words
 * only. Another order or shape of the same things is a <ViewSwitch>, fewer of
 * them a <FilterButton>.
 *
 * The arrow keys, Home and End go along the tabs; Enter or Space opens one. They
 * don't open it by themselves: a form in the open tab would lose what was typed.
 */
export function Tabs<T extends string>({ name, items, activeValue, onChange, 'aria-label': ariaLabel }: TabsProps<T>) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const at = tabs.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined || at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    tabs[(to + tabs.length) % tabs.length].focus();
  };

  return (
    <SwitchRow
      items={items.map(({ value, label, count }) => ({ value, name: count === undefined ? label : <>{label} <span className="ml-0.5">({count})</span></> }))}
      chosen={activeValue}
      onChange={onChange}
      row={{ role: 'tablist', 'aria-label': ariaLabel, onKeyDown }}
      button={(value, on) => {
        const { tab, panel } = tabIds(name, value);
        return { role: 'tab', id: tab, 'aria-selected': on, 'aria-controls': on ? panel : undefined, tabIndex: on ? 0 : -1 };
      }}
    />
  );
}
