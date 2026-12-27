import React, { useRef } from 'react';
import type { CardView } from '@/utils/studentCards';
import type { OverviewStudent } from '@/api/students';
import { ProgressRing } from './ProgressRing';
import { lineClass, moneyClass } from './stepColor';

export interface SideStudent {
  student: OverviewStudent;
  view: CardView;
}

const KEYS = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
/** The rows, as they are on the page: across the headings between them. */
const rowsIn = (area: HTMLElement | null) => [...(area?.querySelectorAll<HTMLButtonElement>('button[data-row]') ?? [])];

/**
 * Around the rows of Side by side (docs/ARCHITECTURE.md §115). Up, Down, Home
 * and End go to another row and open that student; Tab goes on to what comes
 * after the rows.
 */
export const SideKeys: React.FC<{ onKeys: (id: string) => void; children: React.ReactNode }> = ({ onKeys, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!KEYS.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const rows = rowsIn(ref.current);
    const at = rows.indexOf(event.target as HTMLButtonElement);
    if (at === -1) return;
    // Also at the ends: the list doesn't slide on under the row.
    event.preventDefault();
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: rows.length - 1 }[event.key as 'Home'];
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))];
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: 'nearest' });
    onKeys(row.dataset.student!);
  };
  return <div ref={ref} onKeyDown={onKeyDown} className="space-y-3">{children}</div>;
};

/** The plain grey isn't readable on every school color's tint, so the open row has a darker one. */
const onTint = (words: string, open: boolean) => (open ? words.replace('text-tx-secondary', 'text-tx-primary/80') : words);

interface SideRowsProps {
  students: SideStudent[];
  openId: string | undefined;
  /** The one row that Tab stops at. */
  stopId: string | undefined;
  onOpen: (student: SideStudent) => void;
}

/** One button to a student. What to do with them is on the right. */
export const SideRows: React.FC<SideRowsProps> = ({ students, openId, stopId, onOpen }) => (
  <ul>
    {students.map((shown) => {
      const { student, view } = shown;
      const open = student.id === openId;
      return (
        <li key={student.id}>
          <button
            type="button"
            data-row
            data-student={student.id}
            aria-current={open || undefined}
            tabIndex={student.id === stopId ? 0 : -1}
            onClick={() => onOpen(shown)}
            className={`flex min-h-[60px] w-full scroll-my-10 items-center gap-3 rounded-2xl px-[13px] py-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${open ? 'bg-accent-soft' : 'hover:bg-surface2'}`}
          >
            <span className="min-w-0 flex-1">
              <span data-testid="name" className="block break-words text-[15px] font-semibold leading-5 text-tx-primary [overflow-wrap:anywhere]">{view.name}</span>
              {view.hoursAndLessons && <span data-testid="lessons" className={`block break-words text-sm leading-[18px] ${onTint('text-tx-secondary', open)}`}>{view.hoursAndLessons}</span>}
              <span data-testid="line" className={`block break-words text-sm leading-[18px] ${onTint(lineClass(view), open)}`}>{view.line}</span>
            </span>
            {view.money && <span data-testid="money" className={`max-w-[42%] shrink-0 break-words text-right text-sm ${onTint(moneyClass(view), open)}`}>{view.money}</span>}
            {/* Read out after the name, and drawn before it. */}
            <ProgressRing ring={view.ring} size="small" className="order-first" />
          </button>
        </li>
      );
    })}
  </ul>
);
