import { apiClient } from './client';
import type {
  Student,
  InstructorStudent,
  Guardian,
  StudentGuardianLink,
  CreateStudentInput,
  CreateStudentWithGuardianInput,
  StudentChanges,
  ApiResponse,
  PaginatedResponse,
  StudentLifecycleStatus,
  StudentBadge,
} from '@/types';

// Refund credit (Balance box, §67): RefundCreditDialog's body. One row per
// payment; every refund needs its method. An empty note is sent as null.
export interface RefundCreditInput {
  reasonCode: string;
  note: string | null;
  refunds: { paymentId: string; amount: number; refundMethod: string }[];
}

// Archive (Phase 4 of docs/compliance-records-build-plan.md) - mirrors
// backend studentService's ArchiveReadyEntry/HeldStudentEntry/
// ArchivedStudentEntry exactly.
export interface ArchiveReadyEntry {
  studentId: string;
  studentName: string;
  // 'withdrawn': a plain Withdraw, cleared after the grace period;
  // 'closed_out': dropped (§67) and settled - eligible at once.
  reason: 'permit_expired' | 'inactivity' | 'de_year_end' | 'withdrawn' | 'closed_out';
  reasonDate: string;
  withdrawnReason?: string | null;
  closeOutReasonCode?: string | null;
  graceDays?: number;
  programTypes: Array<'driver_training' | 'driver_education'>;
}

// GET /students/archive-worklist: the rows, plus how many otherwise-eligible
// students are left off because money is not settled (never listed -
// archiving would hide it): still owing, holding credit to refund, or a
// balance that can't be worked out.
export interface ArchiveWorklistResponse {
  success: boolean;
  data: ArchiveReadyEntry[];
  count?: number;
  waitingOnBalance?: { count: number };
  waitingOnRefund?: { count: number };
  waitingOnUnknownBalance?: { count: number };
}

// Drop student (docs/ARCHITECTURE.md §67; internally close-out: the API
// paths are /close-out) - mirrors backend closeOutService exactly.
export interface CloseOutFutureLesson {
  id: string;
  enrollmentId: string;
  instructorId: string;
  instructorName: string | null;
  date: string; // school-local YYYY-MM-DD
  startTime: string; // school-local HH:MM:SS
  endTime: string;
  withinLateWindow: boolean;
}

export interface CloseOutPreview {
  studentId: string;
  studentName: string;
  available: boolean;
  unavailableReason: string | null;
  enrollmentsToWithdraw: { id: string; programType: string }[];
  pastLessonsKept: number;
  futureLessons: CloseOutFutureLesson[];
  lateWindowHours: number;
  lateFeeAmount: number;
  lateFeePayee: 'instructor' | 'school';
  // The balance as it will stand after the drop (future lessons cancelled,
  // unknown cost counted as $0).
  totalOwed: number;
  totalCredit: number;
  balanceUnknown: boolean;
  owedByEnrollment: { enrollmentId: string; programType: string; outstanding: number }[];
  canNotifyStudent: boolean;
}

export interface CloseOutInput {
  reasonCode: string;
  note: string | null;
  // What the dialog showed - the server re-checks all three under lock.
  // A drop never writes off: there is no balance choice.
  expectedOutstanding: number;
  expectedCredit: number;
  expectedFutureLessonIds: string[];
  lateFeeLessonIds?: string[];
  notifyStudent?: boolean;
}

export interface CloseOutResult {
  closeOutId: string;
  enrollmentsWithdrawn: number;
  lessonsCancelled: number;
  pastLessonsKept: number;
  amountOwed: number;
  amountCredit: number;
  feeFlagsCreated: number;
  studentNotified: boolean;
}

export interface WriteOffEntry {
  id: string;
  enrollmentId: string;
  programType: string;
  entryType: 'write_off' | 'reversal';
  amount: number;
  reasonCode: string;
  note: string | null;
  reversesId: string | null;
  reversedById: string | null;
  closeOutId: string | null;
  createdByName: string | null;
  createdAtDateLocal: string; // school-local YYYY-MM-DD
  // The enrollment's running balance just after this entry (server-side,
  // same calculation as the payment history's Balance column).
  balanceAfter?: number | null;
}

