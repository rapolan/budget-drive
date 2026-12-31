import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof that the right fee is marked paid, and that a fee paid to the
 * school is not lesson money (docs/ARCHITECTURE.md §67, §72). All names are made up.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: vi.fn(async () => {}), queueStudentCalendarResync: vi.fn(async () => {}),
}));

// Dec 30, 10:30 PM in Los Angeles; the server, in UTC, already has Dec 31.
const LATE_EVENING = new Date('2026-12-31T06:30:00Z');
const [TODAY, TOMORROW, PAID_ON] = ['2026-12-30', '2026-12-31', '2026-12-28'];
const RELOAD = 'Reload the page and try again.';
const NONE = '00000000-0000-4000-8000-000000000000';

type Payee = 'school' | 'instructor';
interface Pay { id: string; method?: unknown; paidOn?: unknown }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: which fee was paid, and a fee is not lesson money', () => {
  // Its own: one test puts a trigger on audit_log.
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  const schools: CorrectionSchool[] = [];

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url));
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url });
  });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: LATE_EVENING }); });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    for (const s of schools) await s.removeAll();
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  const one = async <T = Record<string, unknown>>(sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0] as T;
  const story = async () => {
    const s = await createCorrectionSchool(pool, app);
    schools.push(s);
    const named = async (name: string) => {
      const id = await s.instructor();
      await pool.query('UPDATE instructors SET full_name = $2 WHERE id = $1', [id, name]);
      return id;
    };
    await pool.query(`UPDATE instructors SET full_name = 'Tom Webb' WHERE id = $1`, [s.mine]);
    const maria = await named('Maria Lopez');
    let day = 0;
    const fee = async (studentId: string, payee: Payee, { instructorId = maria, amount = 50, reason = 'No-show' } = {}) => {
      const date = `2026-12-${String((day++ % 20) + 1).padStart(2, '0')}`;
      const lessonId = await s.lesson({ instructorId, studentId, date, from: '09:00', to: '11:00', status: 'no_show' });
      const id = await s.addFee(lessonId, 'outstanding', reason);
      await pool.query('UPDATE fee_flags SET payee = $2, amount = $3 WHERE id = $1', [id, payee, amount]);
      return id;
    };
    const mark = (studentId: string, fees: Pay[], role: Role = 'staff') => s.send('post', `/students/${studentId}/fee-flags/mark-paid`, role, { fees });
    const program = async (studentId: string, type: 'driver_training' | 'driver_education' = 'driver_training') =>
      (await one<{ id: string }>('SELECT id FROM enrollments WHERE student_id = $1 AND program_type = $2', [studentId, type])).id;
    return { s, tid: s.tenantId, maria, named, fee, mark, program, student: await s.student() };
  };
  type Story = Awaited<ReturnType<typeof story>>;

  const feeRow = (id: string) => one<{ status: string; paid_payment_id: string | null; instructor_paid_method: string | null; on: string | null }>(
    'SELECT status, paid_payment_id, instructor_paid_method, instructor_paid_on::text AS on FROM fee_flags WHERE id = $1', [id]);
  const statuses = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await feeRow(id)).status));
  const paymentRow = (id: string) => one<{ amount: string; payment_method: string; payment_type: string; status: string; day: string; enrollment_id: string }>(
    'SELECT amount, payment_method, payment_type, status, date::text AS day, enrollment_id FROM payments WHERE id = $1', [id]);
  const pay = async ({ s }: Story, studentId: string, amount: number, over: object = {}) => {
    const res = await s.send('post', '/payments', 'staff', { studentId, amount, paymentMethod: 'zelle', paymentType: 'lesson_payment', date: TODAY, status: 'confirmed', notes: '', ...over });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };
  const cash = (id: string): Pay => ({ id, method: 'cash', paidOn: PAID_ON });

  /** Everything the app says of a student's lesson money. */
  const lessonMoney = async ({ s, program }: Story, id: string) => {
    const get = async (path: string) => {
      const { status, body } = await s.send('get', path, 'owner');
      return { status, data: body.data };
    };
    const lifecycle = (await get(`/students/${id}`)).data.lifecycleStatus;
    const [record, list, enrollments, owes, credits, credit, quick, summary, preview, history] = [
      await get(`/students/${id}`), await get(`/students?status=${lifecycle}&limit=1000`), await get(`/students/${id}/enrollments`), await get('/payments/who-owes-you'),
      await get('/payments/credits-to-refund'), await get(`/payments/credits-to-refund?studentId=${id}`), await get(`/payments/student/${id}/quick-amounts`),
      await get('/payments/period-summary?all=true'), await get(`/students/${id}/close-out`), await get(`/payments/student/${id}`),
    ];
    const btw = await program(id).catch(() => null);
    return {
      balance: [record.data.balance.owed, record.data.balance.credit, record.data.balance.unknown],
      list: list.data.find((x: { id: string }) => x.id === id).paymentSummary,
      programs: enrollments.data.map((e: { id: string; paymentSummary: unknown }) => [e.id, e.paymentSummary]).sort(),
      owes: owes.data.filter((x: { studentId: string }) => x.studentId === id),
      credits: credits.data, credit: credit.data, quick,
      school: [summary.data.outstanding, summary.data.paidNotYetScheduled],
      drop: [preview.status, preview.data?.balance],
      running: history.data.filter((p: { paymentType: string }) => p.paymentType !== 'cancellation_fee').map((p: { id: string; balanceAfter: number }) => [p.id, p.balanceAfter]),
      booking: btw && (await get(`/enrollments/${btw}/payment-status?lessonCost=80`)),
    };
  };
  const received = async ({ s }: Story) => {
    const { data } = (await s.send('get', '/payments/period-summary?all=true', 'owner')).body;
    return { collected: data.collected, refunded: data.refunded, net: data.net, byMethod: data.collectedByMethod };
  };

  describe('A: only the fees that were chosen', () => {
    it('one fee; and two of one instructor, both chosen', async () => {
      const t = await story();
      const only = await t.fee(t.student, 'instructor');
      expect((await t.mark(t.student, [cash(only)])).status).toBe(200);
      expect(await feeRow(only)).toEqual({ status: 'paid_to_instructor', paid_payment_id: null, instructor_paid_method: 'cash', on: PAID_ON });
      const two = [await t.fee(t.student, 'instructor'), await t.fee(t.student, 'instructor')];
      const res = await t.mark(t.student, two.map(cash));
      expect(res.body.data.map((f: { id: string }) => f.id).sort()).toEqual([...two].sort());
      expect(await statuses(...two)).toEqual(['paid_to_instructor', 'paid_to_instructor']);
    });

    it('two instructors: Maria first, Tom still asks for his; then Tom, with his own method and day', async () => {
      const t = await story();
      const [maria, tom] = [await t.fee(t.student, 'instructor'), await t.fee(t.student, 'instructor', { instructorId: t.s.mine })];
      // Somebody else teaches next and is asked to collect: the instructor who signs in is Tom, so Maria's line is his to read.
      await t.s.lesson({ instructorId: t.s.mine, studentId: t.student, date: TOMORROW, from: '09:00', to: '11:00' });
      const collect = async () => (await t.s.send('get', `/instructors/${t.s.mine}/fees-to-collect`, 'instructor')).body.data.map((l: { owedToName: string }) => l.owedToName);
      expect(await collect()).toEqual(['Maria Lopez']);
      expect((await t.mark(t.student, [cash(tom)])).status).toBe(200);
      expect(await statuses(maria, tom)).toEqual(['outstanding', 'paid_to_instructor']);
      expect(await collect()).toEqual(['Maria Lopez']);
      expect((await t.mark(t.student, [{ id: maria, method: 'venmo', paidOn: TODAY }])).status).toBe(200);
      expect([await feeRow(maria), await feeRow(tom)]).toMatchObject([{ instructor_paid_method: 'venmo', on: TODAY }, { instructor_paid_method: 'cash', on: PAID_ON }]);
      expect(await collect()).toEqual([]);
    });

    it('one to the school and one to an instructor, together: each its own method and day', async () => {
      const t = await story();
      const [school, tom] = [await t.fee(t.student, 'school'), await t.fee(t.student, 'instructor')];
      expect((await t.mark(t.student, [{ id: school, method: 'paypal', paidOn: TODAY }, cash(tom)])).status).toBe(200);
      const paid = await feeRow(school);
      expect([paid.status, await statuses(tom)]).toEqual(['paid', ['paid_to_instructor']]);
      expect(await paymentRow(paid.paid_payment_id!)).toMatchObject({ amount: '50.00', payment_method: 'paypal', day: TODAY, status: 'confirmed' });
      expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM payments WHERE tenant_id = $1', [t.tid])).n).toBe(1);
      const lines = (await pool.query('SELECT action, subject_id FROM audit_log WHERE tenant_id = $1 AND action IN (\'payment.recorded\', \'fee_flag.paid_to_instructor\') ORDER BY action', [t.tid])).rows;
      expect(lines).toEqual([{ action: 'fee_flag.paid_to_instructor', subject_id: tom }, { action: 'payment.recorded', subject_id: paid.paid_payment_id }]);
    });

    it("the office reads what it chooses from: whose fee, its kind and the day of the missed lesson", async () => {
      const t = await story();
      await t.fee(t.student, 'instructor', { reason: 'Late cancellation (dropped: Moved away)' });
      await t.fee(t.student, 'school');
      const { data } = (await t.s.send('get', `/students/${t.student}/fee-flags`, 'staff')).body;
      expect(data.map((f: Record<string, unknown>) => [f.kind, f.lessonDate, f.owedToId, f.owedToName])).toEqual([
        ['late_cancellation', '2026-12-01', t.maria, 'Maria Lopez'], ['no_show', '2026-12-02', null, null],
      ]);
    });

    it.each(['waived', 'paid_to_instructor'])('one is %s by somebody else meanwhile: nothing is saved, and it says so', async (became) => {
      const t = await story();
      const [a, b] = [await t.fee(t.student, 'instructor'), await t.fee(t.student, 'school')];
      if (became === 'waived') await t.s.send('post', `/fee-flags/${a}/waive`, 'owner', { reason: 'Goodwill' });
      else await t.mark(t.student, [cash(a)]);
      const before = await t.s.everything();
      const res = await t.mark(t.student, [cash(b), cash(a)]);
      expect([res.status, res.body.message ?? res.body.error]).toEqual([409, "One of these fees isn't unpaid any more. Nothing was saved. Look at the fees again."]);
      expect(await t.s.everything()).toBe(before);
    });

    it("another student's fee, another school's, one that doesn't exist: the same answer, and nothing is saved", async () => {
      const [t, other] = [await story(), await story()];
      const mine = await t.fee(t.student, 'school');
      const before = [await t.s.everything(), await other.s.everything()];
      const answers = [];
      for (const id of [await t.fee(await t.s.student(), 'school'), await other.fee(other.student, 'school'), NONE]) {
        const state = [await t.s.everything(), await other.s.everything()];
        const res = await t.mark(t.student, [cash(mine), cash(id)]);
        answers.push([res.status, res.body.message ?? res.body.error]);
        expect([await t.s.everything(), await other.s.everything()]).toEqual(state);
      }
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0][0]).toBe(409);
      expect(before).toHaveLength(2);
      expect((await t.s.send('post', `/students/${other.student}/fee-flags/mark-paid`, 'staff', { fees: [cash(mine)] })).status).toBe(409);
    });

    it.each<[string, unknown]>([
      ['none chosen', []], ['not a list', 'x'], ['not an id', [{ id: 'x', method: 'cash', paidOn: PAID_ON }]], ['nothing in it', [null]],
    ])('%s: a plain 400', async (_name, fees) => {
      const t = await story();
      await t.fee(t.student, 'school');
      const before = await t.s.everything();
      const res = await t.mark(t.student, fees as Pay[]);
      expect([res.status, res.body.message ?? res.body.error]).toEqual([400, 'Choose which fee was paid.']);
      expect(await t.s.everything()).toBe(before);
    });

    it('the same fee twice in one request: 400, one payment never becomes two', async () => {
      const t = await story();
      const id = await t.fee(t.student, 'school');
      expect((await t.mark(t.student, [cash(id), cash(id)])).status).toBe(400);
      expect(await statuses(id)).toEqual(['outstanding']);
    });

    it('a page from before the update, without ids: one instructor as before; more than one owner, or the school, is refused', async () => {
      const t = await story();
      const old = (body: object) => t.s.send('post', `/students/${t.student}/fee-flags/mark-paid`, 'staff', body);
      const first = [await t.fee(t.student, 'instructor'), await t.fee(t.student, 'instructor')];
      expect((await old({ method: 'zelle', paidOn: TODAY })).status).toBe(200);
      expect(await statuses(...first)).toEqual(['paid_to_instructor', 'paid_to_instructor']);

      await t.fee(t.student, 'instructor');
      const tom = await t.fee(t.student, 'instructor', { instructorId: t.s.mine });
      const refused = async (body: object) => {
        const before = await t.s.everything();
        const res = await old(body);
        expect([res.status, res.body.message ?? res.body.error]).toEqual([409, RELOAD]);
        expect(await t.s.everything()).toBe(before);
      };
      await refused({ method: 'zelle', paidOn: TODAY });
      await refused({});
      await pool.query(`UPDATE fee_flags SET payee = 'school' WHERE id = $1`, [tom]);
      await refused({ method: 'zelle', paidOn: TODAY });
      await pool.query(`UPDATE fee_flags SET status = 'waived' WHERE student_id = $1 AND payee = 'instructor' AND status = 'outstanding'`, [t.student]);
      await refused({});
    });

    it('pressed twice at the same moment: once', async () => {
      const t = await story();
      const [school, tom] = [await t.fee(t.student, 'school'), await t.fee(t.student, 'instructor')];
      const both = await Promise.all([1, 2].map(() => t.mark(t.student, [cash(school), cash(tom)])));
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await one<{ n: number }>('SELECT count(*)::int AS n FROM payments WHERE tenant_id = $1', [t.tid])).n).toBe(1);
    });

    it('a save that fails halfway: nothing is saved', async () => {
      const t = await story();
      const fees = [await t.fee(t.student, 'school'), await t.fee(t.student, 'instructor')];
      const before = await t.s.everything();
      const name = `test_refuse_${t.tid.replaceAll('-', '')}`;
      // The second kind of line can't be written: by then the payment is.
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no line'; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.tenant_id = '${t.tid}' AND NEW.action = 'fee_flag.paid_to_instructor') EXECUTE FUNCTION ${name}()`);
      try {
        expect((await t.mark(t.student, fees.map(cash))).status).toBe(500);
        expect(await t.s.everything()).toBe(before);
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON audit_log`);
        await pool.query(`DROP FUNCTION ${name}`);
      }
      expect((await t.mark(t.student, fees.map(cash))).status).toBe(200);
    });

    it('owner, admin and staff may; viewer and instructor get 403', async () => {
      const t = await story();
      for (const role of ['owner', 'admin', 'staff'] as Role[]) expect([role, (await t.mark(t.student, [cash(await t.fee(t.student, 'school'))], role)).status]).toEqual([role, 200]);
      const id = await t.fee(t.student, 'school');
      for (const role of ['viewer', 'instructor'] as Role[]) {
        expect([role, (await t.mark(t.student, [cash(id)], role)).status]).toEqual([role, 403]);
        expect([role, (await t.s.send('post', `/fee-flags/${id}/record-payment`, role, { method: 'cash', paidOn: TODAY })).status]).toEqual([role, 403]);
      }
      expect(await statuses(id)).toEqual(['outstanding']);
    });
  });

  describe('C: how and when the school was paid', () => {
    const both = (t: Story, id: string) => [
      (method: unknown, paidOn: unknown) => t.mark(t.student, [{ id, method, paidOn }]),
      (method: unknown, paidOn: unknown) => t.s.send('post', `/fee-flags/${id}/record-payment`, 'staff', { method, paidOn }),
    ];
    it('each of the six methods is saved as it was chosen, on the day it was paid, also from "Record payment"', async () => {
      const t = await story();
      for (const method of ['cash', 'check', 'credit', 'zelle', 'venmo', 'paypal']) for (const way of [0, 1]) {
        const id = await t.fee(t.student, 'school');
        expect((await both(t, id)[way](method, PAID_ON)).status).toBe(200);
        expect(await paymentRow((await feeRow(id)).paid_payment_id!)).toMatchObject({ payment_method: method, day: PAID_ON, payment_type: 'cancellation_fee' });
      }
      const { data } = (await t.s.send('get', `/students/${t.student}/fee-flags/history`, 'owner')).body;
      expect(new Set(data.map((f: { paidOn: string }) => f.paidOn))).toEqual(new Set([PAID_ON]));
    });

    it.each<[string, unknown, unknown, RegExp]>([
      ['no method', undefined, PAID_ON, /^Choose how it was paid/], ['null', null, PAID_ON, /^Choose how it was paid/], ['a made-up one', 'shells', PAID_ON, /^Choose how it was paid/],
      ["an instructor's", 'other', PAID_ON, /^Choose how it was paid/], ['one of BSV', 'bsv', PAID_ON, /^Choose how it was paid/], ['a list', ['cash'], PAID_ON, /^Choose how it was paid/],
      ['no date', 'cash', undefined, /^Enter the date it was paid/], ['an empty date', 'cash', '', /^Enter the date it was paid/], ["a date that doesn't exist", 'cash', '2026-02-30', /^Enter the date it was paid/],
      ['a time', 'cash', '2026-12-28T10:00:00Z', /^Enter the date it was paid/], ["the school's tomorrow", 'cash', TOMORROW, /^The paid date cannot be in the future/],
    ])('%s: refused with a plain sentence, never saved as cash', async (_name, method, paidOn, words) => {
      const t = await story();
      const id = await t.fee(t.student, 'school');
      const before = await t.s.everything();
      for (const send of both(t, id)) {
        const res = await send(method, paidOn);
        expect(res.status).toBe(400);
        expect(res.body.message ?? res.body.error).toMatch(words);
        expect(await t.s.everything()).toBe(before);
      }
    });

    it('a method of Record Payment is not one an instructor was paid with', async () => {
      const t = await story();
      const id = await t.fee(t.student, 'instructor');
      expect((await t.mark(t.student, [{ id, method: 'check', paidOn: TODAY }])).status).toBe(400);
      expect((await t.mark(t.student, [{ id, method: 'other', paidOn: TODAY }])).status).toBe(200);
    });
  });

  describe('B: a fee is not lesson money', () => {
    /** Everyone the money can be different for. */
    const students: Record<string, (t: Story) => Promise<void>> = {
      'with credit': async (t) => { await pool.query('UPDATE enrollments SET total_cost = 200 WHERE student_id = $1', [t.student]); await pay(t, t.student, 470); },
      'who owes': async (t) => {
        await pool.query('UPDATE lessons SET cost = 120 WHERE id = $1', [await t.s.lesson({ instructorId: t.s.mine, studentId: t.student, date: '2026-12-22', from: '09:00', to: '11:00', status: 'completed' })]);
        await pay(t, t.student, 20);
      },
      'at exactly $0': async (t) => { await pool.query('UPDATE enrollments SET total_cost = 200 WHERE student_id = $1', [t.student]); await pay(t, t.student, 200); },
      'with an unknown cost': async (t) => { await pay(t, t.student, 90); },
      'with two programs': async (t) => {
        await pool.query('UPDATE enrollments SET total_cost = 300 WHERE student_id = $1', [t.student]);
        await pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost) VALUES ($1, $2, 'driver_education', 'active', 30, 75)`, [t.tid, t.student]);
        await pay(t, t.student, 100);
      },
      'with driver education only now': async (t) => {
        await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now(), total_cost = 0 WHERE student_id = $1`, [t.student]);
        await pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost) VALUES ($1, $2, 'driver_education', 'active', 30, 75)`, [t.tid, t.student]);
        await pay(t, t.student, 40);
      },
      dropped: async (t) => { await pay(t, t.student, 90); await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE student_id = $1`, [t.student]); },
      archived: async (t) => {
        await pool.query('UPDATE enrollments SET total_cost = 200 WHERE student_id = $1', [t.student]);
        await pay(t, t.student, 200);
        await pool.query(`UPDATE enrollments SET status = 'completed', completed = true, completed_at = now() WHERE student_id = $1`, [t.student]);
        await pool.query('UPDATE students SET archived_at = now() WHERE id = $1', [t.student]);
      },
    };

    it.each(Object.entries(students))('a student %s: every balance is the same as before the fee was paid', async (_name, prepare) => {
      const t = await story();
      const id = await t.fee(t.student, 'school');
      await prepare(t);
      const before = await lessonMoney(t, t.student);
      const was = await received(t);
      const res = await t.mark(t.student, [{ id, method: 'zelle', paidOn: TODAY }]);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await lessonMoney(t, t.student)).toEqual(before);
      // It is money the school received.
      const now = await received(t);
      expect([now.collected.amount - was.collected.amount, now.collected.count - was.collected.count, now.net - was.net]).toEqual([50, 1, 50]);
      expect(now.byMethod.find((m: { paymentMethod: string }) => m.paymentMethod === 'zelle').amount).toBe((was.byMethod.find((m: { paymentMethod: string }) => m.paymentMethod === 'zelle')?.amount ?? 0) + 50);
    });

    /** $200 of lessons, $470 paid: $270 credit. The $50 fee is paid. */
    const withFee = async () => {
      const t = await story();
      await students['with credit'](t);
      const lesson = (await one<{ id: string }>('SELECT id FROM payments WHERE tenant_id = $1', [t.tid])).id;
      const feeId = await t.fee(t.student, 'school');
      const before = await lessonMoney(t, t.student);
      expect(before.balance).toEqual([0, 270, false]);
      expect((await t.mark(t.student, [cash(feeId)])).status).toBe(200);
      return { ...t, t, lesson, feeId, before, paymentId: (await feeRow(feeId)).paid_payment_id! };
    };

    it('refunded in part, then voided: the lesson money never moves, and the fee stays paid, as today', async () => {
      const { t, s, student, before, paymentId, feeId } = await withFee();
      expect((await s.send('post', `/payments/${paymentId}/adjustments`, 'owner', { adjustmentType: 'refund', amount: 20, reasonCode: 'overpaid', note: null, refundMethod: 'cash' })).status).toBe(201);
      expect(await lessonMoney(t, student)).toEqual(before);
      expect((await received(t)).refunded.amount).toBe(20);
      expect((await s.send('post', `/payments/${paymentId}/adjustments`, 'owner', { adjustmentType: 'void', reasonCode: 'entered_in_error', note: null })).status).toBe(201);
      expect(await lessonMoney(t, student)).toEqual(before);
      expect((await received(t)).refunded.amount).toBe(50);
      expect(await statuses(feeId)).toEqual(['paid']);
    });

    it('corrected, and corrected again: the new payment is the fee too', async () => {
      const { t, s, student, before, paymentId } = await withFee();
      let id = paymentId;
      for (const [amount, paymentMethod] of [[60, 'check'], [55, 'venmo']] as const) {
        const res = await s.send('post', `/payments/${id}/correct`, 'owner', { amount, date: TODAY, paymentMethod, referenceNumber: null, note: 'typo' });
        expect(res.status).toBe(201);
        id = res.body.data.correctedPayment.id;
        expect(await lessonMoney(t, student)).toEqual(before);
      }
      const { data } = (await s.send('get', `/payments/student/${student}`, 'staff')).body;
      expect(data.map((p: { feeKind: string | null }) => p.feeKind).sort()).toEqual(['no_show', 'no_show', 'no_show', null]);
    });

    it('an ordinary payment is never taken for one, also with the type of a fee; its correction neither', async () => {
      const { t, s, student, lesson } = await withFee();
      const id = await pay(t, student, 10, { paymentType: 'cancellation_fee' });
      expect((await lessonMoney(t, student)).balance).toEqual([0, 280, false]);
      expect((await s.send('post', `/payments/${lesson}/correct`, 'owner', { amount: 400, date: TODAY, paymentMethod: 'cash', referenceNumber: null, note: 'typo' })).status).toBe(201);
      expect((await lessonMoney(t, student)).balance).toEqual([0, 210, false]);
      expect((await s.send('get', `/payments/${id}`, 'staff')).body.data.feeKind).toBeNull();
    });

    it('Refund credit does not offer it, and refuses it, from staff who ask as well', async () => {
      const { t, s, student, lesson, paymentId } = await withFee();
      const offered = (await s.send('get', `/payments/credits-to-refund?studentId=${student}`, 'owner')).body.data;
      expect(offered[0].enrollments[0].payments.map((p: { paymentId: string }) => p.paymentId)).toEqual([lesson]);
      const refund = (id: string) => [{ paymentId: id, amount: 10, refundMethod: 'cash' }];
      const before = await s.everything();
      const answers = [
        await s.send('post', `/students/${student}/refund-credit`, 'owner', { reasonCode: 'overpaid', note: null, refunds: [...refund(lesson), ...refund(paymentId)] }),
        await s.send('post', '/approvals', 'staff', { requestType: 'credit_refund', subjectId: student, amount: null, reasonCode: 'overpaid', note: null, details: { refunds: refund(paymentId) } }),
      ];
      for (const res of answers) {
        expect(res.status).toBe(400);
        expect(res.body.message ?? res.body.error).toBe("That payment was for a fee, not for lessons. Refund it from the payment itself.");
      }
      expect(await s.everything()).toBe(before);
      expect((await s.send('post', `/students/${student}/refund-credit`, 'owner', { reasonCode: 'overpaid', note: null, refunds: refund(lesson) })).status).toBe(201);
      expect((await lessonMoney(t, student)).balance).toEqual([0, 260, false]);
    });

    it('named as a fee in the lists, the history, the receipt and the export; the figures of the program without it', async () => {
      const { s, student, lesson, paymentId } = await withFee();
      for (const path of ['/payments', `/payments/student/${student}`, '/payments/status/confirmed']) {
        const { data } = (await s.send('get', path, 'staff')).body;
        expect(data.map((p: { id: string; feeKind: string }) => [p.id, p.feeKind]).sort()).toEqual([[lesson, null], [paymentId, 'no_show']].sort());
      }
      expect((await s.send('get', '/payments/method/cash', 'staff')).body.data).toMatchObject([{ id: paymentId, feeKind: 'no_show' }]);
      expect((await s.send('get', `/payments/${paymentId}/receipt`, 'staff')).body.data).toMatchObject({ feeKind: 'no_show', amount: 50, enrollmentTotalPaid: 470, enrollmentCreditBalance: 270 });
      expect((await s.send('get', `/payments/${lesson}/receipt`, 'staff')).body.data).toMatchObject({ feeKind: null, enrollmentTotalPaid: 470, enrollmentCreditBalance: 270 });
      const csv = (await s.send('get', '/payments/export?all=true', 'owner')).text.split('\r\n').map((l) => l.split(','));
      expect(csv[0].at(-1)).toBe('For');
      expect(csv.slice(1).map((l) => [l[3], l.at(-1)]).sort()).toEqual([['470.00', ''], ['50.00', 'No-show fee']]);
      expect(csv.slice(1).reduce((sum, l) => sum + Number(l[3]), 0)).toBe(520);
    });

    it('paid before this change (as cash, today, on the active program): right without a change in the database', async () => {
      const t = await story();
      await students['who owes'](t);
      const id = await t.fee(t.student, 'school');
      const before = await lessonMoney(t, t.student);
      const payment = await one<{ id: string }>(
        `INSERT INTO payments (tenant_id, enrollment_id, amount, payment_method, payment_type, date, status, notes) VALUES ($1, $2, 50, 'cash', 'cancellation_fee', '2026-11-03', 'confirmed', 'No-show') RETURNING id`,
        [t.tid, await t.program(t.student)]);
      await pool.query(`UPDATE fee_flags SET status = 'paid', paid_payment_id = $2, paid_at = now() WHERE id = $1`, [id, payment.id]);
      const stored = await t.s.everything();
      expect(before.balance).toEqual([100, 0, false]);
      expect(await lessonMoney(t, t.student)).toEqual(before);
      expect((await received(t)).collected).toEqual({ amount: 70, count: 2 });
      expect(await t.s.everything()).toBe(stored);
    });

    it('a fee paid on driver education never decides where the next payment goes', async () => {
      const t = await story();
      const id = await t.fee(t.student, 'school', { amount: 75 });
      await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now(), total_cost = 0 WHERE student_id = $1`, [t.student]);
      const de = async (created: string) => (await one<{ id: string }>(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required, total_cost, created_at) VALUES ($1, $2, 'driver_education', $4, 30, 75, $3) RETURNING id`,
        [t.tid, t.student, created, created < '2026-06' ? 'active' : 'completed'])).id;
      const [open] = [await de('2026-01-05'), await de('2026-08-05')];
      await pool.query(`INSERT INTO payments (tenant_id, enrollment_id, amount, payment_method, payment_type, date, status) SELECT $1, id, 75, 'cash', 'lesson_payment', '2026-08-06', 'confirmed' FROM enrollments WHERE student_id = $2 AND status = 'completed'`, [t.tid, t.student]);
      const stray = await one<{ id: string }>(`INSERT INTO payments (tenant_id, enrollment_id, amount, payment_method, payment_type, date, status) VALUES ($1, $2, 75, 'cash', 'cancellation_fee', '2026-08-06', 'confirmed') RETURNING id`, [t.tid, open]);
      await pool.query(`UPDATE fee_flags SET status = 'paid', paid_payment_id = $2 WHERE id = $1`, [id, stray.id]);
      expect((await paymentRow(await pay(t, t.student, 30))).enrollment_id).toBe(open);
    });
  });

  it('D: what an instructor receives of their own fee, field by field', async () => {
    const t = await story();
    const id = await t.fee(t.student, 'instructor', { instructorId: t.s.mine, reason: 'Late cancellation (dropped: Moved away)' });
    await pool.query(`UPDATE students SET phone = '555-0142' WHERE id = $1`, [t.student]);
    const lessonId = (await one<{ lesson_id: string }>('SELECT lesson_id FROM fee_flags WHERE id = $1', [id])).lesson_id;
    const wanted = {
      id, studentId: t.student, studentName: 'Fake Student', studentPhone: '555-0142', lessonId, lessonDate: '2026-12-01',
      kind: 'late_cancellation', reason: 'late_cancellation', amount: 50, status: 'outstanding', waivedOn: null, paidOn: null, paidMethod: null,
    };
    const own = await t.s.send('get', `/instructors/${t.s.mine}/fee-flags`, 'instructor');
    expect(own.body).toEqual({ success: true, data: [wanted] });
    const earnings = await t.s.send('get', `/instructors/${t.s.mine}/earnings?startDate=2026-12-01&endDate=2026-12-31`, 'instructor');
    expect(earnings.body.data.feeFlags).toEqual([wanted]);
    expect(own.text + earnings.text).not.toMatch(/dropped|Moved away/i);
    // The office still reads the whole text.
    expect((await t.s.send('get', `/instructors/${t.s.mine}/fee-flags`, 'owner')).body.data[0].reason).toBe('Late cancellation (dropped: Moved away)');
  });
});
