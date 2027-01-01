import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockCars, mockQuery, mockQueryWithCars, resetMockQuery, queryResult, mockBookingGetClient } from './mocks/database';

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
const STUDENT_ID = 'student-1';
const INSTRUCTOR_ID = 'instructor-1';

describe('lessonService.createLesson - vehicle auto-assignment', () => {
  beforeEach(() => {
    resetMockQuery();
    mockValidateLessonBooking.mockReset();
  });

  it('auto-assigns the instructor\'s own vehicle when they have one, and rejects if it\'s double-booked', async () => {
    const { createLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // student check
      .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // active driver_training enrollment lookup
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings
    mockCars.active = [
      { id: 'vehicle-instructor-owned', ownership_type: 'instructor_owned', owner_instructor_id: INSTRUCTOR_ID },
      { id: 'car-A', ownership_type: 'school_owned', owner_instructor_id: null },
    ];

    mockValidateLessonBooking.mockResolvedValueOnce({
      valid: false,
      conflicts: [{ type: 'vehicle_busy', message: 'Vehicle is already assigned to another lesson' }],
    });

    await expect(
      createLesson(TENANT_ID, {
        studentId: STUDENT_ID,
        instructorId: INSTRUCTOR_ID,
        // vehicleId intentionally omitted
        date: '2026-08-03',
        startTime: '10:00:00',
        endTime: '12:00:00',
        duration: 120,
        cost: 0,
      })
    ).rejects.toThrow(/vehicle is already assigned/i);

    expect(mockValidateLessonBooking).toHaveBeenCalledWith(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      'vehicle-instructor-owned',
      expect.any(Date),
      expect.any(Date),
      undefined,
      expect.objectContaining({ release: expect.any(Function) }) // the locked client, not the pool
    );
  });

  it('with two school cars and car A booked at the requested time, auto-assigns car B', async () => {
    const { createLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // student check
      .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // active driver_training enrollment lookup
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings
    mockCars.active = ['car-A', 'car-B'].map((id) => ({ id, ownership_type: 'school_owned', owner_instructor_id: null }));
    mockCars.lessons = ['car-A'].map((vehicle_id) => ({ id: `lesson-${vehicle_id}`, vehicle_id, date: '2026-08-03', start_time: '11:00:00', end_time: '13:00:00' }));

    mockValidateLessonBooking.mockResolvedValueOnce({ valid: true, conflicts: [] });

    mockQuery
      .mockResolvedValueOnce(queryResult([])) // hasCompletedInternalDriverEducation - none,
      // so the `if (hasInternalDe)` branch's own getTenantSettings call
      // never fires - the very next query is the INSERT itself
      // (payment-reminder-only: no transaction/lock, a plain
      // module-level query() call).
      .mockResolvedValueOnce(
        queryResult([{
          id: 'lesson-1',
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          instructor_id: INSTRUCTOR_ID,
          vehicle_id: 'car-B',
          cost: 0,
          status: 'scheduled',
        }])
      ); // insert

    await createLesson(TENANT_ID, {
      studentId: STUDENT_ID,
      instructorId: INSTRUCTOR_ID,
      date: '2026-08-03',
      startTime: '10:00:00',
      endTime: '12:00:00',
      duration: 120,
      cost: 0,
    });

    expect(mockValidateLessonBooking).toHaveBeenCalledWith(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      'car-B',
      expect.any(Date),
      expect.any(Date),
      undefined,
      expect.objectContaining({ release: expect.any(Function) }) // the locked client, not the pool
    );
  });

  it('with both school cars busy at the requested time, the booking fails with vehicle_busy', async () => {
    const { createLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // student check
      .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // active driver_training enrollment lookup
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings
    mockCars.active = ['car-A', 'car-B'].map((id) => ({ id, ownership_type: 'school_owned', owner_instructor_id: null }));
    mockCars.lessons = ['car-A', 'car-B'].map((vehicle_id) => ({ id: `lesson-${vehicle_id}`, vehicle_id, date: '2026-08-03', start_time: '11:00:00', end_time: '13:00:00' }));

    await expect(
      createLesson(TENANT_ID, {
        studentId: STUDENT_ID,
        instructorId: INSTRUCTOR_ID,
        date: '2026-08-03',
        startTime: '10:00:00',
        endTime: '12:00:00',
        duration: 120,
        cost: 0,
      })
    ).rejects.toThrow(/vehicle is already assigned/i);

    // The booking is rejected outright once every school-owned vehicle is
    // confirmed busy - it never reaches validateLessonBooking with a stale
    // or null vehicleId
    expect(mockValidateLessonBooking).not.toHaveBeenCalled();
  });

  it('books without a vehicle when the tenant has no school-owned vehicles at all (unchanged fallback)', async () => {
    const { createLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // student check
      .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // active driver_training enrollment lookup
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // getTenantSettings; no vehicles at all

    mockValidateLessonBooking.mockResolvedValueOnce({ valid: true, conflicts: [] });

    mockQuery
      .mockResolvedValueOnce(queryResult([])) // hasCompletedInternalDriverEducation - none,
      // so the `if (hasInternalDe)` branch's own getTenantSettings call
      // never fires - the very next query is the INSERT itself.
      .mockResolvedValueOnce(
        queryResult([{
          id: 'lesson-1',
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          instructor_id: INSTRUCTOR_ID,
          vehicle_id: null,
          cost: 0,
          status: 'scheduled',
        }])
      ); // insert

    await createLesson(TENANT_ID, {
      studentId: STUDENT_ID,
      instructorId: INSTRUCTOR_ID,
      date: '2026-08-03',
      startTime: '10:00:00',
      endTime: '12:00:00',
      duration: 120,
      cost: 0,
    });

    expect(mockValidateLessonBooking).toHaveBeenCalledWith(
      TENANT_ID,
      INSTRUCTOR_ID,
      STUDENT_ID,
      null,
      expect.any(Date),
      expect.any(Date),
      undefined,
      expect.objectContaining({ release: expect.any(Function) }) // the locked client, not the pool
    );
  });

  it('a vehicle that is explicitly provided is used, whatever the server would pick', async () => {
    mockCars.active = [{ id: 'vehicle-instructor-owned', ownership_type: 'instructor_owned', owner_instructor_id: INSTRUCTOR_ID }];
    const { createLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // student check
      .mockResolvedValueOnce(queryResult([{ id: 'enrollment-1', student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // active driver_training enrollment lookup
      .mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }])) // instructor check
      .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // getTenantSettings
      .mockResolvedValueOnce(queryResult([{ id: 'vehicle-explicit' }])); // explicit vehicle check

    mockValidateLessonBooking.mockResolvedValueOnce({ valid: true, conflicts: [] });

    mockQuery
      .mockResolvedValueOnce(queryResult([])) // hasCompletedInternalDriverEducation - none,
      // so the `if (hasInternalDe)` branch's own getTenantSettings call
      // never fires - the very next query is the INSERT itself.
      .mockResolvedValueOnce(
        queryResult([{
          id: 'lesson-1',
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          instructor_id: INSTRUCTOR_ID,
          vehicle_id: 'vehicle-explicit',
          cost: 0,
          status: 'scheduled',
        }])
      ); // insert

    await createLesson(TENANT_ID, {
      studentId: STUDENT_ID,
      instructorId: INSTRUCTOR_ID,
      vehicleId: 'vehicle-explicit',
      date: '2026-08-03',
      startTime: '10:00:00',
      endTime: '12:00:00',
      duration: 120,
      cost: 0,
    });

    // Not the instructor's own car, although there is one.
    expect(mockValidateLessonBooking.mock.calls[0][3]).toBe('vehicle-explicit');
  });
});
