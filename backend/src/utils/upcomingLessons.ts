/**
 * An upcoming lesson, as the Students page means it (docs/ARCHITECTURE.md
 * §108): on the calendar, today or later. By the day alone: for a next lesson
 * the ones that are over are left out too (dashboardService.loadLessonsToMark).
 * `todayParamIndex` is the `$N` of the school's today.
 */
export const isUpcomingSql = (alias: string, todayParamIndex: number): string =>
  `${alias}.status = 'scheduled' AND ${alias}.date >= $${todayParamIndex}::date`;
