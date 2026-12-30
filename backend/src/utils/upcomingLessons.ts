/**
 * An upcoming lesson, as the Students page means it (docs/ARCHITECTURE.md
 * §108): on the calendar, today or later. One from this morning that nobody
 * marked yet is still one. `todayParamIndex` is the `$N` of the school's today.
 */
export const isUpcomingSql = (alias: string, todayParamIndex: number): string =>
  `${alias}.status = 'scheduled' AND ${alias}.date >= $${todayParamIndex}::date`;