// The Students page (docs/ARCHITECTURE.md §108): GET /students/overview.
// Mirrors backend/src/types StudentStepFields and StudentOverviewCounts.
export type StudentNextStep = 'mark' | 'call' | 'pay' | 'book' | 'add' | 'finish';
/** 'finish': ready to finish a program. Only the office has anybody in it. */
export type StudentGroup = 'finish' | 'next' | 'track' | 'quiet';

/** Why: a code and its numbers. The words are in utils/studentCards.ts. */
export type StudentReason =
  | { code: 'not_marked'; date: string; count: number }
  | { code: 'permit_expired' | 'cancelled' | 'no_show'; date: string }
  | { code: 'no_lessons' | 'lesson_gap' | 'quiet'; date: string; days: number }
  | { code: 'owes'; amount: number; feeAmount?: number }
  | { code: 'fee'; feeAmount: number }
  | { code: 'no_lesson_booked' | 'no_birth_date' | 'no_guardian' | 'no_program' | 'lessons_done' | 'class_done' | 'suspended' | 'inactive' };

/** Its day and times are the school's. */
export interface StudentLesson {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  instructorName: string | null;
}

export interface OverviewStudent extends Student {
  nextStep: StudentNextStep | null;
  attention: boolean;
  reason: StudentReason | null;
  nextLesson: StudentLesson | null;
  /** Over, and nobody marked them (§108): oldest first, also of a student who isn't active. */
  lessonsToMark?: StudentLesson[];
  /** null for a student who isn't active. */
  group: StudentGroup | null;
  scheduledLessons: number;
  /** Of those, the ones that count as driving (§121). */
  scheduledDrivingLessons: number;
  noShowAlert: { notificationId: string; date: string } | null;
  /** The school's day they were contacted, while the 7 days run (§108). */
  contactedOn?: string | null;
  /** The server would delete them (§126). Only the owner and the admins are told. */
  canDelete?: boolean;
  /** Of one student only, and only for the office: what finishing each open program would lead to. */
  finishing?: FinishingProgram[];
}

/** Worked out by the server, for the question before a program is finished (§108). */
export interface FinishingProgram {
  enrollmentId: string;
  lifecycle: StudentLifecycleStatus;
  /** Another program that is still open then. */
  otherOpen: 'driver_training' | 'driver_education' | null;
  certificateNext: boolean;
}

/** After "Mark as contacted" (§108): still to call (an expired permit), or when again and why. null: not known. */
export type Contacted = { onList: boolean; back: { date: string; reason: StudentReason['code'] } | null } | null;

export interface OverviewCounts {
  lifecycle: Record<StudentLifecycleStatus, number>;
  toBook: number;
  toPay: number | null;
  followUp: number;
  /** null: this role finishes no program. */
  toFinish: number | null;
  /** Students with a lesson to mark, whatever became of them. null: this role marks none here. */
  toMark: number | null;
  groups: Record<StudentGroup, number>;
}

export interface OverviewQuery {
  status?: StudentLifecycleStatus;
  step?: 'mark' | 'finish' | 'book' | 'pay' | 'call';
  program?: 'btw' | 'de';
  only?: 'no_show' | 'turning_18' | 'needs_guardian';
  group?: StudentGroup;
  sort?: 'next_step' | 'name' | 'newest' | 'oldest' | 'last_lesson' | 'progress';
}

// Postgres numeric can arrive as a string - coerce at the API boundary.
const toNumber = (value: unknown): number => Number(value ?? 0);

/** Only sent on the track they belong to. */
const TRACK_NUMBERS = ['hoursCompleted', 'hoursRequired', 'hoursElsewhere', 'hoursToDo', 'hoursToBook', 'lessonsToDo', 'lessonsToBook', 'lessonsRequired'] as const;

function withNumbers(row: OverviewStudent): OverviewStudent {
  const { reason, balance, progress } = row;
  return {
    ...row,
    outstandingFeeAmount: toNumber(row.outstandingFeeAmount),
    balance: balance && { ...balance, owed: toNumber(balance.owed), credit: toNumber(balance.credit) },
    progress: progress && {
      ...progress,
      lessonsCompleted: toNumber(progress.lessonsCompleted),
      percentComplete: toNumber(progress.percentComplete),
      ...Object.fromEntries(TRACK_NUMBERS.filter((field) => progress[field] !== undefined).map((field) => [field, toNumber(progress[field])])),
    },
    reason:
      reason?.code === 'owes'
        ? { ...reason, amount: toNumber(reason.amount), ...(reason.feeAmount !== undefined && { feeAmount: toNumber(reason.feeAmount) }) }
        : reason?.code === 'fee'
          ? { ...reason, feeAmount: toNumber(reason.feeAmount) }
          : reason,
  };
}

