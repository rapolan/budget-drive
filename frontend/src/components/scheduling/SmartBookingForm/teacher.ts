import type { RankedTimeSlot } from '@/types';

/**
 * Who teaches (docs/ARCHITECTURE.md §130). The only place in the booking form that
 * takes an instructor out of a list of who is free: the one a person chose, or the
 * only one there is when nobody was chosen. In every other case the form asks. It
 * never answers with somebody else than the one who was chosen.
 *
 * `chosen`: whose name was pressed, who is in the menu, or whose row of the calendar
 * it was; null when nobody was chosen.
 */
export function teacherFor(options: RankedTimeSlot[], chosen: string | null): RankedTimeSlot | 'ask' {
  if (chosen) return options.find((o) => o.instructorId === chosen) ?? 'ask';
  return options.length === 1 ? options[0] : 'ask';
}
