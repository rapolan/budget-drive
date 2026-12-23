import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Real-Postgres proof for fix/payments-all-time (docs/ARCHITECTURE.md §98):
 * GET /payments/period-summary and GET /payments/export accept all=true, and
 * All Time is exactly the dated rules with no date limits.
 *
 * Two fake schools. School A's money sits in three periods that together
 * hold every row (an earlier year, last month, this month), so All Time must
 * equal the sum of the three. The expected dated numbers are written out by
 * hand: they passed on the code before the change too, which is what shows
 * the dated answers did not move.
 *
 * The database is never mocked. Gated behind TEST_DATABASE_URL. To run:
 *   TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
 *     npx vitest run src/__tests__/paymentAllTimeRealDb.integration.test.ts
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);
const ZONE = 'America/Los_Angeles';
const LEGACY_REFUND = 80;

interface Summary {
  start: string | null;
  end: string | null;
  collected: { amount: number; count: number };
  refunded: { amount: number; count: number };
  net: number;
  outstanding: number;
  paidNotYetScheduled: number;
  collectedByMethod: { paymentMethod: string; amount: number; count: number }[];
}
interface Period {
  start: string;
  end: string;
}
interface CsvRow {
  rowType: string;
  date: string;
  student: string;
  amount: number;
  method: string;
  status: string;
}

const cents = (n: number) => Math.round(n * 100) / 100;

function parseCsv(text: string): CsvRow[] {
  const [header, ...lines] = text.split('\r\n');
  expect(header).toBe('Row Type,Date,Student,Amount,Method,Status,Reason,Reference,Receipt Number');
  // The fake names and references below hold no commas or quotes.
  return lines.filter(Boolean).map((line) => {
    const [rowType, date, student, amount, method, status] = line.split(',');
    return { rowType, date, student, amount: Number(amount), method, status };
  });
}

