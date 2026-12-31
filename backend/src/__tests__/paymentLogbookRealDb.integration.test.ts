import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of the logbook of payments (docs/ARCHITECTURE.md §107):
 * every payment that is recorded, received, refunded, voided or corrected
 * writes exactly one line in audit_log, in the same transaction, with facts
 * only. And what a person is told when a confirmed payment can't change (§73).
 * Bodies are the app's own: PaymentModal, RefundDialog, VoidDialog,
 * CorrectionDialog, RefundCreditDialog, SmartBookingForm, RequestDialog.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: async () => false } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: async () => undefined, queueStudentCalendarResync: async () => undefined,
  removeLessonEventFromInstructorCalendar: async () => undefined,
}));

const day = (n: number) => new Date(Date.UTC(2027, 7, 1 + n)).toISOString().slice(0, 10);
const OFFICE = ['owner', 'admin', 'staff'] as const;
// How a fee was paid to the school.
const HOW = { method: 'check', paidOn: '2026-12-01' };
// Marked texts: none of them may ever turn up in a line.
const SECRET = { note: 'Xylophone money from uncle', reference: 'CHK-90417', name: 'Quillon Marked', phone: '555-0177', txid: 'txid-velvet', type: 'Quillon Marked paid' };
const LOCKED = "A confirmed or refunded payment can't be changed or deleted. Use Refund, Void or Correct instead: they keep the original.";

