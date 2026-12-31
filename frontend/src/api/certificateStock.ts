import { apiClient } from './client';
import type { ApiResponse } from '@/types';

/**
 * Certificate inventory (docs/ARCHITECTURE.md §74): the school's stock of
 * DMV certificate forms, one row per printed form. Every rule (who may do
 * what, which state can move where) is enforced by the server; the screens
 * only hide what a role can't use.
 *
 * Every change names the serial AND the version the screen read
 * (expectedVersion): if someone else changed it first, the server answers
 * 409 SERIAL_CHANGED and nothing changes - refresh and try again.
 */

export type StockFormType = 'DL_400B' | 'DL_400C' | 'DL_400D';
export type StockState = 'in_office' | 'with_instructor' | 'issued' | 'voided' | 'lost_stolen' | 'issued_before_bdp';

export const STOCK_FORM_TYPES: StockFormType[] = ['DL_400D', 'DL_400B', 'DL_400C'];

export const FORM_TYPE_LABELS: Record<StockFormType, string> = {
  DL_400B: 'DL 400B (classroom DE)',
  DL_400C: 'DL 400C (online DE)',
  DL_400D: 'DL 400D (behind the wheel)',
};

export const STATE_LABELS: Record<StockState, string> = {
  in_office: 'In office',
  with_instructor: 'With instructor',
  issued: 'Issued',
  voided: 'Voided',
  lost_stolen: 'Lost or stolen',
  issued_before_bdp: 'Issued before BDP',
};

/** A label inside a sentence: "Issued before BDP" -> "issued before BDP" (only the first letter changes). */
export const inSentence = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1);

export const SERIAL_CHANGED = 'SERIAL_CHANGED';
export const SERIAL_NOT_ASSIGNED = 'SERIAL_NOT_ASSIGNED';

/** A serial as the screen read it. */
export interface SerialRef {
  serialNumber: string;
  expectedVersion: number;
}

export interface StockCounts {
  inOffice: number;
  withInstructor: number;
  issued: number;
  issuedBeforeBdp: number;
  voided: number;
  lostStolen: number;
}

export interface StockBatchSummary {
  id: string;
  formType: StockFormType;
  firstSerial: string;
  lastSerial: string;
  quantity: number;
  receivedOn: string;
  receivedByName: string | null;
  createdAt: string;
  counts: StockCounts;
  addsUp: boolean;
}

export interface HeldSerial extends SerialRef {
  formType: StockFormType;
  heldSince: string; // the school day it was handed out
  daysHeld: number; // school calendar days
  heldTooLong: boolean;
  pendingApproval: boolean;
}

export interface InstructorHolding {
  instructorId: string;
  instructorName: string;
  count: number;
  heldTooLongCount: number;
  serials: HeldSerial[];
}

export interface StockSummary {
  batches: StockBatchSummary[];
  withInstructors: InstructorHolding[];
  heldTooLongDays: number;
  totals: StockCounts & { received: number };
}

export interface BatchSerial extends SerialRef {
  formType: StockFormType;
  state: StockState;
  stateLabel: string;
  instructorName: string | null;
  heldSince: string | null;
  daysHeld: number | null;
  heldTooLong: boolean;
  stateOn: string | null;
  note: string | null;
  spoiledReturned: boolean | null;
  pendingApproval: boolean;
  // Office only - a viewer's response has no student name at all.
  studentName?: string | null;
}

export interface SerialLookup extends SerialRef {
  formType: StockFormType;
  state: StockState;
  stateLabel: string;
  instructorId: string | null;
  instructorName: string | null;
  pendingApproval: boolean;
}

/** What POST /batches and /batches/preview take. Every key is always sent. */
export interface BatchInput {
  formType: StockFormType;
  firstSerial: string;
  lastSerial: string;
  receivedOn: string;
  issuedBeforeBdp: { firstSerial: string; lastSerial: string } | null;
}

