import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const INSTRUCTOR_ID = '11111111-1111-1111-1111-111111111111';

const ownerToken = () =>
  jwt.sign({ userId: 'owner-1', tenantId: TENANT_ID, email: 'owner-1@example.com', role: 'owner' }, JWT_SECRET, {
    expiresIn: '1h',
  });

/**
 * fix/112-followups (docs/ARCHITECTURE.md §87): an instructor's hourly rate
 * is nullable, and NULL means "not set" (the Instructors list shows N/A,
 * earnings show no rate). Create already stored an empty or 0 rate as NULL
 * (`data.hourlyRate || null`); update stored it as-is, so clearing the box on
 * Edit Instructor silently saved $0.00. Update now matches create.
 *
 * The body is what InstructorModal sends on Save for an existing instructor:
 * the whole form, '' for empty text, hourlyRate as a number (0 when the box
 * is empty on old frontends, null on the fixed one).
 */
function editPayload(hourlyRate: number | null) {
  return {
    fullName: 'Rate Test Instructor',
    firstName: 'Rate',
    middleName: 'Test',
    lastName: 'Instructor',
    email: 'rate.instructor@example.com',
    phone: '5550111',
    dateOfBirth: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    zipCode: '',
    instructorLicenseNumber: '',
    instructorLicenseExpiration: '',
    isDeTeacher: false,
    deCredentialNumber: '',
    deCredentialExpiration: '',
    employmentType: 'w2_employee',
    hireDate: '2026-01-05',
    hourlyRate,
    notes: '',
  };
}

async function storedRate(hourlyRate: number | null) {
  const { default: app } = await import('../app');
  mockQuery.mockResolvedValueOnce(
    queryResult([{ id: INSTRUCTOR_ID, tenant_id: TENANT_ID, full_name: 'Rate Test Instructor', hourly_rate: null }])
  );
  const res = await request(app)
    .put(`/api/v1/instructors/${INSTRUCTOR_ID}`)
    .set('Authorization', `Bearer ${ownerToken()}`)
    .send(editPayload(hourlyRate));
  expect(res.status).toBe(200);

  const updateCall = mockQuery.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('UPDATE instructors'));
  expect(updateCall).toBeDefined();
  const [sql, params] = updateCall!;
  const placeholder = /hourly_rate = \$(\d+)/.exec(sql as string);
  expect(placeholder).not.toBeNull();
  return (params as unknown[])[Number(placeholder![1]) - 1];
}

describe('PUT /api/v1/instructors/:id - an empty hourly rate is "not set", never $0', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('an emptied box (sent as 0) is stored as not set (NULL), like create does', async () => {
    expect(await storedRate(0)).toBeNull();
  });

  it('an emptied box sent as null is stored as not set (NULL)', async () => {
    expect(await storedRate(null)).toBeNull();
  });

  it('a real rate is stored exactly as typed', async () => {
    expect(await storedRate(45.5)).toBe(45.5);
    resetMockQuery();
    expect(await storedRate(35)).toBe(35);
  });
});
