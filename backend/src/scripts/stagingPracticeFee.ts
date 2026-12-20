/**
 * The staging seed's practice late-cancel fee (fix/118-followups,
 * docs/ARCHITECTURE.md section 92). Pure, so it can be tested without a
 * database (stagingSeed.ts runs as soon as it is loaded).
 *
 * #118's rule (section 91): a $0 Cancellation / No-Show Fee means the fee is
 * off, and no fee record is created. The seed records the late-cancel fee
 * itself when the cancel was outside the window at this hour; it follows the
 * same rule.
 */

/** The amount to record for the practice late cancel, or null for none. */
export function practiceLateFeeToRecord(cancelFee: number, alreadyFlagged: boolean): number | null {
  if (alreadyFlagged || !(cancelFee > 0)) return null;
  return cancelFee;
}

/** A line for the seed's summary when the practice fee is left out on purpose. */
export function practiceFeeNote(cancelFee: number): string | null {
  return cancelFee > 0
    ? null
    : 'STAGING_CANCEL_FEE is $0 (fee off): no practice late-cancel fee was recorded, so there is no "fee owed to the instructor" to practise with.';
}
