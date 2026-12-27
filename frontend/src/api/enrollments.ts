import { apiClient } from './client';
import type { Enrollment, ApiResponse, ProgramType, Student, PaymentArrangement, PaymentStatus, ProofKind } from '@/types';

export interface CreateEnrollmentInput {
  programType: ProgramType;
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string;
  totalCost?: number;
  manualCompletedHours?: number;
  // driver_education only, required at creation - classroom vs online.
  deDeliveryMode?: 'classroom' | 'online';
}

export interface UpdateEnrollmentInput {
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string | null;
  totalCost?: number | null;
  trackOverride?: 'hours' | 'lessons' | null;
  externalDeCompleted?: boolean;
  externalDeCompletedDate?: string | null;
  externalDeProvider?: string | null;
  manualCompletedHours?: number | null;
}

export interface EnrollInBtwInput {
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string;
  permit?: {
    number?: string;
    issueDate?: string;
    expiration?: string;
  };
  // Presence = "record DE completed elsewhere" was checked.
  externalDeCompleted?: {
    date?: string;
    provider?: string;
  };
}

/** Driving hours a student did at another school, as the form sends them (§123). */
export interface OtherSchoolHoursInput {
  schoolName: string;
  hours: number;
  proofDate: string;
  proofKind: ProofKind;
  /** "I have seen the proof and a copy is in our files": refused without it. */
  proofSeen: boolean;
}

export const enrollmentsApi = {
  getForStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<Enrollment[]>>(`/students/${studentId}/enrollments`);
    return response.data;
  },

  create: async (studentId: string, data: CreateEnrollmentInput) => {
    const response = await apiClient.post<ApiResponse<Enrollment>>(`/students/${studentId}/enrollments`, data);
    return response.data;
  },

  // Directional DE -> BTW: creates the driver_training enrollment and,
  // atomically, optionally updates the permit and/or records DE completed
  // elsewhere (the escape hatch). Never available in reverse.
  enrollInBtw: async (studentId: string, data: EnrollInBtwInput) => {
    const response = await apiClient.post<ApiResponse<{ student: Student; enrollment: Enrollment }>>(
      `/students/${studentId}/enroll-in-btw`,
      data
    );
    return response.data;
  },

  getById: async (id: string) => {
    const response = await apiClient.get<ApiResponse<Enrollment>>(`/enrollments/${id}`);
    return response.data;
  },

  update: async (id: string, data: UpdateEnrollmentInput) => {
    const response = await apiClient.patch<ApiResponse<Enrollment>>(`/enrollments/${id}`, data);
    return response.data;
  },

  complete: async (id: string, completionReason?: string) => {
    const response = await apiClient.post<ApiResponse<Enrollment>>(`/enrollments/${id}/complete`, { completionReason });
    return response.data;
  },

  // Guarded write: requires a reason, owner/admin only (enforced server-side).
  reopen: async (id: string, reason: string) => {
    const response = await apiClient.post<ApiResponse<Enrollment & { certificateExists: boolean }>>(
      `/enrollments/${id}/reopen`,
      { reason }
    );
    return response.data;
  },

  // Guarded write: requires a reason, owner/admin only (enforced server-side).
  // Only callable on an active enrollment - completed and withdrawn are
  // mutually exclusive outcomes.
  withdraw: async (id: string, reason: string) => {
    const response = await apiClient.post<ApiResponse<Enrollment>>(
      `/enrollments/${id}/withdraw`,
      { reason }
    );
    return response.data;
  },

  // No age check - a training-received transcript (13 CCR §340.27) is
  // available for any non-completed driver_training enrollment. Returns
  // the raw text body (not the {success,data} envelope - this endpoint
  // serves a downloadable file) plus the server-suggested filename from
  // the Content-Disposition header.
  getWithdrawalTranscript: async (id: string): Promise<{ content: string; filename: string }> => {
    try {
      const response = await apiClient.get<Blob>(`/enrollments/${id}/withdrawal-transcript`, {
        responseType: 'blob',
      });
      const disposition = response.headers['content-disposition'] as string | undefined;
      const match = disposition?.match(/filename="([^"]+)"/);
      const filename = match?.[1] ?? 'transcript.txt';
      const content = await response.data.text();
      return { content, filename };
    } catch (err) {
      // responseType: 'blob' means a non-2xx JSON error body (e.g.
      // { success: false, error: '...', code: 'DOB_REQUIRED' }) arrives as
      // a Blob too, not parsed JSON - apiErrorMessage/apiErrorCode read
      // err.response.data.error/.code directly and would silently find
      // nothing. Detect that shape and parse the blob back into the same
      // JSON object a normal (non-blob) request would have gotten, so
      // every caller's existing error handling keeps working unchanged.
      const response = (err as { response?: { data?: unknown } })?.response;
      if (response?.data instanceof Blob) {
        try {
          const text = await response.data.text();
          response.data = JSON.parse(text);
        } catch {
          // Not JSON (e.g. a real network/proxy error page) - leave as is.
        }
      }
      throw err;
    }
  },

  // Hours from another school (§123): added, or marked removed, never changed.
  addOtherSchoolHours: async (id: string, data: OtherSchoolHoursInput) => {
    await apiClient.post(`/enrollments/${id}/other-school-hours`, data);
  },

  removeOtherSchoolHours: async (id: string, entryId: string) => {
    await apiClient.post(`/enrollments/${id}/other-school-hours/${entryId}/remove`);
  },

  // Payment arrangement marker (payments-adjustments) - owner/admin only
  // (enforced server-side), informational only. Overwrites any existing
  // marker rather than keeping a history of prior settings.
  setPaymentArrangement: async (id: string, note?: string | null) => {
    const response = await apiClient.post<ApiResponse<PaymentArrangement>>(
      `/enrollments/${id}/payment-arrangement`,
      { note }
    );
    return response.data;
  },

  clearPaymentArrangement: async (id: string) => {
    const response = await apiClient.delete<ApiResponse<null>>(`/enrollments/${id}/payment-arrangement`);
    return response.data;
  },

  // Pre-submit, purely informational check (payment-reminder-only) -
  // SmartBookingForm calls this before the user submits, to show the
  // "Payment needed" reminder or the payment-arrangement note ahead of
  // time. Never blocks booking. Owner/admin/staff/viewer (every office
  // booking entry point needs it); instructors don't book and get 403
  // (docs/ARCHITECTURE.md §71).
  getPaymentStatus: async (id: string, lessonCost: number) => {
    const response = await apiClient.get<ApiResponse<PaymentStatus>>(
      `/enrollments/${id}/payment-status`,
      { params: { lessonCost } }
    );
    return response.data;
  },
};
