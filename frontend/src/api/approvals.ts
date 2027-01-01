import { apiClient } from './client';
import type { ApiResponse, FeeKind } from '@/types';

/**
 * Approvals (docs/ARCHITECTURE.md §73): staff ask, owner/admin approve or
 * decline. Who may do what is decided by the server; the screens only hide
 * what a role can't use.
 */

export type ApprovalRequestType =
  | 'payment_refund'
  | 'payment_void'
  | 'payment_correction'
  | 'credit_refund'
  | 'write_off'
  | 'fee_waiver'
  | 'certificate_issue'
  | 'certificate_void';

export type ApprovalStatus = 'pending' | 'approved' | 'declined';
export type ApprovalView = 'waiting' | 'mine' | 'decided';

export const APPROVAL_TYPE_LABELS: Record<ApprovalRequestType, string> = {
  payment_refund: 'Refund',
  payment_void: 'Void payment',
  payment_correction: 'Correct payment',
  credit_refund: 'Refund credit',
  write_off: 'Write off balance',
  fee_waiver: 'Waive fee',
  certificate_issue: 'Issue certificate',
  certificate_void: 'Void certificate',
};

export interface ApprovalRequest {
  id: string;
  requestType: ApprovalRequestType;
  subjectType: 'payment' | 'student' | 'fee_flag' | 'enrollment' | 'certificate';
  subjectId: string;
  studentId: string | null;
  studentName: string | null;
  amount: number | null;
  reasonCode: string | null;
  note: string | null;
  details: Record<string, unknown>;
  // The record as it was when the request was made.
  snapshot: Record<string, unknown>;
  snapshotHash: string;
  status: ApprovalStatus;
  direct: boolean;
  requestedBy: string;
  requestedByName: string | null;
  requestedOn: string; // the school's calendar day
  decidedBy: string | null;
  decidedByName: string | null;
  // Of a fee to waive: the instructor it is owed to; null for the school's, and for every other request.
  owedToName: string | null;
  // Of a payment to void: the fee it paid (§67); null for lessons or a course, and for every other request.
  feeKind: FeeKind | null;
  decidedOn: string | null;
  decisionReason: string | null;
  reconfirmed: boolean;
}

/** What POST /approvals takes. Every key is always sent (nulls kept). */
export interface NewApprovalRequest {
  requestType: ApprovalRequestType;
  subjectId: string;
  amount: number | null;
  reasonCode: string | null;
  note: string | null;
  details: Record<string, unknown>;
}

export function newApprovalRequest(
  requestType: ApprovalRequestType,
  subjectId: string,
  fields: Partial<Omit<NewApprovalRequest, 'requestType' | 'subjectId'>> = {}
): NewApprovalRequest {
  return {
    requestType,
    subjectId,
    amount: fields.amount ?? null,
    reasonCode: fields.reasonCode ?? null,
    note: fields.note ?? null,
    details: fields.details ?? {},
  };
}

/** The 409 RECORD_CHANGED meta: the record when asked, and now. */
export interface RecordChangedMeta {
  requested: Record<string, unknown>;
  current: Record<string, unknown>;
  currentHash: string;
}

export const RECORD_CHANGED = 'RECORD_CHANGED';

/** Numeric fields arrive as numbers or strings; coerce at the boundary. */
function toRequest(raw: ApprovalRequest): ApprovalRequest {
  return { ...raw, amount: raw.amount === null || raw.amount === undefined ? null : Number(raw.amount) };
}

export const approvalsApi = {
  list: async (view: ApprovalView): Promise<ApprovalRequest[]> => {
    const response = await apiClient.get<ApiResponse<ApprovalRequest[]>>('/approvals', { params: { view } });
    return (response.data.data ?? []).map(toRequest);
  },

  summary: async (): Promise<{ waiting: number; myPending: number }> => {
    const response = await apiClient.get<ApiResponse<{ waiting: number; myPending: number }>>('/approvals/summary');
    return response.data.data ?? { waiting: 0, myPending: 0 };
  },

  create: async (input: NewApprovalRequest): Promise<ApprovalRequest> => {
    const response = await apiClient.post<ApiResponse<ApprovalRequest>>('/approvals', input);
    return toRequest(response.data.data as ApprovalRequest);
  },

  /** confirmSnapshotHash: after a RECORD_CHANGED refusal, the currentHash reviewed. */
  approve: async (id: string, confirmSnapshotHash: string | null = null) => {
    const response = await apiClient.post<ApiResponse<{ request: ApprovalRequest; result: unknown }>>(
      `/approvals/${id}/approve`,
      { confirmSnapshotHash }
    );
    return response.data;
  },

  decline: async (id: string, reason: string) => {
    const response = await apiClient.post<ApiResponse<ApprovalRequest>>(`/approvals/${id}/decline`, { reason });
    return response.data;
  },
};
