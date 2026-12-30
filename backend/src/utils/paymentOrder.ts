/**
 * The one order of payments, everywhere they are listed or a balance is worked
 * out over them: by date, then created_at, then id. Two payments of one day, or
 * even of one moment, are always in the same place.
 */
export const PAYMENTS_NEWEST_FIRST_SQL = 'p.date DESC, p.created_at DESC, p.id DESC';

/** created_at to the microsecond, as text that sorts: a JS Date only keeps milliseconds. */
export const momentTextSql = (columnExpr: string): string => `to_char(${columnExpr}, 'YYYY-MM-DD HH24:MI:SS.US')`;

/** A payment, or a refund, void or write-off among them. */
export interface InPaymentOrder {
  /** Its day, YYYY-MM-DD: payments.date, or the school's day of the moment a refund, void or write-off was made. */
  day: string;
  /** momentTextSql(created_at) */
  moment: string;
  /** 0 for a payment, 1 for a refund or void, 2 for a write-off: for the same moment. */
  kind: number;
  id: string;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The oldest first. */
export const byPaymentOrder = (a: InPaymentOrder, b: InPaymentOrder): number =>
  compare(a.day, b.day) || compare(a.moment, b.moment) || a.kind - b.kind || compare(a.id, b.id);
