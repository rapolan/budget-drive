import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof of one order for payments everywhere: by date, then
 * created_at, then id (docs/ARCHITECTURE.md §48, "Running balance column").
 * Rows are written in the reverse of the wanted order, so no list is right by
 * luck. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const T = '2026-12-01 18:00:00';

describe.runIf(TEST_DATABASE_URL)('real-Postgres: payments have one order', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let s: CorrectionSchool;
  let studentId = '';
  let enrollmentId = '';

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
  });
  beforeEach(async () => {
    s = await createCorrectionSchool(pool, app);
    await pool.query(`UPDATE tenant_settings SET timezone = 'America/Los_Angeles' WHERE tenant_id = $1`, [s.tenantId]);
    studentId = await s.student();
    enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [studentId])).rows[0].id;
    await pool.query('UPDATE enrollments SET total_cost = 1000 WHERE id = $1', [enrollmentId]);
    return () => s.removeAll();
  });
  afterAll(async () => {
    await pool.end();
    await appPool.end();
  });

  const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID()).sort();
  const pay = async (id: string, amount: number, date: string, createdAt: string, more: { status?: string } = {}) => {
    await pool.query(
      `INSERT INTO payments (id, tenant_id, enrollment_id, amount, payment_method, payment_type, date, status, created_at)
       VALUES ($1, $2, $3, $4, 'cash', 'lesson_payment', $5, $6, $7)`,
      [id, s.tenantId, enrollmentId, amount, date, more.status ?? 'confirmed', createdAt]);
  };
  const refund = async (id: string, paymentId: string, amount: number, createdAt: string) =>
    pool.query(
      `INSERT INTO payment_adjustments (id, tenant_id, payment_id, adjustment_type, amount, reason_code, refund_method, created_by, created_at)
       VALUES ($1, $2, $3, 'refund', $4, 'overpaid', 'cash', $5, $6)`,
      [id, s.tenantId, paymentId, amount, s.users.owner, createdAt]);
  const get = async (path: string) => {
    const res = await s.send('get', path, 'owner');
    expect(res.status, path).toBe(200);
    return res;
  };
  const history = async () => (await get(`/payments/student/${studentId}`)).body.data as Array<{ id: string; balanceAfter: number; adjustments: Array<{ id: string; balanceAfter: number }> }>;
  const balanceNow = async () => Number((await get(`/students/${studentId}`)).body.data.paymentSummary.outstandingBalance);

  /**
   * Five payments, oldest first: a day before; then one day with one moment for
   * two (only the id decides), a microsecond later, and a later hour.
   */
  const five = async () => {
    const [a, b, c, d, e] = ids(5);
    // The one of the day before was written down last.
    const rows: Array<[string, number, string, string]> = [
      [e, 10, '2026-11-30', '2026-12-05 10:00:00'],
      [b, 20, '2026-12-01', T], [c, 40, '2026-12-01', T],
      [a, 80, '2026-12-01', `${T}.000001`],
      [d, 160, '2026-12-01', '2026-12-01 19:00:00'],
    ];
    for (const row of [...rows].reverse()) await pay(...row);
    return { oldestFirst: rows.map(([id]) => id), amounts: rows.map(([, amount]) => amount) };
  };

  it('every list has the newest first, and the export the oldest', async () => {
    const { oldestFirst, amounts } = await five();
    const newestFirst = [...oldestFirst].reverse();
    const listed = async (path: string) => (await get(path)).body.data.map((p: { id: string }) => p.id);
    for (const path of ['/payments', `/payments/student/${studentId}`, '/payments/status/confirmed', '/payments/method/cash']) {
      expect(await listed(path), path).toEqual(newestFirst);
    }
    // Page by page: nobody twice, nobody missing.
    const pages = [];
    for (const page of [1, 2, 3, 4, 5]) pages.push(...await listed(`/payments?page=${page}&limit=1`));
    expect(pages).toEqual(newestFirst);
    for (const path of ['/payments/export?all=true', '/payments/export?start=2026-11-01&end=2026-12-31']) {
      const lines = (await get(path)).text.split('\r\n').slice(1);
      expect(lines.map((line) => Number(line.split(',')[3])), path).toEqual(amounts);
    }
  });

  it('there is no list by lesson: a payment belongs to a program, and that address is a 404', async () => {
    expect((await s.send('get', `/payments/lesson/${crypto.randomUUID()}`, 'owner')).status).toBe(404);
  });

  it('the balance beside each payment goes down in the order they are listed', async () => {
    const { oldestFirst } = await five();
    const shown = await history();
    expect(shown.map((p) => p.id)).toEqual([...oldestFirst].reverse());
    expect(shown.map((p) => p.balanceAfter)).toEqual([690, 850, 930, 970, 990]);
    expect(await balanceNow()).toBe(690);
  });

  it('a payment with an earlier date, written down later, is counted on its own date', async () => {
    const [first, late] = ids(2);
    await pay(first, 100, '2026-12-01', T);
    await pay(late, 50, '2026-11-15', '2026-12-09 18:00:00');
    expect((await history()).map((p) => [p.id, p.balanceAfter])).toEqual([[first, 850], [late, 950]]);
    expect(await balanceNow()).toBe(850);
  });

  it('refunds: on the day of the school, never before their own payment, two of one moment by id', async () => {
    const [p, later] = ids(2);
    const [r1, r2] = ids(2);
    // 9pm on December 1 in Los Angeles, December 2 for the server.
    await pay(later, 100, '2026-12-02', '2026-12-02 04:30:00');
    await pay(p, 200, '2026-12-01', T);
    for (const id of [r2, r1]) await refund(id, p, id === r1 ? 30 : 70, '2026-12-02 05:00:00');
    const shown = await history();
    expect(shown.map((x) => [x.id, x.balanceAfter])).toEqual([[later, 800], [p, 800]]);
    expect(shown[1].adjustments.map((x) => [x.id, x.balanceAfter])).toEqual([[r1, 830], [r2, 900]]);
    expect((await get(`/payments/${p}/receipt`)).body.data.adjustments.map((x: { amount: number }) => x.amount)).toEqual([30, 70]);
    // Money of a day to come, already given back: the end is still what the student owes.
    const [ahead, back] = ids(2);
    await pay(ahead, 500, '2026-12-20', '2026-12-03 18:00:00');
    await refund(back, ahead, 500, '2026-12-04 18:00:00');
    const again = await history();
    expect([again[0].id, again[0].balanceAfter, again[0].adjustments[0].balanceAfter]).toEqual([ahead, 300, 800]);
    expect(await balanceNow()).toBe(800);
  });

  it('the export puts a refund of one day where it happened', async () => {
    const [a, b] = ids(2);
    const [r] = ids(1);
    await pay(b, 60, '2026-12-01', '2026-12-01 20:00:00');
    await pay(a, 50, '2026-12-01', T);
    await refund(r, a, 5, '2026-12-01 19:00:00');
    const lines = (await get('/payments/export?all=true')).text.split('\r\n').slice(1).map((line) => line.split(','));
    expect(lines.map((line) => [line[0], line[3]])).toEqual([['payment', '50.00'], ['adjustment', '5.00'], ['payment', '60.00']]);
  });

  it('who owes you: the last payment of a day is the one the lists have first', async () => {
    const [a, b] = ids(2);
    await pay(b, 70, '2026-12-01', T);
    await pay(a, 30, '2026-12-01', T);
    await s.lesson({ instructorId: s.mine, studentId, date: '2026-12-01', from: '10:00', to: '12:00', status: 'completed' });
    const [row] = (await get('/payments/who-owes-you')).body.data;
    expect([(await history())[0].id, row.lastPaymentAmount]).toEqual([b, 70]);
  });
});
