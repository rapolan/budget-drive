import { apiClient } from './client';
import type {
  Payment,
  CreatePaymentInput,
  ApiResponse,
  PaginatedResponse,
  PaymentPeriodSummary,
  WhoOwesYouRow,
  PaymentReceiptData,
  PaymentAdjustment,
  AdjustmentReasonCode,
  PaymentQuickAmounts,
  DuplicatePaymentCheck,
  CreditToRefundRow,
  PaymentLine,
  PaymentDetails,
  StudentMoneyRow,
  StudentsShown,
  StudentsSorted,
  MoneyStatus,
  NotStartedRow,
  UnpaidFeeRow,
  InstructorLessonValue,
} from '@/types';
import type { PaymentPeriod } from '@/utils/paymentPeriod';

/** The dates of a period, or all=true on purpose: never because a date was missing. */
const periodParams = (period: PaymentPeriod) => {
  if (period.kind === 'none') throw new Error(period.message);
  return period.kind === 'all' ? { all: true } : { start: period.start, end: period.end };
};
const typed = <T extends string>(value: T | undefined) => value || undefined;

export interface Paging { page: number; limit: number; total: number; totalPages: number }

/** The corrected payment (§73). note says what was wrong with the original. */
export interface CorrectPaymentInput {
  amount: number;
  date: string; // YYYY-MM-DD, the school's calendar day
  paymentMethod: string;
  referenceNumber: string | null;
  note: string;
}

export interface CreateAdjustmentInput {
  adjustmentType: 'refund' | 'void';
  // Required for 'refund'; ignored for 'void' (the server always uses the
  // full remaining amount for a void, regardless of what's sent here).
  amount?: number;
  reasonCode: AdjustmentReasonCode;
  note?: string;
  // Required for 'refund' (how the money went back - one of the payment
  // methods); never sent for 'void'.
  refundMethod?: string;
}