export interface BatchPreview {
  formType: StockFormType;
  firstSerial: string;
  lastSerial: string;
  quantity: number;
  issuedBeforeBdpQuantity: number;
}

export type WorksheetOutcome = 'issued' | 'voided' | 'still_with_instructor';

/** One form on an instructor's worksheet. Every key is always sent (nulls kept). */
export interface WorksheetEntry {
  serialNumber: string;
  expectedVersion: number | null;
  outcome: WorksheetOutcome;
  studentId: string | null;
  enrollmentId: string | null;
  issueDate: string | null;
  // Issued: the office checked the DOB and permit number on the student
  // record against the worksheet.
  recordMatchesWorksheet: boolean;
  voidReason: string | null;
  spoiledReturned: boolean;
  // A serial not assigned to this instructor, recorded anyway.
  confirmNotAssigned: boolean;
  // Issued: student-record fields filled or corrected from the worksheet,
  // only the ones that changed (null when none). Saved on the STUDENT.
  studentChanges: StudentChanges | null;
}

/** The student-record fields Record from worksheet may fill or correct (§74). */
export type StudentChangeField = 'dateOfBirth' | 'learnerPermitNumber' | 'learnerPermitIssueDate' | 'learnerPermitExpiration';
export type StudentChanges = Partial<Record<StudentChangeField, string>>;

export const STUDENT_CHANGE_FIELDS: { field: StudentChangeField; label: string; type: 'date' | 'text' }[] = [
  { field: 'dateOfBirth', label: 'Date of birth', type: 'date' },
  { field: 'learnerPermitNumber', label: 'Permit number', type: 'text' },
  { field: 'learnerPermitIssueDate', label: 'Permit issue date', type: 'date' },
  { field: 'learnerPermitExpiration', label: 'Permit expiration', type: 'date' },
];

/** What the student record holds for those fields, from GET /students/:id/btw. */
export function studentRecordValues(s: StudentBtwSummary): Record<StudentChangeField, string | null> {
  return {
    dateOfBirth: s.dateOfBirth,
    learnerPermitNumber: s.permitNumber,
    learnerPermitIssueDate: s.permitIssueDate,
    learnerPermitExpiration: s.permitExpiration,
  };
}

/**
 * Only what actually changed: a typed value that is not empty and differs
 * from the record. Never an empty value (it would clear the record) and
 * never the same value again. null when nothing changed.
 */
export function studentChangesFrom(
  record: Record<StudentChangeField, string | null>,
  drafts: Partial<Record<StudentChangeField, string>>
): StudentChanges | null {
  const changes: StudentChanges = {};
  for (const { field } of STUDENT_CHANGE_FIELDS) {
    const typed = drafts[field]?.trim();
    if (!typed || typed === (record[field] ?? '').trim()) continue;
    changes[field] = typed;
  }
  return Object.keys(changes).length ? changes : null;
}

export function newWorksheetEntry(ref: SerialRef, fields: Partial<Omit<WorksheetEntry, 'serialNumber' | 'expectedVersion'>> = {}): WorksheetEntry {
  return {
    serialNumber: ref.serialNumber,
    expectedVersion: ref.expectedVersion,
    outcome: fields.outcome ?? 'still_with_instructor',
    studentId: fields.studentId ?? null,
    enrollmentId: fields.enrollmentId ?? null,
    issueDate: fields.issueDate ?? null,
    recordMatchesWorksheet: fields.recordMatchesWorksheet ?? false,
    voidReason: fields.voidReason ?? null,
    spoiledReturned: fields.spoiledReturned ?? false,
    confirmNotAssigned: fields.confirmNotAssigned ?? false,
    studentChanges: fields.studentChanges ?? null,
  };
}

export interface WorksheetResult {
  serialNumber: string;
  status: 'issued' | 'voided' | 'unchanged' | 'sent_for_approval';
  certificateId: string | null;
  approvalRequestId: string | null;
}

