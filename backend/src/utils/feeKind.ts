/** What a fee is for. */
export type FeeKind = 'no_show' | 'late_cancellation';

/**
 * A fee's kind from its reason, in SQL. The reason's own text stays in the office:
 * after a drop it also says why the student left (docs/ARCHITECTURE.md §72).
 */
export const feeKindSql = (reasonColumn: string): string =>
  `CASE WHEN ${reasonColumn} ILIKE '%cancel%' THEN 'late_cancellation' ELSE 'no_show' END`;

export const FEE_KIND_LABEL: Record<FeeKind, string> = { no_show: 'No-show fee', late_cancellation: 'Late-cancellation fee' };