export const paymentsApi = {
  getAll: async (page = 1, limit = 50) => {
    const response = await apiClient.get<PaginatedResponse<Payment>>(
      `/payments?page=${page}&limit=${limit}`
    );
    return response.data;
  },

  getById: async (id: string) => {
    const response = await apiClient.get<ApiResponse<Payment>>(`/payments/${id}`);
    return response.data;
  },

  create: async (data: CreatePaymentInput) => {
    const response = await apiClient.post<ApiResponse<Payment>>('/payments', data);
    return response.data;
  },

  // A confirmed payment's amount, date, paymentMethod, status, and
  // bsvTransactionId are immutable server-side (payments-adjustments) -
  // PUT /payments/:id now 409s on any of those once confirmed, pointing
  // callers at Void/Refund (or "record a new payment" for a wrong
  // amount). No component ever called this method, so it's removed
  // entirely rather than left as a trap for a future caller to hit that
  // 409. notes/referenceNumber edits on a confirmed payment, and any edit
  // to a pending/failed payment, still work server-side - there's just no
  // UI surface for them yet.

  // Deleting a payment is permanently removed (payments-adjustments) -
  // the backend always 409s, pointing at Void. No delete method is
  // exposed here at all; createAdjustment with adjustmentType: 'void' is
  // the real "undo" now, and it keeps a full permanent record.

  getByStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<Payment[]>>(`/payments/student/${studentId}`);
    return response.data;
  },

  // payment-form-v2: powers the Take a payment form's quick-amount chips
  // (next lesson / booked lessons / completed-unpaid / remaining course),
  // all server-derived from the same net-paid/lesson-cost definitions
  // every other balance figure in this app already uses.
  getQuickAmounts: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<PaymentQuickAmounts>>(
      `/payments/student/${studentId}/quick-amounts`
    );
    return response.data;
  },

  // payment-form-v2: gentle, non-blocking "already recorded today" check -
  // server-side so the 24h window compares against Postgres's own clock,
  // never a JS-side Date parse (see paymentService.checkDuplicatePayment's
  // own doc comment for why that matters).
  checkDuplicate: async (studentId: string, amount: number, paymentMethod: string) => {
    const response = await apiClient.get<ApiResponse<DuplicatePaymentCheck>>(
      `/payments/student/${studentId}/duplicate-check`,
      { params: { amount, paymentMethod } }
    );
    return response.data;
  },

  // Creates a refund or void adjustment (payments-adjustments) - replaces
  // the old in-place refund flip entirely. owner/admin only, enforced
  // server-side.
  // Correct a payment (§73, owner/admin): voids it and records a new
  // payment with the corrected details, linked back. Never an edit.
  correct: async (id: string, data: CorrectPaymentInput) => {
    const response = await apiClient.post<ApiResponse<unknown>>(`/payments/${id}/correct`, data);
    return response.data;
  },

  createAdjustment: async (id: string, data: CreateAdjustmentInput) => {
    const response = await apiClient.post<ApiResponse<PaymentAdjustment>>(
      `/payments/${id}/adjustments`,
      data
    );
    return response.data;
  },

  // Payments phase 1 - additive reporting endpoints, read-only.
  getPeriodSummary: async (start: string, end: string) => {
    const response = await apiClient.get<ApiResponse<PaymentPeriodSummary>>(
      '/payments/period-summary',
      { params: { start, end } }
    );
    return response.data;
  },

  // The same figures with no date limits. A separate method, so all=true is
  // only ever sent on purpose and never because a date was missing.
  getAllTimeSummary: async () => {
    const response = await apiClient.get<ApiResponse<PaymentPeriodSummary>>(
      '/payments/period-summary',
      { params: { all: true } }
    );
    return response.data;
  },

  getWhoOwesYou: async () => {
    const response = await apiClient.get<ApiResponse<WhoOwesYouRow[]>>('/payments/who-owes-you');
    return {
      ...response.data,
      data: (response.data.data ?? []).map((r) => ({
        ...r,
        amountOwed: Number(r.amountOwed),
        studentAmountOwed: r.studentAmountOwed == null ? undefined : Number(r.studentAmountOwed),
      })),
    };
  },

  // Credits to refund (§67): students holding credit, any status. With a
  // studentId, just that student (the Refund credit dialog).
  getCreditsToRefund: async (studentId?: string) => {
    const response = await apiClient.get<ApiResponse<CreditToRefundRow[]>>('/payments/credits-to-refund', {
      params: studentId ? { studentId } : undefined,
    });
    const n = (v: unknown) => Number(v ?? 0);
    return {
      ...response.data,
      data: (response.data.data ?? []).map((r) => ({
        ...r,
        credit: n(r.credit),
        enrollments: r.enrollments.map((e) => ({
          ...e,
          credit: n(e.credit),
          payments: e.payments.map((p) => ({
            ...p,
            amount: n(p.amount),
            alreadyRefunded: n(p.alreadyRefunded),
            remaining: n(p.remaining),
          })),
        })),
      })),
    };
  },

  // The Payments page (docs/ARCHITECTURE.md §136).
  getLines: async (asked: { period: PaymentPeriod; search?: string; method?: string; page: number }) => {
    const response = await apiClient.get<{ data: PaymentLine[]; pagination: Paging }>('/payments/lines', {
      params: { ...periodParams(asked.period), search: typed(asked.search), method: typed(asked.method), page: asked.page },
    });
    return {
      ...response.data,
      data: response.data.data.map((l) => ({ ...l, amount: Number(l.amount), shownAmount: Number(l.shownAmount), dayTotal: Number(l.dayTotal) })),
    };
  },

  getDetails: async (id: string): Promise<PaymentDetails> => {
    const { data } = (await apiClient.get<ApiResponse<PaymentDetails>>(`/payments/${id}/details`)).data;
    if (!data) throw new Error('No payment in the answer');
    const linked = (p: PaymentDetails['corrects']) => p && { ...p, amount: Number(p.amount) };
    return {
      ...data,
      amount: Number(data.amount),
      netPaid: Number(data.netPaid),
      corrects: linked(data.corrects),
      correctedBy: linked(data.correctedBy),
      adjustments: data.adjustments.map((a) => ({ ...a, amount: Number(a.amount) })),
    };
  },

  getStudents: async (asked: { show?: StudentsShown; search?: string; status?: MoneyStatus; sort?: StudentsSorted; page?: number; limit?: number }) => {
    const response = await apiClient.get<{ data: StudentMoneyRow[]; counts: Record<StudentsShown, number>; pagination: Paging }>('/payments/students', {
      params: { ...asked, search: typed(asked.search) },
    });
    return {
      ...response.data,
      data: response.data.data.map((r) => ({
        ...r,
        totalDue: Number(r.totalDue),
        paid: Number(r.paid),
        owes: Number(r.owes),
        ahead: Number(r.ahead),
        writtenOff: Number(r.writtenOff),
        lastPayment: r.lastPayment && { ...r.lastPayment, amount: Number(r.lastPayment.amount) },
      })),
    };
  },

  getNotStarted: async () => {
    const response = await apiClient.get<ApiResponse<NotStartedRow[]>>('/payments/not-started');
    return (response.data.data ?? []).map((r) => ({ ...r, amountOwed: Number(r.amountOwed), paid: Number(r.paid) }));
  },

  getUnpaidFees: async () => {
    const response = await apiClient.get<ApiResponse<UnpaidFeeRow[]>>('/payments/unpaid-fees');
    return (response.data.data ?? []).map((r) => ({ ...r, amount: Number(r.amount) }));
  },

  getByInstructor: async (period: PaymentPeriod) => {
    const response = await apiClient.get<ApiResponse<InstructorLessonValue[]>>('/payments/by-instructor', { params: periodParams(period) });
    return (response.data.data ?? []).map((r) => ({ ...r, lessons: Number(r.lessons), hours: Number(r.hours), lessonValue: Number(r.lessonValue) }));
  },

  getReceipt: async (id: string) => {
    const response = await apiClient.get<ApiResponse<PaymentReceiptData>>(`/payments/${id}/receipt`);
    return response.data;
  },

  // Returns the raw CSV text (Content-Type: text/csv) - the caller builds
  // a downloadable blob from it. Never routed through the normal JSON
  // envelope ({ success, data, message }) - a CSV export is a file, not an
  // API resource.
  exportCsv: async (start: string, end: string) => {
    const response = await apiClient.get<string>('/payments/export', {
      params: { start, end },
      responseType: 'text',
    });
    return response.data;
  },

  // Every payment and refund/void, with no date limits.
  exportAllTimeCsv: async () => {
    const response = await apiClient.get<string>('/payments/export', {
      params: { all: true },
      responseType: 'text',
    });
    return response.data;
  },
};
