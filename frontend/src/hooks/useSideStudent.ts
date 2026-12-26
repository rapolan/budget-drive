import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';

/** How long after the last key a student is asked for: ten fast presses are one student, not ten. */
const AFTER_KEYS = 300;

export interface OpenStudent {
  id: string;
  /** Shown until the student is here. */
  name: string;
}

/** In the page's memory (useSamePlace), and nowhere else. */
export interface KeptOpen {
  open: OpenStudent | null;
  /** The filters under which they were opened, or found in the list. */
  openFor: string | null;
}

// Remembered for the list, which may still have them for a moment. Under
// ['students', ...], so §101 empties it.
const deletedKey = (id: string) => ['students', id, 'deleted'];
export const markDeleted = (client: QueryClient, id: string) => void client.setQueryData(deletedKey(id), true);

interface Options {
  /** Side by side is on the screen. */
  active: boolean;
  filters: string;
  /** Everyone the list has loaded, folded away or not; undefined until it is there. */
  loaded: OpenStudent[] | undefined;
  /** The rows, from top to bottom. */
  shown: OpenStudent[];
  kept: KeptOpen;
  keep: (next: KeptOpen) => void;
}

/**
 * Which student is open beside the list (docs/ARCHITECTURE.md §115). The first
 * one by itself; after that only the person chooses. Somebody who leaves the
 * list after a save stays open. Only another filter without them in it, or
 * deleting them, opens somebody else.
 */
export function useSideStudent({ active, filters, loaded, shown, kept, keep }: Options) {
  const client = useQueryClient();
  const { open, openFor } = kept;
  const wasDeleted = (id: string) => client.getQueryData(deletedKey(id)) === true;

  // The keys are still on their way: the name is there, nothing is asked for yet.
  const [passing, setPassing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);

  const pick = (student: OpenStudent, how: 'click' | 'keys' = 'click') => {
    if (how === 'keys' && student.id === open?.id) return;
    clearTimeout(timer.current);
    setPassing(how === 'keys');
    if (how === 'keys') timer.current = setTimeout(() => setPassing(false), AFTER_KEYS);
    if (student.id !== open?.id) keep({ open: { id: student.id, name: student.name }, openFor: filters });
  };

  /** Below them in the list, or else above. */
  const nextTo = (id: string): OpenStudent | null => {
    const at = shown.findIndex((s) => s.id === id);
    const others = (list: OpenStudent[]) => list.find((s) => !wasDeleted(s.id));
    return others(shown.slice(at + 1)) ?? others(shown.slice(0, Math.max(at, 0)).reverse()) ?? null;
  };

  // Before the browser draws: nobody sees "Choose a student" on the way.
  useLayoutEffect(() => {
    if (!active || !loaded) return;
    if (open && wasDeleted(open.id)) {
      keep({ open: nextTo(open.id), openFor: filters });
      return;
    }
    if (open && openFor === filters) return;
    if (open && loaded.some((s) => s.id === open.id)) {
      keep({ open, openFor: filters });
      return;
    }
    const first = shown.find((s) => !wasDeleted(s.id));
    if (first) pick(first);
    else if (open) keep({ open: null, openFor: filters });
  });

  return {
    open,
    /** false: wait with asking for this student. */
    load: !passing,
    pick,
    wasDeleted,
    /** They were deleted here: the next one opens. */
    onDeleted: (id: string) => keep({ open: nextTo(id), openFor: filters }),
  };
}