export interface StudentBtwEnrollment {
  enrollmentId: string;
  completed: boolean;
  /** Left before completing (§13): never gets a certificate. */
  withdrawn: boolean;
  completionDate: string | null;
  /** Our own hours. */
  hoursCompleted: number;
  /** Ours and those from elsewhere together (§123); `underRequired` goes by it. */
  hoursTotal: number;
  otherSchools: { schoolName: string; hours: number }[];
  hoursRequired: number | null;
  underRequired: boolean;
  lessonsCompleted: number;
  hasIssuedCertificate: boolean;
}

export interface StudentBtwSummary {
  studentId: string;
  studentName: string;
  archived: boolean;
  dateOfBirth: string | null;
  permitNumber: string | null;
  permitIssueDate: string | null;
  permitExpiration: string | null;
  enrollments: StudentBtwEnrollment[];
}

export interface HeldTooLongSummary {
  count: number;
  days: number;
  instructors: { instructorId: string; instructorName: string; count: number }[];
}

export interface MyCertificates {
  holding: { serialNumber: string; heldSince: string; daysHeld: number; heldTooLong: boolean; pendingApproval: boolean }[];
  recorded: { serialNumber: string; state: StockState; stateLabel: string; stateOn: string | null; studentName: string | null; note: string | null }[];
  heldTooLongDays: number;
}

export interface Dl803Report {
  batch: { id: string; formType: StockFormType; firstSerial: string; lastSerial: string; quantity: number; receivedOn: string };
  rows: {
    serialNumber: string;
    status: string;
    studentName: string | null;
    studentAddress: string | null;
    dateOfBirth: string | null;
    permitNumber: string | null;
    dateIssued: string | null;
    note: string | null;
  }[];
}

const num = (v: unknown): number => Number(v ?? 0);

/** Numbers can arrive as strings; coerce at the boundary. */
function toSummary(raw: StockSummary): StockSummary {
  const counts = (c: StockCounts): StockCounts => ({
    inOffice: num(c.inOffice),
    withInstructor: num(c.withInstructor),
    issued: num(c.issued),
    issuedBeforeBdp: num(c.issuedBeforeBdp),
    voided: num(c.voided),
    lostStolen: num(c.lostStolen),
  });
  return {
    ...raw,
    batches: raw.batches.map((b) => ({ ...b, quantity: num(b.quantity), counts: counts(b.counts) })),
    withInstructors: raw.withInstructors.map((h) => ({
      ...h,
      count: num(h.count),
      heldTooLongCount: num(h.heldTooLongCount),
      serials: h.serials.map((s) => ({ ...s, expectedVersion: num(s.expectedVersion), daysHeld: num(s.daysHeld) })),
    })),
    totals: { ...counts(raw.totals), received: num(raw.totals.received) },
  };
}

