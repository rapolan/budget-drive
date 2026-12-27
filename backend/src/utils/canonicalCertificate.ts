/**
 * Canonical serialization of a certificate record (docs/ARCHITECTURE.md
 * §73) - BSV-ready groundwork; BSV_ENABLED stays false and nothing here is
 * published anywhere.
 *
 * The same record must always produce the same bytes and the same SHA-256,
 * on any server, in any process time zone, today or in ten years. So:
 *   - a FIXED field list in a FIXED order (CANONICAL_CERTIFICATE_FIELDS),
 *     written as a JSON array of [name, value] pairs - never an object, whose
 *     key order would depend on how it was built;
 *   - every value is a string: missing = "" (never null/undefined);
 *   - dates are the SCHOOL's calendar day, YYYY-MM-DD, already resolved in
 *     SQL in the tenant's time zone by the caller (tenantTime.ts) - never a
 *     JS Date, which the process time zone could shift;
 *   - numbers (hours) are fixed two-decimal strings ("6.00");
 *   - text is Unicode NFC, encoded UTF-8.
 *
 * NO PERSONAL DATA, by construction: the input type has no field for a
 * name, date of birth, address, licence number or free-text reason. Ids,
 * the serial, the DMV form type, dates and hours only. The fingerprint is
 * SHA-256 over the per-certificate random salt (certificates.salt, never
 * returned by the API) and these bytes, so it can't be guessed back from the
 * public facts it covers.
 *
 * Two versions. Every certificate issued now is version 2: certificateFacts,
 * then factsFingerprint. Version 1 says one figure for the hours, which for
 * behind the wheel was the REQUIRED hours, whatever was driven. The app makes
 * no version 1 record any more; its code stays, unchanged, because the
 * certificates issued before can only be checked with it (§125).
 */

import crypto from 'crypto';

/** Version 1's bytes never change. */
export const CANONICAL_CERTIFICATE_VERSION = 'bdp.certificate.v1';

export interface CanonicalCertificateInput {
  certificateId: string;
  tenantId: string;
  serialNumber: string;
  formType: string;
  status: 'issued' | 'void';
  issueDate: string;              // YYYY-MM-DD, school calendar day
  enrollmentId: string | null;
  programType: string | null;
  completionDate: string | null;  // YYYY-MM-DD, school calendar day
  hoursCompleted: number | string | null;
  issuedByInstructorId: string | null;
  preparedByIdentityId: string | null;  // users.identity_id, never a name
  approvedByIdentityId: string | null;
  reissueOfCertificateId: string | null;
  voidedOn: string | null;        // YYYY-MM-DD, school calendar day
}

/** The fixed order. Never reorder or remove; a new field means a new version. */
export const CANONICAL_CERTIFICATE_FIELDS = [
  'v',
  'certificateId',
  'tenantId',
  'serialNumber',
  'formType',
  'status',
  'issueDate',
  'enrollmentId',
  'programType',
  'completionDate',
  'hoursCompleted',
  'issuedByInstructorId',
  'preparedByIdentityId',
  'approvedByIdentityId',
  'reissueOfCertificateId',
  'voidedOn',
] as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function text(value: string | null | undefined): string {
  return (value ?? '').normalize('NFC');
}

function id(value: string | null | undefined, field: string): string {
  if (value === null || value === undefined || value === '') return '';
  const lower = value.toLowerCase();
  if (!UUID_RE.test(lower)) {
    throw new Error(`canonical certificate: ${field} is not a uuid`);
  }
  return lower;
}

function date(value: string | null | undefined, field: string): string {
  if (value === null || value === undefined || value === '') return '';
  if (!DATE_RE.test(value)) {
    // A Date or a timestamp here would mean the caller skipped the
    // tenant-time resolution - refuse rather than hash a shifted day.
    throw new Error(`canonical certificate: ${field} must be a YYYY-MM-DD school day`);
  }
  return value;
}

/** Fixed two decimals ("6", 6, "6.0" -> "6.00"); "" when unknown. */
export function canonicalDecimal(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) {
    throw new Error('canonical certificate: not a number');
  }
  return (Math.round(n * 100) / 100).toFixed(2);
}

/** The canonical string (before UTF-8 encoding). */
export function canonicalCertificateString(input: CanonicalCertificateInput): string {
  const values: Record<(typeof CANONICAL_CERTIFICATE_FIELDS)[number], string> = {
    ...commonValues(input),
    v: CANONICAL_CERTIFICATE_VERSION,
    hoursCompleted: canonicalDecimal(input.hoursCompleted),
  };
  return JSON.stringify(CANONICAL_CERTIFICATE_FIELDS.map((field) => [field, values[field]]));
}

