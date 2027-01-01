import React, { useLayoutEffect, useRef } from 'react';
import { SWITCH_ROW, switchLook } from './pieceLook';

interface SwitchRowProps<T extends string> {
  items: readonly { value: T; name: React.ReactNode }[];
  chosen: T;
  onChange: (value: T) => void;
  /** What the row is: a tablist, or a group of pressed buttons. */
  row: React.HTMLAttributes<HTMLDivElement>;
  button: (value: T, on: boolean) => React.ButtonHTMLAttributes<HTMLButtonElement>;
}

/** The black switch, the only one: <Tabs> and <ViewSwitch> give it its meaning. Too long for a phone: it scrolls sideways by itself. */
export const SwitchRow = <T extends string>({ items, chosen, onChange, row, button }: SwitchRowProps<T>) => {
  const box = useRef<HTMLDivElement>(null);

  // The chosen one is always in sight, also when the screen is turned.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const show = () => {
      const on = el.querySelector<HTMLElement>('[data-chosen]');
      if (on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
      fade();
    };
    // More to the left or right: the row fades out on that side.
    const fade = () => {
      el.toggleAttribute('data-more-left', el.scrollLeft > 4);
      el.toggleAttribute('data-more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    };
    show();
    el.addEventListener('scroll', fade, { passive: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(show);
    sizes?.observe(el);
    return () => {
      el.removeEventListener('scroll', fade);
      sizes?.disconnect();
    };
  }, [chosen]);

  return (
    <div ref={box} {...row} className={SWITCH_ROW}>
      {items.map(({ value, name }) => {
        const on = value === chosen;
        return (
          <button key={value} type="button" data-chosen={on || undefined} onClick={() => onChange(value)} {...button(value, on)} className={switchLook(on)}>
            {name}
          </button>
        );
      })}
    </div>
  );
};
