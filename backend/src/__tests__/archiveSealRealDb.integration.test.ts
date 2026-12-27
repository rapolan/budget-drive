import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool, types } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §124: the archive seals what
 * really happened, and a seal can be checked from its line in the audit log.
 * Fake schools and names only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';
const ALREADY = 'This student is already archived.';

type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
interface School { tid: string; users: Record<Role, string>; instructorId: string }
interface L { minutes: number; kind?: 'behind_wheel' | 'classroom' | 'road_test_prep'; status?: string; date?: string; start?: string }
interface Seeded { studentId: string; enrollmentId: string; lessonIds: string[] }
type Json = null | string | number | boolean | Json[] | { [key: string]: Json };
// The facts as the audit log gives them back: read, never written, by these tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Facts = any;

/** Written here a second time on purpose, from the words in §124, so the app doesn't check itself. */
const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};
const sealOf = (facts: Json) => crypto.createHash('sha256').update(canonical(facts), 'utf8').digest('hex');

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the archive seal', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: Express;
  let school: School;
  let other: School;
  const tenants: string[] = [];
  const users: string[] = [];

  async function insert(table: string, values: Record<string, unknown>): Promise<string> {
    const keys = Object.keys(values);
    const { rows } = await pool.query(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
      Object.values(values)
    );
    return rows[0].id;
  }

  async function makeSchool(): Promise<School> {
    const mark = crypto.randomUUID();
    const tid = await insert('tenants', { name: `Seal ${mark}`, slug: `seal-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, 'Seal', $2, 'E4321')`, [tid, TZ]);
    const people = {} as Record<Role, string>;
    for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as Role[]) {
      people[role] = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Fake ${role}` });
      users.push(people[role]);
    }
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    for (const [role, user] of Object.entries(people))
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [user, tid, role, role === 'instructor' ? instructorId : null]);
    return { tid, users: people, instructorId };
  }

  const COMPLETED = { status: 'completed', completed: true, completed_at: '2026-03-01 18:00:00' };
  const WITHDRAWN = { status: 'withdrawn', completed: false, withdrawn_at: '2026-03-01 18:00:00', withdrawn_reason: 'Moved' };
  const states = [['completed', COMPLETED], ['withdrawn', WITHDRAWN]] as const;

  /** A settled student, ready to be archived: one behind-the-wheel program, 6 hours required. */
  async function seed(lessons: L[] = [], enrollment: Record<string, unknown> = COMPLETED, student: Record<string, unknown> = {}, at = school): Promise<Seeded> {
    const studentId = await insert('students', { tenant_id: at.tid, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', ...student });
    const enrollmentId = await insert('enrollments', { tenant_id: at.tid, student_id: studentId, program_type: 'driver_training', hours_required: 6, ...enrollment });
    const lessonIds: string[] = [];
    for (const [i, l] of lessons.entries())
      lessonIds.push(await insert('lessons', {
        tenant_id: at.tid, instructor_id: at.instructorId, enrollment_id: enrollmentId, date: l.date ?? `2026-02-0${i + 1}`,
        start_time: l.start ?? '09:00', end_time: '11:00', duration: l.minutes, lesson_type: l.kind ?? 'behind_wheel', cost: 0, status: l.status ?? 'completed',
      }));
    return { studentId, enrollmentId, lessonIds };
  }
  const elsewhere = (s: Seeded, minutes: number, over: Record<string, unknown> = {}) =>
    insert('other_school_hours', { tenant_id: school.tid, enrollment_id: s.enrollmentId, school_name: 'Golden State', minutes, proof_date: '2025-11-14', proof_kind: 'transcript', added_by: school.users.owner, ...over });

  /** As studentsApi sends them: no body. */
  const post = (s: Seeded, what: 'archive' | 'restore', role: Role = 'owner', at = school) =>
    request(app).post(`/api/v1/students/${s.studentId}/${what}`).set('Authorization',
      `Bearer ${jwt.sign({ userId: at.users[role], tenantId: at.tid, email: 'o@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`);
  const ok = async (s: Seeded, what: 'archive' | 'restore', role: Role = 'owner') => {
    const res = await post(s, what, role);
    expect(res.status, res.text).toBe(200);
  };
  const row = async (s: Seeded) => (await pool.query('SELECT archived_at::text, archived_by, archive_hash, archive_ledger_txid FROM students WHERE id = $1', [s.studentId])).rows[0];
  const lines = async (s: Seeded) => (await pool.query(`SELECT * FROM audit_log WHERE subject_id = $1 AND action = 'student.archived' ORDER BY created_at, id`, [s.studentId])).rows;

  /** Archives, reads the line back, and gives the facts after checking that they give the saved hash. */
  async function seal(s: Seeded): Promise<{ facts: Facts; hash: string }> {
    await ok(s, 'archive');
    const hash = (await row(s)).archive_hash as string;
    const line = (await lines(s)).at(-1);
    expect(line, 'a line in the audit log').toBeDefined();
    expect(line.new_value).toMatchObject({ archiveHash: hash, sealVersion: 2 });
    expect(sealOf(line.new_value.facts)).toBe(hash);
    return { facts: line.new_value.facts, hash };
  }
  const program = async (s: Seeded): Promise<Facts> => (await seal(s)).facts.enrollments[0];
  const again = async (s: Seeded) => {
    await ok(s, 'restore');
    return seal(s);
  };

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
  });

  afterAll(async () => {
    // Test teardown only: these tables refuse deletes, so triggers are off for
    // THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const table of ['certificates', 'audit_log', 'other_school_hours', 'balance_write_offs', 'student_close_outs', 'de_attendance', 'de_cohort_enrollments', 'de_cohort_sessions', 'de_cohorts', 'lessons', 'enrollments', 'students'])
      await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  });

  describe('behind the wheel', () => {
    it.each(states)('%s: 2-hour lessons are 120 minutes each, three of them 6 hours', async (_state, enrollment) => {
      const s = await seed([{ minutes: 120 }, { minutes: 120 }, { minutes: 120 }], enrollment);
      const facts = await program(s);
      const lesson = { durationMinutes: 120, kind: 'behind_wheel', instructorId: school.instructorId };
      expect(facts).toMatchObject({
        enrollmentId: s.enrollmentId, programType: 'driver_training', hoursRequired: 6, hoursTaught: 6, hoursElsewhere: 0, hoursElsewhereEntries: [], hoursTotal: 6,
        lessonsTaught: [{ date: '2026-02-01', ...lesson }, { date: '2026-02-02', ...lesson }, { date: '2026-02-03', ...lesson }],
      });
    });

    it('says how it ended: completed when, or withdrawn when and by which code', async () => {
      expect(await program(await seed([{ minutes: 120 }], COMPLETED))).toMatchObject({ completedAt: '2026-03-01T18:00:00.000Z' });
      expect(await program(await seed([], WITHDRAWN))).toMatchObject({ status: 'withdrawn', withdrawnDate: '2026-03-01', withdrawalReasonCode: null, closeOutId: null });
    });

    it('completed at 3 of 6 hours: 3 taught, 6 required, 3 in total', async () => {
      expect(await program(await seed([{ minutes: 120 }, { minutes: 60 }]))).toMatchObject({ hoursRequired: 6, hoursTaught: 3, hoursTotal: 3 });
    });

    it.each(states)('%s: 4 hours here and 2 elsewhere are 4, 2 and 6; a removed entry is not in it', async (_state, enrollment) => {
      const s = await seed([{ minutes: 120 }, { minutes: 120 }], enrollment);
      const id = await elsewhere(s, 120);
      const removed = await elsewhere(s, 60, { removed_by: school.users.owner, removed_at: new Date() });
      const facts = await program(s);
      expect(facts).toMatchObject({ hoursTaught: 4, hoursElsewhere: 2, hoursTotal: 6 });
      expect(facts.hoursElsewhereEntries).toEqual([{ id, minutes: 120, proofDate: '2025-11-14', proofKind: 'transcript' }]);
      expect(JSON.stringify(facts)).not.toContain(removed);
    });

    it("only an entry's minutes changed: another hash", async () => {
      const s = await seed([{ minutes: 120 }]);
      const { rows } = await pool.query(`SELECT gen_random_uuid() AS id`);
      await elsewhere(s, 120, { id: rows[0].id });
      const first = await seal(s);
      // The table refuses changes; the triggers are off for this transaction only.
      const client = await pool.connect();
      await client.query('BEGIN');
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query('UPDATE other_school_hours SET minutes = 105 WHERE id = $1', [rows[0].id]);
      await client.query('COMMIT');
      client.release();
      expect((await again(s)).hash).not.toBe(first.hash);
    });

    it('an older classroom lesson is in the list with its kind, and not in the hours', async () => {
      const facts = await program(await seed([{ minutes: 120 }, { minutes: 120, kind: 'classroom' }]));
      expect(facts.lessonsTaught.map((l: Facts) => [l.durationMinutes, l.kind])).toEqual([[120, 'behind_wheel'], [120, 'classroom']]);
      expect(facts).toMatchObject({ hoursTaught: 2, hoursTotal: 2 });
    });

    it('a lesson that was not completed is not in it', async () => {
      const facts = await program(await seed([{ minutes: 120 }, { minutes: 120, status: 'cancelled' }, { minutes: 120, status: 'no_show' }]));
      expect(facts.lessonsTaught).toHaveLength(1);
      expect(facts.hoursTaught).toBe(2);
    });

    it('minutes are added up before they become hours: 50 here and 50 elsewhere are 1.67, not 1.66', async () => {
      const s = await seed([{ minutes: 50 }]);
      await elsewhere(s, 50);
      expect(await program(s)).toMatchObject({ hoursTaught: 0.83, hoursElsewhere: 0.83, hoursTotal: 1.67 });
    });
  });

  describe('driver education', () => {
    const de = (over: Record<string, unknown> = {}) => ({ ...COMPLETED, program_type: 'driver_education', hours_required: 30, total_cost: 0, de_delivery_mode: 'online', ...over });

    it.each([
      ['completed, 24.5 hours entered', de({ manual_completed_hours: 24.5 }), 24.5],
      ['completed, none entered', de(), null],
      ['withdrawn, 8 hours entered', { ...de({ manual_completed_hours: 8 }), ...WITHDRAWN }, 8],
      ['withdrawn, none entered', { ...de(), ...WITHDRAWN }, null],
    ])('%s: exactly that, beside the required hours', async (_case, enrollment, hoursCompleted) => {
      expect(await program(await seed([], enrollment))).toMatchObject({ programType: 'driver_education', hoursRequired: 30, hoursCompleted, cohort: null });
    });

    it('the class, its teacher and the days attended', async () => {
      const s = await seed([], de({ de_delivery_mode: 'classroom' }));
      const cohortId = await insert('de_cohorts', { tenant_id: school.tid, name: 'Hyena class', teacher_instructor_id: school.instructorId, capacity: 10 });
      await insert('de_cohort_enrollments', { tenant_id: school.tid, cohort_id: cohortId, enrollment_id: s.enrollmentId });
      for (const day of [1, 2, 3]) {
        const session = await insert('de_cohort_sessions', { tenant_id: school.tid, cohort_id: cohortId, curriculum_day: day, session_date: `2026-01-0${day + 4}` });
        await insert('de_attendance', { tenant_id: school.tid, enrollment_id: s.enrollmentId, session_id: session, present: day !== 2 });
      }
      expect((await program(s)).cohort).toEqual({ cohortId, teacherInstructorId: school.instructorId, attendedCurriculumDays: [1, 3] });
    });
  });

  it('write-offs, the drop, certificates, the license number and the archive date are in it', async () => {
    const s = await seed([{ minutes: 60 }], WITHDRAWN);
    await pool.query('UPDATE lessons SET cost = 100 WHERE id = $1', [s.lessonIds[0]]);
    const closeOutId = await insert('student_close_outs', { tenant_id: school.tid, student_id: s.studentId, reason_code: 'moved_away', lessons_cancelled: 2, amount_written_off: 0, created_at: '2026-03-01 18:00:00' });
    await pool.query('UPDATE enrollments SET close_out_id = $1 WHERE id = $2', [closeOutId, s.enrollmentId]);
    const writeOffId = await insert('balance_write_offs', { tenant_id: school.tid, enrollment_id: s.enrollmentId, entry_type: 'write_off', amount: 100, reason_code: 'goodwill' });
    for (const [serial_number, status, void_reason] of [['CS22', 'void', 'Misprint'], ['CS11', 'issued', null]])
      await insert('certificates', { tenant_id: school.tid, enrollment_id: s.enrollmentId, serial_number, issue_date: '2026-03-01', form_type: 'DL_400D', status, void_reason });
    const { facts } = await seal(s);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    expect(facts).toMatchObject({
      sealVersion: 2, studentId: s.studentId, schoolLicenseNumber: 'E4321', archiveDate: today,
      closeOuts: [{ id: closeOutId, reasonCode: 'moved_away', closedDate: '2026-03-01', lessonsCancelled: 2, amountWrittenOff: 0 }],
      enrollments: [{
        withdrawalReasonCode: 'moved_away', closeOutId, certificateSerials: ['CS11', 'CS22'],
        writeOffs: [{ id: writeOffId, entryType: 'write_off', amount: 100, reasonCode: 'goodwill', reversesId: null, closeOutId: null }],
      }],
    });
  });

  describe('the same facts, the same seal', () => {
    it('two lessons at the same time and two programs made at the same moment, whichever row the database reads first', async () => {
      const at = { date: '2026-02-01', start: '09:00' };
      const s = await seed([{ minutes: 60, ...at }, { minutes: 90, ...at }, { minutes: 120, ...at }]);
      await insert('enrollments', { tenant_id: school.tid, student_id: s.studentId, program_type: 'driver_education', hours_required: 30, total_cost: 0, ...COMPLETED });
      await pool.query(`UPDATE enrollments SET created_at = '2026-01-01' WHERE student_id = $1`, [s.studentId]);
      const { hash } = await seal(s);
      // A changed row moves to the end of the table, so each round reads them in another order.
      const { rows } = await pool.query('SELECT id FROM enrollments WHERE student_id = $1 ORDER BY id', [s.studentId]);
      for (const [table, id] of [...s.lessonIds.map((l) => ['lessons', l]), ...rows.map((r) => ['enrollments', r.id])]) {
        await pool.query(`UPDATE ${table} SET updated_at = now() WHERE id = $1`, [id]);
        expect((await again(s)).hash).toBe(hash);
      }
    });

    it('a number that arrives as the text "6.00" or as 6, and a server in another time zone', async () => {
      const s = await seed([{ minutes: 120 }, { minutes: 90 }]);
      await insert('enrollments', { tenant_id: school.tid, student_id: s.studentId, program_type: 'driver_education', hours_required: 30, manual_completed_hours: 24.5, total_cost: 0, ...COMPLETED });
      const asText = await seal(s);
      expect(asText.facts.enrollments[0].hoursRequired).toBe(6);
      const NUMERIC = types.builtins.NUMERIC;
      const text = types.getTypeParser(NUMERIC);
      const zone = process.env.TZ;
      try {
        types.setTypeParser(NUMERIC, Number);
        expect((await again(s)).hash).toBe(asText.hash);
        types.setTypeParser(NUMERIC, text);
        process.env.TZ = 'Pacific/Auckland';
        expect((await again(s)).hash).toBe(asText.hash);
      } finally {
        types.setTypeParser(NUMERIC, text);
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
      }
    });
  });

  describe('the line in the audit log', () => {
    it('the student, who and when, the hash and the facts; with one number changed they give another hash', async () => {
      const s = await seed([{ minutes: 120 }]);
      const { facts, hash } = await seal(s);
      const all = await lines(s);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ tenant_id: school.tid, actor_user_id: school.users.owner, subject_type: 'student', subject_id: s.studentId, old_value: null });
      expect(all[0].created_at).toBeInstanceOf(Date);
      expect(Object.keys(all[0].new_value).sort()).toEqual(['archiveHash', 'facts', 'sealVersion']);
      facts.enrollments[0].lessonsTaught[0].durationMinutes = 121;
      expect(sealOf(facts)).not.toBe(hash);
    });

    it('nothing personal and no typed text, anywhere in it', async () => {
      const words = {
        full_name: 'Zebra Quagga Okapi', first_name: 'Zebra', middle_name: 'Quagga', last_name: 'Okapi', email: 'narwhal@walrus.test', phone: '555-7391',
        address: 'Tapir Road', address_line1: 'Ibex Street', address_line2: 'Lemur Unit', city: 'Gecko City', zip_code: '98127', notes: 'Marmot note',
        emergency_contact_first_name: 'Puffin', emergency_contact_last_name: 'Heron', emergency_contact_phone: '555-8264', learner_permit_number: 'PERMITBADGER',
        pickup_address_line1: 'Bison Lane', archive_hold_reason: 'Ocelot hold',
      };
      const s = await seed([{ minutes: 60 }], { ...WITHDRAWN, withdrawn_reason: 'Wombat moved' }, { ...words, date_of_birth: '2009-08-17' });
      await pool.query(`UPDATE lessons SET cost = 100, notes = 'Ferret lesson', pickup_address = 'Moose Court' WHERE id = $1`, [s.lessonIds[0]]);
      await elsewhere(s, 60, { school_name: 'Pelican Academy' });
      const closeOutId = await insert('student_close_outs', { tenant_id: school.tid, student_id: s.studentId, reason_code: 'other', note: 'Jaguar drop' });
      await pool.query('UPDATE enrollments SET close_out_id = $1 WHERE id = $2', [closeOutId, s.enrollmentId]);
      await insert('balance_write_offs', { tenant_id: school.tid, enrollment_id: s.enrollmentId, entry_type: 'write_off', amount: 100, reason_code: 'other', note: 'Coyote write-off' });
      const guardianId = await insert('guardians', { tenant_id: school.tid, first_name: 'Condor', last_name: 'Falcon', phone: '555-4417' });
      await insert('student_guardians', { tenant_id: school.tid, student_id: s.studentId, guardian_id: guardianId, is_primary: true });
      await seal(s);
      const line = JSON.stringify(await lines(s)).toLowerCase();
      const typed = Object.values(words).flatMap((v) => (/\d/.test(v) ? [v] : v.split(' ').filter((w) => w.length > 4)));
      for (const word of [...typed, '2009-08-17', 'Wombat', 'Ferret', 'Moose', 'Pelican', 'Jaguar', 'Coyote', 'Condor', 'Falcon', '555-4417', 'Ivy', 'example.com'])
        expect(line, word).not.toContain(word.toLowerCase());
      expect(line).toContain('"minutes":60');
    });

    it("can't be written: the student isn't archived", async () => {
      const s = await seed([{ minutes: 120 }]);
      const auditService = await import('../services/auditService');
      const broken = vi.spyOn(auditService, 'recordAudit').mockRejectedValue(new Error('audit is down'));
      expect((await post(s, 'archive')).status).toBe(500);
      broken.mockRestore();
      expect(await row(s)).toEqual({ archived_at: null, archived_by: null, archive_hash: null, archive_ledger_txid: null });
      expect(await lines(s)).toEqual([]);
    });
  });

  describe('archiving twice', () => {
    it('is refused, and the hash, the date and the person stay', async () => {
      const s = await seed([{ minutes: 120 }]);
      await ok(s, 'archive');
      const before = await row(s);
      // Also when something changed since: money owed now is not the reason that is given.
      await pool.query('UPDATE lessons SET cost = 100 WHERE id = $1', [s.lessonIds[0]]);
      const res = await post(s, 'archive', 'admin');
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ success: false, error: ALREADY, code: 'STUDENT_ALREADY_ARCHIVED' });
      expect(await row(s)).toEqual(before);
      expect(await lines(s)).toHaveLength(1);
    });

    it('two people at the same moment: one seal, one line, one 409', async () => {
      const s = await seed([{ minutes: 120 }]);
      // Both are made to wait for the student's row, so they are really at it together.
      const gate = await pool.connect();
      await gate.query('BEGIN');
      await gate.query('SELECT 1 FROM students WHERE id = $1 FOR UPDATE', [s.studentId]);
      const both = [post(s, 'archive', 'owner'), post(s, 'archive', 'staff')].map((r) => r.then((res) => res));
      await vi.waitFor(async () => {
        const { rows } = await pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM students WHERE id = $1 AND tenant_id = $2 FOR UPDATE%'`);
        expect(rows[0].n).toBeGreaterThanOrEqual(2);
      }, { timeout: 10_000 });
      await gate.query('COMMIT');
      gate.release();
      const answers = await Promise.all(both);
      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      const winner = school.users[answers[0].status === 200 ? 'owner' : 'staff'];
      const all = await lines(s);
      expect(all).toHaveLength(1);
      expect(all[0].actor_user_id).toBe(winner);
      expect(await row(s)).toMatchObject({ archived_by: winner, archive_hash: all[0].new_value.archiveHash });
    });

    it('after a restore it makes a new seal, and the old hash is the old value', async () => {
      const s = await seed([{ minutes: 120 }]);
      const first = await seal(s);
      await ok(s, 'restore');
      expect((await row(s)).archive_hash).toBe(first.hash);
      await pool.query('UPDATE lessons SET duration = 60 WHERE id = $1', [s.lessonIds[0]]);
      const second = await seal(s);
      expect(second.hash).not.toBe(first.hash);
      expect((await lines(s)).map((l) => l.old_value)).toEqual([null, { archiveHash: first.hash }]);
    });

    it('"Archive all eligible", one after the other as the page does it: only the one just archived by somebody else is a 409', async () => {
      const at = await makeSchool();
      const three = [];
      for (let i = 0; i < 3; i++) three.push(await seed([{ minutes: 120 }], { ...COMPLETED, completed_at: '2020-01-01' }, { learner_permit_expiration: '2020-06-01' }, at));
      const { getArchiveReadyWorklist } = await import('../services/studentService');
      expect((await getArchiveReadyWorklist(at.tid)).entries).toHaveLength(3);
      expect((await post(three[1], 'archive', 'staff', at)).status).toBe(200);
      const statuses = [];
      for (const s of three) statuses.push((await post(s, 'archive', 'owner', at)).status);
      expect(statuses).toEqual([200, 409, 200]);
      expect((await row(three[1])).archived_by).toBe(at.users.staff);
      expect((await getArchiveReadyWorklist(at.tid)).entries).toEqual([]);
    });
  });

  it('a hash from before stays as it is: read, refused, restored, and while others are archived', async () => {
    const old = 'a'.repeat(64);
    const s = await seed([{ minutes: 120 }], COMPLETED, { archive_hash: old, archived_at: '2026-04-01 12:00:00', archived_by: school.users.admin });
    const before = await row(s);
    const { getArchivedStudents, getStudentById } = await import('../services/studentService');
    expect((await getArchivedStudents(school.tid)).find((a) => a.studentId === s.studentId)?.archiveHash).toBe(old);
    await getStudentById(s.studentId, school.tid);
    await ok(await seed([{ minutes: 120 }]), 'archive');
    expect((await post(s, 'archive')).status).toBe(409);
    expect(await row(s)).toEqual(before);
    await ok(s, 'restore');
    expect(await row(s)).toEqual({ ...before, archived_at: null });
    expect(await lines(s)).toEqual([]);
    // Archived again, the old hash is kept beside the new one.
    await seal(s);
    expect((await lines(s))[0].old_value).toEqual({ archiveHash: old });
  });

  it("another school's student is not found, and the roles are as before", async () => {
    const s = await seed([{ minutes: 120 }]);
    expect((await post(s, 'archive', 'owner', other)).status).toBe(404);
    for (const role of ['viewer', 'instructor'] as Role[]) expect((await post(s, 'archive', role)).status, role).toBe(403);
    expect((await row(s)).archived_at).toBeNull();
    for (const role of ['owner', 'admin', 'staff'] as Role[]) await ok(await seed([{ minutes: 120 }]), 'archive', role);
    // Also for one that is archived already: the other school learns nothing.
    await ok(s, 'archive');
    expect((await post(s, 'archive', 'owner', other)).status).toBe(404);
  });
});
