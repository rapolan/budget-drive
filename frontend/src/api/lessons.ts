import { apiClient } from './client';
import type { CancelReason } from '@/utils/cancelReasons';
import type {
  Lesson,
  CreateLessonInput,
  ApiResponse,
  CanEarnBadges,
  BookedLesson,
  BookedSeveral,
  CreateSeveralLessonsInput,
  PaginatedResponse,
} from '@/types';

export interface LessonSearchParams {
  /** Words; each must be in the student's or the instructor's name. */
  q?: string;
  /** YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  status?: Lesson['status'];
  instructorId?: string;
  page: number;
  limit: number;
}
/** `counts` are for the whole search, not only this page. */
export type LessonSearchResult = PaginatedResponse<Lesson> & { counts: { comingUp: number; past: number } };

export type NoteRemovalReason = 'private_information' | 'wrong_student' | 'other';

/** One version of a lesson's after-lesson note. Days are the school's own, YYYY-MM-DD. */
export interface NoteVersion {
  id: string;
  version: number;
  kind: 'text' | 'cleared' | 'removed';
  note: string | null;
  writtenOn: string | null;
  writtenByName: string | null;
  removedOn: string | null;
  removedByName: string | null;
  removedReason: NoteRemovalReason | null;
  isNewest: boolean;
}

export const lessonsApi = {
  // Every lesson of the school that fits: today and later first, then past
  // ones, newest first (docs/ARCHITECTURE.md §105).
  search: async (params: LessonSearchParams) => {
    const sent = new URLSearchParams();
    Object.entries(params).forEach(([name, value]) => value && sent.set(name, String(value)));
    const response = await apiClient.get<LessonSearchResult>(`/lessons/search?${sent}`);
    return response.data;
  },

  getAll: async (page = 1, limit = 50) => {
    const response = await apiClient.get<PaginatedResponse<Lesson>>(
      `/lessons?page=${page}&limit=${limit}`
    );
    return response.data;
  },

  getById: async (id: string) => {
    const response = await apiClient.get<ApiResponse<Lesson>>(`/lessons/${id}`);
    return response.data;
  },

  create: async (data: CreateLessonInput) => {
    // It gives up after a while: the booking form then looks whether it was saved (§127).
    const response = await apiClient.post<ApiResponse<BookedLesson>>('/lessons', data, { timeout: 45_000 });
    return response.data;
  },

  // Two or more at once, with one payment (§128). It gives up like `create`.
  createSeveral: async (data: CreateSeveralLessonsInput) => {
    const response = await apiClient.post<ApiResponse<BookedSeveral>>('/lessons/several', data, { timeout: 45_000 });
    return response.data;
  },

  update: async (id: string, data: Partial<CreateLessonInput>) => {
    const response = await apiClient.put<ApiResponse<Lesson>>(`/lessons/${id}`, data);
    return response.data;
  },

  // Cancels a lesson, recording who reviewed it and when. Replaces the old
  // DELETE /lessons/:id (which had no audit trail and no fee-window check).
  // `allowCorrection` bypasses the backend's terminal-status guard - the
  // one deliberate "I'm choosing a different status than the one already
  // recorded" path (the "Correct" affordance on an already-closed lesson),
  // as opposed to a normal cancel, which must still 409 on a double-click.
  // `cancelReason` (§71): sent only by the instructor's cancel dialog, where
  // it is required; the office's cancel sends just { allowCorrection }.
  // `waiveFee` is only sent where the person was asked (§107).
  cancel: async (id: string, allowCorrection = false, cancelReason?: CancelReason, waiveFee?: boolean) => {
    const body = { allowCorrection, ...(cancelReason && { cancelReason }), ...(waiveFee !== undefined && { waiveFee }) };
    const response = await apiClient.post<ApiResponse<Lesson>>(`/lessons/${id}/cancel`, body);
    return response.data;
  },

  getByStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<Lesson[]>>(`/lessons/student/${studentId}`);
    return response.data;
  },

