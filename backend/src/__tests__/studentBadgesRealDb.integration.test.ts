import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { withoutTriggers } from './fixtures/removePayments';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §122: what the server says about
 * badges, to whom, and the moment one is earned. Fake data only.
 * Gated behind TEST_DATABASE_URL.
 */
vi.mock('../services/googleCalendarSyncService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarSyncService')>();
  return { ...actual, syncLessonToGoogle: vi.fn(async () => {}), triggerStudentCalendarResync: vi.fn() };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe('real-Postgres: student badges (§122)', () => {
  let pool: Pool;
  let school: CorrectionSchool;
  let other: CorrectionSchool;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL), { JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long' });
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    const app = (await import('../app')).default;
    [school, other] = [await createCorrectionSchool(pool, app), await createCorrectionSchool(pool, app)];
  });
  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    for (const table of ['student_guardians', 'guardians']) await pool.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [[school.tenantId, other.tenantId]]);
    for (const s of [school, other]) await s.removeAll();
    await pool.end();
  });
  beforeEach((context) => {
    if (!TEST_DATABASE_URL) context.skip();
  });

  interface Who { born?: string | null; phone?: string | null; hours?: number; guardian?: { phone: string | null; main?: boolean; first?: string }[]; first?: string | null }
  /** Under 18, 6 hours, a main guardian with a number, unless said otherwise. */
  async function student(who: Who = {}, s = school) {
    const id = await s.student();
    const { born = '2012-06-15', phone = '(555) 607-1111', hours = 6, guardian = [{ phone: '(555) 607-1112' }], first = 'Ava' } = who;
    await pool.query(`UPDATE students SET date_of_birth = $2, phone = $3, first_name = $4, last_name = 'Mitchell', full_name = 'Ava Mitchell', notes = 'OFFICESECRET' WHERE id = $1`, [id, born, phone, first]);
    const enrollmentId = (await pool.query(
      `UPDATE enrollments SET hours_required = $2 WHERE student_id = $1 RETURNING id`, [id, hours]
    )).rows[0].id as string;
    for (const g of guardian) {
      const guardianId = (await pool.query(`INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, $2, 'Mitchell', $3) RETURNING id`, [s.tenantId, g.first ?? 'Laura', g.phone])).rows[0].id;
      await pool.query(`INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', $4)`, [s.tenantId, id, guardianId, g.main ?? true]);
    }
    return { id, enrollmentId };
  }
  let hour = 0;
  const lesson = (studentId: string, date: string, { status = 'scheduled', to = 2, s = school, instructorId = s.mine } = {}) => {
    const from = 6 + (hour++ % 8);
    const at = (h: number) => `${String(h).padStart(2, '0')}:00`;
    return s.lesson({ instructorId, studentId, date, from: at(from), to: at(from + to), status });
  };
  const badges = (id: string, role: Role = 'owner', s = school) => s.send('get', `/students/${id}/badges`, role);
  const said = async (id: string) => {
    const { status, body } = await badges(id);
    expect(status, JSON.stringify(body)).toBe(200);
    return (body.data as { earned: boolean; earnedOn: string | null; toGo: unknown }[]).map((b) => (b.earned ? (b.earnedOn ?? '-') : b.toGo));
  };

  describe('GET /students/:id/badges', () => {
    it('every role that may open the student gets the same twelve fields, and nothing else', async () => {
      const { id } = await student();
      await lesson(id, '2030-02-02'); // booked with the instructor: theirs to open (§28)
      await lesson(id, '2026-02-02', { status: 'completed' });
      for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as Role[]) {
        const { status, body } = await badges(id, role);
        expect(status, role).toBe(200);
        expect(body, role).toEqual({
          success: true,
          data: [
            { badge: 'mile_one', earned: true, earnedOn: '2026-02-02', toGo: null },
            { badge: 'cali_cruiser', earned: false, earnedOn: null, toGo: 1 },
            { badge: 'golden_ticket', earned: false, earnedOn: null, toGo: 'later' },
          ],
        });
      }
    });

    it('refused: an instructor who may not open the student, another school, an unknown id, no id', async () => {
      const { id } = await student();
      await lesson(id, '2026-02-03', { instructorId: await school.instructor() });
      expect((await badges(id, 'instructor')).status).toBe(403);
      expect((await badges(id, 'owner', other)).status).toBe(404);
      expect((await badges(id, 'instructor', other)).status).toBe(404);
      expect((await badges('00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await badges('nobody')).status).toBe(400);
    });

    it('a lesson corrected to a no-show takes its badge back, and the next one has its day', async () => {
      const { id } = await student();
      const first = await lesson(id, '2026-02-04', { status: 'completed' });
      await lesson(id, '2026-02-05', { status: 'completed' });
      expect(await said(id)).toEqual(['2026-02-04', '2026-02-05', 1]);
      expect((await school.mark(first, 'no-show', { allowCorrection: true })).status).toBe(200);
      expect(await said(id)).toEqual(['2026-02-05', 1, 'later']);
    });

    it('a lesson that isn\'t a drive', async () => {
      const { id } = await student();
      const old = await lesson(id, '2026-02-06', { status: 'completed' });
      await pool.query(`UPDATE lessons SET lesson_type = 'classroom' WHERE id = $1`, [old]);
      expect(await said(id)).toEqual([1, 'later', 'later']);
    });

    it('hours from another school, also removed ones', async () => {
      const { id, enrollmentId } = await student();
      await lesson(id, '2026-02-07', { status: 'completed' });
      const added = await school.send('post', `/enrollments/${enrollmentId}/other-school-hours`, 'owner', { schoolName: 'Golden State', hours: 2, proofDate: '2026-01-14', proofKind: 'transcript', proofSeen: true });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      expect(await said(id)).toEqual(['2026-02-07', '2026-02-07', 1]);
      const entry = (await pool.query('SELECT id FROM other_school_hours WHERE enrollment_id = $1', [enrollmentId])).rows[0].id;
      expect((await school.send('post', `/enrollments/${enrollmentId}/other-school-hours/${entry}/remove`, 'owner')).status).toBe(200);
      expect(await said(id)).toEqual(['2026-02-07', 1, 'later']);
      const client = await pool.connect();
      await client.query('BEGIN');
      await withoutTriggers(client, () => client.query('DELETE FROM other_school_hours WHERE enrollment_id = $1', [enrollmentId]));
      await client.query('COMMIT');
      client.release();
    });

    it('completed, opened again, dropped, archived', async () => {
      const { id, enrollmentId } = await student();
      await lesson(id, '2026-02-09', { status: 'completed' });
      expect((await school.send('post', `/enrollments/${enrollmentId}/complete`, 'owner', {})).status).toBe(200);
      // 10:30 PM on February 10 in Los Angeles; the server's own day is the 11th.
      await pool.query(`UPDATE enrollments SET completed_at = '2026-02-11 06:30:00' WHERE id = $1`, [enrollmentId]);
      expect(await said(id)).toEqual(['2026-02-09', '2026-02-10', '2026-02-10']);
      expect((await school.send('post', `/enrollments/${enrollmentId}/reopen`, 'owner', { reason: 'By mistake' })).status).toBe(200);
      expect(await said(id)).toEqual(['2026-02-09', 1, 'later']);
      await pool.query(`UPDATE students SET archived_at = now() WHERE id = $1`, [id]);
      expect(await said(id)).toEqual(['2026-02-09', null, null]);
      await pool.query(`UPDATE students SET archived_at = NULL WHERE id = $1`, [id]);
      await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [enrollmentId]);
      expect(await said(id)).toEqual(['2026-02-09', null, null]);
    });

    it('driver education only: no badges. Two programs: the one progress shows', async () => {
      const de = await student();
      await pool.query(`UPDATE enrollments SET program_type = 'driver_education', de_delivery_mode = 'online' WHERE id = $1`, [de.enrollmentId]);
      expect(await said(de.id)).toEqual([]);

      const { id, enrollmentId } = await student();
      await lesson(id, '2026-02-12', { status: 'completed' });
      await pool.query(`UPDATE enrollments SET status = 'withdrawn', withdrawn_at = now() WHERE id = $1`, [enrollmentId]);
      await pool.query(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 6)`, [school.tenantId, id]);
      expect(await said(id)).toEqual([1, 'later', 'later']);
    });
  });

  describe('the moment one is earned', () => {
    const LAURA = { who: 'guardian', firstName: 'Laura', phone: '(555) 607-1112' };
    const earnedBy = (body: Record<string, unknown>) => body.badges as unknown;

    it.each(['owner', 'admin', 'staff', 'instructor'] as Role[])('%s: the answer says which, who it is and who to text, field by field', async (role) => {
      // Yesterday's: more than 90 days ago the instructor has no number to text (§28).
      const { id } = await student();
      const { status, body } = await school.mark(await lesson(id, new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)), 'complete', {}, role);
      expect(status).toBe(200);
      expect(earnedBy(body)).toEqual([
        { studentId: id, firstName: 'Ava', hoursRequired: 6, badges: [{ badge: 'mile_one', how: 'first_lesson' }], textTo: LAURA },
      ]);
      expect(JSON.stringify(body)).not.toContain('OFFICESECRET');
    });

    it('viewer: may not mark, and hears nothing', async () => {
      const { id } = await student();
      const { status, body } = await school.mark(await lesson(id, '2026-03-02'), 'complete', {}, 'viewer');
      expect(status).toBe(403);
      expect(body.badges).toBeUndefined();
    });

    it('half and all of the hours, one long lesson that earns two, and a lesson that earns none', async () => {
      const { id } = await student();
      const [a, b, c, d] = [await lesson(id, '2026-03-03', { to: 1 }), await lesson(id, '2026-03-04', { to: 1 }), await lesson(id, '2026-03-05', { to: 4 }), await lesson(id, '2026-03-06')];
      expect(earnedBy((await school.mark(a, 'complete', {})).body)).toMatchObject([{ badges: [{ badge: 'mile_one' }] }]);
      expect((await school.mark(b, 'complete', {})).body).not.toHaveProperty('badges');
      expect(earnedBy((await school.mark(c, 'complete', {})).body)).toMatchObject([{ badges: [{ badge: 'cali_cruiser', how: 'half_hours' }, { badge: 'golden_ticket', how: 'all_hours' }] }]);
      expect((await school.mark(d, 'complete', {})).body).not.toHaveProperty('badges');
    });

    it('only once: a double press, a press again as a correction, and not for a no-show', async () => {
      const { id } = await student();
      const first = await lesson(id, '2026-03-07');
      const both = await Promise.all([school.mark(first, 'complete', {}), school.mark(first, 'complete', {})]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(both.filter((r) => r.body.badges)).toHaveLength(1);
      const again = await school.mark(first, 'complete', { allowCorrection: true });
      expect(again.status).toBe(200);
      expect(again.body).not.toHaveProperty('badges');
      expect((await school.mark(first, 'no-show', { allowCorrection: true })).body).not.toHaveProperty('badges');
      expect(earnedBy((await school.mark(first, 'complete', { allowCorrection: true })).body)).toMatchObject([{ badges: [{ badge: 'mile_one' }] }]);
    });

    it('an adult: the student; the second lesson', async () => {
      const { id } = await student({ born: '1990-01-01' });
      await lesson(id, '2026-03-08', { status: 'completed' });
      expect(earnedBy((await school.mark(await lesson(id, '2026-03-09'), 'complete', {})).body)).toEqual([
        { studentId: id, firstName: 'Ava', hoursRequired: null, badges: [{ badge: 'cali_cruiser', how: 'second_lesson' }], textTo: { who: 'student', firstName: 'Ava', phone: '(555) 607-1111' } },
      ]);
    });

    it.each([
      ['no birth date: the student, as "who to call"', { born: null }, { who: 'student', firstName: 'Ava', phone: '(555) 607-1111' }],
      ['under 18 without a guardian: nobody', { guardian: [] }, null],
      ['the guardian has no number: nobody', { guardian: [{ phone: ' ' }] }, null],
      ['two guardians: the main one', { guardian: [{ phone: '555-0001', main: false, first: 'Abe' }, { phone: '(555) 607-1112' }] }, LAURA],
      ['an adult without a number', { born: '1990-01-01', phone: null }, null],
    ] as [string, Who, unknown][])('%s', async (_what, who, textTo) => {
      const { id } = await student(who);
      expect(earnedBy((await school.mark(await lesson(id, '2026-03-10'), 'complete', {})).body)).toMatchObject([{ textTo }]);
    });

    it('completing the program: what that alone earned, once, for a minor who is short and for an adult', async () => {
      const minor = await student();
      await lesson(minor.id, '2026-03-11', { status: 'completed' });
      const finish = (e: string) => school.send('post', `/enrollments/${e}/complete`, 'owner', {});
      expect(earnedBy((await finish(minor.enrollmentId)).body)).toMatchObject([{ badges: [{ badge: 'cali_cruiser', how: 'program' }, { badge: 'golden_ticket', how: 'program' }], textTo: LAURA }]);
      expect((await finish(minor.enrollmentId)).body).not.toHaveProperty('badges');

      const full = await student();
      await lesson(full.id, '2026-03-12', { status: 'completed', to: 6 });
      expect((await finish(full.enrollmentId)).body).not.toHaveProperty('badges');

      const adult = await student({ born: '1990-01-01' });
      for (const day of ['2026-03-13', '2026-03-14']) await lesson(adult.id, day, { status: 'completed' });
      expect(earnedBy((await finish(adult.enrollmentId)).body)).toMatchObject([{ badges: [{ badge: 'golden_ticket', how: 'program' }], textTo: { who: 'student' } }]);
    });

    it('driver education earns none', async () => {
      const { enrollmentId } = await student();
      await pool.query(`UPDATE enrollments SET program_type = 'driver_education', de_delivery_mode = 'online' WHERE id = $1`, [enrollmentId]);
      const { status, body } = await school.send('post', `/enrollments/${enrollmentId}/complete`, 'owner', {});
      expect(status).toBe(200);
      expect(body).not.toHaveProperty('badges');
    });

    it('a whole day in the Review Queue: together, one entry for each student', async () => {
      const [one, two] = [await student(), await student({ first: 'Ben' })];
      await lesson(one.id, '2026-03-20');
      await lesson(one.id, '2026-03-20');
      await lesson(two.id, '2026-03-20');
      const { body } = await school.send('post', '/dashboard/review-queue/2026-03-20/complete-all', 'staff', {});
      const got = earnedBy(body) as { studentId: string; badges: { badge: string }[] }[];
      expect(Object.fromEntries(got.map((e) => [e.studentId, e.badges.map((b) => b.badge)]))).toEqual({ [one.id]: ['mile_one', 'cali_cruiser'], [two.id]: ['mile_one'] });
    });

    it('a lesson is saved also when the badges can\'t be worked out', async () => {
      const service = await import('../services/studentBadgeService');
      const { id } = await student();
      const marked = await lesson(id, '2026-03-21');
      const broken = vi.spyOn(service.badgeReads, 'load').mockRejectedValue(new Error('no database'));
      const { status, body } = await school.mark(marked, 'complete', {});
      broken.mockRestore();
      expect(status).toBe(200);
      expect(body).not.toHaveProperty('badges');
      expect((await school.row(marked)).status).toBe('completed');
    });

    it('marking writes the logbook lines it always wrote, and no more', async () => {
      const { id } = await student();
      const marked = await lesson(id, '2026-03-22');
      const before = await school.count('audit_log');
      await school.mark(marked, 'complete', {});
      expect(await school.count('audit_log')).toBe(before + 1);
      expect(await school.count('notification_queue')).toBe(0);
    });
  });
});
