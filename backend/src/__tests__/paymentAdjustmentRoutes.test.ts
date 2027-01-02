import { describe, it, expect, beforeEach } from 'vitest';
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
import { vi } from 'vitest';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));
vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'));

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const PAYMENT_ID = '550e8400-e29b-41d4-a716-446655440001';
const ENROLLMENT_ID = '550e8400-e29b-41d4-a716-446655440002';

function signToken(userId: string, role?: string) {
  return jwt.sign(
    { userId, tenantId: TENANT_ID, email: `${userId}@example.com`, role },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function asRole(role: string) {
  mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));
}

/**
 * A direct owner/admin adjustment since §73 runs through the approval
 * service: the payment as it stands (read, then locked), the adjustment,
 * an approval row naming the actor as requester and approver, and audit
 * lines - one transaction. Answered by SQL text, not call order; an
 * unexpected statement fails the test.
 */
function directAdjustmentDb(adjustmentRow: Record<string, unknown>) {
  const paymentSnapshotRow = {
    id: PAYMENT_ID, enrollment_id: ENROLLMENT_ID, amount: '100.00', status: 'confirmed', date: '2026-01-01',
    payment_method: 'cash', reference_number: null, payment_type: 'lesson', notes: null,
    student_id: '550e8400-e29b-41d4-a716-446655440003',
  };
  const shared = (sql: string) => {
    if (/FROM payments p\s+JOIN enrollments/.test(sql)) return queryResult([paymentSnapshotRow]);
    if (/AS total, count\(\*\) AS n/.test(sql)) return queryResult([{ total: '0', n: '0' }]);
    if (/FROM tenant_settings/.test(sql)) return queryResult([{ timezone: 'America/Los_Angeles' }]);
    return null;
  };
  mockQuery.mockImplementation(async (sql: string) => {
    const hit = shared(sql);
    if (hit) return hit;
    throw new Error(`unexpected pool query: ${sql}`);
  });
  mockClientQuery.mockImplementation(async (sql: string) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return queryResult([]);
    const hit = shared(sql);
    if (hit) return hit;
    if (/SELECT id, tenant_id, amount, status, .*\s+FROM payments/.test(sql)) {
      return queryResult([{ id: PAYMENT_ID, tenant_id: TENANT_ID, amount: '100.00', status: 'confirmed' }]);
    }
    if (/total_adjusted/.test(sql)) return queryResult([{ total_adjusted: '0' }]);
    if (/to_char\(now\(\)/.test(sql)) return queryResult([{ created_at_iso: '2026-01-01T00:00:00.000Z' }]);
    if (/INSERT INTO payment_adjustments/.test(sql)) return queryResult([adjustmentRow]);
    if (/INSERT INTO approval_requests/.test(sql)) {
      return queryResult([{
        id: 'req-1', tenant_id: TENANT_ID, request_type: 'payment_refund', subject_type: 'payment',
        subject_id: PAYMENT_ID, amount: null, status: 'approved', direct: true,
        requested_by: adjustmentRow.created_by, requested_at: '2026-01-01T00:00:00.000Z',
        decided_by: adjustmentRow.created_by, decided_at: '2026-01-01T00:00:00.000Z',
      }]);
    }
    if (/INSERT INTO audit_log/.test(sql)) return queryResult([]);
    if (/FROM fee_flags ff/.test(sql)) return queryResult([]); // the payment of no fee (§67)
    throw new Error(`unexpected client query: ${sql}`);
  });
}