/** The summary's own rules, applied to the CSV's rows. */
function totalsFromCsv(rows: CsvRow[]) {
  const collected = rows.filter((r) => r.rowType === 'payment' && r.status === 'confirmed');
  const refunded = rows.filter(
    (r) => r.rowType === 'adjustment' || (r.rowType === 'payment' && r.status === 'refunded')
  );
  const sum = (list: CsvRow[]) => cents(list.reduce((t, r) => t + r.amount, 0));
  return {
    collected: { amount: sum(collected), count: collected.length },
    refunded: { amount: sum(refunded), count: refunded.length },
    net: cents(sum(collected) - sum(refunded)),
  };
}

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: payments All Time', () => {
  let pool: Pool;
  let app: import('express').Express;
  const tenants: string[] = [];
  const users: string[] = [];

  let thisMonth: Period;
  let lastMonth: Period;
  const earlierYear: Period = { start: '2019-01-01', end: '2019-12-31' };

  async function makeSchool(label: string) {
    const tid = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier)
         VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`All Time ${label}`, `all-time-${crypto.randomUUID()}`, `all-time-${label}@example.com`]
      )
    ).rows[0].id as string;
    tenants.push(tid);
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, $3)`,
      [tid, `All Time ${label}`, ZONE]
    );
    return tid;
  }

  async function makeToken(tid: string, role: string) {
    const email = `${role}-${crypto.randomUUID()}@example.com`;
    const id = (
      await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [
        email,
        PASSWORD_HASH,
        `Fake ${role}`,
      ])
    ).rows[0].id as string;
    users.push(id);
    let instructorId: string | null = null;
    if (role === 'instructor') {
      instructorId = (
        await pool.query(
          `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date)
           VALUES ($1, 'Fake Instructor', $2, '555-0199', '2026-01-01') RETURNING id`,
          [tid, email]
        )
      ).rows[0].id as string;
    }
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id)
       VALUES ($1, $2, $3, 'active', $4)`,
      [id, tid, role, instructorId]
    );
    return jwt.sign({ userId: id, tenantId: tid, email, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  }

  async function makeEnrollment(tid: string, name: string, totalCost: number) {
    const [first, last] = name.split(' ');
    const studentId = (
      await pool.query(
        `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
         VALUES ($1, $2, $3, $4, '2000-01-01') RETURNING id`,
        [tid, name, first, last]
      )
    ).rows[0].id as string;
    return (
      await pool.query(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost)
         VALUES ($1, $2, 'driver_training', 'active', 6, $3) RETURNING id`,
        [tid, studentId, totalCost]
      )
    ).rows[0].id as string;
  }

  async function pay(
    tid: string,
    enrollmentId: string,
    date: string,
    amount: number,
    method: string,
    status = 'confirmed'
  ) {
    return (
      await pool.query(
        `INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status)
         VALUES ($1, $2, $3, $4, $5, 'lesson_payment', $6) RETURNING id`,
        [tid, enrollmentId, date, amount, method, status]
      )
    ).rows[0].id as string;
  }

  /** `atUtc` is stored as is: payment_adjustments.created_at holds UTC. */
  async function adjust(tid: string, paymentId: string, type: 'refund' | 'void', amount: number, atUtc: string) {
    await pool.query(
      `INSERT INTO payment_adjustments (tenant_id, payment_id, adjustment_type, amount, reason_code, refund_method, created_at)
       VALUES ($1, $2, $3, $4, 'entered_in_error', $5, $6)`,
      [tid, paymentId, type, amount, type === 'refund' ? 'cash' : null, atUtc]
    );
  }

  let ownerA: string;
  let ownerB: string;
  let instructorA: string;
  let viewerA: string;

  beforeAll(async () => {
    const u = new URL(TEST_DATABASE_URL!);
    Object.assign(process.env, {
      DB_HOST: u.hostname,
      DB_PORT: u.port || '5432',
      DB_NAME: u.pathname.replace(/^\//, ''),
      DB_USER: decodeURIComponent(u.username),
      DB_PASSWORD: decodeURIComponent(u.password),
    });
    vi.resetModules();
    app = (await import('../app')).default;
    const { tenantToday } = await import('../utils/tenantTime');
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    // The school's own months, as plain YYYY-MM-DD text.
    const [year, month] = tenantToday(ZONE).split('-').map(Number);
    const monthPeriod = (y: number, m: number): Period => {
      const first = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
      return { start: first, end: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
    };
    thisMonth = monthPeriod(year, month);
    lastMonth = monthPeriod(year, month - 1);

    const a = await makeSchool('A');
    const b = await makeSchool('B');
    ownerA = await makeToken(a, 'owner');
    instructorA = await makeToken(a, 'instructor');
    viewerA = await makeToken(a, 'viewer');
    ownerB = await makeToken(b, 'owner');

    // Costs far above what is paid -> Outstanding; far below -> credit.
    const owing = await makeEnrollment(a, 'Olive Owing', 1000);
    const credit = await makeEnrollment(a, 'Carl Credit', 50);

    // Earlier year
    const old = await pay(a, owing, '2019-03-15', 100.1, 'cash');
    await pay(a, owing, '2019-06-01', LEGACY_REFUND, 'check', 'refunded'); // legacy, no adjustment row
    // Last month
    const toVoid = await pay(a, owing, `${lastMonth.start.slice(0, 8)}10`, 200.2, 'check');
    await pay(a, credit, `${lastMonth.start.slice(0, 8)}11`, 300, 'cash');
    await pay(a, owing, `${lastMonth.start.slice(0, 8)}12`, 999, 'cash', 'pending');
    // This month
    await pay(a, owing, thisMonth.start, 400.4, 'zelle');

    // Refund of the 2019 payment, last month - 03:00 UTC on the 1st of THIS
    // month is still the last day of LAST month in Los Angeles.
    await adjust(a, old, 'refund', 40, `${thisMonth.start} 03:00:00`);
    // Void this month of last month's payment.
    await adjust(a, toVoid, 'void', 200.2, `${thisMonth.start} 12:00:00`);

    const bEnrollment = await makeEnrollment(b, 'Bea Bschool', 9000);
    const bPayment = await pay(b, bEnrollment, '2018-05-05', 7000, 'venmo');
    await adjust(b, bPayment, 'refund', 500, `${thisMonth.start} 12:00:00`);
  });

  afterAll(async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // payment_adjustments is append-only: triggers off for this transaction only.
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('DELETE FROM payment_adjustments WHERE tenant_id = ANY($1)', [tenants]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    for (const table of ['payments', 'enrollments', 'students', 'user_tenant_memberships', 'instructors', 'tenant_settings']) {
      await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1)`, [tenants]);
    }
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
    await pool.end();
  });

  const get = (path: string, token: string) =>
    request(app).get(`/api/v1/payments/${path}`).set('Authorization', `Bearer ${token}`);

  async function summary(token: string, queryString: string): Promise<Summary> {
    const res = await get(`period-summary?${queryString}`, token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data;
  }
  const dated = (token: string, p: Period) => summary(token, `start=${p.start}&end=${p.end}`);
  const allTime = (token: string) => summary(token, 'all=true');

  async function csv(token: string, queryString: string) {
    const res = await get(`export?${queryString}`, token);
    expect(res.status, res.text).toBe(200);
    return { rows: parseCsv(res.text), disposition: res.headers['content-disposition'] as string };
  }

  describe('dated periods are unchanged (these also pass on the code before the change)', () => {
    it('earlier year: the payment, and the legacy refunded payment by its own date', async () => {
      expect(await dated(ownerA, earlierYear)).toEqual({
        start: '2019-01-01',
        end: '2019-12-31',
        collected: { amount: 100.1, count: 1 },
        refunded: { amount: 80, count: 1 },
        net: 20.1,
        outstanding: 539.5,
        paidNotYetScheduled: 250,
        collectedByMethod: [{ paymentMethod: 'cash', amount: 100.1, count: 1 }],
      });
    });

    it('last month: no pending money; the later refund counts here by the school\'s day', async () => {
      expect(await dated(ownerA, lastMonth)).toEqual({
        ...lastMonth,
        collected: { amount: 500.2, count: 2 },
        refunded: { amount: 40, count: 1 },
        net: 460.2,
        outstanding: 539.5,
        paidNotYetScheduled: 250,
        collectedByMethod: [
          { paymentMethod: 'cash', amount: 300, count: 1 },
          { paymentMethod: 'check', amount: 200.2, count: 1 },
        ],
      });
    });

    it('this month: the void counts here', async () => {
      expect(await dated(ownerA, thisMonth)).toEqual({
        ...thisMonth,
        collected: { amount: 400.4, count: 1 },
        refunded: { amount: 200.2, count: 1 },
        net: 200.2,
        outstanding: 539.5,
        paidNotYetScheduled: 250,
        collectedByMethod: [{ paymentMethod: 'zelle', amount: 400.4, count: 1 }],
      });
    });

    it('a dated CSV holds that period only, under the same file name', async () => {
      const { rows, disposition } = await csv(ownerA, `start=${lastMonth.start}&end=${lastMonth.end}`);
      expect(rows.map((r) => [r.rowType, r.status, r.amount])).toEqual([
        ['payment', 'confirmed', 200.2],
        ['payment', 'confirmed', 300],
        ['payment', 'pending', 999],
        ['adjustment', 'refund', 40],
      ]);
      expect(disposition).toBe(`attachment; filename="payments-${lastMonth.start}-to-${lastMonth.end}.csv"`);
    });
  });

  describe('All Time', () => {
    it('equals the sum of the separate periods: collected, refunded, net, by method', async () => {
      const all = await allTime(ownerA);
      const parts = [await dated(ownerA, earlierYear), await dated(ownerA, lastMonth), await dated(ownerA, thisMonth)];
      const total = (pick: (s: Summary) => number) => cents(parts.reduce((t, s) => t + pick(s), 0));

      expect(all.collected).toEqual({ amount: total((s) => s.collected.amount), count: total((s) => s.collected.count) });
      expect(all.refunded).toEqual({ amount: total((s) => s.refunded.amount), count: total((s) => s.refunded.count) });
      expect(all.net).toBe(total((s) => s.net));

      const byMethod = new Map<string, { amount: number; count: number }>();
      for (const row of parts.flatMap((s) => s.collectedByMethod)) {
        const seen = byMethod.get(row.paymentMethod) ?? { amount: 0, count: 0 };
        byMethod.set(row.paymentMethod, { amount: cents(seen.amount + row.amount), count: seen.count + row.count });
      }
      const allByMethod = new Map(
        all.collectedByMethod.map((r) => [r.paymentMethod, { amount: r.amount, count: r.count }])
      );
      expect(allByMethod).toEqual(byMethod);
    });

    it('gives the hand-worked numbers, with start and end null', async () => {
      expect(await allTime(ownerA)).toEqual({
        start: null,
        end: null,
        collected: { amount: 1000.7, count: 4 }, // 100.10 + 200.20 + 300 + 400.40; no pending 999
        refunded: { amount: 320.2, count: 3 }, // refund 40 + void 200.20 + legacy 80
        net: 680.5,
        outstanding: 539.5,
        paidNotYetScheduled: 250,
        collectedByMethod: [
          { paymentMethod: 'cash', amount: 400.1, count: 2 },
          { paymentMethod: 'zelle', amount: 400.4, count: 1 },
          { paymentMethod: 'check', amount: 200.2, count: 1 },
        ].sort((x, y) => y.amount - x.amount),
      });
    });

    it('Outstanding and Paid, Not Yet Scheduled are the same as for This Month', async () => {
      const all = await allTime(ownerA);
      const month = await dated(ownerA, thisMonth);
      expect(all.outstanding).toBe(month.outstanding);
      expect(all.paidNotYetScheduled).toBe(month.paidNotYetScheduled);
      expect(all.outstanding).toBeGreaterThan(0);
      expect(all.paidNotYetScheduled).toBeGreaterThan(0);
    });

    it('the CSV has every row, in date order, and adds up to the All Time totals', async () => {
      const { rows, disposition } = await csv(ownerA, 'all=true');
      const parts = [
        ...(await csv(ownerA, `start=${earlierYear.start}&end=${earlierYear.end}`)).rows,
        ...(await csv(ownerA, `start=${lastMonth.start}&end=${lastMonth.end}`)).rows,
        ...(await csv(ownerA, `start=${thisMonth.start}&end=${thisMonth.end}`)).rows,
      ];
      const key = (r: CsvRow) => JSON.stringify(r);
      expect(rows.map(key).sort()).toEqual(parts.map(key).sort());
      expect(rows).toHaveLength(8); // 6 payments + 2 adjustments
      expect(rows.map((r) => r.date)).toEqual(rows.map((r) => r.date).sort());

      const all = await allTime(ownerA);
      expect(totalsFromCsv(rows)).toEqual({ collected: all.collected, refunded: all.refunded, net: all.net });
      expect(disposition).toBe('attachment; filename="payments-all-time.csv"');
    });

    it('one school never sees the other\'s money, in the totals or the CSV', async () => {
      expect(await allTime(ownerB)).toEqual({
        start: null,
        end: null,
        collected: { amount: 7000, count: 1 },
        refunded: { amount: 500, count: 1 },
        net: 6500,
        outstanding: 2500,
        paidNotYetScheduled: 0,
        collectedByMethod: [{ paymentMethod: 'venmo', amount: 7000, count: 1 }],
      });
      const a = (await csv(ownerA, 'all=true')).rows;
      const b = (await csv(ownerB, 'all=true')).rows;
      expect(new Set(a.map((r) => r.student))).toEqual(new Set(['Olive Owing', 'Carl Credit']));
      expect(b.map((r) => [r.rowType, r.student, r.amount])).toEqual([
        ['payment', 'Bea Bschool', 7000],
        ['adjustment', 'Bea Bschool', 500],
      ]);
    });
  });

  describe.each(['period-summary', 'export'])('GET /payments/%s - refused requests', (route) => {
    it.each([
      ['no dates', ''],
      ['only a start', 'start=2026-01-01'],
      ['only an end', 'end=2026-01-31'],
      ['all=true with both dates', 'all=true&start=2026-01-01&end=2026-01-31'],
      ['all=true with a start', 'all=true&start=2026-01-01'],
      ['all=true with an empty end', 'all=true&end='],
      ['all=yes', 'all=yes'],
      ['all=yes with good dates', 'all=yes&start=2026-01-01&end=2026-01-31'],
      ['all=false with good dates', 'all=false&start=2026-01-01&end=2026-01-31'],
      ['an empty all', 'all='],
      ['all sent twice', 'all=true&all=true'],
    ])('400: %s', async (_label, queryString) => {
      expect((await get(`${route}?${queryString}`, ownerA)).status).toBe(400);
    });

    it('instructor and viewer are refused (403) for All Time as for a dated period', async () => {
      for (const token of [instructorA, viewerA]) {
        expect((await get(`${route}?start=2026-01-01&end=2026-01-31`, token)).status).toBe(403);
        expect((await get(`${route}?all=true`, token)).status).toBe(403);
      }
    });
  });

  // Report only (ARCHITECTURE §98, "Found, not fixed"): pins today's rule so
  // the reported effect is a measured fact. Not an endorsement of the rule.
  it('today\'s rule: a legacy refunded payment is in Refunded but not in Collected', async () => {
    const day = await dated(ownerA, { start: '2019-06-01', end: '2019-06-01' });
    expect(day.collected).toEqual({ amount: 0, count: 0 });
    expect(day.refunded).toEqual({ amount: LEGACY_REFUND, count: 1 });
    expect(day.net).toBe(-LEGACY_REFUND); // came in and went back out: true net is 0
  });
});
