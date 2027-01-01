import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import crypto from 'crypto';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { removePayments, withoutTriggers } from './fixtures/removePayments';

/** The body of an answer, as it comes off the wire. */
type Json = ReturnType<typeof JSON.parse>;

/**
 * The reads of the Payments page (docs/ARCHITECTURE.md §136) against the ones
 * the page had before: the same data gives the same amounts. Real PostgreSQL,
 * made-up schools. Gated behind TEST_DATABASE_URL:
 *   TZ=UTC TEST_DATABASE_URL=... npx vitest run src/__tests__/paymentsPageRealDb.integration.test.ts
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ZONE = 'America/Los_Angeles';
const cents = (n: number) => Math.round(n * 100) / 100;
const sum = (list: number[]) => cents(list.reduce((t, n) => t + n, 0));

interface Line {
  id: string; kind: string; paymentId: string; day: string; time: string | null; studentId: string; studentName: string;
  amount: number; shownAmount: number; status: string; method: string | null; reasonCode: string | null; feeKind: string | null;
  receiptNumber: string; byName: string | null; dayTotal: number;
}
interface Money { totalPaid: number; outstandingBalance: number | null; creditBalance: number; writtenOff?: number; paymentStatus: string }

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: the Payments page', () => {
  let pool: Pool;
  let app: import('express').Express;
  const tenants: string[] = [];
  const users: string[] = [];
  const id = async (sql: string, params: unknown[]) => (await pool.query(`${sql} RETURNING id`, params)).rows[0].id as string;

  async function school(label: string) {
    const tid = await id(`INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic')`, [
      `Payments Page ${label}`, `payments-page-${crypto.randomUUID()}`, `payments-page-${label}@example.com`,
    ]);
    tenants.push(tid);
    await pool.query('INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, $3)', [tid, `Payments Page ${label}`, ZONE]);
    return tid;
  }
  const instructor = (tid: string, name: string, status = 'active') =>
    id(`INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status) VALUES ($1, $2, $3, '555-0199', '2024-01-01', $4)`, [
      tid, name, `${crypto.randomUUID()}@example.com`, status,
    ]);
  async function member(tid: string, role: string) {
    const email = `${role}-${crypto.randomUUID()}@example.com`;
    const userId = await id('INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3)', [email, '$2b$10$' + 'x'.repeat(53), `Fake ${role}`]);
    users.push(userId);
    const instructorId = role === 'instructor' ? await instructor(tid, 'Ines Signedin') : null;
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [userId, tid, role, instructorId]);
    return jwt.sign({ userId, tenantId: tid, email, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
  }
  const student = (tid: string, name: string, extra: { email?: string; phone?: string } = {}) =>
    id(`INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth, email, phone) VALUES ($1, $2, $3, $4, '2000-01-01', $5, $6)`, [
      tid, name, name.split(' ')[0], name.split(' ')[1], extra.email ?? null, extra.phone ?? null,
    ]);
  const program = (tid: string, studentId: string, totalCost: number | null, type = 'driver_training', status = 'active') =>
    id(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost) VALUES ($1, $2, $3, $4, 6, $5)`, [tid, studentId, type, status, totalCost]);
  const lesson = (tid: string, enrollmentId: string, instructorId: string, date: string, status: string, cost: number, minutes = 120) =>
    id(`INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, lesson_type, date, start_time, end_time, duration, cost, status)
        VALUES ($1, $2, $3, 'behind_wheel', $4, '10:00', '12:00', $5, $6, $7)`, [tid, enrollmentId, instructorId, date, minutes, cost, status]);
  const paid = (tid: string, enrollmentId: string, date: string, amount: number, method: string, at: string, status = 'confirmed') =>
    id(`INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, created_at) VALUES ($1, $2, $3, $4, $5, 'lesson_payment', $6, $7)`, [
      tid, enrollmentId, date, amount, method, status, at,
    ]);
  const adjusted = (tid: string, paymentId: string, type: 'refund' | 'void', amount: number, at: string) =>
    id(`INSERT INTO payment_adjustments (tenant_id, payment_id, adjustment_type, amount, reason_code, refund_method, created_at) VALUES ($1, $2, $3, $4, 'overpaid', $5, $6)`, [
      tid, paymentId, type, amount, type === 'refund' ? 'zelle' : null, at,
    ]);

  const call = (token: string, path: string) => request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
  async function read<T>(token: string, path: string): Promise<{ data: T } & Record<string, Json>> {
    const res = await call(token, path);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    return res.body;
  }
  async function send(token: string, path: string, body: object, method: 'post' | 'put' = 'post') {
    const res = await request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body);
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
    return res.body.data;
  }
  async function everyLine(token: string, queryString = 'all=true', limit = 100): Promise<Line[]> {
    const lines: Line[] = [];
    for (let page = 1; ; page += 1) {
      const body = await read<Line[]>(token, `/payments/lines?${queryString}&page=${page}&limit=${limit}`);
      lines.push(...body.data);
      if (page >= body.pagination.totalPages) return lines;
    }
  }

  let a: string;
  let b: string;
  let owner: string;
  let otherOwner: string;
  const as: Record<string, string> = {};
  const who: Record<string, string> = {};
  const pay: Record<string, string> = {};
  let marcus: string;
  let renee: string;

  beforeAll(async () => {
    const u = new URL(TEST_DATABASE_URL!);
    Object.assign(process.env, {
      DB_HOST: u.hostname, DB_PORT: u.port || '5432', DB_NAME: u.pathname.replace(/^\//, ''),
      DB_USER: decodeURIComponent(u.username), DB_PASSWORD: decodeURIComponent(u.password),
    });
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    a = await school('A');
    b = await school('B');
    for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor']) as[role] = await member(a, role);
    owner = as.owner;
    otherOwner = await member(b, 'owner');
    marcus = await instructor(a, 'Marcus Example');
    renee = await instructor(a, 'Renee Example', 'inactive');

    // Two programs, one taught and owing, one paid too much.
    who.two = await student(a, 'Tessa Twoprograms', { email: 'tessa@example.com', phone: '(555) 010-4477' });
    const btw = await program(a, who.two, null);
    const de = await program(a, who.two, 60, 'driver_education');
    await lesson(a, btw, marcus, '2026-11-30', 'completed', 110.1);
    await lesson(a, btw, marcus, '2026-12-01', 'completed', 110.1, 90);
    // On the school's clock this is still December 31, and the day before in the old year.
    pay.newYear = await paid(a, btw, '2026-12-31', 50.05, 'cash', '2027-01-01 07:59:00');
    pay.de = await paid(a, de, '2026-12-01', 100.2, 'check', '2026-12-01 18:00:00');
    // Refund at 23:59 on November 30 and void at 00:00 on December 1, school time.
    pay.toRefund = await paid(a, btw, '2026-11-15', 80, 'credit', '2026-11-20 18:00:00');
    await adjusted(a, pay.toRefund, 'refund', 30.3, '2026-12-01 07:59:59');
    pay.toVoid = await paid(a, btw, '2026-11-15', 70, 'venmo', '2026-11-15 18:00:00');
    await adjusted(a, pay.toVoid, 'void', 70, '2026-12-01 08:00:00');

    // A package that hasn't started, with a guardian.
    who.waiting = await student(a, 'Wendell Waiting');
    await program(a, who.waiting, 480);
    const guardian = await id(`INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Paula', 'Parentname', '555-0101')`, [a]);
    await pool.query('INSERT INTO student_guardians (tenant_id, student_id, guardian_id) VALUES ($1, $2, $3)', [a, who.waiting, guardian]);

    // Written off, and written off but paid after all.
    who.written = await student(a, 'Wanda Writtenoff');
    await lesson(a, await program(a, who.written, null, 'driver_training', 'withdrawn'), renee, '2026-12-05', 'completed', 90);
    await send(owner, `/students/${who.written}/write-off`, { reasonCode: 'goodwill', note: null, expectedOutstanding: 90 });

    // Dropped with money left.
    who.dropped = await student(a, 'Dora Dropped');
    await paid(a, await program(a, who.dropped, null, 'driver_training', 'withdrawn'), '2026-12-10', 200, 'zelle', '2026-12-10 20:00:00');
    // Dropped and still owing.
    who.droppedOwing = await student(a, 'Devin Droppedowing');
    await lesson(a, await program(a, who.droppedOwing, null, 'driver_training', 'withdrawn'), marcus, '2026-12-11', 'completed', 130);

    // Nothing booked, nothing due: the price isn't known.
    who.unknown = await student(a, 'Uma Unknownprice');
    await program(a, who.unknown, null);
    who.nothing = await student(a, 'Nils Noprogram');

    // Archived: in no list of the page, but its payment stays one.
    who.archived = await student(a, 'Ada Archived');
    await paid(a, await program(a, who.archived, 40), '2026-12-12', 40, 'cash', '2026-12-12 20:00:00');
    await pool.query('UPDATE students SET archived_at = NOW() WHERE id = $1', [who.archived]);

    // From before refunds were lines of their own, waiting, and failed.
    who.old = await student(a, 'Otto Oldrecord');
    const old = await program(a, who.old, 300);
    await paid(a, old, '2025-12-31', 25, 'check', '2025-12-31 20:00:00', 'refunded');
    await paid(a, old, '2025-12-31', 15, 'check', '2025-12-31 21:00:00');
    await paid(a, old, '2026-12-12', 999, 'check', '2026-12-12 21:00:00', 'pending');
    await paid(a, old, '2026-12-12', 888, 'credit', '2026-12-12 22:00:00', 'failed');

    // Through the app: a payment, a correction of it, and a fee that is paid.
    who.corrected = await student(a, 'Cora Corrected');
    const enrollment = await program(a, who.corrected, 500);
    const made = await send(owner, '/payments', { studentId: who.corrected, amount: 145, paymentMethod: 'cash', paymentType: 'lesson_payment', date: '2026-12-20', notes: null });
    pay.original = made.id;
    pay.refundedToday = (await send(owner, '/payments', { studentId: who.corrected, amount: 60, paymentMethod: 'credit', paymentType: 'lesson_payment', date: '2026-12-21', notes: 'Left the card' })).id;
    await send(owner, `/payments/${pay.refundedToday}/adjustments`, { adjustmentType: 'refund', amount: 20, reasonCode: 'other', note: 'lesson not needed', refundMethod: 'cash' });
    const missed = await lesson(a, enrollment, marcus, '2026-12-18', 'no_show', 0);
    const late = await lesson(a, enrollment, renee, '2026-12-19', 'cancelled', 0);
    const paidFee = await lesson(a, enrollment, renee, '2026-12-17', 'cancelled', 0);
    const fee = (lessonId: string, amount: number, reason: string, payee: string) =>
      id(`INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [a, who.corrected, lessonId, enrollment, amount, reason, payee]);
    await fee(missed, 35, 'No-show', 'instructor');
    // Revenue from lessons listed the fee of an archived student too.
    const gone = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [who.archived])).rows[0].id;
    await pool.query(`INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee) VALUES ($1, $2, $3, $4, 20, 'No-show', 'school')`, [
      a, who.archived, await lesson(a, gone, renee, '2026-12-02', 'no_show', 0), gone,
    ]);
    await fee(late, 45, 'Late cancellation', 'school');
    const toPay = await fee(paidFee, 40, 'Late cancellation', 'school');
    await send(owner, `/students/${who.corrected}/fee-flags/mark-paid`, { fees: [{ id: toPay, method: 'cash', paidOn: '2026-12-22' }] });
    await send(owner, `/payments/${pay.original}/correct`, { amount: 154, date: '2026-12-20', paymentMethod: 'check', referenceNumber: null, note: 'Digits swapped' });

    // The other school has the same kind of everything.
    const bea = await student(b, 'Bea Bschool');
    const beaProgram = await program(b, bea, 900);
    const beaInstructor = await instructor(b, 'Bruno Bschool');
    await lesson(b, beaProgram, beaInstructor, '2026-12-05', 'completed', 77);
    pay.other = await paid(b, beaProgram, '2026-12-05', 500, 'cash', '2026-12-05 20:00:00');
    await adjusted(b, pay.other, 'refund', 5, '2026-12-06 20:00:00');
    const beaMissed = await lesson(b, beaProgram, beaInstructor, '2026-12-06', 'no_show', 0);
    await pool.query(`INSERT INTO fee_flags (tenant_id, student_id, lesson_id, enrollment_id, amount, reason, payee) VALUES ($1, $2, $3, $4, 35, $5, 'instructor')`, [b, bea, beaMissed, beaProgram, 'No-show']);
  }, 60_000);

  afterAll(async () => {
    for (const tid of tenants) await removePayments(pool, tid);
    const client = await pool.connect();
    await client.query('BEGIN');
    await withoutTriggers(client, async () => {
      const tables = await client.query(
        `SELECT table_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
          WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'`
      );
      for (const { table_name } of tables.rows) await client.query(`DELETE FROM ${table_name} WHERE tenant_id = ANY($1)`, [tenants]);
    });
    await client.query('COMMIT');
    client.release();
    await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [users]);
    await pool.end();
  });

  const summary = async (queryString: string, token = owner) => (await read<Json>(token, `/payments/period-summary?${queryString}`)).data;

  describe('payments by day', () => {
    it('every day adds up to what the period summary says of that day, and together to All Time', async () => {
      const lines = await everyLine(owner);
      const days = [...new Set(lines.map((l) => l.day))];
      expect(days).toEqual([...days].sort().reverse());
      for (const day of days) {
        const ofDay = lines.filter((l) => l.day === day);
        const { net } = await summary(`start=${day}&end=${day}`);
        expect(sum(ofDay.map((l) => l.amount)), day).toBe(net);
        expect(new Set(ofDay.map((l) => l.dayTotal)), day).toEqual(new Set([net]));
      }
      expect(sum(lines.map((l) => l.amount))).toBe((await summary('all=true')).net);
    });

    it('has one line for each line of the export, with the same amounts', async () => {
      const lines = await everyLine(owner);
      const csv = (await call(owner, '/payments/export?all=true')).text.split('\r\n').slice(1).filter(Boolean).map((row) => row.split(','));
      const plain = (rows: [string, string, number][]) => rows.map((r) => r.join('|')).sort();
      expect(plain(lines.map((l) => [l.day, l.studentName, Math.abs(l.shownAmount)]))).toEqual(plain(csv.map((r) => [r[1], r[2], Number(r[3])])));
    });

    it('puts a refund and a void on the school\'s own day, also at midnight between two months', async () => {
      const lines = await everyLine(owner);
      const of = (paymentId: string, kind: string) => lines.find((l) => l.paymentId === paymentId && l.kind === kind);
      expect(of(pay.toRefund, 'refund')).toMatchObject({ day: '2026-11-30', time: '23:59', amount: -30.3, method: 'zelle', reasonCode: 'overpaid' });
      expect(of(pay.toVoid, 'void')).toMatchObject({ day: '2026-12-01', time: '00:00', amount: -70, method: 'venmo' });
      // The payment stays what came in on its own day.
      expect(of(pay.toVoid, 'payment')).toMatchObject({ day: '2026-11-15', amount: 70 });
      // New Year in UTC, still the old year at the school.
      expect(of(pay.newYear, 'payment')).toMatchObject({ day: '2026-12-31', time: '23:59' });
      // Put in days later: no time of that day is known.
      expect(of(pay.toRefund, 'payment')).toMatchObject({ day: '2026-11-15', time: null });
    });

    it('a month and a year end where the period summary ends them', async () => {
      for (const period of ['start=2026-11-01&end=2026-11-30', 'start=2026-12-01&end=2026-12-31', 'start=2025-01-01&end=2025-12-31', 'start=2026-01-01&end=2026-12-31']) {
        expect(sum((await everyLine(owner, period)).map((l) => l.amount)), period).toBe((await summary(period)).net);
      }
    });

    it('a payment that is waiting or failed is there, and adds nothing', async () => {
      const lines = await everyLine(owner);
      expect(lines.filter((l) => ['pending', 'failed'].includes(l.status)).map((l) => [l.amount, l.shownAmount]).sort()).toEqual([[0, 888], [0, 999]]);
    });

    it('finds by name and by receipt, and the method narrows it', async () => {
      const byName = await everyLine(owner, 'all=true&search=tessa');
      expect(new Set(byName.map((l) => l.studentId))).toEqual(new Set([who.two]));
      const { receiptNumber } = byName.find((l) => l.paymentId === pay.toRefund)!;
      expect(receiptNumber).toBe((await read<Json>(owner, `/payments/${pay.toRefund}/receipt`)).data.receiptNumber);
      // Its refund has the same receipt.
      expect((await everyLine(owner, `all=true&search=${receiptNumber.toLowerCase()}`)).map((l) => l.kind)).toEqual(['refund', 'payment']);
      expect(new Set((await everyLine(owner, 'all=true&method=zelle')).map((l) => l.method))).toEqual(new Set(['zelle']));
      expect(await everyLine(owner, 'all=true&search=100%25')).toEqual([]);
    });

    it('pages hold every line once', async () => {
      const all = await everyLine(owner);
      const small = await everyLine(owner, 'all=true', 3);
      expect(small).toEqual(all);
      expect(new Set(all.map((l) => l.id)).size).toBe(all.length);
    });
  });

  describe('students', () => {
    it('has the old page\'s amounts, status and last payment for everybody', async () => {
      const oldList = (await read<Json[]>(owner, '/students?page=1&limit=1000')).data;
      const payments = (await read<Json[]>(owner, '/payments?page=1&limit=1000')).data;
      const { data: rows, counts } = await read<Json[]>(owner, '/payments/students?limit=100');
      expect(rows.map((r) => r.studentId).sort()).toEqual(oldList.map((s) => s.id).sort());
      for (const s of oldList) {
        const row = rows.find((r) => r.studentId === s.id)!;
        // What Payments.tsx worked out.
        const m: Money | undefined = s.paymentSummary;
        const owes = m?.outstandingBalance ?? 0;
        const writtenOff = Number(m?.writtenOff ?? 0);
        const status = !m ? 'unpaid' : m.paymentStatus === 'unknown' ? (m.totalPaid > 0 ? 'paid' : 'unpaid') : m.paymentStatus;
        const last = payments.filter((p) => p.studentId === s.id).sort((x, y) => new Date(y.createdAt).getTime() - new Date(x.createdAt).getTime())[0];
        expect(row, s.fullName).toMatchObject({
          studentName: s.fullName, lifecycleStatus: s.lifecycleStatus, paid: m?.totalPaid ?? 0, owes, ahead: m?.creditBalance ?? 0, writtenOff,
          totalDue: cents((m?.totalPaid ?? 0) + owes + writtenOff), status,
        });
        expect(row.lastPayment?.amount, s.fullName).toBe(last && Number(last.amount));
      }
      expect(counts).toEqual({ all: rows.length, owes: rows.filter((r) => r.owes > 0).length, ahead: rows.filter((r) => r.ahead > 0).length });
    });

    it('owes and ahead add up to the summary\'s outstanding and paid ahead', async () => {
      const { outstanding, paidNotYetScheduled } = await summary('all=true');
      const owes = (await read<Json[]>(owner, '/payments/students?show=owes&limit=100')).data;
      const ahead = (await read<Json[]>(owner, '/payments/students?show=ahead&limit=100')).data;
      expect(sum(owes.map((r) => r.owes))).toBe(outstanding);
      expect(sum(ahead.map((r) => r.ahead))).toBe(paidNotYetScheduled);
      expect(owes.length).toBeGreaterThan(2);
      expect(ahead.length).toBeGreaterThan(0);
    });

    it('finds by student, email, phone digits and parent; the counts stay', async () => {
      const names = async (q: string) => {
        const body = await read<Json[]>(owner, `/payments/students?search=${encodeURIComponent(q)}`);
        expect(body.counts.all).toBeGreaterThan(8);
        return body.data.map((r) => r.studentName);
      };
      expect(await names('twoprog')).toEqual(['Tessa Twoprograms']);
      expect(await names('tessa@example.com')).toEqual(['Tessa Twoprograms']);
      expect(await names('010-4477')).toEqual(['Tessa Twoprograms']);
      expect(await names('paula parent')).toEqual(['Wendell Waiting']);
    });
  });

  describe('owed', () => {
    it('had a lesson and not started yet are everything outstanding, each program once', async () => {
      const taught = (await read<Json[]>(owner, '/payments/who-owes-you')).data;
      const notStarted = (await read<Json[]>(owner, '/payments/not-started')).data;
      expect(sum([...taught, ...notStarted].map((r) => r.amountOwed))).toBe((await summary('all=true')).outstanding);
      const ids = [...taught, ...notStarted].map((r) => r.enrollmentId);
      expect(new Set(ids).size).toBe(ids.length);
      expect(notStarted.map((r) => r.studentName)).toContain('Wendell Waiting');
    });

    it('every unpaid fee says who it is owed to, and a paid one is gone', async () => {
      const fees = (await read<Json[]>(owner, '/payments/unpaid-fees')).data;
      expect(fees).toEqual([
        expect.objectContaining({ amount: 45, lessonDate: '2026-12-19', payee: 'school', owedToId: null, owedToName: null, studentArchived: false }),
        expect.objectContaining({ amount: 35, lessonDate: '2026-12-18', payee: 'instructor', owedToId: marcus, owedToName: 'Marcus Example' }),
        expect.objectContaining({ amount: 20, lessonDate: '2026-12-02', payee: 'school', studentArchived: true }),
      ]);
      // Everything the old page listed for each instructor.
      for (const instructorId of [marcus, renee]) {
        const before = (await read<Json[]>(owner, `/instructors/${instructorId}/fee-flags`)).data.filter((f) => f.status === 'outstanding');
        for (const f of before) expect(fees.find((n) => n.id === f.id)).toMatchObject({ amount: Number(f.amount), studentName: f.studentName });
      }
    });
  });

  describe('one payment', () => {
    it('has who and when, and both ends of a correction', async () => {
      const first = (await read<Json>(owner, `/payments/${pay.original}/details`)).data;
      expect(first).toMatchObject({ studentName: 'Cora Corrected', displayStatus: 'voided', netPaid: 0, recordedByName: 'Fake owner', corrects: null, correctedBy: { amount: 154, date: '2026-12-20' }, date: '2026-12-20' });
      expect(first.recordedAt).toMatch(/^\d\d:\d\d$/);
      expect(first.adjustments).toEqual([expect.objectContaining({ adjustmentType: 'void', createdByName: 'Fake owner', createdAtTimeLocal: expect.stringMatching(/^\d\d:\d\d$/) })]);
      const second = (await read<Json>(owner, `/payments/${first.correctedBy.id}/details`)).data;
      expect(second).toMatchObject({ corrects: { id: pay.original, amount: 145, date: '2026-12-20' }, correctedBy: null, netPaid: 154 });
    });

    it('says what a refund was, and leaves out who when that is not on record', async () => {
      const refunded = (await read<Json>(owner, `/payments/${pay.refundedToday}/details`)).data;
      expect(refunded).toMatchObject({ netPaid: 40, displayStatus: 'partly_refunded' });
      expect(refunded.adjustments[0]).toMatchObject({ amount: 20, refundMethod: 'cash', note: 'lesson not needed' });
      expect((await read<Json>(owner, `/payments/${pay.toRefund}/details`)).data.recordedByName).toBeNull();
    });
  });

  it('by instructor: the same lessons, hours and value as Revenue from lessons', async () => {
    for (const [start, end] of [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]) {
      const rows = (await read<Json[]>(owner, `/payments/by-instructor?start=${start}&end=${end}`)).data;
      for (const instructorId of [marcus, renee]) {
        const before = (await read<Json>(owner, `/instructors/${instructorId}/earnings?startDate=${start}&endDate=${end}`)).data;
        const row = rows.find((r) => r.instructorId === instructorId);
        expect([row?.lessons ?? 0, row?.lessonValue ?? 0]).toEqual([Number(before.totalLessons), before.grossEarnings]);
      }
    }
    const december = (await read<Json[]>(owner, '/payments/by-instructor?start=2026-12-01&end=2026-12-31')).data;
    expect(december.find((r) => r.instructorId === marcus)).toEqual({ instructorId: marcus, instructorName: 'Marcus Example', lessons: 2, hours: 3.5, lessonValue: 240.1 });
    // Left the school, but taught in that month.
    expect(december.find((r) => r.instructorId === renee)).toMatchObject({ lessons: 1 });
    expect((await read<Json[]>(owner, '/payments/by-instructor?start=2026-11-01&end=2026-11-30')).data.find((r) => r.instructorId === renee)).toBeUndefined();
  });

  describe('who may read it', () => {
    const office = () => ['/payments/lines?all=true', '/payments/students', '/payments/not-started', '/payments/unpaid-fees', `/payments/${pay.original}/details`];
    it('owner, admin and staff; the viewer and the instructor get 403', async () => {
      for (const path of office()) {
        for (const role of ['owner', 'admin', 'staff']) expect((await call(as[role], path)).status, `${role} ${path}`).toBe(200);
        for (const role of ['viewer', 'instructor']) expect((await call(as[role], path)).status, `${role} ${path}`).toBe(403);
      }
    });
    it('by instructor is for the owner and the admin only', async () => {
      for (const [role, status] of [['owner', 200], ['admin', 200], ['staff', 403], ['viewer', 403], ['instructor', 403]] as const) {
        expect((await call(as[role], '/payments/by-instructor?all=true')).status, role).toBe(status);
      }
    });
    it('another school sees its own only', async () => {
      const mine = ['Bea Bschool', 'Bruno Bschool'];
      const seen = JSON.stringify(await Promise.all([...office().slice(0, 4), '/payments/by-instructor?all=true'].map(async (path) => (await read<Json>(otherOwner, path)).data)));
      for (const name of mine) expect(seen).toContain(name);
      for (const name of ['Tessa', 'Cora', 'Marcus', 'Wendell']) expect(seen).not.toContain(name);
      expect((await call(otherOwner, `/payments/${pay.original}/details`)).status).toBe(404);
      expect((await call(owner, `/payments/${pay.other}/details`)).status).toBe(404);
      expect(await everyLine(owner, 'all=true&search=bschool')).toEqual([]);
    });
    it('refuses dates left out, a method it does not know and pages that are too big', async () => {
      for (const path of ['/payments/lines', '/payments/lines?all=true&method=gold', '/payments/lines?all=true&limit=1000', '/payments/students?show=x', '/payments/students?sort=x', '/payments/by-instructor']) {
        expect((await call(owner, path)).status, path).toBe(400);
      }
    });
  });

  it('1,000 students and 5,000 payments come in pages, each once, without a long wait', async () => {
    const c = await school('C');
    const big = await member(c, 'owner');
    await pool.query(
      `WITH s AS (INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth)
                  SELECT $1, 'Busy Number' || n, 'Busy', 'Number' || n, '2000-01-01' FROM generate_series(1, 1000) n RETURNING id),
            e AS (INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost)
                  SELECT $1, id, 'driver_training', 'active', 6, 300 FROM s RETURNING id)
       INSERT INTO payments (tenant_id, enrollment_id, date, amount, payment_method, payment_type, status, created_at)
       SELECT $1, e.id, DATE '2026-12-31' - (n * 20), 10.01 * n, 'cash', 'lesson_payment', 'confirmed', TIMESTAMP '2026-12-31 20:00' - n * INTERVAL '20 days'
         FROM e CROSS JOIN generate_series(1, 5) n`,
      [c]
    );
    await pool.query('ANALYZE');
    const timed = async (path: string) => {
      const start = Date.now();
      const body = await read<Json[]>(big, path);
      expect(Date.now() - start, path).toBeLessThan(4000);
      return body;
    };
    const first = await timed('/payments/lines?all=true&limit=50');
    expect(first.data).toHaveLength(50);
    expect(first.pagination).toMatchObject({ total: 5000, totalPages: 100 });
    // The day goes on past this page; its total is of the whole day.
    expect(first.data[0].dayTotal).toBe(10010);
    await timed('/payments/lines?all=true&search=number77&limit=50');
    const people = await timed('/payments/students?limit=50');
    expect(people.pagination).toMatchObject({ total: 1000, totalPages: 20 });
    await timed('/payments/not-started');
    expect(new Set((await everyLine(big)).map((l) => l.id)).size).toBe(5000);
  }, 60_000);
});