/** What both versions say, in the same words. */
function commonValues(input: Omit<CanonicalCertificateInput, 'hoursCompleted'>) {
  if (input.status !== 'issued' && input.status !== 'void') {
    throw new Error('canonical certificate: status must be issued or void');
  }
  return {
    certificateId: id(input.certificateId, 'certificateId'),
    tenantId: id(input.tenantId, 'tenantId'),
    serialNumber: text(input.serialNumber).trim(),
    formType: text(input.formType),
    status: input.status,
    issueDate: date(input.issueDate, 'issueDate'),
    enrollmentId: id(input.enrollmentId, 'enrollmentId'),
    programType: text(input.programType),
    completionDate: date(input.completionDate, 'completionDate'),
    issuedByInstructorId: id(input.issuedByInstructorId, 'issuedByInstructorId'),
    preparedByIdentityId: id(input.preparedByIdentityId, 'preparedByIdentityId'),
    approvedByIdentityId: id(input.approvedByIdentityId, 'approvedByIdentityId'),
    reissueOfCertificateId: id(input.reissueOfCertificateId, 'reissueOfCertificateId'),
    voidedOn: date(input.voidedOn, 'voidedOn'),
  };
}

/** The canonical bytes: UTF-8 of canonicalCertificateString. */
export function canonicalCertificateBytes(input: CanonicalCertificateInput): Buffer {
  return Buffer.from(canonicalCertificateString(input), 'utf8');
}

/** SHA-256 (hex) of the canonical bytes alone - unsalted, for tests and debugging. */
export function canonicalCertificateSha256(input: CanonicalCertificateInput): string {
  return crypto.createHash('sha256').update(canonicalCertificateBytes(input)).digest('hex');
}

/** A version 1 fingerprint. */
export function certificateFingerprint(salt: string, input: CanonicalCertificateInput): string {
  return saltedSha256(salt, canonicalCertificateBytes(input));
}

/** SHA-256 (hex) over the salt's UTF-8 bytes, one 0x0a byte, then the record's bytes. */
function saltedSha256(salt: string, bytes: Buffer): string {
  if (!salt) {
    throw new Error('canonical certificate: a salt is required');
  }
  return crypto
    .createHash('sha256')
    .update(Buffer.from(salt, 'utf8'))
    .update(Buffer.from('\n', 'utf8'))
    .update(bytes)
    .digest('hex');
}

// ---- Version 2 (§125) -------------------------------------------------------

export const CERTIFICATE_VERSION = 'bdp.certificate.v2';

/** The hours of a program as its records say them: two decimals, "" for what the program doesn't have. */
export interface ProgramHours {
  hoursRequired: string;
  hoursTaught: string;
  hoursElsewhere: string;
  hoursTotal: string;
}

/** Version 1's order, with four figures in the place of hoursCompleted. Never reorder or remove; a new field means a new version. */
export const CERTIFICATE_FIELDS = [
  'v',
  'certificateId',
  'tenantId',
  'serialNumber',
  'formType',
  'status',
  'issueDate',
  'enrollmentId',
  'programType',
  'completionDate',
  'hoursRequired',
  'hoursTaught',
  'hoursElsewhere',
  'hoursTotal',
  'issuedByInstructorId',
  'preparedByIdentityId',
  'approvedByIdentityId',
  'reissueOfCertificateId',
  'voidedOn',
] as const;

/** What is hashed, and kept as it is in the audit log: [name, value] in the fixed order. */
export type CertificateFacts = [name: string, value: string][];

export function certificateFacts(input: Omit<CanonicalCertificateInput, 'hoursCompleted'> & ProgramHours): CertificateFacts {
  const { hoursRequired, hoursTaught, hoursElsewhere, hoursTotal } = input;
  const values: Record<(typeof CERTIFICATE_FIELDS)[number], string> = {
    ...commonValues(input),
    v: CERTIFICATE_VERSION,
    hoursRequired,
    hoursTaught,
    hoursElsewhere,
    hoursTotal,
  };
  return CERTIFICATE_FIELDS.map((field) => [field, values[field]]);
}

/** The fingerprint stored in certificates.fingerprint, from the facts: when a certificate is issued, and when it is checked. */
export function factsFingerprint(salt: string, facts: CertificateFacts): string {
  return saltedSha256(salt, Buffer.from(JSON.stringify(facts), 'utf8'));
}
