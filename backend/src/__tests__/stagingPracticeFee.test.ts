import { describe, it, expect } from 'vitest';
import { practiceLateFeeToRecord, practiceFeeNote } from '../scripts/stagingPracticeFee';

/**
 * Staging seed, practice late-cancel fee (fix/118-followups,
 * docs/ARCHITECTURE.md section 92). #118's rule: a $0 Cancellation /
 * No-Show Fee means the fee is off, so no fee record is ever created - the
 * seed's own direct fee record follows it too (it used to record a $0 fee
 * when STAGING_CANCEL_FEE=0).
 */
describe('practiceLateFeeToRecord', () => {
  it('STAGING_CANCEL_FEE 0: no practice fee record, even when the cancel itself recorded none', () => {
    expect(practiceLateFeeToRecord(0, false)).toBeNull();
  });

  it('a negative fee (never valid) records nothing either', () => {
    expect(practiceLateFeeToRecord(-5, false)).toBeNull();
  });

  it('fee on ($25), the cancel recorded none (outside the window at this hour): record $25, as before', () => {
    expect(practiceLateFeeToRecord(25, false)).toBe(25);
  });

  it('fee on, the cancel already recorded its fee: nothing more', () => {
    expect(practiceLateFeeToRecord(25, true)).toBeNull();
  });
});

describe('practiceFeeNote', () => {
  it('says the late-cancel practice fee is missing on purpose when the fee is $0', () => {
    expect(practiceFeeNote(0)).toMatch(/\$0.*no practice late-cancel fee/i);
  });

  it('says nothing when the fee is on', () => {
    expect(practiceFeeNote(25)).toBeNull();
  });
});
