import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof for "Please collect $50 for Maria Lopez" (docs/ARCHITECTURE.md
 * §72): Ava missed a lesson with Maria and owes her the fee; Tom teaches Ava next. Tom
 * reads what to collect for a colleague and nothing more, and the office reads whose fee
 * it is. All names are made up. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';

vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: vi.fn(async () => {}), queueStudentCalendarResync: vi.fn(async () => {}),
}));

// Dec 30, 10:30 PM in Los Angeles; the server, in UTC, already has Dec 31.
const LATE_EVENING = new Date('2026-12-31T06:30:00Z');
const [MISSED, YESTERDAY, TODAY, TOMORROW, LATER] = ['2026-12-21', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-08'];
const OFFICE: Role[] = ['owner', 'admin', 'staff', 'viewer'];
const PAID = { method: 'zelle', paidOn: TODAY };

interface Line { lessonId: string; amount: number; kind: string; missedOn: string; owedToName: string }

describe.runIf(TEST_DATABASE_URL)('real-Postgres: a fee to collect for a colleague', () => {
  let pool: Pool;
  let app: import('express').Express;
  const schools: CorrectionSchool[] = [];
  const extraUsers: string[] = [];

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: LATE_EVENING }); });
  afterEach(() => { vi.useRealTimers(); });
  afterAll(async () => {
    await pool.query('DELETE FROM user_tenant_memberships WHERE user_id = ANY($1::uuid[])', [extraUsers]);
    for (const s of schools) await s.removeAll();
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [extraUsers]);
    await pool.end();
  });

  const named = async (s: CorrectionSchool, name: string) => {
    const id = await s.instructor();
    await pool.query('UPDATE instructors SET full_name = $2 WHERE id = $1', [id, name]);
    return id;
  };
  /** Tom is the school's instructor who signs in; Maria can too. Ava missed Maria's lesson on Dec 21. */
  const story = async (payee: 'instructor' | 'school' = 'instructor') => {
    const s = await createCorrectionSchool(pool, app, { payee });
    schools.push(s);
    await pool.query(`UPDATE instructors SET full_name = 'Tom Webb' WHERE id = $1`, [s.mine]);
    const maria = await named(s, 'Maria Lopez');
    const mariaUser = (await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, 'Maria Lopez') RETURNING id`, [
      `maria-${s.tenantId}@collect.example.com`, '$2b$10$' + 'x'.repeat(53),
    ])).rows[0].id as string;
    extraUsers.push(mariaUser);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, 'instructor', 'active', $3)`, [mariaUser, s.tenantId, maria]);
    const asMaria = (method: 'get' | 'post', path: string, body?: object) => {
      const token = jwt.sign({ userId: mariaUser, tenantId: s.tenantId, email: 'maria@example.com', role: 'instructor', instructorId: maria, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
      const call = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${token}`);
      return body ? call.send(body) : call;
    };
    const ava = await s.student();
    const lesson = (instructorId: string, date: string, status = 'scheduled', from = '19:00', to = '21:00') =>
      s.lesson({ instructorId, studentId: ava, date, from, to, status });
    /** Missed, and marked by the office in the app: that is what makes the fee. */
    const missed = async (instructorId: string, date = MISSED, from = '09:00', to = '11:00') => {
      const id = await lesson(instructorId, date, 'scheduled', from, to);
      expect((await s.mark(id, 'no-show', {})).status).toBe(200);
      return { lessonId: id, feeId: (await s.fees(id))[0].id };
    };
    const lines = async (instructorId = s.mine): Promise<Line[]> => {
      const answer = await s.send('get', `/instructors/${instructorId}/fees-to-collect`, 'instructor');
      expect(answer.status).toBe(200);
      return answer.body.data;
    };
    const mariasLines = async (): Promise<Line[]> => (await asMaria('get', `/instructors/${maria}/fees-to-collect`)).body.data;
    return { s, maria, ava, asMaria, lesson, missed, lines, mariasLines, fee: await missed(maria) };
  };
  const status = async (feeId: string) => (await pool.query('SELECT status FROM fee_flags WHERE id = $1', [feeId])).rows[0].status;
  const setLesson = (id: string, column: 'status' | 'instructor_id' | 'date', value: string) => pool.query(`UPDATE lessons SET ${column} = $2 WHERE id = $1`, [id, value]);

  it('1: Tom, who teaches Ava tonight, reads the whole answer: his lesson, amount, kind, day and name, and nothing else', async () => {
    const { s, lesson } = await story();
    const tonight = await lesson(s.mine, TODAY, 'scheduled', '22:45', '23:45');
    const answer = await s.send('get', `/instructors/${s.mine}/fees-to-collect`, 'instructor');
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      success: true,
      data: [{ lessonId: tonight, amount: 50, kind: 'no_show', missedOn: MISSED, owedToName: 'Maria Lopez' }],
    });
  });

  it('2: with a scheduled lesson today or later and one completed today, by the day in Los Angeles; with no other', async () => {
    const { s, lesson, lines } = await story();
    const shown = [
      await lesson(s.mine, TODAY, 'completed', '08:00', '10:00'),
      await lesson(s.mine, TODAY, 'scheduled', '18:00', '19:00'), // ended, not marked yet
      await lesson(s.mine, TOMORROW),
      await lesson(s.mine, LATER),
    ];
    await lesson(s.mine, YESTERDAY, 'scheduled');
    await lesson(s.mine, YESTERDAY, 'completed', '08:00', '10:00');
    await lesson(s.mine, TODAY, 'cancelled', '12:00', '13:00');
    await lesson(s.mine, TODAY, 'no_show', '14:00', '15:00');
    expect((await lines()).map((l) => l.lessonId)).toEqual(shown);
  });

  it.each(['cancelled', 'no_show'])('2: gone when the lesson becomes %s', async (became) => {
    const { s, lesson, lines } = await story();
    const next = await lesson(s.mine, TOMORROW);
    expect(await lines()).toHaveLength(1);
    await setLesson(next, 'status', became);
    expect(await lines()).toEqual([]);
  });

  it("2: Tom's lesson given to a substitute: the line goes with the lesson", async () => {
    const { s, maria, lesson, lines, mariasLines } = await story();
    const next = await lesson(maria, TOMORROW);
    expect(await lines()).toEqual([]);
    await setLesson(next, 'instructor_id', s.mine);
    expect((await lines()).map((l) => l.lessonId)).toEqual([next]);
    await setLesson(next, 'instructor_id', await named(s, 'Sub Stitute'));
    expect(await lines()).toEqual([]);
    expect(await mariasLines()).toEqual([]);
  });

  it('2: gone when Maria marks it paid, back when the owner undoes it, gone when the office marks it or waives it', async () => {
    const { s, asMaria, ava, lesson, lines, fee } = await story();
    await lesson(s.mine, TODAY);
    expect((await asMaria('post', `/fee-flags/${fee.feeId}/paid-to-me`, PAID)).status).toBe(200);
    expect(await lines()).toEqual([]);
    expect((await s.send('post', `/fee-flags/${fee.feeId}/undo-paid-to-instructor`, 'owner', {})).status).toBe(200);
    expect(await lines()).toHaveLength(1);
    expect((await s.send('post', `/students/${ava}/fee-flags/mark-paid`, 'staff', PAID)).status).toBe(200);
    expect(await lines()).toEqual([]);
    expect((await s.send('post', `/fee-flags/${fee.feeId}/undo-paid-to-instructor`, 'admin', {})).status).toBe(200);
    expect(await lines()).toHaveLength(1);
    expect((await s.send('post', `/fee-flags/${fee.feeId}/waive`, 'owner', { reason: 'Goodwill' })).status).toBe(200);
    expect(await lines()).toEqual([]);
    expect(await status(fee.feeId)).toBe('waived');
  });

  it('2: a fee "cleared" by the app of before is not asked for', async () => {
    const { s, lesson, lines, fee } = await story();
    await lesson(s.mine, TODAY);
    await pool.query(`UPDATE fee_flags SET status = 'cleared' WHERE id = $1`, [fee.feeId]);
    expect(await lines()).toEqual([]);
  });

  it('2: several fees are a line each, the oldest lesson first, each with its own name', async () => {
    const { s, missed, lesson, lines } = await story();
    await missed(await named(s, 'Omar Reyes'), '2026-12-05');
    await lesson(s.mine, TODAY);
    expect((await lines()).map((l) => [l.missedOn, l.owedToName])).toEqual([['2026-12-05', 'Omar Reyes'], [MISSED, 'Maria Lopez']]);
  });

  it("Tom's own fee stays in his own list, Maria's only in this one", async () => {
    const { s, missed, lesson, lines, fee } = await story();
    const own = await missed(s.mine, '2026-12-10');
    await lesson(s.mine, TODAY);
    expect((await lines()).map((l) => l.owedToName)).toEqual(['Maria Lopez']);
    const mine = await s.send('get', `/instructors/${s.mine}/fee-flags`, 'instructor');
    expect(mine.body.data.map((f: { id: string }) => f.id)).toEqual([own.feeId]);
    expect(JSON.stringify(mine.body)).not.toContain(fee.feeId);
  });

  it('Maria teaches Ava next herself: nothing to collect for herself, her own list as it was', async () => {
    const { maria, asMaria, lesson, mariasLines, fee } = await story();
    await lesson(maria, TODAY);
    expect(await mariasLines()).toEqual([]);
    expect((await asMaria('get', `/instructors/${maria}/fee-flags`)).body.data.map((f: { id: string }) => f.id)).toEqual([fee.feeId]);
  });

  it('the missed lesson itself given to another instructor: the fee is theirs now, and so is the name', async () => {
    const { s, lesson, lines, fee } = await story();
    await lesson(s.mine, TODAY);
    await setLesson(fee.lessonId, 'instructor_id', await named(s, 'Omar Reyes'));
    expect((await lines()).map((l) => l.owedToName)).toEqual(['Omar Reyes']);
    await setLesson(fee.lessonId, 'instructor_id', s.mine);
    expect(await lines()).toEqual([]);
  });

  it('3: why a student was dropped, which the fee of that lesson carries, never reaches Tom: only the kind', async () => {
    const { s, lesson, lines, fee } = await story();
    await lesson(s.mine, TODAY);
    await pool.query(`UPDATE fee_flags SET reason = 'Late cancellation (dropped: No-show, unhappy with the school)' WHERE id = $1`, [fee.feeId]);
    expect((await lines())[0].kind).toBe('late_cancellation');
    expect(JSON.stringify(await lines())).not.toMatch(/dropped|unhappy/);
  });

  it('3: nothing about a student Tom does not teach, and nothing of another school', async () => {
    const { s, maria, lines } = await story();
    await s.lesson({ instructorId: s.mine, studentId: await s.student(), date: TODAY, from: '08:00', to: '10:00' });
    expect(await lines()).toEqual([]);
    const other = await story();
    await other.lesson(other.s.mine, TODAY);
    expect(await lines()).toEqual([]);
    for (const id of [other.s.mine, other.maria, maria]) {
      const refused = await s.send('get', `/instructors/${id}/fees-to-collect`, 'instructor');
      expect([refused.status, refused.body.data]).toEqual([403, undefined]);
    }
  });

  it('3: only an instructor has this list; the office roles get 403', async () => {
    const { s } = await story();
    for (const role of OFFICE) expect((await s.send('get', `/instructors/${s.mine}/fees-to-collect`, role)).status).toBe(403);
  });

  it("3: Tom still can't mark it, open Maria's fees, or open the fees of the student", async () => {
    const { s, maria, ava, lesson, fee } = await story();
    await lesson(s.mine, TODAY);
    expect((await s.send('post', `/fee-flags/${fee.feeId}/paid-to-me`, 'instructor', PAID)).status).toBe(403);
    expect((await s.send('get', `/instructors/${maria}/fee-flags`, 'instructor')).status).toBe(403);
    expect((await s.send('get', `/students/${ava}/fee-flags`, 'instructor')).status).toBe(403);
    expect((await s.send('get', `/students/${ava}/fee-flags/history`, 'instructor')).status).toBe(403);
    expect(await status(fee.feeId)).toBe('outstanding');
  });

  it('4: a fee owed to the school is never shown to an instructor', async () => {
    const { s, lesson, lines } = await story('school');
    await lesson(s.mine, TODAY);
    expect(await lines()).toEqual([]);
  });

  describe('5: the office reads whose fee it is', () => {
    it.each(OFFICE)('%s: on the unpaid fees, in the history and on the student', async (role) => {
      const { s, ava } = await story();
      const [open, history, student] = await Promise.all([
        s.send('get', `/students/${ava}/fee-flags`, role), s.send('get', `/students/${ava}/fee-flags/history`, role), s.send('get', `/students/${ava}`, role),
      ]);
      expect(open.body.data.map((f: { owedToName: string }) => f.owedToName)).toEqual(['Maria Lopez']);
      expect(history.body.data.map((f: { owedToName: string }) => f.owedToName)).toEqual(['Maria Lopez']);
      expect(student.body.data.outstandingFeeOwedTo).toEqual(['Maria Lopez']);
      const list = await s.send('get', '/students/overview', role);
      expect(list.body.data.find((r: { id: string }) => r.id === ava).outstandingFeeOwedTo).toEqual(['Maria Lopez']);
    });

    it('two instructors: each fee with its name; also one who left', async () => {
      const { s, maria, ava, missed } = await story();
      await missed(await named(s, 'Omar Reyes'), '2026-12-22');
      expect((await s.send('get', `/students/${ava}/fee-flags`, 'owner')).body.data.map((f: { owedToName: string }) => f.owedToName)).toEqual(['Maria Lopez', 'Omar Reyes']);
      await pool.query(`UPDATE instructors SET status = 'terminated' WHERE id = $1`, [maria]);
      expect((await s.send('get', `/students/${ava}/fee-flags/history`, 'owner')).body.data.map((f: { owedToName: string }) => f.owedToName).sort()).toEqual(['Maria Lopez', 'Omar Reyes']);
    });

    it('a fee owed to the school has no name', async () => {
      const { s, ava } = await story('school');
      expect((await s.send('get', `/students/${ava}/fee-flags`, 'owner')).body.data[0].owedToName).toBeNull();
      expect((await s.send('get', `/students/${ava}`, 'owner')).body.data.outstandingFeeOwedTo).toEqual([null]);
    });

    it("a request to waive it: the name on the card, not in the record that is compared", async () => {
      const { s, fee } = await story();
      const asked = await s.send('post', '/approvals', 'owner', { requestType: 'fee_waiver', subjectId: fee.feeId, amount: null, reasonCode: null, note: 'Goodwill', details: {} });
      expect(asked.status).toBe(201);
      const { data } = (await s.send('get', '/approvals?view=waiting', 'admin')).body;
      expect(data[0].owedToName).toBe('Maria Lopez');
      expect(Object.keys(data[0].snapshot).sort()).toEqual(['amount', 'feeFlagId', 'payee', 'status', 'studentId']);
    });

    it.each(['instructor', 'school'] as const)('dropping a student says who a new fee is owed to: %s', async (payee) => {
      const { s, ava } = await story(payee);
      expect((await s.send('get', `/students/${ava}/close-out`, 'owner')).body.data.lateFeePayee).toBe(payee);
    });

    it("an instructor's own read has no such field, and no student row they get has one", async () => {
      const { s, missed, ava } = await story();
      await missed(s.mine, '2026-12-10');
      await s.lesson({ instructorId: s.mine, studentId: ava, date: '2030-01-07', from: '09:00', to: '11:00' }); // their student by a booked lesson (§28)
      for (const path of [`/instructors/${s.mine}/fee-flags`, `/students/${ava}`, `/students/instructor/${s.mine}`, `/lessons/instructor/${s.mine}`]) {
        const answer = await s.send('get', path, 'instructor');
        expect(answer.status).toBe(200);
        expect(JSON.stringify(answer.body)).not.toMatch(/owedTo|OwedTo|Maria/);
      }
    });
  });
});
