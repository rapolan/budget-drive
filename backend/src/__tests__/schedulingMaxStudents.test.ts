import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * Settings > Scheduling: "Default Max Students Per Instructor Per Day" while
 * typing can be negative or partial; saving it is refused with a clear 400
 * (fix/phase1-polish, docs/ARCHITECTURE.md section 91). The column is an
 * integer, so a decimal is refused here too instead of failing in Postgres.
 * Body: SchedulingSettings' three boxes.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));
const availabilityService = { updateSchedulingSettings: vi.fn() };
vi.mock('../services/availabilityService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/availabilityService')>();
  return { ...actual, ...availabilityService };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const token = () => jwt.sign({ userId: 'owner-user', tenantId: 'tenant-1', email: 'o@example.com', role: 'owner' }, JWT_SECRET, { expiresIn: '1h' });

async function save(defaultMaxStudentsPerDay: unknown) {
  const { default: app } = await import('../app');
  mockQuery.mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }]));
  return request(app)
    .put('/api/v1/availability/settings')
    .set('Authorization', `Bearer ${token()}`)
    .send({ defaultLessonDuration: 120, bufferTimeBetweenLessons: 15, defaultMaxStudentsPerDay });
}

beforeEach(() => {
  resetMockQuery();
  vi.clearAllMocks();
  availabilityService.updateSchedulingSettings.mockResolvedValue({});
});

describe('PUT /availability/settings - max students', () => {
  it.each([
    [-3, 'Default Max Students Per Instructor Per Day must be at least 1.'],
    [0, 'Default Max Students Per Instructor Per Day must be at least 1.'],
    [2.5, 'Default Max Students Per Instructor Per Day must be a whole number.'],
  ])('%s is refused and nothing is saved', async (value, message) => {
    const res = await save(value);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(message);
    expect(availabilityService.updateSchedulingSettings).not.toHaveBeenCalled();
  });

  it.each([[1], [3], [10]])('%s saves', async (value) => {
    const res = await save(value);
    expect(res.status).toBe(200);
  });
});
