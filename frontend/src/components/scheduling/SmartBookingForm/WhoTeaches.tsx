import React, { useId, useLayoutEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/common';
import { FloatingCard, FloatingCardClose, OverThePage } from '@/components/common/FloatingCard';
import { useFormPart } from '@/hooks/useFormDialog';
import type { RankedTimeSlot } from '@/types';
import { arrowsGoThrough } from '@/utils/arrowKeys';
import { howFar, listed } from '@/utils/bookingTimes';
import { ignoreSecondTap } from '@/utils/secondTap';
import { WRAP } from './parts';

const GAP = 8;
const MARGIN = 12;
/** 302px, and wider with larger text. */
const WIDTH = '18.875rem';

/**
 * Beside the time that was pressed, and never past the edge of the booking window:
 * under it, else over it, else at its side, where a tall one still leaves the time
 * in sight. `contents`: looked at again when that is another one, as the list can get shorter.
 */
function usePlace(panelId: string, timeId: string, on: boolean, contents: string) {
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number; maxWidth: number } | null>(null);
  const [looks, look] = useState(0);
  useLayoutEffect(() => {
    if (!on) return;
    const again = () => look((n) => n + 1);
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, [on]);
  useLayoutEffect(() => {
    const card = on && document.getElementById(panelId);
    const time = on && document.querySelector<HTMLElement>(`[data-time="${timeId}"]`);
    const around = time && time.closest<HTMLElement>('[data-booking-window]');
    if (!card || !time || !around) return;
    const [t, w] = [time.getBoundingClientRect(), around.getBoundingClientRect()];
    const [top, bottom, left, right] = [w.top + MARGIN, w.bottom - MARGIN, w.left + MARGIN, w.right - MARGIN];
    const within = (from: number, size: number, min: number, max: number) => Math.max(min, Math.min(from, max - size));
    const width = card.offsetWidth;
    const height = Math.min(card.offsetHeight, bottom - top);
    const middle = within(t.left + t.width / 2 - width / 2, width, left, right);
    const [under, over] = [t.bottom + GAP, t.top - GAP - height];
    const next =
      under + height <= bottom ? { left: middle, top: under }
      : over >= top ? { left: middle, top: over }
      : { left: t.right + GAP + width <= right ? t.right + GAP : within(t.left - GAP - width, width, left, right), top: within(t.top, height, top, bottom) };
    const now = { ...next, maxHeight: bottom - top, maxWidth: right - left };
    setPlace((before) => (before && (Object.keys(now) as (keyof typeof now)[]).every((key) => Math.abs(before[key] - now[key]) < 0.5) ? before : now));
  }, [panelId, timeId, on, contents, looks]);
  return on ? { width: WIDTH, ...(place ?? { left: 0, top: 0 }) } : undefined;
}

interface Props {
  /** "Who teaches?", or "Lesson 2" of one that is picked. */
  title: string;
  when: string;
  /** The time it stands beside on a laptop: its date and time. */
  timeId: string;
  wide: boolean;
  /** Everyone who is free then, in the server's order. */
  options: RankedTimeSlot[];
  /** Who has it now. */
  chosen?: string;
  /** The numbers of the other picked lessons that somebody teaches. */
  teaches: (instructorId: string) => number[];
  /** "taught last time", "teaches it now": what is known of somebody besides how far they come from. */
  known?: (instructorId: string) => string | null;
  /** Newer times are on their way: who is free isn't known until then. */
  busy: boolean;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onChoose: (instructorId: string) => void;
  onRemove?: () => void;
  onClose: () => void;
}

/** Asks who teaches when several could, or changes it for a time that is picked (docs/ARCHITECTURE.md §130). */
export const WhoTeaches: React.FC<Props> = ({ title, when, timeId, wide, options, chosen, teaches, known, busy, fallbackRef, onChoose, onRemove, onClose }) => {
  const panelId = useId();
  const place = usePlace(panelId, timeId, wide, [busy, chosen, ...options.map((o) => o.instructorId)].join());
  // The phone's Back closes this and nothing else.
  useFormPart({ dirty: false, onClose });
  // What is under it when it is gone doesn't get the second tap of a double one.
  const then = (run: () => void) => (event?: React.MouseEvent) => {
    if (event) ignoreSecondTap(event.nativeEvent);
    run();
  };

  return (
    <OverThePage>
      <FloatingCard
        label={`${title}${title.endsWith('?') ? '' : ','} ${when}`}
        panelId={panelId}
        fallbackRef={fallbackRef}
        close={then(onClose)}
        onArrows={arrowsGoThrough('[data-choice]')}
        place={place}
        header={
          <div className="flex shrink-0 items-start justify-between gap-3 p-3 pb-2 pl-[18px]">
            <div className={`pt-0.5 ${WRAP}`}>
              <h2 className="text-xl font-semibold leading-6 tracking-[-0.01em] text-tx-primary">{title}</h2>
              <p className="text-[0.9375rem] leading-5 text-tx-secondary">{when}</p>
            </div>
            <FloatingCardClose onClick={then(onClose)} />
          </div>
        }
        footer={
          onRemove && (
            <Button variant="ghost" data-choice onClick={then(onRemove)} className="menu-card !min-h-[48px] w-full !rounded-[20px] !text-[0.9375rem] !font-semibold !text-status-danger-text shadow-sm hover:!bg-status-danger-bg focus-visible:!bg-status-danger-bg">
              Remove this lesson
            </Button>
          )
        }
      >
        <ul aria-label="Instructors" aria-busy={busy} className={`menu-card rounded-[20px] shadow-sm ${busy ? 'opacity-50' : ''}`}>
          {options.map((slot) => {
            const { instructorId: id, instructorName: name } = slot;
            const numbers = teaches(id);
            const more = [howFar(slot, options), known?.(id), numbers.length > 0 && `teaches ${numbers.length === 1 ? 'lesson' : 'lessons'} ${listed(numbers.map(String))}`].filter(Boolean).join(', ');
            return (
              <li key={id} className="border-t border-edge-strong/30 first:border-t-0">
                <Button
                  variant="ghost"
                  data-choice
                  aria-disabled={busy || undefined}
                  aria-label={[name, more, id === chosen && 'chosen'].filter(Boolean).join(', ')}
                  onClick={(event) => !busy && then(() => onChoose(id))(event)}
                  className="group !min-h-[61px] w-full !justify-between !gap-3 !rounded-[20px] !px-4 !py-2 text-left !font-normal !text-tx-primary hover:!bg-accent-soft focus-visible:!bg-accent-soft focus-visible:!ring-inset focus-visible:!ring-offset-0"
                >
                  <span className={WRAP}>
                    <span className="block text-base font-semibold leading-[1.375rem]">{name}</span>
                    {more && <span className="block text-sm leading-[1.1875rem] text-tx-secondary group-hover:text-tx-primary group-focus-visible:text-tx-primary">{more}</span>}
                  </span>
                  {id === chosen && <Check className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
                </Button>
              </li>
            );
          })}
        </ul>
      </FloatingCard>
    </OverThePage>
  );
};
