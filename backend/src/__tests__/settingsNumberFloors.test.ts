import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * fix/112-followups (docs/ARCHITECTURE.md section 87): the school's number
 * settings either accept 0 (it means something) or refuse it with a clear 400
 * that names the box - instead of the Settings screen quietly swapping a typed
 * 0 for 150/24/120, or the API storing a 0 that breaks booking (max lessons 0
 * blocks every booking; a 0 lesson length is a divisor).
 *
 * Bodies are what the screens send: Settings > General saves its whole form
 * (tenantsApi.updateSettings(form)); Settings > Scheduling saves its three
 * boxes; onboarding's StepDefaults sends numbers or undefined.
 *
 * requireRole's membership lookup goes through query() (mockQuery); both
 * services are mocked so this file tests only routing and validation.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const tenantService = { updateTenantSettings: vi.fn() };
vi.mock('../services/tenantService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/tenantService')>();
  return { ...actual, ...tenantService };
});
const availabilityService = { updateSchedulingSettings: vi.fn() };
vi.mock('../services/availabilityService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/availabilityService')>();
  return { ...actual, ...availabilityService };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const ownerToken = () =>
  jwt.sign({ userId: 'owner-user', tenantId: TENANT_ID, email: 'owner@example.com', role: 'owner' }, JWT_SECRET, {
    expiresIn: '1h',
  });

/** Settings > General's whole form, as GeneralSettings sends it. */
function generalForm(overrides: Record<string, unknown> = {}) {
  return {
    businessName: 'Budget Driving School',
    businessTagline: '',
    licenseNumber: 'E1234',
    supportPhone: '',
    supportEmail: '',
    websiteUrl: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    defaultHoursRequired: 6,
    standardLessonLengthMinutes: 120,
    defaultLessonCost: 150,
    maxLessonsPerStudentPerDay: 1,
    lessonCompletionMode: 'manual',
    cancellationFeeAmount: 50,
    cancellationFeeWindowHours: 24,
    cancellationFeePayee: 'instructor',
    timezone: 'America/Los_Angeles',
    enableDriverEducation: false,
    deDiscountAmount: 5,
    defaultDeHoursRequired: 30,
    defaultDeClassroomCost: 150,
    defaultDeOnlineCost: 150,
    archiveInactivityGraceDays: 90,
    ...overrides,
  };
}

async function put(path: string, body: object) {
  const { default: app } = await import('../app');
  mockQuery.mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }]));
  return request(app).put(path).set('Authorization', `Bearer ${ownerToken()}`).send(body);
}

beforeEach(() => {
  resetMockQuery();
  vi.clearAllMocks();
  tenantService.updateTenantSettings.mockResolvedValue({});
  availabilityService.updateSchedulingSettings.mockResolvedValue({});
});

describe('PUT /tenant/settings - 0 where it means something, a clear 400 where it does not', () => {
  it('the unchanged form still saves (200)', async () => {
    const res = await put('/api/v1/tenant/settings', generalForm());
    expect(res.status).toBe(200);
    expect(tenantService.updateTenantSettings).toHaveBeenCalledTimes(1);
  });

  it('Late Cancellation Window 0 hours (= no late-cancellation fee) saves as 0', async () => {
    const res = await put('/api/v1/tenant/settings', generalForm({ cancellationFeeWindowHours: 0 }));
    expect(res.status).toBe(200);
    expect(tenantService.updateTenantSettings).toHaveBeenCalledWith(
      TENANT_ID,
      expect.objectContaining({ cancellationFeeWindowHours: 0 }),
      'owner-user'
    );
  });

  it.each([
    ['defaultHoursRequired', 0, 'Default Hours Required per Student must be more than 0.'],
    ['defaultDeHoursRequired', 0, 'Default Hours Required per Driver Education Enrollment must be more than 0.'],
    ['defaultDeClassroomCost', 0, 'Default Classroom Driver Education Cost must be more than 0.'],
    ['defaultDeOnlineCost', 0, 'Default Online Driver Education Cost must be more than 0.'],
    ['archiveInactivityGraceDays', 0, 'Archive Inactivity Grace Period must be at least 1.'],
    ['standardLessonLengthMinutes', 0, 'Standard Lesson Length must be more than 0.'],
    ['defaultLessonCost', 0, 'Default Lesson Cost must be more than 0.'],
    ['maxLessonsPerStudentPerDay', 0, 'Max Lessons per Student per Day must be at least 1.'],
    ['cancellationFeeAmount', -1, "Cancellation / No-Show Fee can't be less than 0."],
    ['cancellationFeeWindowHours', -1, "Late Cancellation Window can't be less than 0."],
  ])('%s = %s is refused with a clear message and nothing is saved', async (field, value, message) => {
    const res = await put('/api/v1/tenant/settings', generalForm({ [field]: value }));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(message);
    expect(tenantService.updateTenantSettings).not.toHaveBeenCalled();
  });

  it('a $0 Cancellation / No-Show Fee saves as 0 (= no fee, section 91)', async () => {
    const res = await put('/api/v1/tenant/settings', generalForm({ cancellationFeeAmount: 0 }));
    expect(res.status).toBe(200);
    expect(tenantService.updateTenantSettings).toHaveBeenCalledWith(
      TENANT_ID,
      expect.objectContaining({ cancellationFeeAmount: 0 }),
      'owner-user'
    );
  });

  it('several broken boxes are all named in one message', async () => {
    const res = await put('/api/v1/tenant/settings', generalForm({ defaultLessonCost: 0, maxLessonsPerStudentPerDay: 0 }));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Default Lesson Cost must be more than 0.');
    expect(res.body.error).toContain('Max Lessons per Student per Day must be at least 1.');
  });

  it("onboarding's StepDefaults body (a typed $0 price) gets the same message; an empty box (undefined) is not sent", async () => {
    const refused = await put('/api/v1/tenant/settings', { defaultLessonCost: 0, standardLessonLengthMinutes: 120 });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toContain('Default Lesson Cost must be more than 0.');

    const ok = await put('/api/v1/tenant/settings', { standardLessonLengthMinutes: 90 });
    expect(ok.status).toBe(200);
  });
});

describe('PUT /availability/settings - Settings > Scheduling', () => {
  it('Buffer Time Between Lessons 0 (the "None" chip) saves as 0', async () => {
    const body = { defaultLessonDuration: 120, bufferTimeBetweenLessons: 0, defaultMaxStudentsPerDay: 3 };
    const res = await put('/api/v1/availability/settings', body);
    expect(res.status).toBe(200);
    expect(availabilityService.updateSchedulingSettings).toHaveBeenCalledWith(TENANT_ID, body);
  });

  it.each([
    ['defaultLessonDuration', 0, 'Default Lesson Duration must be more than 0.'],
    ['defaultMaxStudentsPerDay', 0, 'Default Max Students Per Instructor Per Day must be at least 1.'],
    ['bufferTimeBetweenLessons', -15, "Buffer Time Between Lessons can't be less than 0."],
  ])('%s = %s is refused with a clear message and nothing is saved', async (field, value, message) => {
    const body = { defaultLessonDuration: 120, bufferTimeBetweenLessons: 30, defaultMaxStudentsPerDay: 3, [field]: value };
    const res = await put('/api/v1/availability/settings', body);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(message);
    expect(availabilityService.updateSchedulingSettings).not.toHaveBeenCalled();
  });
});
