import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of the logbook of lessons (docs/ARCHITECTURE.md §107):
 * every change of a lesson writes exactly one line in audit_log, in the same
 * transaction, with facts only; and a finished lesson is closed.
 * Bodies are the app's own: SmartBookingForm, LessonDetailsPanel, MarkLessonDialog.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

vi.mock('../services/lessonInviteService', () => ({ default: { sendLessonInviteForLesson: async () => false } }));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: async () => undefined, queueStudentCalendarResync: async () => undefined,
  removeLessonEventFromInstructorCalendar: async () => undefined,
}));

const day = (n: number) => new Date(Date.UTC(2027, 7, 1 + n)).toISOString().slice(0, 10);
const FINISHED = ['completed', 'no_show', 'cancelled'] as const;
// Marked texts: none of them may ever turn up in a line.
const SECRET = { address: '77 Zebrawood Lane, Chula Vista', note: 'Xylophone gate code', name: 'Quillon Marked', phone: '555-0177', instructorNote: 'Velvet clutch' };

interface Line { action: string; actor_user_id: string | null; subject_id: string; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the logbook of lessons', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let lessons: typeof import('../services/lessonService');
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
    lessons = await import('../services/lessonService');
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: own.url });
  });
  beforeEach(async () => { await pool.query('DROP TRIGGER IF EXISTS test_refuse_audit ON audit_log'); });
  afterAll(async () => {
    await pool.query('DROP TRIGGER IF EXISTS test_refuse_audit ON audit_log');
    await pool.query('DROP FUNCTION IF EXISTS test_refuse_audit()');
    for (const s of schools) await s.removeAll();
    await pool.end();
    await appPool.end();
    await own.drop();
  });

  /** Lines about lessons, oldest first. */
  const lines = async (s: CorrectionSchool, lessonId?: string): Promise<Line[]> => (await pool.query(
    `SELECT action, actor_user_id, subject_id, old_value, new_value FROM audit_log
      WHERE tenant_id = $1 AND subject_type = 'lesson' AND ($2::uuid IS NULL OR subject_id = $2) ORDER BY created_at, id`,
    [s.tenantId, lessonId ?? null]
  )).rows;
  const enrollmentOf = async (studentId: string) => (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [studentId])).rows[0].id;

  const booking = (l: { instructorId: string; studentId: string; date?: string; from?: string; to?: string }) => ({
    studentId: l.studentId, instructorId: l.instructorId, vehicleId: null, date: l.date ?? day(0), startTime: `${l.from ?? '10:00'}:00`, endTime: `${l.to ?? '12:00'}:00`,
    duration: 120, lessonType: 'behind_wheel', cost: 80, pickupAddress: SECRET.address, notes: SECRET.note, lessonNumber: 1,
  });
  const booked = async (s: CorrectionSchool, l: Partial<Parameters<typeof booking>[0]> = {}) => {
    const [instructorId, studentId] = [l.instructorId ?? await s.instructor(), l.studentId ?? await s.student()];
    const res = await s.send('post', '/lessons', 'staff', booking({ ...l, instructorId, studentId }));
    expect(res.status).toBe(201);
    return { id: res.body.data.id as string, instructorId, studentId };
  };
  const finished = async (s: CorrectionSchool, status: typeof FINISHED[number], date = day(0)) =>
    s.lesson({ instructorId: s.mine, studentId: await s.student(), date, from: '10:00', to: '12:00', status });

  describe('one line for each change', () => {
    it('booked: who, and every fact', async () => {
      const s = await school();
      const car = await s.car();
      const { id, instructorId, studentId } = await booked(s);
      expect(await lines(s)).toEqual([{
        action: 'lesson.booked', actor_user_id: s.users.staff, subject_id: id, old_value: null,
        new_value: {
          date: day(0), startTime: '10:00:00', endTime: '12:00:00', duration: 120, instructorId, vehicleId: car, enrollmentId: await enrollmentOf(studentId),
          lessonType: 'behind_wheel', lessonNumber: 1, cost: 80, status: 'scheduled', cancelReason: null,
        },
      }]);
    });

    it('booked and paid at once: one line, and the answer has nothing new in it', async () => {
      const s = await school();
      const body = { ...booking({ instructorId: s.mine, studentId: await s.student() }), payment: { amount: 80, paymentMethod: 'cash', referenceNumber: null } };
      const res = await s.send('post', '/lessons', 'staff', body);
      expect(res.status).toBe(201);
      expect(Object.keys(res.body.data)).not.toContain('existingDateText');
      expect((await lines(s)).map((l) => l.action)).toEqual(['lesson.booked']);
    });

    it('several at once: one for each that was booked, none for one that was left out', async () => {
      const s = await school();
      const studentId = await s.student();
      await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(1), from: '10:00', to: '12:00' });
      const res = await s.send('post', '/lessons/several', 'admin', {
        studentId, duration: 120, cost: 80, notes: SECRET.note,
        lessons: [0, 1, 2].map((n) => ({ date: day(n), startTime: '10:00:00', endTime: '12:00:00', instructorId: s.mine, pickupAddress: SECRET.address })),
      });
      expect([res.status, res.body.data.leftOut.length]).toEqual([201, 1]);
      const written = await lines(s);
      expect(written.map((l) => [l.action, l.actor_user_id, l.new_value.date])).toEqual([
        ['lesson.booked', s.users.admin, day(0)], ['lesson.booked', s.users.admin, day(2)],
      ]);
      expect(written.map((l) => l.subject_id)).toEqual(res.body.data.lessons.map((l: { id: string }) => l.id));
    });

    it('moved, with what changed; the same time again writes nothing', async () => {
      const s = await school();
      const { id, instructorId } = await booked(s);
      const move = { instructorId, date: day(3), startTime: '14:00:00', endTime: '16:00:00', pickupAddress: SECRET.address, duration: 120 };
      expect((await s.send('put', `/lessons/${id}`, 'owner', move)).status).toBe(200);
      const [, moved, ...more] = await lines(s, id);
      expect(more).toEqual([]);
      expect(moved).toMatchObject({
        action: 'lesson.moved', actor_user_id: s.users.owner,
        old_value: { date: day(0), startTime: '10:00:00', endTime: '12:00:00' },
        new_value: { date: day(3), startTime: '14:00:00', endTime: '16:00:00', status: 'scheduled', changed: ['date', 'startTime', 'endTime'] },
      });
      expect((await s.send('put', `/lessons/${id}`, 'owner', move)).status).toBe(200);
      expect(await lines(s, id)).toHaveLength(2);
    });

    it('to another instructor is a move, to another student or car a changed detail', async () => {
      const s = await school();
      const { id, instructorId } = await booked(s);
      const [other, car, student] = [await s.instructor(), await s.car(), await s.student()];
      const old = (await lines(s, id))[0].new_value;
      for (const body of [{ instructorId: other }, { vehicleId: car }, { studentId: student }]) {
        expect((await s.send('put', `/lessons/${id}`, 'staff', body)).status).toBe(200);
      }
      const [, a, b, c] = await lines(s, id);
      expect([a.action, a.old_value!.instructorId, a.new_value.instructorId]).toEqual(['lesson.moved', instructorId, other]);
      // The move picked the new car already, so naming it changed nothing.
      expect(a.new_value).toMatchObject({ vehicleId: car, changed: ['instructorId', 'vehicleId'] });
      expect([b.action, b.old_value!.enrollmentId, b.new_value.enrollmentId]).toEqual(['lesson.details_changed', old.enrollmentId, await enrollmentOf(student)]);
      expect(c).toBeUndefined();
    });

    it('details: the price with its values, address and note only by name', async () => {
      const s = await school();
      const { id } = await booked(s);
      const panel = { cost: 95.5, pickupAddress: `${SECRET.address} rear`, vehicleId: null, notes: `${SECRET.note} two`, lessonNumber: 2 };
      expect((await s.send('put', `/lessons/${id}`, 'staff', panel)).status).toBe(200);
      const [, line] = await lines(s, id);
      expect(line).toMatchObject({
        action: 'lesson.details_changed', old_value: { cost: 80, lessonNumber: 1 },
        new_value: { cost: 95.5, lessonNumber: 2, changed: ['lessonNumber', 'cost', 'pickupAddress', 'notes'] },
      });
      // Saved again without a change, and an empty text where there was none.
      expect((await s.send('put', `/lessons/${id}`, 'staff', panel)).status).toBe(200);
      expect(await lines(s, id)).toHaveLength(2);
      const bare = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(5), from: '10:00', to: '12:00' });
      expect((await s.send('put', `/lessons/${bare}`, 'staff', { cost: 0, pickupAddress: null, vehicleId: null, notes: '', lessonNumber: null })).status).toBe(200);
      expect(await lines(s, bare)).toEqual([]);
    });

    it.each([
      ['complete', 'completed', 'lesson.completed', { allowCorrection: false }],
      ['no-show', 'no_show', 'lesson.no_show', { allowCorrection: false }],
      ['cancel', 'cancelled', 'lesson.cancelled', { allowCorrection: false, cancelReason: 'student_requested' }],
    ] as const)('%s: one line, by the office and by its instructor; a second press writes none', async (action, status, name, body) => {
      const s = await school();
      for (const [n, role] of (['staff', 'instructor'] as Role[]).entries()) {
        const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(n), from: '10:00', to: '12:00' });
        expect((await s.mark(id, action, body, role)).status).toBe(200);
        expect((await s.mark(id, action, body, role)).status).toBe(409);
        const written = await lines(s, id);
        expect(written).toHaveLength(1);
        expect(written[0]).toMatchObject({
          action: name, actor_user_id: s.users[role], old_value: { status: 'scheduled', cancelReason: null, date: day(n) },
          new_value: { status, cancelReason: action === 'cancel' ? 'student_requested' : null, date: day(n) },
        });
      }
    });

    it('corrected: from which result to which, and to the same one nothing', async () => {
      const s = await school();
      const ACTION = { completed: 'complete', no_show: 'no-show', cancelled: 'cancel' } as const;
      let n = 0;
      for (const from of FINISHED) for (const to of FINISHED) {
        const id = await finished(s, from, day(n++));
        expect((await s.mark(id, ACTION[to], { allowCorrection: true })).status).toBe(200);
        expect((await lines(s, id)).map((l) => [l.action, l.old_value!.status, l.new_value.status])).toEqual(
          from === to ? [] : [['lesson.corrected', from, to]]
        );
      }
    });

    it('corrected with its fee waived: the fee keeps its own line', async () => {
      const s = await school();
      const id = await finished(s, 'no_show');
      await s.addFee(id, 'outstanding');
      expect((await s.mark(id, 'complete', { allowCorrection: true, waiveFee: true })).status).toBe(200);
      expect((await lines(s, id)).map((l) => l.action)).toEqual(['lesson.corrected']);
      expect((await s.fees(id)).map((f) => f.status)).toEqual(['waived']);
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'fee_flag.waived'`, [s.tenantId]);
      expect(rows[0].n).toBe(1);
    });

    it('completed with a note: one line for each, and no text in either', async () => {
      const s = await school();
      const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(0), from: '10:00', to: '12:00' });
      expect((await s.mark(id, 'complete', { allowCorrection: false, instructorNote: SECRET.instructorNote }, 'instructor')).status).toBe(200);
      expect((await lines(s, id)).map((l) => l.action)).toEqual(['lesson.completed', 'lesson.instructor_note']);
      expect(JSON.stringify(await lines(s, id))).not.toContain(SECRET.instructorNote);
    });

    it('Drop student: one for each cancelled lesson', async () => {
      const s = await school();
      const studentId = await s.student();
      const ids = [];
      for (const n of [0, 1]) ids.push(await s.lesson({ instructorId: s.mine, studentId, date: day(n), from: '10:00', to: '12:00' }));
      const preview = (await s.send('get', `/students/${studentId}/close-out`, 'owner')).body.data;
      const closeOut = await import('../services/closeOutService');
      await closeOut.closeOutStudent(s.tenantId, studentId, s.users.staff, {
        reasonCode: 'moved_away', note: null, expectedOutstanding: preview.totalOwed, expectedCredit: preview.totalCredit,
        expectedFutureLessonIds: ids, lateFeeLessonIds: [], notifyStudent: false,
      } as never);
      const written = await lines(s);
      expect(written.map((l) => l.subject_id).sort()).toEqual([...ids].sort());
      for (const line of written) {
        expect(line).toMatchObject({ action: 'lesson.cancelled', actor_user_id: s.users.staff, old_value: { status: 'scheduled' }, new_value: { status: 'cancelled' } });
      }
    });

    it('the Review Queue, one and all of a day', async () => {
      const s = await school();
      const ids = [];
      for (const from of ['08:00', '11:00', '14:00']) {
        ids.push(await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: '2026-03-10', from, to: `${Number(from.slice(0, 2)) + 2}:00` }));
      }
      expect((await s.mark(ids[0], 'complete', {}, 'staff')).status).toBe(200);
      const all = await s.send('post', '/dashboard/review-queue/2026-03-10/complete-all', 'staff', {});
      expect([all.status, all.body.data.length]).toEqual([200, 2]);
      expect((await lines(s)).map((l) => [l.action, l.actor_user_id])).toEqual(ids.map(() => ['lesson.completed', s.users.staff]));
    });

    it('nobody signed in: the line has no person', async () => {
      const s = await school();
      const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(0), from: '10:00', to: '12:00' });
      await lessons.completeLesson(id, s.tenantId);
      expect((await lines(s, id)).map((l) => l.actor_user_id)).toEqual([null]);
    });
  });

  it('the line can\'t be written: the change isn\'t saved either', async () => {
    const s = await school();
    const at = async (n: number) => s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(n), from: '10:00', to: '12:00' });
    const [toMove, toEdit, toComplete, toMiss, toCancel, toDrop] = [await at(0), await at(1), await at(2), await at(3), await at(4), await at(5)];
    const corrected = await finished(s, 'no_show', day(6));
    const [fresh, several] = [await s.student(), await s.student()];
    const dropped = (await pool.query('SELECT e.student_id FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id WHERE l.id = $1', [toDrop])).rows[0].student_id;
    const preview = (await s.send('get', `/students/${dropped}/close-out`, 'owner')).body.data;
    const before = await s.everything();

    await pool.query(`CREATE OR REPLACE FUNCTION test_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no line'; END $$`);
    await pool.query(`CREATE TRIGGER test_refuse_audit BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.tenant_id = '${s.tenantId}') EXECUTE FUNCTION test_refuse_audit()`);
    const closeOut = await import('../services/closeOutService');
    const attempts: Array<() => Promise<{ status: number }>> = [
      () => s.send('post', '/lessons', 'staff', { ...booking({ instructorId: s.mine, studentId: fresh, date: day(8) }), payment: { amount: 80, paymentMethod: 'cash', referenceNumber: null } }),
      () => s.send('post', '/lessons/several', 'staff', {
        studentId: several, duration: 120, cost: 80, notes: null,
        lessons: [9, 10].map((n) => ({ date: day(n), startTime: '10:00:00', endTime: '12:00:00', instructorId: s.mine, pickupAddress: null })),
      }),
      () => s.send('put', `/lessons/${toMove}`, 'staff', { startTime: '15:00:00', endTime: '17:00:00' }),
      () => s.send('put', `/lessons/${toEdit}`, 'staff', { cost: 12 }),
      () => s.mark(toComplete, 'complete', { allowCorrection: false }),
      () => s.mark(toMiss, 'no-show', { allowCorrection: false }),
      () => s.mark(toCancel, 'cancel', { allowCorrection: false }),
      () => s.mark(corrected, 'complete', { allowCorrection: true }),
      () => closeOut.closeOutStudent(s.tenantId, dropped, s.users.staff, {
        reasonCode: 'moved_away', note: null, expectedOutstanding: preview.totalOwed, expectedCredit: preview.totalCredit,
        expectedFutureLessonIds: [toDrop], lateFeeLessonIds: [], notifyStudent: false,
      } as never).then(() => ({ status: 200 }), () => ({ status: 500 })),
    ];
    for (const [n, attempt] of attempts.entries()) {
      expect([n, (await attempt()).status]).toEqual([n, 500]);
      expect(await s.everything()).toBe(before);
    }
    expect(appPool.totalCount - appPool.idleCount).toBe(0);
  });

  it('no line has a name, phone, address or note in it', async () => {
    const s = await school();
    const { id, studentId, instructorId } = await booked(s);
    await pool.query(`UPDATE students SET full_name = $2, first_name = $2, phone = $3 WHERE id = $1`, [studentId, SECRET.name, SECRET.phone]);
    await pool.query(`UPDATE instructors SET full_name = $2, phone = $3 WHERE id = $1`, [instructorId, SECRET.name, SECRET.phone]);
    await s.send('put', `/lessons/${id}`, 'staff', { startTime: '13:00:00', endTime: '15:00:00', notes: `${SECRET.note} B`, pickupAddress: `${SECRET.address} B` });
    await s.send('put', `/lessons/${id}`, 'staff', { notes: null, pickupAddress: null });
    await s.send('put', `/lessons/${id}`, 'staff', { notes: SECRET.note, pickupAddress: SECRET.address });
    await s.mark(id, 'complete', { allowCorrection: false });
    await s.mark(id, 'no-show', { allowCorrection: true });
    await s.mark(id, 'cancel', { allowCorrection: true });
    await s.send('put', `/lessons/${id}`, 'staff', { notes: `${SECRET.note} C` });
    const written = await lines(s, id);
    expect(written.map((l) => l.action)).toEqual([
      'lesson.booked', 'lesson.moved', 'lesson.details_changed', 'lesson.details_changed',
      'lesson.completed', 'lesson.corrected', 'lesson.corrected', 'lesson.details_changed',
    ]);
    const all = JSON.stringify(written);
    for (const text of ['Zebrawood', 'Chula', 'Xylophone', 'Quillon', '555-0177', 'Fake']) expect(all).not.toContain(text);
  });

  it('another school can\'t change it, and gets no line', async () => {
    const [s, other] = [await school(), await school()];
    const { id } = await booked(s);
    const before = [await s.everything(), await other.everything()];
    expect((await other.send('put', `/lessons/${id}`, 'owner', { cost: 1 })).status).toBe(404);
    for (const action of ['complete', 'no-show', 'cancel'] as const) expect((await other.mark(id, action, { allowCorrection: true })).status).toBe(404);
    expect([await s.everything(), await other.everything()]).toEqual(before);
    const { getAuditForSubject } = await import('../services/auditService');
    expect(await getAuditForSubject(s.tenantId, 'lesson', id)).toHaveLength(1);
    expect(await getAuditForSubject(other.tenantId, 'lesson', id)).toEqual([]);
  });

  it('two people at the same moment: each saved change has its line, in order', async () => {
    const s = await school();
    for (let n = 0; n < 15; n++) {
      const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(n), from: '10:00', to: '12:00' });
      // Two prices at once: the second starts from the first.
      await Promise.all([s.send('put', `/lessons/${id}`, 'staff', { cost: 11 }), s.send('put', `/lessons/${id}`, 'owner', { cost: 22 })]);
      const [first, second, ...more] = await lines(s, id);
      expect(more).toEqual([]);
      expect([first.old_value!.cost, second.old_value!.cost]).toEqual([0, first.new_value.cost]);
      expect(second.new_value.cost).toBe(Number((await pool.query('SELECT cost FROM lessons WHERE id = $1', [id])).rows[0].cost));
      // Two marks at once: one is saved, one line.
      const codes = (await Promise.all([s.mark(id, 'complete', { allowCorrection: false }), s.mark(id, 'no-show', { allowCorrection: false }, 'staff')])).map((r) => r.status);
      expect(codes.sort()).toEqual([200, 409]);
      expect(await lines(s, id)).toHaveLength(3);
    }
    // A mark and an edit at once: an edit after the mark is refused.
    for (let n = 20; n < 35; n++) {
      const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(n), from: '10:00', to: '12:00' });
      const [mark, edit] = await Promise.all([s.mark(id, 'complete', { allowCorrection: false }), s.send('put', `/lessons/${id}`, 'staff', { cost: 33 })]);
      expect(mark.status).toBe(200);
      const actions = (await lines(s, id)).map((l) => l.action);
      expect(actions).toEqual(edit.status === 200 ? ['lesson.details_changed', 'lesson.completed'] : ['lesson.completed']);
      expect([200, 409]).toContain(edit.status);
    }
  });

  describe('a finished lesson is closed', () => {
    it.each(FINISHED)('%s: everything but the office\'s note is refused, and says to use Correct', async (status) => {
      const s = await school();
      const id = await finished(s, status);
      const [instructorId, studentId, vehicleId] = [await s.instructor(), await s.student(), await s.car()];
      const before = await s.everything();
      const bodies: object[] = [
        { date: day(9) }, { startTime: '14:00:00' }, { endTime: '15:00:00' }, { duration: 60 }, { instructorId }, { studentId }, { vehicleId }, { vehicleId: null },
        { cost: 1 }, { cost: 0 }, { lessonNumber: 9 }, { lessonType: 'behind_wheel' }, { lessonType: 'classroom' }, { pickupAddress: 'Elsewhere' }, { pickupAddress: null },
        { studentPerformance: 'good' }, { instructorRating: 5 }, { completionVerified: false },
        ...['scheduled', ...FINISHED].map((to) => ({ status: to })),
        // A panel that was opened while the lesson was still scheduled.
        { cost: 0, pickupAddress: null, vehicleId: null, notes: 'new', lessonNumber: null },
      ];
      for (const body of bodies) {
        const res = await s.send('put', `/lessons/${id}`, 'owner', body);
        expect([body, res.status, res.body.error]).toEqual([body, 409, expect.stringMatching(/^This lesson is .+, so only its note can be changed here\. To change what happened, use Correct\.$/)]);
      }
      expect(await s.everything()).toBe(before);

      expect((await s.send('put', `/lessons/${id}`, 'staff', { notes: 'Rang the parent' })).status).toBe(200);
      expect(await s.row(id)).toMatchObject({ status, notes: 'Rang the parent' });
      expect((await lines(s, id)).map((l) => [l.action, l.new_value.changed])).toEqual([['lesson.details_changed', ['notes']]]);
    });

    it('a scheduled lesson: an edit can\'t say what happened with it', async () => {
      const s = await school();
      const id = await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: day(0), from: '10:00', to: '12:00' });
      const before = await s.everything();
      for (const status of ['scheduled', ...FINISHED, 'nonsense']) {
        const res = await s.send('put', `/lessons/${id}`, 'owner', { status, notes: 'x' });
        expect([res.status, res.body.error]).toEqual([400, expect.stringMatching(/Mark it completed, no-show or cancelled instead\./)]);
      }
      expect(await s.everything()).toBe(before);
    });
  });
});
