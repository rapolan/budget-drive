import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof that correcting a lesson never leaves a second or a
 * leftover fee (docs/ARCHITECTURE.md §107). Bodies are what
 * lessonsApi.complete/noShow/cancel send. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const outside = vi.hoisted(() => ({ google: vi.fn(), googleStudent: vi.fn(), failWaiver: 0 }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: outside.google, queueStudentCalendarResync: outside.googleStudent,
}));
// The waiver's own audit line, made to fail on demand.
vi.mock('../services/auditService', async (original) => {
  const actual = await original<typeof import('../services/auditService')>();
  return {
    ...actual,
    recordAudit: async (...args: Parameters<typeof actual.recordAudit>) => {
      if (outside.failWaiver > 0 && args[0].action === 'fee_flag.waived' && --outside.failWaiver === 0) throw new Error('fake waiver failure');
      return actual.recordAudit(...args);
    },
  };
});

const DAY = '2026-03-10';
const FIX = { allowCorrection: true };
const WAIVE = { allowCorrection: true, waiveFee: true };
const LIVE = ['outstanding', 'paid', 'paid_to_instructor', 'cleared'];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: fees when a lesson is corrected', () => {
  let pool: Pool;
  let app: import('express').Express;
  const schools: CorrectionSchool[] = [];
  const school = async (options?: Parameters<typeof createCorrectionSchool>[2]) => {
    const made = await createCorrectionSchool(pool, app, options);
    schools.push(made);
    return made;
  };
  const lessonIn = async (s: CorrectionSchool, status = 'scheduled', date = DAY) =>
    s.lesson({ instructorId: s.mine, studentId: await s.student(), date, from: '10:00', to: '12:00', status });
  const statuses = async (s: CorrectionSchool, id: string) => (await s.fees(id)).map((f) => f.status);

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });
  beforeEach(() => {
    outside.google.mockReset().mockResolvedValue(undefined);
    outside.googleStudent.mockReset().mockResolvedValue(undefined);
    outside.failWaiver = 0;
  });
  afterAll(async () => {
    for (const s of schools) await s.removeAll();
    await pool.end();
  });

  describe('one fee for each lesson', () => {
    it('back and forth, waived each time: no unpaid fee at the end', async () => {
      const s = await school();
      const id = await lessonIn(s, 'completed');
      for (let n = 0; n < 2; n++) {
        expect((await s.mark(id, 'no-show', FIX)).status).toBe(200);
        expect((await s.fees(id)).filter((f) => f.status === 'outstanding')).toHaveLength(1);
        expect((await s.mark(id, 'complete', WAIVE)).status).toBe(200);
      }
      expect((await s.row(id)).status).toBe('completed');
      expect(await statuses(s, id)).toEqual(['waived', 'waived']);
    });

    it('back and forth, never waived: exactly one unpaid fee', async () => {
      const s = await school();
      const id = await lessonIn(s, 'completed');
      for (const action of ['no-show', 'complete', 'no-show', 'complete'] as const) {
        expect((await s.mark(id, action, FIX)).status).toBe(200);
      }
      expect((await s.row(id)).status).toBe('completed');
      expect(await statuses(s, id)).toEqual(['outstanding']);
    });

    it.each(LIVE)('a fee that is %s: no second one, and it stays exactly as it was', async (status) => {
      const s = await school({ payee: status === 'paid_to_instructor' ? 'instructor' : 'school' });
      const id = await lessonIn(s, 'completed');
      await s.addFee(id, status);
      const before = await s.fees(id);
      expect((await s.mark(id, 'no-show', FIX)).status).toBe(200);
      expect(await s.fees(id)).toEqual(before);
    });

    it('a waived fee does not count: marked no-show again, the fee is back', async () => {
      const s = await school();
      const id = await lessonIn(s, 'completed');
      await s.addFee(id, 'waived');
      await s.mark(id, 'no-show', FIX);
      expect((await statuses(s, id)).sort()).toEqual(['outstanding', 'waived']);
    });

    it('a late-cancellation fee, then no-show: one fee', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      const id = await lessonIn(s, 'scheduled', soon);
      expect((await s.mark(id, 'cancel', { allowCorrection: false })).status).toBe(200);
      expect((await s.fees(id)).map((f) => f.reason)).toEqual(['Late cancellation']);
      expect((await s.mark(id, 'no-show', FIX)).status).toBe(200);
      expect((await s.fees(id)).map((f) => [f.reason, f.status])).toEqual([['Late cancellation', 'outstanding']]);
    });

    it('a scheduled lesson that has a fee already, cancelled late: still one fee', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      const id = await lessonIn(s, 'scheduled', soon);
      await s.mark(id, 'no-show', { allowCorrection: false });
      // An edit could put a lesson back on the schedule until §107 closed that, so there may be some.
      expect((await s.send('put', `/lessons/${id}`, 'owner', { status: 'scheduled' })).status).toBe(409);
      await pool.query(`UPDATE lessons SET status = 'scheduled' WHERE id = $1`, [id]);
      expect((await s.mark(id, 'cancel', { allowCorrection: false })).status).toBe(200);
      expect((await s.fees(id)).map((f) => f.reason)).toEqual(['No-show']);
    });

    it('drop student: a lesson that already has a fee gets no late-cancellation fee on top', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const studentId = await s.student();
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      const id = await s.lesson({ instructorId: s.mine, studentId, date: soon, from: '10:00', to: '12:00' });
      await s.addFee(id, 'outstanding');
      const preview = (await s.send('get', `/students/${studentId}/close-out`, 'owner')).body.data;
      const closeOut = await import('../services/closeOutService');
      const result = await closeOut.closeOutStudent(s.tenantId, studentId, s.users.owner, {
        reasonCode: 'moved_away', note: null, expectedOutstanding: preview.totalOwed, expectedCredit: preview.totalCredit,
        expectedFutureLessonIds: [id], lateFeeLessonIds: [id], notifyStudent: false,
      } as never);
      expect(result.feeFlagsCreated).toBe(0);
      expect((await s.fees(id)).map((f) => f.reason)).toEqual(['No-show']);
    });

    it.each([false, true])('20 no-show requests at once (allowCorrection: %s): one fee, one alert', async (allowCorrection) => {
      const s = await school();
      const id = await lessonIn(s);
      const codes = (await Promise.all(Array.from({ length: 20 }, () => s.mark(id, 'no-show', { allowCorrection })))).map((r) => r.status);
      expect(codes.sort()).toEqual(allowCorrection ? Array(20).fill(200) : [200, ...Array(19).fill(409)]);
      expect(await s.fees(id)).toHaveLength(1);
      expect(await s.count('notifications')).toBe(1);
    });

    it('a no-show and a cancel at once: one wins, the other gets the usual 409', async () => {
      const s = await school();
      for (let n = 0; n < 20; n++) {
        const id = await lessonIn(s);
        const answers = await Promise.all([s.mark(id, 'no-show', { allowCorrection: false }), s.mark(id, 'cancel', { allowCorrection: false })]);
        expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(answers.find((r) => r.status === 409)!.body.error).toMatch(/^Lesson is already (no show|cancelled) and cannot be transitioned again$/);
        expect(await s.fees(id)).toHaveLength((await s.row(id)).status === 'no_show' ? 1 : 0);
      }
    });

    it('two corrections at once, both waiving: the fee is waived once', async () => {
      const s = await school();
      for (let n = 0; n < 10; n++) {
        const id = await lessonIn(s, 'scheduled', `2026-03-${10 + n}`);
        await s.mark(id, 'no-show', { allowCorrection: false });
        const codes = (await Promise.all([s.mark(id, 'complete', WAIVE), s.mark(id, 'complete', WAIVE, 'admin')])).map((r) => r.status);
        expect(codes.sort()).toEqual([200, 409]);
        expect(await statuses(s, id)).toEqual(['waived']);
      }
      expect(await s.count('approval_requests')).toBe(10);
    });

    it('marking while the student is being dropped never deadlocks', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const closeOut = await import('../services/closeOutService');
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      for (let n = 0; n < 15; n++) {
        const studentId = await s.student();
        const id = await s.lesson({ instructorId: s.mine, studentId, date: soon, from: '10:00', to: '12:00' });
        const [marked, dropped] = await Promise.allSettled([
          s.mark(id, 'no-show', { allowCorrection: false }),
          closeOut.closeOutStudent(s.tenantId, studentId, s.users.owner, {
            reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0,
            expectedFutureLessonIds: [id], lateFeeLessonIds: [], notifyStudent: false,
          } as never),
        ]);
        const { status } = await s.row(id);
        expect((marked as PromiseFulfilledResult<{ status: number }>).value.status).toBe(status === 'no_show' ? 200 : 409);
        if (dropped.status === 'rejected') expect(dropped.reason.statusCode).toBe(409);
        // Never a no-show whose fee was quietly lost.
        expect(await s.fees(id)).toHaveLength(status === 'no_show' ? 1 : 0);
      }
    });
  });

  describe('correcting to the status it already has', () => {
    it.each([['completed', 'complete'], ['no_show', 'no-show'], ['cancelled', 'cancel']] as const)('%s: nothing changes', async (status, action) => {
      const s = await school({ windowHours: 24 * 400 });
      const id = await lessonIn(s, status);
      const before = await s.everything();
      const res = await s.mark(id, action, FIX, 'staff');
      expect([res.status, res.body.data.id, res.body.data.status]).toEqual([200, id, status]);
      expect(await s.everything()).toBe(before);
      expect(outside.google).not.toHaveBeenCalled();
      expect(outside.googleStudent).not.toHaveBeenCalled();
    });
  });

  describe('waiveFee', () => {
    it.each([['complete', 'completed'], ['cancel', 'cancelled']] as const)('%s: every unpaid fee of the lesson is waived by the usual path', async (action, status) => {
      const s = await school();
      const id = await lessonIn(s, 'no_show');
      const other = await lessonIn(s, 'no_show', '2026-03-11');
      const flags = [await s.addFee(id, 'outstanding'), await s.addFee(id, 'outstanding'), await s.addFee(other, 'outstanding')];
      expect((await s.mark(id, action, WAIVE, 'admin')).status).toBe(200);

      expect((await s.row(id)).status).toBe(status);
      const reason = `Corrected from no-show to ${status}`;
      expect((await s.fees(id)).map((f) => [f.status, f.waived_by, f.waived_reason])).toEqual(Array(2).fill(['waived', s.users.admin, reason]));
      expect(await statuses(s, other)).toEqual(['outstanding']);

      const requests = (await pool.query(
        `SELECT subject_id, request_type, status, direct, requested_by, decided_by, note, amount FROM approval_requests WHERE tenant_id = $1`, [s.tenantId])).rows;
      expect(requests.map((r) => r.subject_id).sort()).toEqual(flags.slice(0, 2).sort());
      for (const r of requests) {
        expect(r).toMatchObject({ request_type: 'fee_waiver', status: 'approved', direct: true, requested_by: s.users.admin, decided_by: s.users.admin, note: reason, amount: '50.00' });
      }
      const audit = (await pool.query(`SELECT action, actor_user_id, subject_id, old_value, new_value FROM audit_log WHERE tenant_id = $1 AND action = 'fee_flag.waived'`, [s.tenantId])).rows;
      expect(audit.map((a) => a.subject_id).sort()).toEqual(flags.slice(0, 2).sort());
      expect(audit[0]).toMatchObject({ actor_user_id: s.users.admin, old_value: { status: 'outstanding' }, new_value: { status: 'waived' } });
      expect((await pool.query(`SELECT 1 FROM audit_log WHERE tenant_id = $1 AND action = 'approval.approved'`, [s.tenantId])).rows).toHaveLength(2);
    });

    it.each(['paid', 'paid_to_instructor', 'cleared', 'waived'])('a fee that is %s is never changed', async (status) => {
      const s = await school({ payee: status === 'paid_to_instructor' ? 'instructor' : 'school' });
      const id = await lessonIn(s, 'no_show');
      await s.addFee(id, status);
      const before = await s.fees(id);
      expect((await s.mark(id, 'complete', WAIVE)).status).toBe(200);
      expect(await s.fees(id)).toEqual(before);
      expect(await s.count('approval_requests')).toBe(0);
    });

    it.each([undefined, null, false])('%s: the lesson changes and the fee stays', async (waiveFee) => {
      const s = await school();
      for (const role of ['owner', 'staff'] as const) {
        const id = await lessonIn(s, 'no_show');
        await s.addFee(id, 'outstanding');
        expect((await s.mark(id, 'complete', { allowCorrection: true, waiveFee }, role)).status).toBe(200);
        expect((await s.row(id)).status).toBe('completed');
        expect(await statuses(s, id)).toEqual(['outstanding']);
        await pool.query('DELETE FROM lessons WHERE id = $1', [id]);
      }
    });

    it.each(['staff', 'instructor', 'viewer'] as const)('as %s: 403 and nothing changes', async (role) => {
      const s = await school();
      const id = await lessonIn(s, 'no_show');
      await s.addFee(id, 'outstanding');
      const before = await s.everything();
      for (const [action, body] of [['complete', { ...WAIVE, ...(role === 'instructor' && { instructorNote: null }) }], ['cancel', { ...WAIVE, ...(role === 'instructor' && { cancelReason: 'student_requested' }) }]] as const) {
        expect((await s.mark(id, action, body, role)).status).toBe(403);
      }
      expect(await s.everything()).toBe(before);
    });

    it('without allowCorrection, or on a lesson that is not a no-show: refused, nothing changes', async () => {
      const s = await school();
      const noShow = await lessonIn(s, 'no_show');
      const done = await lessonIn(s, 'completed', '2026-03-11');
      const open = await lessonIn(s, 'scheduled', '2026-03-12');
      const off = await lessonIn(s, 'cancelled', '2026-03-13');
      for (const id of [noShow, done, open, off]) await s.addFee(id, 'outstanding');
      const before = await s.everything();
      for (const action of ['complete', 'cancel'] as const) {
        expect((await s.mark(noShow, action, { allowCorrection: false, waiveFee: true })).status).toBe(400);
        expect((await s.mark(noShow, action, { waiveFee: true })).status).toBe(400);
        for (const id of [done, open, off]) expect((await s.mark(id, action, WAIVE)).status).toBe(409);
      }
      expect(await s.everything()).toBe(before);
    });

    it.each([['true'], [1], [0], [''], [[]], [{}]])('%j is not a boolean: 400, nothing changes', async (waiveFee) => {
      const s = await school();
      const id = await lessonIn(s, 'no_show');
      await s.addFee(id, 'outstanding');
      const before = await s.everything();
      for (const action of ['complete', 'cancel'] as const) {
        expect((await s.mark(id, action, { allowCorrection: true, waiveFee })).status).toBe(400);
      }
      expect(await s.everything()).toBe(before);
    });

    it('a failure in the second waiver leaves the lesson and both fees as they were', async () => {
      const s = await school();
      for (const action of ['complete', 'cancel'] as const) {
        const id = await lessonIn(s, 'no_show', action === 'complete' ? DAY : '2026-03-11');
        await s.addFee(id, 'outstanding');
        await s.addFee(id, 'outstanding');
        const before = await s.everything();
        outside.failWaiver = 2;
        expect((await s.mark(id, action, WAIVE)).status).toBe(500);
        expect(await s.everything()).toBe(before);
        expect(outside.google).not.toHaveBeenCalled();
      }
    });

    it("another school's lesson: 404, nothing changes", async () => {
      const [a, b] = [await school(), await school()];
      const id = await lessonIn(a, 'no_show');
      await a.addFee(id, 'outstanding');
      const before = await a.everything();
      for (const action of ['complete', 'cancel'] as const) expect((await b.mark(id, action, WAIVE)).status).toBe(404);
      expect((await b.mark(id, 'no-show', FIX)).status).toBe(404);
      expect(await a.everything()).toBe(before);
    });
  });

  describe('unchanged amounts, payee and rules', () => {
    it.each(['school', 'instructor'] as const)('a normal no-show: one unpaid $50 fee owed to the %s', async (payee) => {
      const s = await school({ payee });
      const id = await lessonIn(s);
      await s.mark(id, 'no-show', { allowCorrection: false }, 'staff');
      expect((await s.fees(id)).map((f) => [f.amount, f.reason, f.status, f.payee])).toEqual([['50.00', 'No-show', 'outstanding', payee]]);
      expect((await s.row(id)).reviewed_by).toBe(s.users.staff);
      expect((await s.mark(id, 'complete', WAIVE)).status).toBe(200);
      expect((await s.fees(id)).map((f) => [f.status, f.payee])).toEqual([['waived', payee]]);
    });

    it('a $0 fee: none, normally or after a correction', async () => {
      const s = await school({ fee: 0 });
      const id = await lessonIn(s);
      await s.mark(id, 'no-show', { allowCorrection: false });
      await s.mark(id, 'complete', FIX);
      await s.mark(id, 'no-show', FIX);
      expect(await s.fees(id)).toEqual([]);
    });

    it('no-show corrected to cancelled adds no late-cancellation fee, also after a waiver', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      const kept = await lessonIn(s, 'scheduled', soon);
      await s.mark(kept, 'no-show', { allowCorrection: false });
      await s.mark(kept, 'cancel', FIX);
      expect((await s.fees(kept)).map((f) => [f.reason, f.status])).toEqual([['No-show', 'outstanding']]);

      await s.mark(kept, 'no-show', FIX);
      await s.mark(kept, 'cancel', WAIVE);
      expect((await s.fees(kept)).map((f) => [f.reason, f.status])).toEqual([['No-show', 'waived']]);
    });

    it('a late cancellation: a fee, but not when the instructor or the school cancelled', async () => {
      const s = await school({ windowHours: 24 * 400 });
      const soon = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
      const [asked, ours] = [await lessonIn(s, 'scheduled', soon), await lessonIn(s, 'scheduled', soon)];
      await s.mark(asked, 'cancel', { allowCorrection: false, cancelReason: 'student_requested' }, 'instructor');
      await s.mark(ours, 'cancel', { allowCorrection: false, cancelReason: 'instructor_or_school' }, 'instructor');
      expect((await s.fees(asked)).map((f) => f.reason)).toEqual(['Late cancellation']);
      expect(await s.fees(ours)).toEqual([]);
    });
  });
});
