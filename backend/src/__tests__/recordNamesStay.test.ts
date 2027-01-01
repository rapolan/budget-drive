/**
 * People read "this app" where they read "BDP" before (docs/ARCHITECTURE.md
 * §134). The names inside the records stay what they were: they are hashed, or
 * printed on receipts that exist. Every value here was computed once with plain
 * Node crypto, not with the code that is tested.
 */
import { describe, expect, it } from 'vitest';
import { computeReceiptNumber } from '../services/receiptService';
import { STATE_LABELS, unusableReason } from '../services/certificateStockHooks';
import { CERTIFICATE_VERSION, CANONICAL_CERTIFICATE_VERSION, certificateFacts, factsFingerprint } from '../utils/canonicalCertificate';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SCHOOL = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('the names inside the records stay', () => {
  it('the versions that are hashed', () => {
    expect([CANONICAL_CERTIFICATE_VERSION, CERTIFICATE_VERSION]).toEqual(['bdp.certificate.v1', 'bdp.certificate.v2']);
  });

  it('a certificate of version 2 gives the same fingerprint', () => {
    const facts = certificateFacts({
      certificateId: ID, tenantId: SCHOOL, serialNumber: 'DL400D-0012345', formType: 'DL_400D', status: 'issued', issueDate: '2026-03-08',
      enrollmentId: '16fd2706-8baf-433b-82eb-8c7fada847da', programType: 'driver_training', completionDate: '2026-03-07',
      hoursRequired: '6.00', hoursTaught: '4.00', hoursElsewhere: '2.00', hoursTotal: '6.00',
      issuedByInstructorId: '886313e1-3b8a-5372-9b90-0c9aee199e5d', preparedByIdentityId: 'a8098c1a-f86e-11da-bd1a-00112444be1e',
      approvedByIdentityId: 'a8098c1a-f86e-11da-bd1a-00112444be1e', reissueOfCertificateId: null, voidedOn: null,
    });
    expect(factsFingerprint('5a1f'.repeat(16), facts)).toBe('5eb9fba11fd750c369e9685065366df48c93a13e4628c141573ff9c08a12a813');
  });

  it('a payment keeps its receipt code', () => {
    expect(computeReceiptNumber(SCHOOL, ID)).toBe('BDP-EEBC77DAEA');
  });
});

describe('a form used on paper before the school had this app', () => {
  it('says so in plain words, and keeps its state', () => {
    expect(STATE_LABELS.issued_before_bdp).toBe('Issued before this app');
    expect(unusableReason({ serial_number: 'A0000001', state: 'issued_before_bdp' })).toBe('A0000001 was already issued on paper before this app.');
  });
});
