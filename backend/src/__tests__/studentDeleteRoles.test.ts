import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import {
  mockQuery,
  resetMockQuery,
  queryResult,
  mockGetClient,
  mockClientQuery,
  resetMockClient,
} from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const STUDENT_ID = '22222222-2222-2222-2222-222222222222';

function signToken(userId: string, role: string) {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

// DELETE /students/:id had no role gate at all before fix/student-delete-safe
// - any signed-in member, viewer included, could permanently delete a
// student. Now owner/admin only, gated per route (docs/ARCHITECTURE.md §28,
// §66). Real-DB behavior of the delete itself is covered in
// studentDeleteRealDb.integration.test.ts.
describe('DELETE /students/:id role gate and 409 shape', () => {
  beforeEach(() => {
    resetMockQuery();
    resetMockClient();
  });

  it.each(['instructor', 'staff', 'viewer'])('%s gets 403 and the delete never starts', async (role) => {
    const { default: app } = await import('../app');
    // requireRole's fresh DB lookup returns the caller's real role
    mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));

    const res = await request(app)
      .delete(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${signToken(`${role}-1`, role)}`);

    expect(res.status).toBe(403);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it.each(['owner', 'admin'])('%s passes the gate (unknown student -> 404)', async (role) => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(queryResult([])) // SELECT student FOR UPDATE -> none
      .mockResolvedValueOnce(queryResult([])); // ROLLBACK

    const res = await request(app)
      .delete(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${signToken(`${role}-1`, role)}`);

    expect(res.status).toBe(404);
  });

  it('a student with records returns 409 with the plain message and a code the frontend can switch on', async () => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'admin', status: 'active' }]));
    mockClientQuery
      .mockResolvedValueOnce(queryResult([])) // BEGIN
      .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID, archived_at: null, archive_hash: null, archive_held: false, archive_held_at: null }]))
      .mockResolvedValueOnce(queryResult([{ id: 'enr-1', completed: true }])) // enrollments FOR UPDATE
      .mockResolvedValueOnce(queryResult([{ non_empty_enrollment: true, lessons: true, payments: false }])) // history
      .mockResolvedValueOnce(queryResult([])); // ROLLBACK

    const res = await request(app)
      .delete(`/api/v1/students/${STUDENT_ID}`)
      .set('Authorization', `Bearer ${signToken('admin-1', 'admin')}`);

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe(
      'This student has lesson, payment or certificate records, which must be kept. Archive the student instead.'
    );
    expect(res.body.code).toBe('STUDENT_HAS_RECORDS_CAN_ARCHIVE');
    // Never reached a DELETE statement
    const statements = mockClientQuery.mock.calls.map((c) => String(c[0]));
    expect(statements.some((s) => /DELETE\s+FROM/i.test(s))).toBe(false);
    expect(statements[statements.length - 1]).toBe('ROLLBACK');
  });
});