  // A student's single most recent lesson, or null if they have none -
  // powers "Book again" prefill on the student record.
  getMostRecentByStudent: async (studentId: string) => {
    const response = await apiClient.get<ApiResponse<Lesson | null>>(
      `/lessons/student/${studentId}/most-recent`
    );
    return response.data;
  },

  // The student's most recent COMPLETED lesson's date/notes, excluding the
  // lesson currently being viewed - powers LessonDetailsPanel's "Last
  // lesson" note. A deliberately separate, narrower lookup from
  // getMostRecentByStudent above (no status filter there, no exclusion).
  // date is the school's own YYYY-MM-DD. The office gets the booking note
  // (notes) and the instructor's after-lesson note; an instructor gets only
  // the after-lesson note, and only for an assigned student (§72).
  getLastCompletedNoteByStudent: async (studentId: string, excludeLessonId: string) => {
    const response = await apiClient.get<ApiResponse<{ date: string; notes?: string | null; instructorNote: string | null } | null>>(
      `/lessons/student/${studentId}/last-completed-note`,
      { params: { excludeLessonId } }
    );
    return response.data;
  },

  getByInstructor: async (instructorId: string) => {
    const response = await apiClient.get<ApiResponse<Lesson[]>>(`/lessons/instructor/${instructorId}`);
    return response.data;
  },

  getByStatus: async (status: 'scheduled' | 'completed' | 'cancelled' | 'no_show') => {
    const response = await apiClient.get<ApiResponse<Lesson[]>>(`/lessons/status/${status}`);
    return response.data;
  },

  getByDateRange: async (startDate: string, endDate: string) => {
    const response = await apiClient.get<ApiResponse<Lesson[]>>(
      `/lessons/date-range?startDate=${startDate}&endDate=${endDate}`
    );
    return response.data;
  },

  // `allowCorrection`: see cancel()'s note above - same bypass, same
  // "Correct" affordance, same guard on the normal (non-correction) path.
  // instructorNote: the instructor's optional after-lesson note (§72), sent
  // only from the instructor's complete dialog - null when left blank.
  // The office never sends one.
  complete: async (id: string, allowCorrection = false, instructorNote?: string | null, waiveFee?: boolean) => {
    const body = {
      allowCorrection,
      ...(instructorNote !== undefined && { instructorNote }),
      ...(waiveFee !== undefined && { waiveFee }),
    };
    const response = await apiClient.post<CanEarnBadges<Lesson>>(`/lessons/${id}/complete`, body);
    return response.data;
  },

  // The instructor edits their after-lesson note on their own completed
  // lesson, for 7 days from completion (null clears it).
  updateInstructorNote: async (id: string, instructorNote: string | null) => {
    const response = await apiClient.patch<ApiResponse<{ id: string; instructorNote: string | null; instructorNoteUpdatedAt: string | null }>>(
      `/lessons/${id}/instructor-note`,
      { instructorNote }
    );
    return response.data;
  },

  // Every version of the after-lesson note, newest first (§72). Not for a viewer;
  // an instructor gets the ones they wrote.
  getNoteVersions: async (id: string) => {
    const response = await apiClient.get<ApiResponse<NoteVersion[]>>(`/lessons/${id}/instructor-note/versions`);
    return response.data;
  },

  // Removes the text of one version for good. The owner's alone.
  removeNoteText: async (id: string, versionId: string, reason: NoteRemovalReason) => {
    const response = await apiClient.post<ApiResponse<null>>(`/lessons/${id}/instructor-note/versions/${versionId}/remove-text`, { reason });
    return response.data;
  },

  noShow: async (id: string, allowCorrection = false) => {
    const response = await apiClient.post<ApiResponse<Lesson>>(`/lessons/${id}/no-show`, { allowCorrection });
    return response.data;
  },
};