interface Line { action: string; actor_user_id: string | null; subject_type: string; subject_id: string; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the logbook of payments', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let payments: typeof import('../services/paymentService');
  let ledger: typeof import('../services/Ledger').ledger;
  const schools: CorrectionSchool[] = [];
  const school = async (options?: Parameters<typeof createCorrectionSchool>[2]) => {
    const made = await createCorrectionSchool(pool, app, options);
    schools.push(made);
    return made;
  };

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    app = (await import('../app')).default;
    payments = await import('../services/paymentService');
    ({ ledger } = await import('../services/Ledger'));
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url, options: '-c timezone=UTC' });
  });
  const allowLines = () => pool.query('DROP TRIGGER IF EXISTS test_refuse_payment_line ON audit_log');
  beforeEach(allowLines);
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await allowLines();
    await pool.query('DROP FUNCTION IF EXISTS test_refuse_payment_line()');
    for (const s of schools) await s.removeAll();
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  /** Every line about money, oldest first. */
  const lines = async (s: CorrectionSchool): Promise<Line[]> => (await pool.query(
    `SELECT action, actor_user_id, subject_type, subject_id, old_value, new_value FROM audit_log
      WHERE tenant_id = $1 AND (action LIKE 'payment.%' OR action LIKE 'credit.%') ORDER BY created_at, id`, [s.tenantId]
  )).rows;
  const newLines = async (s: CorrectionSchool, before: number) => (await lines(s)).slice(before);
  const enrollmentOf = async (studentId: string) => (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [studentId])).rows[0].id as string;
  const rowOf = async (id: string) => (await pool.query('SELECT *, date::text AS day FROM payments WHERE id = $1', [id])).rows[0];
  const paymentsOf = async (s: CorrectionSchool) => (await pool.query('SELECT * FROM payments WHERE tenant_id = $1 ORDER BY created_at, id', [s.tenantId])).rows;
  /** Everything a refused request must leave as it was, refunds and voids too. */
  const everything = async (s: CorrectionSchool) => (await s.everything()) + JSON.stringify((await pool.query('SELECT * FROM payment_adjustments WHERE tenant_id = $1 ORDER BY id', [s.tenantId])).rows);

  /** What PaymentModal sends. */
  const form = (studentId: string, more: object = {}) => ({
    studentId, date: '2026-12-01', amount: 120, paymentMethod: 'check', paymentType: 'lesson_payment', status: 'confirmed', notes: SECRET.note, referenceNumber: SECRET.reference, ...more,
  });
  const recorded = async (s: CorrectionSchool, more: object = {}, studentId?: string) => {
    const student = studentId ?? await s.student();
    const res = await s.send('post', '/payments', 'staff', form(student, more));
    expect(res.status).toBe(201);
    return { id: res.body.data.id as string, studentId: student, enrollmentId: await enrollmentOf(student), body: res.body.data };
  };
  /** A payment from before the route checked its body: a kind or a status it doesn't take any more. */
  const older = async (s: CorrectionSchool, more: object, studentId?: string) => {
    const student = studentId ?? await s.student();
    return { id: (await payments.createPayment(s.tenantId, form(student, more), s.users.staff)).id };
  };
  const refund = { adjustmentType: 'refund', amount: 20, reasonCode: 'overpaid', note: SECRET.note, refundMethod: 'zelle' };
  const cancel = { adjustmentType: 'void', reasonCode: 'entered_in_error', note: SECRET.note };
  const correction = { amount: 150, date: '2026-12-02', paymentMethod: 'zelle', referenceNumber: SECRET.reference, note: SECRET.note };
  const facts = (enrollmentId: string, more: object = {}) =>
    ({ enrollmentId, amount: '120.00', paymentMethod: 'check', paymentType: 'lesson_payment', date: '2026-12-01', status: 'confirmed', ...more });

  describe('one line for each payment', () => {
    it.each(OFFICE)('recorded by the %s: who, and every fact', async (role) => {
      const s = await school();
      const studentId = await s.student();
      const res = await s.send('post', '/payments', role, form(studentId));
      expect(res.status).toBe(201);
      expect(Object.keys(res.body.data)).not.toContain('dateText');
      expect(await lines(s)).toEqual([{
        action: 'payment.recorded', actor_user_id: s.users[role], subject_type: 'payment', subject_id: res.body.data.id, old_value: null, new_value: facts(await enrollmentOf(studentId)),
      }]);
    });

    it('while booking a lesson, one or several: one line for the payment', async () => {
      const s = await school();
      const [one, more] = [await s.student(), await s.student()];
      const payment = { amount: 80, paymentMethod: 'zelle', referenceNumber: SECRET.reference };
      expect((await s.send('post', '/lessons', 'staff', {
        studentId: one, instructorId: s.mine, vehicleId: null, date: day(0), startTime: '10:00:00', endTime: '12:00:00', duration: 120, lessonType: 'behind_wheel', cost: 80,
        pickupAddress: null, notes: null, lessonNumber: 1, payment,
      })).status).toBe(201);
      expect((await s.send('post', '/lessons/several', 'admin', {
        studentId: more, duration: 120, cost: 80, notes: null, payment,
        lessons: [1, 2].map((n) => ({ date: day(n), startTime: '10:00:00', endTime: '12:00:00', instructorId: s.mine, pickupAddress: null })),
      })).status).toBe(201);
      expect((await lines(s)).map((l) => [l.action, l.actor_user_id, l.new_value.enrollmentId, l.new_value.amount, l.new_value.paymentMethod])).toEqual([
        ['payment.recorded', s.users.staff, await enrollmentOf(one), '80.00', 'zelle'], ['payment.recorded', s.users.admin, await enrollmentOf(more), '80.00', 'zelle'],
      ]);
      expect((await lines(s)).map((l) => l.subject_id)).toEqual((await paymentsOf(s)).map((p) => p.id));
    });

    it('a booking that is refused: no payment, no line, nothing for the ledger', async () => {
      const s = await school();
      const pay = vi.spyOn(ledger, 'recordPayment');
      await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(0), from: '10:00', to: '12:00' });
      expect((await s.send('post', '/lessons', 'staff', {
        studentId: await s.student(), instructorId: s.mine, vehicleId: null, date: day(0), startTime: '10:00:00', endTime: '12:00:00', duration: 120, lessonType: 'behind_wheel', cost: 80,
        pickupAddress: null, notes: null, lessonNumber: 1, payment: { amount: 80, paymentMethod: 'cash', referenceNumber: null },
      })).status).toBe(409);
      expect([await lines(s), await paymentsOf(s), pay.mock.calls.length]).toEqual([[], [], 0]);
    });

    it('a fee paid: one at a time, and all of a student', async () => {
      const s = await school();
      const fee = async (studentId: string, n: number) => s.addFee(await s.lesson({ instructorId: s.mine, studentId, date: day(n), from: '10:00', to: '12:00', status: 'no_show' }), 'outstanding', SECRET.note);
      const [a, b] = [await s.student(), await s.student()];
      expect((await s.send('post', `/fee-flags/${await fee(a, 0)}/record-payment`, 'staff', HOW)).status).toBe(200);
      const two = [await fee(b, 1), await fee(b, 2)];
      expect((await s.send('post', `/students/${b}/fee-flags/mark-paid`, 'admin', { fees: two.map((id) => ({ id, ...HOW })) })).status).toBe(200);
      const written = await lines(s);
      const [ofA, ofB] = [await enrollmentOf(a), await enrollmentOf(b)];
      expect(written.map((l) => [l.action, l.actor_user_id, l.new_value.paymentType, l.new_value.amount, l.new_value.enrollmentId])).toEqual([
        ['payment.recorded', s.users.staff, 'cancellation_fee', '50.00', ofA],
        ['payment.recorded', s.users.admin, 'cancellation_fee', '50.00', ofB], ['payment.recorded', s.users.admin, 'cancellation_fee', '50.00', ofB],
      ]);
      expect(written.map((l) => l.subject_id).sort()).toEqual((await paymentsOf(s)).map((p) => p.id).sort());
    });

    it('pending: recorded, then received, and a second time a plain 409 that changes nothing', async () => {
      const s = await school();
      const { id, enrollmentId } = await recorded(s, { status: 'pending' });
      const res = await s.send('post', `/payments/${id}/received`, 'staff', {});
      expect([res.status, res.body.data.status]).toEqual([200, 'confirmed']);
      expect((await lines(s)).map((l) => l.action)).toEqual(['payment.recorded', 'payment.received']);
      expect((await lines(s))[1]).toMatchObject({
        actor_user_id: s.users.staff, subject_id: id, old_value: facts(enrollmentId, { status: 'pending' }), new_value: { ...facts(enrollmentId), changed: ['status'] },
      });
      const before = await everything(s);
      const again = await s.send('post', `/payments/${id}/received`, 'owner', { bsvTransactionId: SECRET.txid });
      expect([again.status, again.body.error]).toEqual([409, 'This payment was already marked as received. Nothing was changed.']);
      expect(await everything(s)).toBe(before);
    });

    it.each(['failed', 'refunded'])('%s can\'t be marked as received', async (status) => {
      const s = await school();
      const { id } = await older(s, { status });
      const before = await everything(s);
      const res = await s.send('post', `/payments/${id}/received`, 'staff', {});
      expect([res.status, res.body.error]).toEqual([409, `This payment is ${status}. Only a pending payment can be marked as received.`]);
      expect(await everything(s)).toBe(before);
    });

    it.each(['owner', 'admin'] as const)('refund, void and correction by the %s', async (role) => {
      const s = await school();
      const p = await recorded(s);
      const start = (await lines(s)).length;
      const refunded = await s.send('post', `/payments/${p.id}/adjustments`, role, refund);
      const old = await s.send('post', `/payments/${p.id}/refund`, role, { amount: 5, reasonCode: 'overpaid', note: null, refundMethod: 'cash' });
      const voided = await s.send('post', `/payments/${p.id}/adjustments`, role, cancel);
      expect([refunded.status, old.status, voided.status]).toEqual([201, 200, 201]);
      const who = { actor_user_id: s.users[role], subject_type: 'payment', subject_id: p.id, old_value: null };
      expect(await newLines(s, start)).toEqual([
        { ...who, action: 'payment.refunded', new_value: { adjustmentId: refunded.body.data.id, amount: '20.00', reasonCode: 'overpaid', refundMethod: 'zelle', payment: facts(p.enrollmentId) } },
        { ...who, action: 'payment.refunded', new_value: { adjustmentId: old.body.data.id, amount: '5.00', reasonCode: 'overpaid', refundMethod: 'cash', payment: facts(p.enrollmentId) } },
        { ...who, action: 'payment.voided', new_value: { adjustmentId: voided.body.data.id, amount: '95.00', reasonCode: 'entered_in_error', payment: facts(p.enrollmentId) } },
      ]);

      const c = await recorded(s);
      const before = (await lines(s)).length;
      const res = await s.send('post', `/payments/${c.id}/correct`, role, correction);
      expect(res.status).toBe(201);
      expect(Object.keys(res.body.data.correctedPayment)).not.toContain('dateText');
      expect(await newLines(s, before)).toEqual([{
        ...who, subject_id: c.id, action: 'payment.corrected', old_value: facts(c.enrollmentId),
        new_value: {
          ...facts(c.enrollmentId, { amount: '150.00', paymentMethod: 'zelle', date: '2026-12-02' }),
          voidAdjustmentId: res.body.data.voidAdjustment.id, voidedAmount: '120.00', correctedPaymentId: res.body.data.correctedPayment.id, reasonCode: 'entered_in_error',
        },
      }]);
    });

    it('credit refunded, from two payments: one line, with both', async () => {
      const s = await school();
      const a = await recorded(s);
      const b = await recorded(s, { amount: 30, paymentMethod: 'cash' }, a.studentId);
      await pool.query('UPDATE enrollments SET total_cost = 0 WHERE id = $1', [a.enrollmentId]);
      const start = (await lines(s)).length;
      const res = await s.send('post', `/students/${a.studentId}/refund-credit`, 'owner', {
        reasonCode: 'overpaid', note: SECRET.note, refunds: [{ paymentId: a.id, amount: 100, refundMethod: 'zelle' }, { paymentId: b.id, amount: 30, refundMethod: 'cash' }],
      });
      expect(res.status).toBe(201);
      const [one, two] = (await pool.query('SELECT id FROM payment_adjustments WHERE tenant_id = $1 ORDER BY amount DESC', [s.tenantId])).rows.map((r) => r.id);
      expect(await newLines(s, start)).toEqual([{
        action: 'credit.refunded', actor_user_id: s.users.owner, subject_type: 'student', subject_id: a.studentId, old_value: null,
        new_value: {
          adjustmentIds: [one, two], totalRefunded: '130.00', reasonCode: 'overpaid',
          refunds: [
            { paymentId: a.id, adjustmentId: one, amount: '100.00', refundMethod: 'zelle', payment: facts(a.enrollmentId) },
            { paymentId: b.id, adjustmentId: two, amount: '30.00', refundMethod: 'cash', payment: facts(a.enrollmentId, { amount: '30.00', paymentMethod: 'cash' }) },
          ],
        },
      }]);
    });

    it('through an approval: nothing when staff ask, one line when it is approved, by who approved', async () => {
      const s = await school();
      const asks = [
        ['payment_refund', 'payment.refunded', { amount: 20, reasonCode: 'overpaid', details: { refundMethod: 'zelle' } }],
        ['payment_void', 'payment.voided', { amount: null, reasonCode: 'duplicate_payment', details: {} }],
        ['payment_correction', 'payment.corrected', { amount: null, reasonCode: null, details: { ...correction, note: undefined } }],
        ['credit_refund', 'credit.refunded', { amount: null, reasonCode: 'overpaid' }],
      ] as const;
      for (const [requestType, action, body] of asks) {
        const p = await recorded(s);
        const credit = requestType === 'credit_refund';
        if (credit) await pool.query('UPDATE enrollments SET total_cost = 0 WHERE id = $1', [p.enrollmentId]);
        const start = (await lines(s)).length;
        const details = credit ? { refunds: [{ paymentId: p.id, amount: 120, refundMethod: 'cash' }] } : (body as { details: object }).details;
        const asked = await s.send('post', '/approvals', 'staff', { requestType, subjectId: credit ? p.studentId : p.id, note: SECRET.note, ...body, details });
        expect([requestType, asked.status, (await newLines(s, start)).length]).toEqual([requestType, 201, 0]);
        const approve = () => s.send('post', `/approvals/${asked.body.data.id}/approve`, 'admin', { confirmSnapshotHash: null });
        expect([requestType, (await approve()).status, (await approve()).status]).toEqual([requestType, 200, 409]);
        expect((await newLines(s, start)).map((l) => [l.action, l.actor_user_id])).toEqual([[action, s.users.admin]]);
      }
    });

    it('straight through the services, as the scripts do: the same lines', async () => {
      const s = await school();
      const { createAdjustment } = await import('../services/adjustmentService');
      const { refundStudentCredit } = await import('../services/creditRefundService');
      const studentId = await s.student();
      const p = await payments.createPayment(s.tenantId, { studentId, amount: 60, date: '2026-12-01' });
      await createAdjustment(s.tenantId, p.id, s.users.admin, { adjustmentType: 'refund', amount: 10, reasonCode: 'overpaid', refundMethod: 'cash' });
      await pool.query('UPDATE enrollments SET total_cost = 0 WHERE student_id = $1', [studentId]);
      await refundStudentCredit(s.tenantId, studentId, s.users.admin, { reasonCode: 'overpaid', refunds: [{ paymentId: p.id, amount: 20, refundMethod: 'cash' }] });
      await createAdjustment(s.tenantId, p.id, s.users.admin, { adjustmentType: 'void', reasonCode: 'entered_in_error' });
      expect((await lines(s)).map((l) => [l.action, l.actor_user_id])).toEqual([
        ['payment.recorded', null], ['payment.refunded', s.users.admin], ['credit.refunded', s.users.admin], ['payment.voided', s.users.admin],
      ]);
    });
  });

  describe('an edit', () => {
    it('notes and reference number of a confirmed payment: only which one, and no line without a change', async () => {
      const s = await school();
      const { id, enrollmentId } = await recorded(s);
      const put = async (body: object) => {
        const start = (await lines(s)).length;
        const res = await s.send('put', `/payments/${id}`, 'admin', body);
        expect(res.status).toBe(200);
        expect(Object.keys(res.body.data)).not.toContain('dateText');
        return (await newLines(s, start)).map((l) => [l.action, l.actor_user_id, l.new_value.changed]);
      };
      const line = (...changed: string[]) => [['payment.details_changed', s.users.admin, changed]];
      expect(await put({ notes: `${SECRET.note} two` })).toEqual(line('notes'));
      expect(await put({ referenceNumber: `${SECRET.reference}-B`, notes: `${SECRET.note} two` })).toEqual(line('referenceNumber'));
      expect(await put({ referenceNumber: `${SECRET.reference}-B`, notes: `${SECRET.note} two` })).toEqual([]);
      expect(await put({ notes: null, referenceNumber: null })).toEqual(line('notes', 'referenceNumber'));
      expect(await put({ notes: '' })).toEqual([]);
      const last = (await lines(s)).at(-1)!;
      expect([last.old_value, last.new_value]).toEqual([facts(enrollmentId), { ...facts(enrollmentId), changed: ['notes', 'referenceNumber'] }]);
    });

    it('a pending payment: what changed; confirmed by an edit is received', async () => {
      const s = await school();
      const { id } = await recorded(s, { status: 'pending' });
      expect((await s.send('put', `/payments/${id}`, 'owner', { amount: 99.5, date: '2026-12-05', paymentMethod: 'cash', bsvTransactionId: SECRET.txid })).status).toBe(200);
      expect((await s.send('put', `/payments/${id}`, 'owner', { status: 'confirmed' })).status).toBe(200);
      const [, edited, received, ...more] = await lines(s);
      expect(more).toEqual([]);
      expect(edited).toMatchObject({
        action: 'payment.details_changed', old_value: { amount: '120.00', date: '2026-12-01' },
        new_value: { amount: '99.50', date: '2026-12-05', paymentMethod: 'cash', status: 'pending', changed: ['amount', 'paymentMethod', 'date', 'bsvTransactionId'] },
      });
      expect(received).toMatchObject({ action: 'payment.received', old_value: { status: 'pending' }, new_value: { status: 'confirmed', changed: ['status'] } });
    });

    it('a confirmed or refunded payment: refused in today\'s words, and nothing changes', async () => {
      const s = await school();
      const [paid, old] = [await recorded(s), await older(s, { status: 'refunded' })];
      const before = await everything(s);
      const says = async (id: string, body: object) => {
        const res = await s.send('put', `/payments/${id}`, 'owner', body);
        return [res.status, res.body.error];
      };
      const amount = "A confirmed payment's amount cannot be changed. Record a new payment for the correct amount, and use Void or Refund to correct this one.";
      const other = "A confirmed payment's date, method, status, and transaction ID cannot be changed once confirmed. Use Void or Refund to correct it.";
      expect(await says(paid.id, { amount: 1, notes: 'x' })).toEqual([409, amount]);
      for (const body of [{ date: '2026-01-01' }, { paymentMethod: 'cash' }, { status: 'pending' }, { bsvTransactionId: 'x' }]) {
        expect(await says(paid.id, body)).toEqual([409, other]);
        expect(await says(old.id, body)).toEqual([409, LOCKED]);
      }
      expect(await everything(s)).toBe(before);
    });
  });

  it('whatever the app does, a refusal by the database is a plain sentence and never a 500', async () => {
    const { errorHandler } = await import('../middleware/errorHandler');
    const s = await school();
    const { id, enrollmentId, studentId } = await recorded(s);
    for (const [sql, param] of [
      ['UPDATE payments SET amount = 1 WHERE id = $1', id], ['DELETE FROM payments WHERE id = $1', id], ['DELETE FROM enrollments WHERE id = $1', enrollmentId],
      ['DELETE FROM students WHERE id = $1', studentId], ['DELETE FROM tenants WHERE id = $1', s.tenantId],
    ]) {
      const error = await appPool.query(sql, [param]).then(() => null, (e: Error) => e);
      expect(error, sql).not.toBeNull();
      const res = { statusCode: 0, body: {} as { error?: string }, locals: {}, status(code: number) { this.statusCode = code; return this; }, json(body: object) { this.body = body; return this; } };
      errorHandler(error!, { method: 'PUT', path: '/x', originalUrl: '/x', url: '/x' } as never, res as never, () => undefined);
      expect([res.statusCode, res.body.error]).toEqual([409, LOCKED]);
    }
    // And the app's own check for a student with payments still comes first.
    const res = await s.send('get', `/students/${studentId}`, 'owner');
    expect(res.status).toBe(200);
  });

  it('the line can\'t be written: nothing is saved, and the ledger hears nothing', async () => {
    const s = await school();
    const [toRefund, toVoid, toCorrect, toCredit, toEdit, toReceive] = [
      await recorded(s), await recorded(s), await recorded(s), await recorded(s), await recorded(s), await recorded(s, { status: 'pending' }),
    ];
    await pool.query('UPDATE enrollments SET total_cost = 0 WHERE id = $1', [toCredit.enrollmentId]);
    const fees: string[] = [];
    const feeStudents = [await s.student(), await s.student()];
    for (const [n, studentId] of feeStudents.entries()) fees.push(await s.addFee(await s.lesson({ instructorId: s.mine, studentId, date: day(n), from: '10:00', to: '12:00', status: 'no_show' }), 'outstanding'));
    const asked = await s.send('post', '/approvals', 'staff', { requestType: 'payment_void', subjectId: toVoid.id, amount: null, reasonCode: 'duplicate_payment', note: null, details: {} });
    const [fresh, booking] = [await s.student(), await s.student()];
    const before = await everything(s);
    const pay = vi.spyOn(ledger, 'recordPayment');

    await pool.query(`CREATE OR REPLACE FUNCTION test_refuse_payment_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no line'; END $$`);
    await pool.query(
      `CREATE TRIGGER test_refuse_payment_line BEFORE INSERT ON audit_log FOR EACH ROW
         WHEN (NEW.tenant_id = '${s.tenantId}' AND (NEW.action LIKE 'payment.%' OR NEW.action LIKE 'credit.%')) EXECUTE FUNCTION test_refuse_payment_line()`
    );
    const attempts = [
      () => s.send('post', '/payments', 'staff', form(fresh)),
      () => s.send('post', '/lessons', 'staff', {
        studentId: booking, instructorId: s.mine, vehicleId: null, date: day(9), startTime: '10:00:00', endTime: '12:00:00', duration: 120, lessonType: 'behind_wheel', cost: 80,
        pickupAddress: null, notes: null, lessonNumber: 1, payment: { amount: 80, paymentMethod: 'cash', referenceNumber: null },
      }),
      () => s.send('post', `/fee-flags/${fees[0]}/record-payment`, 'staff', HOW),
      () => s.send('post', `/students/${feeStudents[1]}/fee-flags/mark-paid`, 'staff', { fees: [{ id: fees[1], ...HOW }] }),
      () => s.send('post', `/payments/${toReceive.id}/received`, 'staff', {}),
      () => s.send('put', `/payments/${toEdit.id}`, 'owner', { notes: 'other' }),
      () => s.send('post', `/payments/${toRefund.id}/adjustments`, 'owner', refund),
      () => s.send('post', `/payments/${toRefund.id}/adjustments`, 'owner', cancel),
      () => s.send('post', `/payments/${toCorrect.id}/correct`, 'owner', correction),
      () => s.send('post', `/students/${toCredit.studentId}/refund-credit`, 'owner', { reasonCode: 'overpaid', note: null, refunds: [{ paymentId: toCredit.id, amount: 10, refundMethod: 'cash' }] }),
      () => s.send('post', `/approvals/${asked.body.data.id}/approve`, 'owner', { confirmSnapshotHash: null }),
    ];
    for (const [n, attempt] of attempts.entries()) {
      expect([n, (await attempt()).status]).toEqual([n, 500]);
      expect(await everything(s)).toBe(before);
    }
    expect(pay).not.toHaveBeenCalled();
    expect(appPool.totalCount - appPool.idleCount).toBe(0);
  });

  it('the payment can\'t be saved: no line', async () => {
    const s = await school();
    await expect(older(s, { paymentMethod: 'shells' })).rejects.toThrow('payments_payment_method_check');
    expect((await s.send('post', '/payments', 'staff', form('00000000-0000-4000-8000-000000000000'))).status).toBe(404);
    expect(await lines(s)).toEqual([]);
  });

  it('the ledger hears of a payment once, after it is saved', async () => {
    const s = await school();
    const seen: boolean[] = [];
    // Another connection only sees what is committed.
    const pay = vi.spyOn(ledger, 'recordPayment').mockImplementation(async ({ paymentId }) => { seen.push(Boolean(await rowOf(paymentId))); return { txid: null } as never; });
    const p = await recorded(s);
    const studentId = await s.student();
    const two: string[] = [];
    for (const n of [0, 1]) two.push(await s.addFee(await s.lesson({ instructorId: s.mine, studentId, date: day(n), from: '10:00', to: '12:00', status: 'no_show' }), 'outstanding'));
    expect((await s.send('post', `/students/${studentId}/fee-flags/mark-paid`, 'staff', { fees: two.map((id) => ({ id, ...HOW })) })).status).toBe(200);
    expect((await s.send('post', `/payments/${p.id}/correct`, 'owner', correction)).status).toBe(201);
    expect(seen).toEqual([true, true, true, true]);
    expect(pay.mock.calls.map(([call]) => call.amountCents)).toEqual([12000, 5000, 5000, 15000]);
  });

  it('no line has a name, phone, note, check number or transaction id in it', async () => {
    const s = await school();
    const studentId = await s.student();
    await pool.query('UPDATE students SET full_name = $2, first_name = $2, phone = $3 WHERE id = $1', [studentId, SECRET.name, SECRET.phone]);
    const pending = await older(s, { status: 'pending', bsvTransactionId: SECRET.txid, paymentType: SECRET.type }, studentId);
    await s.send('post', `/payments/${pending.id}/received`, 'staff', { bsvTransactionId: SECRET.txid });
    await s.send('put', `/payments/${pending.id}`, 'owner', { notes: `${SECRET.note} B`, referenceNumber: `${SECRET.reference} B` });
    await s.send('post', `/payments/${pending.id}/adjustments`, 'owner', { ...refund, reasonCode: 'other' });
    await s.send('post', `/payments/${pending.id}/adjustments`, 'owner', { ...cancel, reasonCode: 'other' });
    const wrong = await recorded(s, {}, studentId);
    await s.send('post', `/payments/${wrong.id}/correct`, 'owner', correction);
    await pool.query('UPDATE enrollments SET total_cost = 0 WHERE student_id = $1', [studentId]);
    const last = await recorded(s, {}, studentId);
    await s.send('post', `/students/${studentId}/refund-credit`, 'owner', { reasonCode: 'other', note: SECRET.note, refunds: [{ paymentId: last.id, amount: 10, refundMethod: 'cash' }] });
    const written = await lines(s);
    expect(written.map((l) => l.action)).toEqual([
      'payment.recorded', 'payment.received', 'payment.details_changed', 'payment.refunded', 'payment.voided', 'payment.recorded', 'payment.corrected', 'payment.recorded', 'credit.refunded',
    ]);
    expect(written[0].new_value.paymentType).toBe('other');
    const all = JSON.stringify((await pool.query('SELECT * FROM audit_log WHERE tenant_id = $1', [s.tenantId])).rows);
    for (const text of ['Xylophone', '90417', 'Quillon', '555-0177', 'velvet', 'Fake']) expect(all).not.toContain(text);
  });

  it('another school can\'t read or change it, and gets no line', async () => {
    const [s, other] = [await school(), await school()];
    const [paid, pending] = [await recorded(s), await recorded(s, { status: 'pending' })];
    const before = [await everything(s), await everything(other)];
    const calls: Array<['get' | 'post' | 'put', string, object?]> = [
      ['get', `/payments/${paid.id}`], ['get', `/payments/${paid.id}/receipt`], ['put', `/payments/${paid.id}`, { notes: 'x' }], ['put', `/payments/${pending.id}`, { amount: 1 }],
      ['post', `/payments/${pending.id}/received`, {}], ['post', `/payments/${paid.id}/adjustments`, refund], ['post', `/payments/${paid.id}/adjustments`, cancel],
      ['post', `/payments/${paid.id}/correct`, correction], ['post', `/students/${paid.studentId}/refund-credit`, { reasonCode: 'overpaid', refunds: [{ paymentId: paid.id, amount: 1, refundMethod: 'cash' }] }],
      ['post', '/payments', form(paid.studentId)], ['post', '/approvals', { requestType: 'payment_void', subjectId: paid.id, amount: null, reasonCode: 'duplicate_payment', note: null, details: {} }],
    ];
    for (const [method, path, body] of calls) expect([method, path, (await other.send(method, path, 'owner', body)).status]).toEqual([method, path, 404]);
    expect([await everything(s), await everything(other)]).toEqual(before);
    const { getAuditForSubject } = await import('../services/auditService');
    expect(await getAuditForSubject(s.tenantId, 'payment', paid.id)).toHaveLength(1);
    expect(await getAuditForSubject(other.tenantId, 'payment', paid.id)).toEqual([]);
  });

  describe('two people at the same moment', () => {
    const TIMES = 8;
    it('mark as received: one does it, the other gets the 409', async () => {
      const s = await school();
      for (let n = 0; n < TIMES; n++) {
        const { id } = await recorded(s, { status: 'pending' });
        const start = (await lines(s)).length;
        const both = await Promise.all((['owner', 'staff'] as Role[]).map((role) => s.send('post', `/payments/${id}/received`, role, {})));
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        const winner = both[0].status === 200 ? 'owner' : 'staff';
        expect((await newLines(s, start)).map((l) => [l.action, l.actor_user_id])).toEqual([['payment.received', s.users[winner]]]);
      }
    });

    it('void and refund: never more than was paid, and a line for each that was saved', async () => {
      const s = await school();
      for (let n = 0; n < TIMES; n++) {
        const { id } = await recorded(s);
        const start = (await lines(s)).length;
        const both = await Promise.all([s.send('post', `/payments/${id}/adjustments`, 'owner', cancel), s.send('post', `/payments/${id}/adjustments`, 'admin', refund)]);
        const saved = (await pool.query('SELECT id, amount FROM payment_adjustments WHERE payment_id = $1', [id])).rows;
        expect(saved.reduce((sum, a) => sum + Number(a.amount), 0)).toBe(120);
        expect(saved).toHaveLength(both.filter((r) => r.status === 201).length);
        expect(both.every((r) => [201, 400].includes(r.status))).toBe(true);
        expect((await newLines(s, start)).map((l) => l.new_value.adjustmentId).sort()).toEqual(saved.map((a) => a.id).sort());
      }
    });

    it('an edit while it is confirmed: before it, or refused', async () => {
      const s = await school();
      for (let n = 0; n < TIMES; n++) {
        const { id } = await recorded(s, { status: 'pending' });
        const start = (await lines(s)).length;
        const [received, edited] = await Promise.all([s.send('post', `/payments/${id}/received`, 'staff', {}), s.send('put', `/payments/${id}`, 'owner', { amount: 90 })]);
        expect(received.status).toBe(200);
        expect([200, 409]).toContain(edited.status);
        const ok = edited.status === 200;
        expect(await rowOf(id)).toMatchObject({ status: 'confirmed', amount: ok ? '90.00' : '120.00' });
        expect((await newLines(s, start)).map((l) => [l.action, l.new_value.amount])).toEqual(
          ok ? [['payment.details_changed', '90.00'], ['payment.received', '90.00']] : [['payment.received', '120.00']]
        );
      }
    });

    it('an edit that waits while the payment is confirmed is refused', async () => {
      const s = await school();
      const { id } = await recorded(s, { status: 'pending' });
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(`UPDATE payments SET status = 'confirmed' WHERE id = $1`, [id]);
        const edit = s.send('put', `/payments/${id}`, 'owner', { amount: 1 }).then((r) => r);
        await expect.poll(async () => (await pool.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%payments%' AND query NOT LIKE '%pg_stat%'`)).rows.length).toBeGreaterThan(0);
        await holder.query('COMMIT');
        expect((await edit).status).toBe(409);
      } finally {
        holder.release();
      }
      expect((await rowOf(id)).amount).toBe('120.00');
    });

    it('a fee pressed twice: one payment, one line', async () => {
      const s = await school();
      for (let n = 0; n < TIMES; n++) {
        const start = [(await lines(s)).length, (await paymentsOf(s)).length];
        const fee = await s.addFee(await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(n), from: '10:00', to: '12:00', status: 'no_show' }), 'outstanding');
        const both = await Promise.all([1, 2].map(() => s.send('post', `/fee-flags/${fee}/record-payment`, 'staff', HOW)));
        expect(both.map((r) => r.status).sort()).toEqual([200, 404]);
        expect([(await lines(s)).length, (await paymentsOf(s)).length]).toEqual(start.map((x) => x + 1));
      }
    });
  });

  it('a user who took payments is deleted: payment and line stay', async () => {
    const s = await school();
    const { id } = await recorded(s);
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = $1', [s.users.staff]);
    await pool.query('DELETE FROM users WHERE id = $1', [s.users.staff]);
    expect(await rowOf(id)).toMatchObject({ created_by: null, amount: '120.00', status: 'confirmed' });
    expect((await lines(s)).map((l) => l.actor_user_id)).toEqual([s.users.staff]);
  });
});
