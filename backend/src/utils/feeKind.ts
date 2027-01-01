/** What a fee is for. */
export type FeeKind = 'no_show' | 'late_cancellation';

/** The line in audit_log of a fee that is unpaid again because its payment was voided (§67). Lines can't be changed, so neither can this name. */
export const UNPAID_AFTER_VOID = 'fee_flag.unpaid_after_void';

/**
 * A fee's kind from its reason, in SQL. The reason's own text stays in the office:
 * after a drop it also says why the student left (docs/ARCHITECTURE.md §72).
 */
export const feeKindSql = (reasonColumn: string): string =>
  `CASE WHEN ${reasonColumn} ILIKE '%cancel%' THEN 'late_cancellation' ELSE 'no_show' END`;

export const FEE_KIND_LABEL: Record<FeeKind, string> = { no_show: 'No-show fee', late_cancellation: 'Late-cancellation fee' };
