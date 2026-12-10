/**
 * Canonical certificate serialization (docs/ARCHITECTURE.md §73) - the
 * same record always gives the same bytes and the same SHA-256, in any
 * process time zone. CI runs the whole suite under TZ=UTC and again under
 * TZ=America/Los_Angeles; the expected values below are literals computed
 * once from the pinned string with plain Node crypto, not from this module,
 * so a change to the serialization fails here in both zones.
 */
import { describe, it, expect } from 'vitest';
import {
  canonicalCertificateString,
  canonicalCertificateBytes,
  canonicalCertificateSha256,
  certificateFingerprint,
  canonicalDecimal,
  CANONICAL_CERTIFICATE_FIELDS,
  CanonicalCertificateInput,
} from '../utils/canonicalCertificate';

// 2026-03-08 is the day US clocks spring forward - a date that a JS Date
// in the wrong zone would shift.
const RECORD: CanonicalCertificateInput = {
  certificateId: '0f8fad5b-d9cb-469f-a165-70867728950e',
  tenantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  serialNumber: 'DL400D-0012345',
  formType: 'DL_400D',
  status: 'issued',
  issueDate: '2026-03-08',
  enrollmentId: '16fd2706-8baf-433b-82eb-8c7fada847da',
  programType: 'driver_training',
  completionDate: '2026-03-07',
  hoursCompleted: 6,
  issuedByInstructorId: '886313e1-3b8a-5372-9b90-0c9aee199e5d',
  preparedByIdentityId: 'a8098c1a-f86e-11da-bd1a-00112444be1e',
  approvedByIdentityId: 'a8098c1a-f86e-11da-bd1a-00112444be1e',
  reissueOfCertificateId: null,
  voidedOn: null,
};

const PINNED_STRING =
  '[["v","bdp.certificate.v1"],["certificateId","0f8fad5b-d9cb-469f-a165-70867728950e"],' +
  '["tenantId","7c9e6679-7425-40de-944b-e07fc1f90ae7"],["serialNumber","DL400D-0012345"],' +
  '["formType","DL_400D"],["status","issued"],["issueDate","2026-03-08"],' +
  '["enrollmentId","16fd2706-8baf-433b-82eb-8c7fada847da"],["programType","driver_training"],' +
  '["completionDate","2026-03-07"],["hoursCompleted","6.00"],' +
  '["issuedByInstructorId","886313e1-3b8a-5372-9b90-0c9aee199e5d"],' +
  '["preparedByIdentityId","a8098c1a-f86e-11da-bd1a-00112444be1e"],' +
  '["approvedByIdentityId","a8098c1a-f86e-11da-bd1a-00112444be1e"],' +
  '["reissueOfCertificateId",""],["voidedOn",""]]';
const PINNED_SHA256 = '57c427be554b1c1f9f2e94ba59645772e256026c11d7b30ba8bb27d2e60cc19f';
const SALT = '5a1f'.repeat(16);
const PINNED_FINGERPRINT = '4717e4dbf3afa477c70694801822a05edc64d83789b48ead9a5a60cd2ddd9ab6';

describe('canonical certificate serialization (§73)', () => {
  it(`gives the pinned bytes and SHA-256 (process TZ=${process.env.TZ ?? 'unset'})`, () => {
    expect(canonicalCertificateString(RECORD)).toBe(PINNED_STRING);
    expect(canonicalCertificateBytes(RECORD).equals(Buffer.from(PINNED_STRING, 'utf8'))).toBe(true);
    expect(canonicalCertificateSha256(RECORD)).toBe(PINNED_SHA256);
  });

  it('the salted fingerprint is SHA-256(salt + "\\n" + canonical bytes), pinned', () => {
    expect(certificateFingerprint(SALT, RECORD)).toBe(PINNED_FINGERPRINT);
    // A different salt gives an unrelated fingerprint for the same record.
    expect(certificateFingerprint('b'.repeat(64), RECORD)).not.toBe(PINNED_FINGERPRINT);
    expect(() => certificateFingerprint('', RECORD)).toThrow(/salt/);
  });

  it('the same record built in a different key order, with equivalent values, gives the same bytes', () => {
    const shuffled = Object.fromEntries(Object.entries(RECORD).reverse()) as unknown as CanonicalCertificateInput;
    const equivalent: CanonicalCertificateInput = {
      ...shuffled,
      hoursCompleted: '6.0', // Postgres numeric arrives as a string
      certificateId: RECORD.certificateId.toUpperCase(),
      reissueOfCertificateId: '' as unknown as null,
      voidedOn: undefined as unknown as null,
    };
    expect(canonicalCertificateSha256(equivalent)).toBe(PINNED_SHA256);
  });

  it('is stable across repeated calls (no clock, no randomness)', () => {
    const hashes = new Set(Array.from({ length: 20 }, () => canonicalCertificateSha256(RECORD)));
    expect([...hashes]).toEqual([PINNED_SHA256]);
  });

  it('any change to a covered field changes the hash', () => {
    const changed: Partial<CanonicalCertificateInput>[] = [
      { serialNumber: 'DL400D-0012346' },
      { issueDate: '2026-03-09' },
      { status: 'void', voidedOn: '2026-03-10' },
      { hoursCompleted: 6.01 },
      { reissueOfCertificateId: '0f8fad5b-d9cb-469f-a165-70867728950f' },
    ];
    for (const patch of changed) {
      expect(canonicalCertificateSha256({ ...RECORD, ...patch }), JSON.stringify(patch)).not.toBe(PINNED_SHA256);
    }
  });

  it('text is NFC-normalised before UTF-8 encoding', () => {
    const composed = { ...RECORD, serialNumber: 'SÉR-1' }; // U+00C9
    const decomposed = { ...RECORD, serialNumber: 'SÉR-1' }; // E + combining acute
    expect(canonicalCertificateSha256(decomposed)).toBe(canonicalCertificateSha256(composed));
  });

  it('refuses anything that is not already a school calendar day - never hashes a shifted Date', () => {
    expect(() => canonicalCertificateString({ ...RECORD, issueDate: '2026-03-08T07:00:00.000Z' })).toThrow(/YYYY-MM-DD/);
    expect(() =>
      canonicalCertificateString({ ...RECORD, completionDate: new Date('2026-03-07') as unknown as string })
    ).toThrow();
  });

  it('carries no field that could hold personal data', () => {
    expect([...CANONICAL_CERTIFICATE_FIELDS]).toEqual([
      'v', 'certificateId', 'tenantId', 'serialNumber', 'formType', 'status', 'issueDate', 'enrollmentId',
      'programType', 'completionDate', 'hoursCompleted', 'issuedByInstructorId', 'preparedByIdentityId',
      'approvedByIdentityId', 'reissueOfCertificateId', 'voidedOn',
    ]);
    for (const field of CANONICAL_CERTIFICATE_FIELDS) {
      expect(field).not.toMatch(/name|birth|dob|address|phone|email|licen[cs]e|reason|note/i);
    }
  });

  it('canonicalDecimal fixes two places', () => {
    expect(canonicalDecimal(6)).toBe('6.00');
    expect(canonicalDecimal('6')).toBe('6.00');
    expect(canonicalDecimal('5.999')).toBe('6.00');
    expect(canonicalDecimal(null)).toBe('');
  });
});
