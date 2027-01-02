import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockQuery, mockQueryWithCars, resetMockQuery, queryResult, mockBookingGetClient } from './mocks/database';
import { AppError } from '../middleware/errorHandler';

vi.mock('../config/database', () => ({ query: mockQueryWithCars, getClient: mockBookingGetClient }));
vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'));

const mockValidateLessonBooking = vi.fn();
vi.mock('../services/schedulingService', () => ({
  validateLessonBooking: (...args: any[]) => mockValidateLessonBooking(...args),
}));

vi.mock('../services/treasuryService', () => ({
  default: { createTransaction: vi.fn() },
}));

vi.mock('../services/Ledger', () => ({
  ledger: { anchorAction: vi.fn() },
}));

vi.mock('../services/lessonInviteService', () => ({
  default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(false) },
  sendLessonInviteForLesson: vi.fn().mockResolvedValue(false),
}));

const TENANT_ID = 'tenant-abc';
const LESSON_ID = 'lesson-1';
const STUDENT_ID = 'student-1';
const INSTRUCTOR_ID = 'instructor-1';
const VEHICLE_ID = 'vehicle-1';

const existingLessonRow = {
  id: LESSON_ID,
  tenant_id: TENANT_ID,
  student_id: STUDENT_ID,
  instructor_id: INSTRUCTOR_ID,
  vehicle_id: VEHICLE_ID,
  date: new Date('2026-08-03T00:00:00.000Z'),
  existing_date_text: '2026-08-03',
  start_time: '10:00:00',
  end_time: '12:00:00',
  duration: 120,
  lesson_number: null,
  status: 'scheduled',
  lesson_type: 'behind_wheel',
  pickup_address: null,
  notes: null,
  cost: 50,
  student_performance: null,
  instructor_rating: null,
  completion_verified: false,
};

describe('lessonService.updateLesson - scheduling conflict validation', () => {
  beforeEach(() => {
    resetMockQuery();
    mockValidateLessonBooking.mockReset();
  });

  it('editing a lesson into an overlap is rejected with the structured conflict', async () => {
    const { updateLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([existingLessonRow])) // fetch existing lesson
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor existence check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings

    const conflicts = [
      { type: 'instructor_busy', message: 'Instructor already has a lesson during this time' },
    ];
    mockValidateLessonBooking.mockResolvedValueOnce({ valid: false, conflicts });

    let caught: unknown;
    try {
      await updateLesson(LESSON_ID, TENANT_ID, { instructorId: 'instructor-2' } as any);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(409);
    expect((caught as AppError).conflicts).toEqual(conflicts);
    expect(mockValidateLessonBooking).toHaveBeenCalledTimes(1);
  });

  it('editing only non-schedule fields (notes, price) skips the conflict check entirely', async () => {
    const { updateLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([existingLessonRow])) // fetch existing lesson
      .mockResolvedValueOnce(queryResult([{ ...existingLessonRow, notes: 'Updated notes', cost: 60 }])); // UPDATE ... RETURNING *

    const result = await updateLesson(LESSON_ID, TENANT_ID, {
      notes: 'Updated notes',
      cost: 60,
    } as any);

    expect(mockValidateLessonBooking).not.toHaveBeenCalled();
    expect(result.notes).toBe('Updated notes');
  });

  it('rescheduling within the same day at capacity still succeeds - excludeLessonId is honored', async () => {
    const { updateLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([existingLessonRow])) // fetch existing lesson
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(queryResult([{ ...existingLessonRow, start_time: '13:00:00', end_time: '15:00:00' }])); // UPDATE ... RETURNING *

    mockValidateLessonBooking.mockResolvedValueOnce({ valid: true, conflicts: [] });

    await updateLesson(LESSON_ID, TENANT_ID, {
      startTime: '13:00:00',
      endTime: '15:00:00',
    } as any);

    expect(mockValidateLessonBooking).toHaveBeenCalledTimes(1);
    const callArgs = mockValidateLessonBooking.mock.calls[0];
    // validateLessonBooking(tenantId, instructorId, studentId, vehicleId, startTime, endTime, excludeLessonId)
    expect(callArgs[0]).toBe(TENANT_ID);
    expect(callArgs[1]).toBe(INSTRUCTOR_ID); // merged from existing row, unchanged
    expect(callArgs[2]).toBe(STUDENT_ID); // merged from existing row, unchanged
    expect(callArgs[6]).toBe(LESSON_ID); // excludeLessonId - the lesson's own id
  });

  // Regression coverage: reassigning a lesson's student must repoint
  // enrollment_id to the NEW student's active driver_training enrollment.
  // lessons has NO student_id column (001_baseline.sql) - a lesson's
  // student resolves only through enrollment_id -> enrollments.student_id,
  // so the UPDATE must never attempt to write student_id onto lessons
  // (doing so throws "column student_id of relation lessons does not
  // exist" - reproduced live in production, see lesson-edit-fix). This
  // test previously asserted the UPDATE wrote a student_id column, which
  // was itself wrong and would have masked the production bug if this
  // mocked test were ever treated as proof the write was safe.
  it('reassigning a lesson to a new student updates enrollment_id only, never a student_id column', async () => {
    const { updateLesson } = await import('../services/lessonService');
    const NEW_STUDENT_ID = 'student-2';
    const NEW_ENROLLMENT_ID = 'enrollment-2';

    mockQuery
      .mockResolvedValueOnce(queryResult([existingLessonRow])) // fetch existing lesson
      .mockResolvedValueOnce(queryResult([{ id: NEW_STUDENT_ID }])) // student existence check
      .mockResolvedValueOnce(
        queryResult([{ id: NEW_ENROLLMENT_ID, student_id: NEW_STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])
      ) // getActiveDriverTrainingEnrollment
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // resolveTimezone
      .mockResolvedValueOnce(
        queryResult([{ ...existingLessonRow, enrollment_id: NEW_ENROLLMENT_ID }])
      ); // UPDATE ... RETURNING *

    mockValidateLessonBooking.mockResolvedValueOnce({ valid: true, conflicts: [] });

    await updateLesson(LESSON_ID, TENANT_ID, { studentId: NEW_STUDENT_ID } as any);

    const updateCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.startsWith('UPDATE lessons')
    );
    expect(updateCall).toBeDefined();
    const [sql, params] = updateCall!;
    expect(sql).not.toMatch(/\bstudent_id\s*=/);
    expect(sql).toMatch(/enrollment_id\s*=/);
    expect(params).toContain(NEW_ENROLLMENT_ID);
    expect(params).not.toContain(NEW_STUDENT_ID);
  });

  it('reassigning a lesson to a student with no active driver_training enrollment is rejected with 400, before any UPDATE runs', async () => {
    const { updateLesson } = await import('../services/lessonService');
    const NEW_STUDENT_ID = 'student-2';

    mockQuery
      .mockResolvedValueOnce(queryResult([existingLessonRow])) // fetch existing lesson
      .mockResolvedValueOnce(queryResult([{ id: NEW_STUDENT_ID }])) // student existence check
      .mockResolvedValueOnce(queryResult([])); // getActiveDriverTrainingEnrollment - none found

    let caught: unknown;
    try {
      await updateLesson(LESSON_ID, TENANT_ID, { studentId: NEW_STUDENT_ID } as any);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).statusCode).toBe(400);
    expect(mockValidateLessonBooking).not.toHaveBeenCalled();
    const updateCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.startsWith('UPDATE lessons')
    );
    expect(updateCall).toBeUndefined();
  });
});
