import type { FeeFlag } from '@/api/feeFlags';
import { feeKindLabel, feeOwner, formatMonthDay, owedTo } from './feeFlagLabels';
import { listed } from './bookingTimes';
import { formatMoney } from './moneyFormat';

/** What a correction says about the fees a lesson already has (docs/ARCHITECTURE.md §107). */

type Fee = Pick<FeeFlag, 'amount' | 'reason' | 'status'> & Partial<Pick<FeeFlag, 'payee' | 'owedToName'>>;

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

/** "$50 late cancellation, Dec 26": one of several to choose from, with the day of the missed lesson. */
export const feeOnDay = (fee: Pick<FeeFlag, 'amount' | 'kind' | 'lessonDate'>) =>
  `${plain(fee.amount)} ${fee.kind === 'late_cancellation' ? 'late cancellation' : 'no-show'}, ${formatMonthDay(fee.lessonDate)}`;

/** "$50 no-show fee, owed to Maria Lopez"; only the fee when it is the school's. */
export const feeWithOwner = (fee: Fee) => [one(fee), feeOwner(fee) && owedTo([feeOwner(fee)])].filter(Boolean).join(', ');
/** The same in a sentence: "$50 no-show fee owed to Maria Lopez". */
const oneOwed = (fee: Fee) => [one(fee), feeOwner(fee) && owedTo([feeOwner(fee)])].filter(Boolean).join(' ');

/** What each instructor is owed, by name, in the order of the fees. */
export const owedByInstructor = (fees: Fee[]): { name: string; amount: number }[] => {
  const amounts = new Map<string, number>();
  for (const fee of fees) {
    const name = feeOwner(fee);
    if (name) amounts.set(name, (amounts.get(name) ?? 0) + Number(fee.amount));
  }
  return [...amounts].map(([name, amount]) => ({ name, amount }));
};

export const waiveLabel = (unpaid: Fee[]) =>
  unpaid.length === 1 ? `Also waive the unpaid ${oneOwed(unpaid[0])}` : `Also waive the ${unpaid.length} unpaid fees (${total(unpaid)})`;

export const staysUnpaid = (unpaid: Fee[]) =>
  unpaid.length === 1
    ? `The ${oneOwed(unpaid[0])} stays unpaid. An owner or admin can waive it.`
    : `The ${unpaid.length} unpaid fees (${total(unpaid)}) stay unpaid. An owner or admin can waive them.`;

export const staysPaid = (paid: Fee[]) =>
  paid.length === 1
    ? `The ${one(paid[0])} was already paid and stays as it is.`
    : `The ${paid.length} paid fees (${total(paid)}) stay as they are.`;

/** In Record Payment: "Diego also has an unpaid $50 no-show fee. This payment doesn't clear it." */
export const paymentLeavesFees = (firstName: string, unpaid: Fee[]) => {
  if (unpaid.length === 1) return `${firstName} also has an unpaid ${oneOwed(unpaid[0])}. This payment doesn't clear it.`;
  const theirs = owedByInstructor(unpaid);
  const allTheirs = theirs.length === 1 && unpaid.every((f) => f.payee === 'instructor') ? ` ${owedTo([theirs[0].name])}` : '';
  const some = !allTheirs && theirs.length > 0 ? `, ${listed(theirs.map(({ name, amount }) => `${plain(amount)} of it ${owedTo([name])}`))}` : '';
  return `${firstName} also has ${unpaid.length} unpaid fees${allTheirs}, ${total(unpaid)} in total${some}. This payment doesn't clear them.`;
};

/** For a mark that would add a fee, on a lesson that already has one. */
export const noOtherFee = ({ unpaid, paid }: LessonFees) => {
  const all = [...unpaid, ...paid];
  if (all.length > 1) return `The ${all.length} fees on this lesson (${total(all)}) stay. No other fee is added.`;
  return `The ${one(all[0])} ${paid.length ? 'was already paid' : 'stays'}. No other fee is added.`;
};