export interface HeldStudentEntry {
  studentId: string;
  studentName: string;
  archiveHoldReason: string | null;
  archiveHeldAt: string | null;
  archiveHeldByName: string | null;
}

export interface ArchivedStudentEntry {
  studentId: string;
  studentName: string;
  archivedAt: string;
  archiveHash: string | null;
  archiveLedgerTxid: string | null;
  programTypes: Array<'driver_training' | 'driver_education'>;
}

export const studentsApi = {
  // With status, only students in that state, plus statusCounts for
  // the filter chips. Without it, every student not archived.
  getAll: async (page = 1, limit = 50, status?: StudentLifecycleStatus) => {
    const qs = status ? `&status=${status}` : '';
    const response = await apiClient.get<
      PaginatedResponse<Student> & { statusCounts?: Record<StudentLifecycleStatus, number> }
    >(`/students?page=${page}&limit=${limit}${qs}`);
    return response.data;
  },

  // Every student of the school with their next step, a page at a time.
  getOverview: async (query: OverviewQuery, page: number, limit = 50) => {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries({ ...query, page, limit })) if (value !== undefined) params.set(name, String(value));
    const response = await apiClient.get<PaginatedResponse<OverviewStudent> & { counts: OverviewCounts; lessonEndsAt?: string | null }>(`/students/overview?${params}`);
    return { ...response.data, data: response.data.data.map(withNumbers) };
  },

  // One student as the overview has them, for their own page. Whatever state
  // they are in.
  getOverviewOf: async (id: string) => {
    const response = await apiClient.get<ApiResponse<OverviewStudent>>(`/students/${encodeURIComponent(id)}/overview`);
    return withNumbers(response.data.data!);
  },

  // Mile One, Cali Cruiser and the Golden Ticket (§122); none for driver education only.
  getBadges: async (id: string) => {
    const response = await apiClient.get<ApiResponse<StudentBadge[]>>(`/students/${encodeURIComponent(id)}/badges`);
    return response.data.data ?? [];
  },

  // `lessonMinutes`: with what is still to book in lessons of that length (§128).
  getById: async (id: string, lessonMinutes?: number) => {
    const response = await apiClient.get<ApiResponse<Student>>(`/students/${id}`, { params: { lessonMinutes } });
    return response.data;
  },

  create: async (data: CreateStudentInput) => {
    const response = await apiClient.post<ApiResponse<Student>>('/students', data);
    return response.data;
  },

  // Atomically creates a student and creates-or-links one or more guardians
  // in one transaction (backend: POST /students/with-guardian). Use this
  // instead of `create` whenever any guardian is being linked at creation
  // time - never call `create` followed by separate guardian-link requests,
  // even for multiple guardians (that would open N transactions instead
  // of one).
  createWithGuardian: async (data: CreateStudentWithGuardianInput) => {
    const response = await apiClient.post<
      ApiResponse<{ student: Student; guardians: Array<{ guardian: Guardian; link: StudentGuardianLink }> }>
    >('/students/with-guardian', data);
    return response.data;
  },

  update: async (id: string, data: StudentChanges) => {
    const response = await apiClient.put<ApiResponse<Student>>(`/students/${id}`, data);
    return response.data;
  },

  // Saves the contact and closes their no-show alerts, both or neither (§108).
  markContacted: async (id: string) => {
    const response = await apiClient.post<ApiResponse<Contacted>>(`/students/${id}/contacted`, {});
    return response.data.data ?? null;
  },

  delete: async (id: string) => {
    const response = await apiClient.delete<ApiResponse<void>>(`/students/${id}`);
    return response.data;
  },

  // The same endpoint called BY the instructor themself: the server sends
  // the instructor's whitelisted view (§72), not a full Student, of the
  // students they teach (§28); with `includeHistory` their past students,
  // the last 12 months, and nobody who is in the first list.
  getMyStudentsAsInstructor: async (instructorId: string, options?: { includeHistory?: boolean }) => {
    const qs = options?.includeHistory ? '?includeHistory=true' : '';
    const response = await apiClient.get<ApiResponse<InstructorStudent[]>>(`/students/instructor/${instructorId}${qs}`);
    return response.data;
  },

  // Archive (Phase 4) - eligibility worklist, live-computed on every call,
  // never a background sweep. Sealing itself is always an explicit action
  // (archive/archiveEarly below).
  getArchiveWorklist: async () => {
    const response = await apiClient.get<ArchiveWorklistResponse>('/students/archive-worklist');
    return response.data;
  },

  // Drop student (§67) - owner/admin only (server-gated).
  getCloseOutPreview: async (id: string) => {
    const response = await apiClient.get<ApiResponse<CloseOutPreview>>(`/students/${id}/close-out`);
    const data = response.data.data;
    return {
      ...response.data,
      data: data && {
        ...data,
        totalOwed: toNumber(data.totalOwed),
        totalCredit: toNumber(data.totalCredit),
        lateFeeAmount: toNumber(data.lateFeeAmount),
        owedByEnrollment: data.owedByEnrollment.map((o) => ({ ...o, outstanding: toNumber(o.outstanding) })),
      },
    };
  },

  closeOut: async (id: string, input: CloseOutInput) => {
    const response = await apiClient.post<ApiResponse<CloseOutResult>>(`/students/${id}/close-out`, input);
    return response.data;
  },

  // Write off a dropped or completed student's full remaining balance.
  writeOff: async (id: string, input: { reasonCode: string; note?: string | null; expectedOutstanding: number }) => {
    const response = await apiClient.post<ApiResponse<{ amountWrittenOff: number; writeOffIds: string[] }>>(
      `/students/${id}/write-off`,
      input
    );
    return response.data;
  },

  // Refund credit (Balance box): one refund row per payment, all or
  // nothing, owner/admin only (server-gated).
  refundCredit: async (id: string, input: RefundCreditInput) => {
    const response = await apiClient.post<
      ApiResponse<{ adjustments: unknown[]; totalRefunded: number; creditAfter: number }>
    >(`/students/${id}/refund-credit`, input);
    return response.data;
  },

  getWriteOffs: async (id: string) => {
    const response = await apiClient.get<ApiResponse<WriteOffEntry[]>>(`/students/${id}/write-offs`);
    return {
      ...response.data,
      data: (response.data.data ?? []).map((w) => ({
        ...w,
        amount: toNumber(w.amount),
        balanceAfter: w.balanceAfter == null ? null : toNumber(w.balanceAfter),
      })),
    };
  },

  reverseWriteOff: async (writeOffId: string, input: { reasonCode: string; note?: string | null }) => {
    const response = await apiClient.post<ApiResponse<{ reversalId: string; amount: number }>>(
      `/write-offs/${writeOffId}/reverse`,
      input
    );
    return response.data;
  },

  // Students currently held out of the worklist - reviewed here rather
  // than left to silently accumulate (holds have no auto-expiry).
  getHeldStudents: async () => {
    const response = await apiClient.get<ApiResponse<HeldStudentEntry[]>>('/students/archive-held');
    return response.data;
  },

  // The sealed archive, newest-first - year/month grouping happens
  // client-side in Archive.tsx.
  getArchived: async () => {
    const response = await apiClient.get<ApiResponse<ArchivedStudentEntry[]>>('/students/archive');
    return response.data;
  },

  // Seals a student's record - used by the worklist's per-row action, the
  // bulk "Archive all eligible" action, and manual "Archive early" alike.
  archive: async (id: string) => {
    const response = await apiClient.post<ApiResponse<Student>>(`/students/${id}/archive`);
    return response.data;
  },

  archiveHold: async (id: string, reason: string) => {
    const response = await apiClient.post<ApiResponse<void>>(`/students/${id}/archive-hold`, { reason });
    return response.data;
  },

  clearArchiveHold: async (id: string) => {
    const response = await apiClient.post<ApiResponse<void>>(`/students/${id}/archive-hold/clear`);
    return response.data;
  },

  // Confirm-guarded on the frontend - reverses a seal. Leaves
  // archiveHash/archiveLedgerTxid in place as a historical record.
  restore: async (id: string) => {
    const response = await apiClient.post<ApiResponse<Student>>(`/students/${id}/restore`);
    return response.data;
  },
};