describe('POST /payments/:id/adjustments - role gating (owner/admin only, staff gets 403)', () => {
  beforeEach(() => {
    resetMockQuery();
    resetMockClient();
  });

  it('staff is rejected (403)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'staff');
    asRole('staff');

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'refund', amount: 10, reasonCode: 'overpaid' });

    expect(res.status).toBe(403);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it('instructor is rejected (403)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'instructor');
    asRole('instructor');

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'void', reasonCode: 'overpaid' });

    expect(res.status).toBe(403);
  });

  it('admin can reach the endpoint (full success path)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');
    directAdjustmentDb({
      id: 'adj-1', tenant_id: TENANT_ID, payment_id: PAYMENT_ID, adjustment_type: 'refund',
      amount: '25.00', reason_code: 'overpaid', note: null, refund_method: 'zelle', created_by: 'admin-1',
      created_at: '2026-01-01T00:00:00.000Z', ledger_hash: 'abc', ledger_txid: null,
      created_at_date_local: '2025-12-31',
    });

    // RefundDialog's real payload (an empty note is sent as undefined,
    // so JSON leaves it out).
    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'refund', amount: 25, reasonCode: 'overpaid', refundMethod: 'zelle' });

    expect(res.status).toBe(201);
    expect(res.body.data.amount).toBe(25);
    expect(res.body.data.refundMethod).toBe('zelle');
    // The method is written with the row.
    const insert = mockClientQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO payment_adjustments'));
    expect(insert?.[1]).toContain('zelle');
  });

  it.each([
    ['missing', {}],
    ['null', { refundMethod: null }],
    ['not a payment method', { refundMethod: 'bitcoin' }],
  ])('a refund with its method %s is a 400 and nothing is written', async (_label, extra) => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'refund', amount: 25, reasonCode: 'overpaid', ...extra });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/method/i);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it('owner can reach the endpoint', async () => {
    const { default: app } = await import('../app');
    const token = signToken('owner-1', 'owner');
    asRole('owner');
    directAdjustmentDb({
      id: 'adj-2', tenant_id: TENANT_ID, payment_id: PAYMENT_ID, adjustment_type: 'void',
      amount: '100.00', reason_code: 'entered_in_error', note: null, created_by: 'owner-1',
      created_at: '2026-01-01T00:00:00.000Z', ledger_hash: 'def', ledger_txid: null,
      created_at_date_local: '2025-12-31',
    });

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'void', reasonCode: 'entered_in_error' });

    expect(res.status).toBe(201);
  });

  it('400s when adjustmentType is missing', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reasonCode: 'overpaid' });

    expect(res.status).toBe(400);
  });

  it('400s when reasonCode is missing', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    const res = await request(app)
      .post(`/api/v1/payments/${PAYMENT_ID}/adjustments`)
      .set('Authorization', `Bearer ${token}`)
      .send({ adjustmentType: 'refund', amount: 10 });

    expect(res.status).toBe(400);
  });
});

describe('DELETE /payments/:id - permanently removed, always 409s', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('409s for an admin, pointing at Void', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    const res = await request(app)
      .delete(`/api/v1/payments/${PAYMENT_ID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/void/i);
  });
});

describe('POST /enrollments/:id/payment-arrangement - role gating (owner/admin only)', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('staff is rejected (403)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'staff');
    asRole('staff');

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/payment-arrangement`)
      .set('Authorization', `Bearer ${token}`)
      .send({ note: 'paying $50/month' });

    expect(res.status).toBe(403);
  });

  it('admin can set the arrangement marker', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    mockQuery.mockResolvedValueOnce(
      queryResult([{
        id: ENROLLMENT_ID,
        payment_arrangement_set_at: '2026-01-01T00:00:00.000Z',
        payment_arrangement_set_by: 'admin-1',
        payment_arrangement_note: 'paying $50/month',
      }])
    );

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/payment-arrangement`)
      .set('Authorization', `Bearer ${token}`)
      .send({ note: 'paying $50/month' });

    expect(res.status).toBe(200);
    expect(res.body.data.note).toBe('paying $50/month');
  });

  it('404s for an unknown enrollment', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    mockQuery.mockResolvedValueOnce(queryResult([]));

    const res = await request(app)
      .post(`/api/v1/enrollments/${ENROLLMENT_ID}/payment-arrangement`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(res.status).toBe(404);
  });
});

describe('DELETE /enrollments/:id/payment-arrangement - role gating (owner/admin only)', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('staff is rejected (403)', async () => {
    const { default: app } = await import('../app');
    const token = signToken('user-1', 'staff');
    asRole('staff');

    const res = await request(app)
      .delete(`/api/v1/enrollments/${ENROLLMENT_ID}/payment-arrangement`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it('admin can clear the arrangement marker', async () => {
    const { default: app } = await import('../app');
    const token = signToken('admin-1', 'admin');
    asRole('admin');

    mockQuery.mockResolvedValueOnce(queryResult([{ id: ENROLLMENT_ID }]));

    const res = await request(app)
      .delete(`/api/v1/enrollments/${ENROLLMENT_ID}/payment-arrangement`)
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
  });
});
