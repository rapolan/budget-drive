import React from 'react';
import { ChevronDown } from 'lucide-react';
import { roomFor, useVisibleArea } from '@/hooks/useVisibleArea';

/** Small things more than one step of the booking form draws (docs/ARCHITECTURE.md §117). */

export const LINK =
  'inline-flex min-h-[44px] items-center rounded-lg px-1 text-[15px] font-semibold text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
export const FIELD =
  'w-full rounded-2xl border border-edge-strong bg-surface px-3.5 text-base text-tx-primary placeholder:text-tx-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
export const LABEL = 'mb-2 block text-[15px] font-semibold text-tx-primary';
export const WRAP = 'min-w-0 break-words [overflow-wrap:anywhere]';

/** One of a few, as a row: a real radio button, so the arrow keys work. */
export const Choice: React.FC<{ name: string; checked: boolean; onChoose: () => void; title: string; text?: string }> = ({ name, checked, onChoose, title, text }) => (
  <label className="flex min-h-[56px] cursor-pointer items-center gap-3.5 border-t border-edge px-3.5 py-2 first:border-t-0 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-primary">
    <input type="radio" name={name} checked={checked} onChange={onChoose} className="h-[22px] w-[22px] shrink-0 accent-primary focus:outline-none" />
    <span className={WRAP}>
      <span className="block text-[15px] font-semibold leading-5 text-tx-primary">{title}</span>
      {text && <span className="block text-sm leading-[1.1875rem] text-tx-secondary">{text}</span>}
    </span>
  </label>
);

interface MenuProps {
  /** What the closed menu says. */
  shown: string;
  options: { id: string; label: string }[];
  value: string;
  onChoose: (id: string) => void;
  className?: string;
}
/** A round button over the browser's own menu: it has every key and every phone's way of choosing. */
export const InstructorMenu: React.FC<MenuProps> = ({ shown, options, value, onChoose, className = '' }) => (
  <div className={`relative inline-flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-full border border-edge-strong bg-surface px-4 text-sm font-semibold text-tx-primary focus-within:ring-2 focus-within:ring-primary ${className}`}>
    <span aria-hidden="true" className={`py-1.5 leading-5 ${WRAP}`}>{shown}</span>
    <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
    <select aria-label="Instructor" value={value} onChange={(e) => onChoose(e.target.value)} className="absolute -inset-px h-[calc(100%+2px)] w-[calc(100%+2px)] cursor-pointer rounded-full bg-surface text-base opacity-0">
      {options.map(({ id, label }) => (
        <option key={id} value={id}>{label}</option>
      ))}
    </select>
  </div>
);

export const SHEET = 'frame-sheet relative max-h-full w-full max-w-[600px] overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface px-[18px] pt-[18px]';
/** Something from the bottom of the screen, over the form. Its backdrop and its own background go on under the keyboard; what is in it stays above (§129). */
export const PhoneSheet: React.FC<{ backdrop: string; onOutside: () => void; children: React.ReactNode }> = ({ backdrop, onOutside, children }) => (
  <div
    className="fixed inset-0 z-20 flex items-end justify-center pb-[var(--free-bottom,0px)] pt-[calc(28px+var(--env-banner-h,0px)+var(--page-safe-top,0px)+var(--free-top,0px))]"
    style={roomFor(useVisibleArea())}
  >
    <div className="absolute inset-0 bg-black/40" data-testid={backdrop} onMouseDown={(e) => e.preventDefault()} onClick={onOutside} />
    <div aria-hidden="true" className="absolute inset-x-0 bottom-0 mx-auto h-[var(--free-bottom,0px)] max-w-[600px] bg-surface" />
    {children}
  </div>
);
