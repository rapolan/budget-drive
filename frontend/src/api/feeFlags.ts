import { apiClient } from './client';
import type { ApiResponse } from '@/types';

export type FeeFlagStatus = 'outstanding' | 'cleared' | 'waived' | 'paid' | 'paid_to_instructor';
export type FeePayee = 'instructor' | 'school';

// How a fee was paid to the instructor (§72) - the same closed list the
// backend checks.
export const INSTRUCTOR_PAID_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'zelle', label: 'Zelle' },
  { value: 'venmo', label: 'Venmo' },
  { value: 'other', label: 'Other' },
] as const;
export type InstructorPaidMethod = (typeof INSTRUCTOR_PAID_METHODS)[number]['value'];

export interface InstructorPaidInput {
  method: InstructorPaidMethod;
  paidOn: string; // YYYY-MM-DD, the school's calendar day
}

// A fee flag as the office sees it (owner/admin/staff/viewer).
export interface FeeFlag {
  id: string;
  tenantId: string;
  studentId: string;
  lessonId: string;
  amount: number;
  reason: string;
  status: FeeFlagStatus;
  // Who it is owed to, fixed when the flag was created (§72).
  payee: FeePayee;
  // The instructor it is owed to, also one who left; null for a fee owed to the school.
  owedToName: string | null;
  waivedBy: string | null;
  waivedReason: string | null;
  waivedAt: string | null;
  paidPaymentId: string | null;
  paidAt: string | null;
  instructorPaidMethod: InstructorPaidMethod | null;
  instructorPaidOn: string | null;
  instructorPaidMarkedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

// The office's fee history row: the flag plus who marked it and the
// school-local days, all resolved server-side (§7).
export interface FeeFlagHistoryEntry extends FeeFlag {
  studentName: string;
  lessonDate: string;
  waivedOn: string | null;
  paidOn: string | null;
  markedByName: string | null;
}

// A fee flag as an INSTRUCTOR sees one (§71/§72): their own lesson's fee,
// owed to them, trimmed server-side - never the waive reason or who did it.
export interface FeeFlagForInstructor {
  id: string;
  studentId: string;
  studentName: string;
  // The student's phone while the fee is outstanding, null once settled -
  // the "Owed to you" list includes students not on the roster.
  studentPhone: string | null;
  lessonId: string;
  lessonDate: string; // school-local YYYY-MM-DD
  reason: string;
  amount: number;
  status: FeeFlagStatus;
  waivedOn: string | null;
  paidOn: string | null;
  paidMethod: InstructorPaidMethod | null;
}

// "Please collect $50 for Maria Lopez": all an instructor is told of a
// colleague's fee (§72), and with which of their own lessons to show it.
export interface FeeToCollect {
  lessonId: string;
  amount: number;
  kind: 'no_show' | 'late_cancellation';
  missedOn: string; // school-local YYYY-MM-DD
  owedToName: string;
}

// The owner/admin/viewer copy of GET /instructors/:id/fee-flags carries
// every field; instructors get FeeFlagForInstructor.
export type InstructorFeeFlagRow = FeeFlagForInstructor & Partial<FeeFlag> & { markedByName?: string | null };

// Postgres numerics arrive as strings - coerce at the boundary.
const withNumberAmount = <T extends { amount: number | string }>(flag: T): T => ({ ...flag, amount: Number(flag.amount) });

export const feeFlagsApi = {
  getOutstandingForStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<FeeFlag[]>>(`/students/${studentId}/fee-flags`);
    return { ...response.data, data: response.data.data?.map(withNumberAmount) };
  },

  // Every flag for the student, newest first, with who marked each one.
  getHistoryForStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<FeeFlagHistoryEntry[]>>(`/students/${studentId}/fee-flags/history`);
    return { ...response.data, data: response.data.data?.map(withNumberAmount) };
  },

  getForInstructor: async (instructorId: string) => {
    const response = await apiClient.get<ApiResponse<InstructorFeeFlagRow[]>>(`/instructors/${instructorId}/fee-flags`);
    return { ...response.data, data: response.data.data?.map(withNumberAmount) };
  },

  // What the instructor is asked to collect for colleagues; the server picks the lessons.
  getToCollect: async (instructorId: string) => {
    const response = await apiClient.get<ApiResponse<FeeToCollect[]>>(`/instructors/${instructorId}/fees-to-collect`);
    return { ...response.data, data: response.data.data?.map(withNumberAmount) };
  },

  waive: async (id: string, reason: string) => {
    const response = await apiClient.post<ApiResponse<FeeFlag>>(`/fee-flags/${id}/waive`, { reason });
    return response.data;
  },

  recordPayment: async (id: string) => {
    const response = await apiClient.post<ApiResponse<FeeFlag>>(`/fee-flags/${id}/record-payment`, {});
    return response.data;
  },

  // One-click "Paid" for ALL of a student's outstanding fee flags at once -
  // per flag by its own payee server-side: a real payment record for a fee
  // owed to the school; "paid to instructor" (method and date required,
  // no payment record) for a fee owed to the instructor. One transaction.
  markStudentFeesPaid: async (studentId: string, paidToInstructor?: InstructorPaidInput) => {
    const response = await apiClient.post<ApiResponse<FeeFlag[]>>(
      `/students/${studentId}/fee-flags/mark-paid`,
      paidToInstructor ?? {}
    );
    return response.data;
  },

  // The instructor's "Paid to me" on their own fee (§72) - logged; only
  // owner/admin can undo it.
  paidToMe: async (id: string, input: InstructorPaidInput) => {
    const response = await apiClient.post<ApiResponse<Pick<FeeFlagForInstructor, 'id' | 'status' | 'paidMethod' | 'paidOn'>>>(
      `/fee-flags/${id}/paid-to-me`,
      input
    );
    return response.data;
  },

  // Owner/admin: back to outstanding (logged with what it was).
  undoPaidToInstructor: async (id: string) => {
    const response = await apiClient.post<ApiResponse<FeeFlag>>(`/fee-flags/${id}/undo-paid-to-instructor`, {});
    return response.data;
  },
};
