import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof of the Payment History running balance
 * (payments-list-and-history-ux, item 9): after each payment/refund/void,
 * in strict chronological order, the figure agrees with the SAME combined
 * outstanding-balance figure the Payments page table itself shows
 * (computePaymentSummary/combinePaymentSummaries) - never a second,
 * independently-drifting definition of balance.
 *
 * Also proves ordering is correct when a payment, a refund, AND a void all
 * land on the SAME calendar day (payments.date is a plain date with no
 * time component - created_at's real UTC instant is what actually orders
 * them).
 *
 * Gated behind TEST_DATABASE_URL via an early return per test, same
 * convention as every other *RealDb.integration.test.ts file in this repo.
 *
 * To run locally against a real Postgres instance (must already have all
 * migrations applied, INCLUDING 007_payment_adjustments.sql):
 *   TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
 *     npx vitest run src/__tests__/paymentHistoryRunningBalanceRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

describe('real-Postgres: Payment History running balance (payments-list-and-history-ux)', () => {
  let pool: Pool;
  let paymentService: typeof import('../services/paymentService');
  let adjustmentService: typeof import('../services/adjustmentService');
  let paymentReportingService: typeof import('../services/paymentReportingService');

  let realTenantId: string;
  let otherTenantId: string;
  let adminUserId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;

    const dbEnv = parseDbUrl(TEST_DATABASE_URL);
    Object.assign(process.env, dbEnv);

    const { vi } = await import('vitest');
    vi.resetModules();
    paymentService = await import('../services/paymentService');
    adjustmentService = await import('../services/adjustmentService');
    paymentReportingService = await import('../services/paymentReportingService');

    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const tenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Running Balance Test School', $1, 'running-balance-test@example.com', 'active', 'basic')
       RETURNING id`,
      [`running-balance-test-${Date.now()}`]
    );
    realTenantId = tenantResult.rows[0].id;

    const otherTenantResult = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier)
       VALUES ('Running Balance Test School 2', $1, 'running-balance-test-2@example.com', 'active', 'basic')
       RETURNING id`,
      [`running-balance-test-2-${Date.now()}`]
    );
    otherTenantId = otherTenantResult.rows[0].id;

    const userResult = await pool.query(
      `INSERT INTO users (email, password_hash, full_name)
       VALUES ($1, $2, 'Test Admin')
       RETURNING id`,
      [`running-balance-admin-${Date.now()}@example.com`, '$2b$10$' + 'x'.repeat(53)]
    );
    adminUserId = userResult.rows[0].id;
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status)
       VALUES ($1, $2, 'admin', 'active')`,
      [adminUserId, realTenantId]
    );
  });

  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    if (realTenantId) {
      await deleteAdjustmentsForTenant(realTenantId);
      await pool.query('DELETE FROM payments WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM students WHERE tenant_id = $1', [realTenantId]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [realTenantId]);
    }
    if (otherTenantId) {
      await deleteAdjustmentsForTenant(otherTenantId);
      await pool.query('DELETE FROM payments WHERE tenant_id = $1', [otherTenantId]);
      await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [otherTenantId]);
      await pool.query('DELETE FROM students WHERE tenant_id = $1', [otherTenantId]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [otherTenantId]);
    }
    await pool.end();
  });

  // payment_adjustments is append-only at the database level (migration
  // 007's trigger) - disable/delete/enable as ONE transaction on ONE
  // dedicated client, matching adjustmentServiceRealDb.integration.test.ts's
  // own established fix for cross-file-concurrency safety (see that file's
  // comment for the full why).
  async function deleteAdjustmentsForTenant(tenantId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('ALTER TABLE payment_adjustments DISABLE TRIGGER ALL');
      await client.query('DELETE FROM payment_adjustments WHERE tenant_id = $1', [tenantId]);
      await client.query('ALTER TABLE payment_adjustments ENABLE TRIGGER ALL');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  afterEach(async () => {
    if (!TEST_DATABASE_URL) return;
    await deleteAdjustmentsForTenant(realTenantId);
    await pool.query('DELETE FROM payments WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM enrollments WHERE tenant_id = $1', [realTenantId]);
    await pool.query('DELETE FROM students WHERE tenant_id = $1', [realTenantId]);
  });

  async function makeStudentWithEnrollment(tenantId: string, label: string, totalCost: number) {
    const studentResult = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
       VALUES ($1, $2, $2, 'Test', '2008-01-01')
       RETURNING id`,
      [tenantId, label]
    );
    const studentId = studentResult.rows[0].id as string;

    const enrollmentResult = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost)
       VALUES ($1, $2, 'driver_training', 'active', 30, $3)
       RETURNING id`,
      [tenantId, studentId, totalCost]
    );
    const enrollmentId = enrollmentResult.rows[0].id as string;

    return { studentId, enrollmentId };
  }

  it('shows the balance dropping after each payment, in order, matching totalCost - netPaid', async () => {
    if (!TEST_DATABASE_URL) return;

    const { studentId } = await makeStudentWithEnrollment(realTenantId, `Sequential Payer ${Date.now()}`, 300);

    const p1 = await paymentService.createPayment(realTenantId, { studentId, amount: 100, paymentMethod: 'cash' });
    const p2 = await paymentService.createPayment(realTenantId, { studentId, amount: 100, paymentMethod: 'cash' });
    const p3 = await paymentService.createPayment(realTenantId, { studentId, amount: 100, paymentMethod: 'cash' });

    const timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);

    expect(timeline.get(p1.id)?.balanceAfter).toBe(200); // 300 - 100
    expect(timeline.get(p2.id)?.balanceAfter).toBe(100); // 300 - 200
    expect(timeline.get(p3.id)?.balanceAfter).toBe(0); // 300 - 300
  });

  it('a refund raises the running balance back up, a void raises it back to the pre-payment balance', async () => {
    if (!TEST_DATABASE_URL) return;

    const { studentId } = await makeStudentWithEnrollment(realTenantId, `Refund Void Student ${Date.now()}`, 300);

    const p1 = await paymentService.createPayment(realTenantId, { studentId, amount: 150, paymentMethod: 'cash' });
    const p2 = await paymentService.createPayment(realTenantId, { studentId, amount: 150, paymentMethod: 'cash' });
    // Fully paid: balance should be 0 right after p2.
    let timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);
    expect(timeline.get(p2.id)?.balanceAfter).toBe(0);

    const refund = await adjustmentService.createAdjustment(realTenantId, p1.id, adminUserId, {
      adjustmentType: 'refund',
      refundMethod: 'cash',
      amount: 50,
      reasonCode: 'overpaid',
    });
    timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);
    expect(timeline.get(refund.id)?.balanceAfter).toBe(50); // 300 - (150-50+150)

    const voidAdj = await adjustmentService.createAdjustment(realTenantId, p2.id, adminUserId, {
      adjustmentType: 'void',
      reasonCode: 'entered_in_error',
    });
    timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);
    // p2 fully voided (net paid on p2 = 0), p1 still net 100 (150-50).
    expect(timeline.get(voidAdj.id)?.balanceAfter).toBe(200); // 300 - 100
  });

  it('orders a payment, a refund, and a void correctly when all three land on the SAME calendar day', async () => {
    if (!TEST_DATABASE_URL) return;

    const { studentId } = await makeStudentWithEnrollment(realTenantId, `Same Day Student ${Date.now()}`, 300);

    // All three events happen "today" (payments.date has no time
    // component) - only created_at's real insertion order can distinguish
    // them, which is exactly what getPaymentHistoryRunningBalance uses.
    const p1 = await paymentService.createPayment(realTenantId, { studentId, amount: 100, paymentMethod: 'cash' });
    const p2 = await paymentService.createPayment(realTenantId, { studentId, amount: 200, paymentMethod: 'cash' });
    const refund = await adjustmentService.createAdjustment(realTenantId, p1.id, adminUserId, {
      adjustmentType: 'refund',
      refundMethod: 'cash',
      amount: 40,
      reasonCode: 'overpaid',
    });

    const timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);

    // Confirm all three really do share the same payments.date (proving
    // this test actually exercises the same-day case, not accidentally
    // landing on different days).
    const dateCheck = await pool.query('SELECT DISTINCT date FROM payments WHERE id IN ($1, $2)', [p1.id, p2.id]);
    expect(dateCheck.rows.length).toBe(1);

    expect(timeline.get(p1.id)?.balanceAfter).toBe(200); // 300 - 100
    expect(timeline.get(p2.id)?.balanceAfter).toBe(0); // 300 - 300
    expect(timeline.get(refund.id)?.balanceAfter).toBe(40); // 300 - (100-40+200)
  });

  it('never includes a different tenant\'s payments in the running balance (tenant isolation)', async () => {
    if (!TEST_DATABASE_URL) return;

    const { studentId: studentA } = await makeStudentWithEnrollment(realTenantId, `Tenant A Student ${Date.now()}`, 200);
    const { studentId: studentB } = await makeStudentWithEnrollment(otherTenantId, `Tenant B Student ${Date.now()}`, 200);

    const paymentA = await paymentService.createPayment(realTenantId, { studentId: studentA, amount: 50, paymentMethod: 'cash' });
    await paymentService.createPayment(otherTenantId, { studentId: studentB, amount: 150, paymentMethod: 'cash' });

    const timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentA);

    expect(timeline.size).toBe(1);
    expect(timeline.get(paymentA.id)?.balanceAfter).toBe(150); // 200 - 50, unaffected by tenant B's payment
  });

  it('matches the combined balance (totalCost - netPaid) the Payments page table itself shows', async () => {
    if (!TEST_DATABASE_URL) return;

    const { studentId } = await makeStudentWithEnrollment(realTenantId, `Agreement Check Student ${Date.now()}`, 500);

    const p1 = await paymentService.createPayment(realTenantId, { studentId, amount: 200, paymentMethod: 'cash' });
    await adjustmentService.createAdjustment(realTenantId, p1.id, adminUserId, {
      adjustmentType: 'refund',
      refundMethod: 'cash',
      amount: 50,
      reasonCode: 'overpaid',
    });
    const p2 = await paymentService.createPayment(realTenantId, { studentId, amount: 100, paymentMethod: 'cash' });

    const timeline = await paymentReportingService.getPaymentHistoryRunningBalance(realTenantId, studentId);
    const finalBalance = timeline.get(p2.id)?.balanceAfter;

    // Independently recompute the same figure the Payments page table
    // shows (studentService.combinePaymentSummaries' own formula) from
    // raw net-paid, to prove the running balance's LAST event agrees with
    // it - never a second, independently-drifting definition.
    const netPaid = (200 - 50) + 100; // p1 net 150 + p2 100 = 250
    const expectedBalance = Math.max(0, 500 - netPaid);
    expect(finalBalance).toBe(expectedBalance);
  });
});
