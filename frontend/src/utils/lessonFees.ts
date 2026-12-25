import type { FeeFlag } from '@/api/feeFlags';
import { feeKindLabel } from './feeFlagLabels';
import { formatMoney } from './moneyFormat';

/** What a correction says about the fees a lesson already has (docs/ARCHITECTURE.md §107). */

type Fee = Pick<FeeFlag, 'amount' | 'reason' | 'status'>;

/** A waived fee is in neither list: it is as if the lesson had none. */
export interface LessonFees {
  unpaid: Fee[];
  paid: Fee[];
}

export const sortFees = (fees: Fee[]): LessonFees => ({
  unpaid: fees.filter((f) => f.status === 'outstanding'),
  paid: fees.filter((f) => f.status !== 'outstanding' && f.status !== 'waived'),
});

const plain = (amount: number) => formatMoney(amount).replace(/\.00$/, '');
const total = (fees: Fee[]) => plain(fees.reduce((sum, f) => sum + f.amount, 0));
/** "$50 no-show fee" */
const one = (fee: Fee) => `${plain(fee.amount)} ${feeKindLabel(fee.reason) === 'late cancel' ? 'late-cancellation' : 'no-show'} fee`;

export const waiveLabel = (unpaid: Fee[]) =>
  unpaid.length === 1 ? `Also waive the unpaid ${one(unpaid[0])}` : `Also waive the ${unpaid.length} unpaid fees (${total(unpaid)})`;

export const staysUnpaid = (unpaid: Fee[]) =>
  unpaid.length === 1
    ? `The ${one(unpaid[0])} stays unpaid. An owner or admin can waive it.`
    : `The ${unpaid.length} unpaid fees (${total(unpaid)}) stay unpaid. An owner or admin can waive them.`;

export const staysPaid = (paid: Fee[]) =>
  paid.length === 1
    ? `The ${one(paid[0])} was already paid and stays as it is.`
    : `The ${paid.length} paid fees (${total(paid)}) stay as they are.`;

/** For a mark that would add a fee, on a lesson that already has one. */
export const noOtherFee = ({ unpaid, paid }: LessonFees) => {
  const all = [...unpaid, ...paid];
  if (all.length > 1) return `The ${all.length} fees on this lesson (${total(all)}) stay. No other fee is added.`;
  return `The ${one(all[0])} ${paid.length ? 'was already paid' : 'stays'}. No other fee is added.`;
};
