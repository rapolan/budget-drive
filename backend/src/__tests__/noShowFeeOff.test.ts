import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult, mockBookingGetClient } from './mocks/database';

/**
 * A school can turn the no-show fee off (fix/phase1-polish,
 * docs/ARCHITECTURE.md section 91). The "Cancellation / No-Show Fee" amount
 * is one setting shared by no-shows and late cancellations; $0 now means "no
 * fee": Settings saves it, and a no-show, a late cancellation or a drop
 * (close out) then creates no fee record. A fee above $0 behaves exactly as
 * before. Fees already recorded are never changed by the setting.
 */

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockBookingGetClient }));
vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'));
vi.mock('../services/treasuryService', () => ({ default: { createTransaction: vi.fn() } }));
vi.mock('../services/Ledger', () => ({ ledger: { anchorAction: vi.fn(), recordPayment: vi.fn() } }));
vi.mock('../services/lessonInviteService', () => ({
  default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(false) },
  sendLessonInviteForLesson: vi.fn().mockResolvedValue(false),
}));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc';
const STUDENT_ID = 'student-1';
const ENROLLMENT_ID = 'enrollment-1';
const LESSON_ID = 'lesson-1';
const USER_ID = 'user-admin-1';

const feeFlagInsert = () =>
  mockQuery.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO fee_flags'));

beforeEach(() => {
  resetMockQuery();
});

/** Settings > General's whole form, as GeneralSettings sends it. */
function generalForm(overrides: Record<string, unknown> = {}) {
  return {
    businessName: 'Budget Driving School', businessTagline: '', licenseNumber: 'E1234', supportPhone: '', supportEmail: '',
    websiteUrl: '', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '',
    defaultHoursRequired: 6, standardLessonLengthMinutes: 120, defaultLessonCost: 150, maxLessonsPerStudentPerDay: 1,
    lessonCompletionMode: 'manual', cancellationFeeAmount: 50, cancellationFeeWindowHours: 24, cancellationFeePayee: 'instructor',
    timezone: 'America/Los_Angeles', enableDriverEducation: false, deDiscountAmount: 5, defaultDeHoursRequired: 30,
    defaultDeClassroomCost: 150, defaultDeOnlineCost: 150, archiveInactivityGraceDays: 90,
    ...overrides,
  };
}

describe('Settings: a $0 Cancellation / No-Show Fee saves (= no fee)', () => {
  it('PUT /tenant/settings with the whole form and cancellationFeeAmount 0 is accepted', async () => {
    const { default: app } = await import('../app');
    const token = jwt.sign({ userId: 'owner-user', tenantId: TENANT_ID, email: 'o@example.com', role: 'owner' }, JWT_SECRET, { expiresIn: '1h' });
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }])) // requireRole
      .mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, cancellation_fee_amount: '0.00' }])); // UPDATE tenant_settings RETURNING
    const res = await request(app).put('/api/v1/tenant/settings').set('Authorization', `Bearer ${token}`).send(generalForm({ cancellationFeeAmount: 0 }));
    expect(res.status).toBe(200);
    const update = mockQuery.mock.calls.find(([sql]) => typeof sql === 'string' && /UPDATE tenant_settings/.test(sql));
    expect(update?.[1]).toContain(0);
  });

  it('a negative fee is still refused', async () => {
    const { default: app } = await import('../app');
    const token = jwt.sign({ userId: 'owner-user', tenantId: TENANT_ID, email: 'o@example.com', role: 'owner' }, JWT_SECRET, { expiresIn: '1h' });
    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }]));
    const res = await request(app).put('/api/v1/tenant/settings').set('Authorization', `Bearer ${token}`).send(generalForm({ cancellationFeeAmount: -5 }));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Cancellation / No-Show Fee can't be less than 0.");
  });
});