export const certificateStockApi = {
  summary: async (): Promise<StockSummary> => {
    const response = await apiClient.get<ApiResponse<StockSummary>>('/certificate-stock');
    return toSummary(response.data.data as StockSummary);
  },

  heldTooLong: async (): Promise<HeldTooLongSummary> => {
    const response = await apiClient.get<ApiResponse<HeldTooLongSummary>>('/certificate-stock/held-too-long');
    const data = response.data.data as HeldTooLongSummary;
    return { ...data, count: num(data.count), instructors: data.instructors.map((i) => ({ ...i, count: num(i.count) })) };
  },

  batchSerials: async (batchId: string): Promise<BatchSerial[]> => {
    const response = await apiClient.get<ApiResponse<BatchSerial[]>>(`/certificate-stock/batches/${batchId}/serials`);
    return (response.data.data ?? []).map((s) => ({
      ...s,
      expectedVersion: num(s.expectedVersion),
      daysHeld: s.daysHeld === null ? null : num(s.daysHeld),
    }));
  },

  previewBatch: async (input: BatchInput): Promise<BatchPreview> => {
    const response = await apiClient.post<ApiResponse<BatchPreview>>('/certificate-stock/batches/preview', input);
    return response.data.data as BatchPreview;
  },

  receiveBatch: async (input: BatchInput) => {
    const response = await apiClient.post<ApiResponse<StockBatchSummary>>('/certificate-stock/batches', input);
    return response.data;
  },

  next: async (formType: StockFormType, count: number): Promise<SerialRef[]> => {
    const response = await apiClient.get<ApiResponse<SerialRef[]>>('/certificate-stock/next', { params: { formType, count } });
    return (response.data.data ?? []).map((r) => ({ serialNumber: r.serialNumber, expectedVersion: num(r.expectedVersion) }));
  },

  lookup: async (serialNumber: string): Promise<SerialLookup> => {
    const response = await apiClient.get<ApiResponse<SerialLookup>>(
      `/certificate-stock/serials/${encodeURIComponent(serialNumber.trim())}`
    );
    const data = response.data.data as SerialLookup;
    return { ...data, expectedVersion: num(data.expectedVersion) };
  },

  heldBy: async (instructorId: string): Promise<HeldSerial[]> => {
    const response = await apiClient.get<ApiResponse<HeldSerial[]>>(`/certificate-stock/instructors/${instructorId}/held`);
    return (response.data.data ?? []).map((s) => ({ ...s, expectedVersion: num(s.expectedVersion), daysHeld: num(s.daysHeld) }));
  },

  studentBtw: async (studentId: string): Promise<StudentBtwSummary> => {
    const response = await apiClient.get<ApiResponse<StudentBtwSummary>>(`/certificate-stock/students/${studentId}/btw`);
    const data = response.data.data as StudentBtwSummary;
    return {
      ...data,
      enrollments: data.enrollments.map((e) => ({
        ...e,
        hoursCompleted: num(e.hoursCompleted),
        hoursTotal: num(e.hoursTotal),
        otherSchools: e.otherSchools.map((s) => ({ ...s, hours: num(s.hours) })),
        hoursRequired: e.hoursRequired === null ? null : num(e.hoursRequired),
        lessonsCompleted: num(e.lessonsCompleted),
      })),
    };
  },

  handOut: async (instructorId: string, serials: SerialRef[]) => {
    const response = await apiClient.post<ApiResponse<{ count: number; instructorName: string }>>(
      '/certificate-stock/hand-out',
      { instructorId, serials }
    );
    return response.data;
  },

  returnToOffice: async (serials: SerialRef[]) => {
    const response = await apiClient.post<ApiResponse<{ count: number }>>('/certificate-stock/return', { serials });
    return response.data;
  },

  markLostStolen: async (serials: SerialRef[], lostOn: string | null, note: string | null) => {
    const response = await apiClient.post<ApiResponse<{ count: number; serials: string[] }>>(
      '/certificate-stock/lost-stolen',
      { serials, lostOn, note }
    );
    return response.data;
  },

  recordWorksheet: async (instructorId: string, entries: WorksheetEntry[]) => {
    const response = await apiClient.post<ApiResponse<{ results: WorksheetResult[] }>>('/certificate-stock/worksheet', {
      instructorId,
      entries,
    });
    return response.data;
  },

  dl803: async (batchId: string): Promise<Dl803Report> => {
    const response = await apiClient.get<ApiResponse<Dl803Report>>(`/certificate-stock/batches/${batchId}/dl803`);
    const data = response.data.data as Dl803Report;
    return { ...data, batch: { ...data.batch, quantity: num(data.batch.quantity) } };
  },

  dl803Csv: async (batchId: string): Promise<Blob> => {
    const response = await apiClient.get<Blob>(`/certificate-stock/batches/${batchId}/dl803`, {
      params: { format: 'csv' },
      responseType: 'blob',
    });
    return response.data;
  },

  mine: async (): Promise<MyCertificates> => {
    const response = await apiClient.get<ApiResponse<MyCertificates>>('/certificate-stock/mine');
    const data = response.data.data as MyCertificates;
    return { ...data, holding: data.holding.map((h) => ({ ...h, daysHeld: num(h.daysHeld) })) };
  },
};