// In the order the service asks: the lesson, its new status, then the fee, all
// in one transaction, and the notifications after it (§107).
const feeStep = (feeAmount: string | null) => [
  [{ tenant_id: TENANT_ID, timezone: 'UTC', cancellation_fee_window_hours: 24, cancellation_fee_amount: feeAmount }], // getTenantSettings
  ...(Number(feeAmount) > 0 ? [[{ id: 'flag-1', amount: feeAmount, status: 'outstanding' }]] : []), // fee_flags INSERT
];
const answer = (answers: object[][]) => answers.forEach((rows) => mockQuery.mockResolvedValueOnce(queryResult(rows)));

function noShowSequence(feeAmount: string | null) {
  const lesson = { id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, enrollment_id: ENROLLMENT_ID };
  answer([[{ ...lesson, status: 'scheduled', existing_date_text: '2026-01-05' }], [{ ...lesson, status: 'no_show' }], ...feeStep(feeAmount), [{ full_name: 'Jane Doe' }], [{ id: 'notif-1' }]]);
}

describe('no-show', () => {
  it('fee off ($0): marking a no-show creates no fee record', async () => {
    const { noShowLesson } = await import('../services/lessonService');
    noShowSequence('0.00');
    await noShowLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(feeFlagInsert()).toBeUndefined();
  });

  it('no settings row (amount unknown) creates no $0 fee record either', async () => {
    const { noShowLesson } = await import('../services/lessonService');
    noShowSequence(null);
    await noShowLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(feeFlagInsert()).toBeUndefined();
  });

  it('fee on ($50): unchanged - one outstanding $50 no-show fee', async () => {
    const { noShowLesson } = await import('../services/lessonService');
    noShowSequence('50.00');
    await noShowLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(feeFlagInsert()?.[1]).toEqual([TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'No-show']);
  });

  it('the lesson is still marked no-show with the fee off', async () => {
    const { noShowLesson } = await import('../services/lessonService');
    noShowSequence('0.00');
    const lesson = await noShowLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(lesson.status).toBe('no_show');
  });
});

function cancelSequence(feeAmount: string) {
  const start = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString(); // inside a 24 h window
  const lesson = {
    id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, enrollment_id: ENROLLMENT_ID,
    existing_date_text: start.slice(0, 10), start_time: start.slice(11, 19),
  };
  answer([[{ ...lesson, status: 'scheduled' }], [{ ...lesson, status: 'cancelled' }], ...feeStep(feeAmount), [{ email: 'student@example.com' }], [{ email: 'instructor@example.com' }], [], [], []]);
}

describe('late cancellation (same amount)', () => {
  it('fee off ($0): a cancellation inside the window creates no fee record', async () => {
    const { cancelLesson } = await import('../services/lessonService');
    cancelSequence('0.00');
    await cancelLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(feeFlagInsert()).toBeUndefined();
  });

  it('fee on ($50): unchanged - a $50 late-cancellation fee', async () => {
    const { cancelLesson } = await import('../services/lessonService');
    cancelSequence('50.00');
    await cancelLesson(LESSON_ID, TENANT_ID, USER_ID);
    expect(feeFlagInsert()?.[1]).toEqual([TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'Late cancellation']);
  });
});

describe('drop student (close out): a $0 fee offers no late fee', () => {
  it('lateCancellationFeeApplies: inside the window and a fee above $0 only', async () => {
    const { lateCancellationFeeApplies } = await import('../services/closeOutService');
    expect(lateCancellationFeeApplies(5, 24, 50)).toBe(true);
    expect(lateCancellationFeeApplies(30, 24, 50)).toBe(false);
    expect(lateCancellationFeeApplies(5, 24, 0)).toBe(false);
    expect(lateCancellationFeeApplies(5, 0, 50)).toBe(false);
  });
});

describe('fees already recorded are never changed by the setting', () => {
  it('saving the settings never touches fee_flags', () => {
    const tenantService = readFileSync(resolve(__dirname, '../services/tenantService.ts'), 'utf8');
    expect(tenantService).not.toMatch(/fee_flags/);
  });
});
