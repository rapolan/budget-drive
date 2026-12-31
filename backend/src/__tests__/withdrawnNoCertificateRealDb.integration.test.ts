import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { snapshotHash } from '../utils/canonicalJson';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §13 "A withdrawn program never
 * gets a certificate" (fix/no-certificate-when-withdrawn): through every way to
 * issue one, also when it is withdrawn at that same moment. Fake data only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const ROUNDS = 20;
const WITHDRAWN = 'This program was withdrawn, so no certificate can be issued. Reopen the program first.';
const NOT_ACTIVE = 'This program is not active, so no certificate can be issued.';

type Role = 'owner' | 'admin' | 'staff';
interface School { tid: string; users: Record<Role, string>; instructorId: string }
interface Seeded { studentId: string; enrollmentId: string }
// Rows as they come: read, never written, by these tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe.runIf(TEST_DATABASE_URL)('real-Postgres: no certificate for a withdrawn program', () => {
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
    const tid = await insert('tenants', { name: `Withdrawn ${mark}`, slug: `withdrawn-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, 'Withdrawn', 'America/Los_Angeles', 'E4321')`, [tid]);
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    const people = {} as Record<Role, string>;
    for (const role of ['owner', 'admin', 'staff'] as Role[]) {
      people[role] = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Fake ${role}` });
      users.push(people[role]);
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [people[role], tid, role]);
    }
    return { tid, users: people, instructorId };
  }

  /** An adult, who needs no guardian, with an active program behind the wheel, unless told otherwise. */
  async function seed(enrollment: Record<string, unknown> = {}, dob = '1990-03-15'): Promise<Seeded> {
    const studentId = await insert('students', { tenant_id: school.tid, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', date_of_birth: dob });
    const enrollmentId = await insert('enrollments', { tenant_id: school.tid, student_id: studentId, program_type: 'driver_training', hours_required: 6, status: 'active', track_override: 'hours', ...enrollment });
    return { studentId, enrollmentId };
  }
  const online = () => seed({ program_type: 'driver_education', hours_required: 30, total_cost: 0, de_delivery_mode: 'online', track_override: null });
  /** Driver education in class, all four days attended, not completed yet. */
  async function inClass(): Promise<Seeded> {
    const s = await seed({ program_type: 'driver_education', hours_required: 30, total_cost: 0, de_delivery_mode: 'classroom', track_override: null });
    const cohortId = await insert('de_cohorts', { tenant_id: school.tid, name: 'Heron class', teacher_instructor_id: school.instructorId, capacity: 10 });
    await insert('de_cohort_enrollments', { tenant_id: school.tid, cohort_id: cohortId, enrollment_id: s.enrollmentId });
    for (const day of [1, 2, 3, 4]) {
      const session = await insert('de_cohort_sessions', { tenant_id: school.tid, cohort_id: cohortId, curriculum_day: day, session_date: `2026-01-0${day + 4}` });
      await insert('de_attendance', { tenant_id: school.tid, enrollment_id: s.enrollmentId, session_id: session, present: true });
    }
    return s;
  }

  const send = (url: string, body: object | undefined, role: Role = 'owner', at = school, method: 'post' | 'get' = 'post') => {
    const req = request(app)[method](`/api/v1${url}`).set('Authorization',
      `Bearer ${jwt.sign({ userId: at.users[role], tenantId: at.tid, email: 'o@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`);
    return body === undefined ? req : req.send(body);
  };
  const expectStatus = (res: request.Response, status: number) => {
    expect(res.status, res.text).toBe(status);
    return res.body;
  };
  const expectRefused = (res: request.Response, message = WITHDRAWN) => expect(expectStatus(res, 409).error).toBe(message);

  // ---- The bodies as frontend/src/api sends them --------------------------
  /** Unused forms in the office, as the stock page receives them. */
  let nextSerial = 0;
  let prefix: string;
  const newSerial = () => `${prefix}${String((nextSerial += 1)).padStart(7, '0')}`;
  const form = (serialNumber = newSerial()) => ({ serialNumber, issueDate: '2026-11-21', issuedByInstructorId: school.instructorId as string | null });
  const completeAndIssue = (s: Seeded, body = form(), role: Role = 'owner', at = school) =>
    send(`/enrollments/${s.enrollmentId}/complete-and-issue-de-certificate`, body, role, at);
  const issue = (s: Seeded, body: object = form(), role: Role = 'owner', at = school) => send(`/enrollments/${s.enrollmentId}/certificate`, body, role, at);
  const complete = (s: Seeded) => send(`/enrollments/${s.enrollmentId}/complete`, {});
  const withdraw = (s: Seeded) => send(`/enrollments/${s.enrollmentId}/withdraw`, { reason: 'Moved away' });
  const reopen = (s: Seeded) => send(`/enrollments/${s.enrollmentId}/reopen`, { reason: 'Came back' });
  const drop = (s: Seeded) => send(`/students/${s.studentId}/close-out`, {
    reasonCode: 'moved_away', note: null, expectedOutstanding: 0, expectedCredit: 0, expectedFutureLessonIds: [], lateFeeLessonIds: [], notifyStudent: false,
  });
  const ask = (requestType: string, subjectId: string, details: object, note: string | null = null) =>
    send('/approvals', { requestType, subjectId, amount: null, reasonCode: null, note, details }, 'staff');
  const askToIssue = (s: Seeded, mode: 'record' | 'complete_and_issue', body = form()) => ask('certificate_issue', s.enrollmentId, { ...body, mode });
  const approve = (id: string, confirmSnapshotHash: string | null = null) => send(`/approvals/${id}/approve`, { confirmSnapshotHash }, 'admin');
  const voidIt = (certificateId: string, reissue: object | null) => send(`/certificates/${certificateId}/void-issued`, { reason: 'Misprint', reissue });
  const worksheet = async (s: Seeded, serialNumber: string, enrollmentId: string | null = null, role: Role = 'owner') => {
    const { version } = (await pool.query('SELECT version FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2', [school.tid, serialNumber])).rows[0];
    return send('/certificate-stock/worksheet', {
      instructorId: school.instructorId,
      entries: [{
        serialNumber, expectedVersion: Number(version), outcome: 'issued', studentId: s.studentId, enrollmentId, issueDate: '2026-11-21',
        recordMatchesWorksheet: true, voidReason: null, spoiledReturned: false, confirmNotAssigned: true, studentChanges: null,
      }],
    }, role);
  };
  let btwSerial = 0;
  const newBtwSerial = () => `B${prefix}${String((btwSerial += 1)).padStart(7, '0')}`;

  // ---- What is stored -----------------------------------------------------
  const listed = async (s: Seeded, list: 'de-worklist' | 'worklist' = 'de-worklist'): Promise<boolean> =>
    expectStatus(await send(`/certificates/${list}`, undefined, 'owner', school, 'get'), 200).data.some((e: Any) => e.enrollmentId === s.enrollmentId);
  const program = async (s: Seeded): Promise<Any> => (await pool.query('SELECT * FROM enrollments WHERE id = $1', [s.enrollmentId])).rows[0];
  const certificatesOf = async (s: Seeded): Promise<Any[]> =>
    (await pool.query('SELECT * FROM certificates WHERE enrollment_id = $1 ORDER BY created_at', [s.enrollmentId])).rows;
  /** Every row of the school that issuing a certificate could write. */
  const everything = async () => JSON.stringify(await Promise.all(
    ['enrollments', 'certificates', 'certificate_stock_serials', 'approval_requests', 'audit_log'].map(async (table) =>
      (await pool.query(`SELECT row_to_json(t)::text AS r FROM ${table} t WHERE tenant_id = $1 ORDER BY 1`, [school.tid])).rows)
  ));
  /** Refused, and nothing at all was written. */
  async function refusedAndUntouched(act: () => PromiseLike<request.Response>, message = WITHDRAWN) {
    const before = await everything();
    expectRefused(await act(), message);
    expect(await everything()).toBe(before);
  }

  /** `change` is made but not saved yet when `act` starts; it is saved once `act` waits for the row. */
  async function whileChanging(s: Seeded, change: (c: PoolClient) => Promise<unknown>, act: () => PromiseLike<request.Response>) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await change(client);
      const { pid } = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0];
      const answer = Promise.resolve(act());
      const until = Date.now() + 5000;
      const waiting = async () =>
        (await pool.query('SELECT count(*)::int AS n FROM pg_stat_activity a WHERE $1::int = ANY(pg_blocking_pids(a.pid))', [pid])).rows[0].n > 0;
      while (!(await waiting()) && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
      expect(await waiting()).toBe(true);
      await client.query('COMMIT');
      return await answer;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  const nowWithdrawn = (s: Seeded) => (c: PoolClient) =>
    c.query(`UPDATE enrollments SET status = 'withdrawn', completed = false, completed_at = NULL, withdrawn_at = now() WHERE id = $1`, [s.enrollmentId]);

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    [school, other] = [await makeSchool(), await makeSchool()];
    prefix = `W${Array.from(String(Date.now()).slice(-6)).map((d) => String.fromCharCode(65 + Number(d))).join('')}`;
    for (const [formType, letters] of [['DL_400B', prefix], ['DL_400D', `B${prefix}`]])
      expectStatus(await send('/certificate-stock/batches', { formType, firstSerial: `${letters}0000001`, lastSerial: `${letters}0000400`, receivedOn: '2026-11-03', issuedBeforeBdp: null }), 201);
  });

  afterAll(async () => {
    // Test teardown only: these tables refuse deletes, so triggers are off for
    // THIS transaction only.
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    for (const table of ['certificate_stock_serials', 'certificate_stock_batches', 'certificates', 'approval_requests', 'audit_log', 'student_close_outs', 'notification_queue', 'de_attendance', 'de_cohort_enrollments', 'de_cohort_sessions', 'de_cohorts', 'enrollments', 'students'])
      await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  });

  describe('in class, all 4 days attended', () => {
    it.each([['withdrawn', withdraw], ['dropped with Drop student', drop]])('%s: not on the list, and complete and issue writes nothing', async (_how, leave) => {
      const s = await inClass();
      expect(await listed(s)).toBe(true);
      expect((await leave(s)).status).toBeLessThan(300);
      expect((await program(s)).status).toBe('withdrawn');
      expect(await listed(s)).toBe(false);
      await refusedAndUntouched(() => completeAndIssue(s));
      expect(await certificatesOf(s)).toEqual([]);
    });

    it('after Reopen: on the list again, and the certificate is issued', async () => {
      const s = await inClass();
      expectStatus(await withdraw(s), 200);
      expectStatus(await reopen(s), 200);
      expect(await listed(s)).toBe(true);
      const body = form();
      expectStatus(await completeAndIssue(s, body), 201);
      expect(await program(s)).toMatchObject({ status: 'completed', completed: true });
      expect(await certificatesOf(s)).toMatchObject([{ status: 'issued', serial_number: body.serialNumber, form_type: 'DL_400B' }]);
      expect(await listed(s)).toBe(false);
    });

    it.each(['inactive', 'suspended'])('%s: not on the list, and refused in its own words', async (status) => {
      const s = await inClass();
      await pool.query('UPDATE enrollments SET status = $2 WHERE id = $1', [s.enrollmentId, status]);
      expect(await listed(s)).toBe(false);
      await refusedAndUntouched(() => completeAndIssue(s), NOT_ACTIVE);
      await refusedAndUntouched(() => askToIssue(s, 'complete_and_issue'), NOT_ACTIVE);
    });

    it('already completed: today\'s answer', async () => {
      const s = await inClass();
      expectStatus(await complete(s), 200);
      expect(await listed(s)).toBe(true);
      expect(expectStatus(await completeAndIssue(s), 400).error).toBe('This enrollment is already marked complete');
    });
  });

  describe('approvals', () => {
    it('a new request for a withdrawn program is refused, both ways', async () => {
      const s = await inClass();
      expectStatus(await withdraw(s), 200);
      await refusedAndUntouched(() => askToIssue(s, 'complete_and_issue'));
      await refusedAndUntouched(() => askToIssue(s, 'record'));
    });

    it('withdrawn while it waits: approving writes nothing, and it can still be declined', async () => {
      const s = await inClass();
      const asked = expectStatus(await askToIssue(s, 'complete_and_issue'), 201).data;
      expectStatus(await withdraw(s), 200);
      await refusedAndUntouched(() => approve(asked.id));
      expect((await pool.query('SELECT status FROM approval_requests WHERE id = $1', [asked.id])).rows[0].status).toBe('pending');
      expect(expectStatus(await send(`/approvals/${asked.id}/decline`, { reason: 'Withdrawn' }, 'admin'), 200).data.status).toBe('declined');
      expect(await certificatesOf(s)).toEqual([]);
    });

    it('withdrawn, then reopened, while it waits: approved, the record is the same', async () => {
      const s = await inClass();
      const asked = expectStatus(await askToIssue(s, 'complete_and_issue'), 201).data;
      expectStatus(await withdraw(s), 200);
      expectStatus(await reopen(s), 200);
      expect(expectStatus(await approve(asked.id), 200).data.request).toMatchObject({ status: 'approved', reconfirmed: false });
      expect(await certificatesOf(s)).toHaveLength(1);
    });

    it('a request to record one, for a program that is reopened and then withdrawn: this message, not "the record changed"', async () => {
      const s = await seed();
      expectStatus(await complete(s), 200);
      const asked = expectStatus(await askToIssue(s, 'record', form('PLAIN-1')), 201).data;
      expectStatus(await reopen(s), 200);
      expectStatus(await withdraw(s), 200);
      await refusedAndUntouched(() => approve(asked.id));
    });

    it('a request saved by the version before this one is approved as unchanged', async () => {
      const s = await inClass();
      // What was stored then, written out by hand: no status in it.
      const snapshot = {
        enrollmentId: s.enrollmentId, studentId: s.studentId, programType: 'driver_education', deDeliveryMode: 'classroom', completed: false, completionDate: null,
        hoursRequired: '30.00', hoursCompleted: '0.00', lessonsCompleted: 0, lessonsStillScheduled: 0, classroomDaysAttended: 4, dobOnFile: true, issuedCertificateId: null,
        serialAlreadyRecorded: false,
      };
      const id = await insert('approval_requests', {
        tenant_id: school.tid, request_type: 'certificate_issue', subject_type: 'enrollment', subject_id: s.enrollmentId, student_id: s.studentId,
        details: JSON.stringify({ ...form(), mode: 'complete_and_issue' }), snapshot: JSON.stringify(snapshot), snapshot_hash: snapshotHash(snapshot), requested_by: school.users.staff,
      });
      expect(expectStatus(await approve(id), 200).data.request).toMatchObject({ status: 'approved', reconfirmed: false });
      expect(await certificatesOf(s)).toHaveLength(1);
    });
  });

  describe('every other way to issue one', () => {
    /** Behind the wheel, with an issued certificate, then reopened and withdrawn: the certificate stays. */
    async function certifiedThenWithdrawn() {
      const s = await seed();
      expectStatus(await complete(s), 200);
      const certificateId: string = expectStatus(await issue(s, form(newBtwSerial())), 201).data.id;
      const reissue = form(newBtwSerial());
      const asked = expectStatus(await ask('certificate_void', certificateId, { reissue }, 'Misprint'), 201).data;
      expectStatus(await reopen(s), 200);
      expectStatus(await withdraw(s), 200);
      return { s, certificateId, reissue, asked };
    }

    it('record a certificate: refused, also from the student\'s record, which sends no instructor', async () => {
      const s = await seed();
      expectStatus(await withdraw(s), 200);
      await refusedAndUntouched(() => issue(s, form(newBtwSerial())));
      await refusedAndUntouched(() => issue(s, { serialNumber: newBtwSerial(), issueDate: '2026-11-21' }));
    });

    it('a replacement is refused and the old certificate stays issued; a void alone still works', async () => {
      const { s, certificateId, reissue, asked } = await certifiedThenWithdrawn();
      await refusedAndUntouched(() => voidIt(certificateId, reissue));
      await refusedAndUntouched(() => approve(asked.id));
      await refusedAndUntouched(() => ask('certificate_void', certificateId, { reissue: form(newBtwSerial()) }, 'Again'));
      expectStatus(await voidIt(certificateId, null), 200);
      expect(await certificatesOf(s)).toMatchObject([{ status: 'void' }]);
    });

    it.each(['owner', 'staff'] as Role[])('the worksheet, as %s: the program chosen or not', async (role) => {
      const s = await seed();
      expectStatus(await withdraw(s), 200);
      const serial = newBtwSerial();
      const message = `${serial}: ${WITHDRAWN}`;
      await refusedAndUntouched(() => worksheet(s, serial, null, role), message);
      await refusedAndUntouched(() => worksheet(s, serial, s.enrollmentId, role), message);
    });

    it('the worksheet: a withdrawn program next to a completed one is passed over', async () => {
      const old = await seed();
      expectStatus(await withdraw(old), 200);
      const enrollmentId = await insert('enrollments', { tenant_id: school.tid, student_id: old.studentId, program_type: 'driver_training', hours_required: 6, status: 'active' });
      expectStatus(await complete({ ...old, enrollmentId }), 200);
      expectStatus(await worksheet(old, newBtwSerial()), 200);
      expect(await certificatesOf({ ...old, enrollmentId })).toHaveLength(1);
      expect(await certificatesOf(old)).toEqual([]);
    });

    it.each([false, true])('the last gate: insertIssuedCertificateRow refuses a withdrawn program, marked completed: %s', async (completed) => {
      const { insertIssuedCertificateRow } = await import('../services/certificateService');
      const { lockProgram } = await import('../services/programRecords');
      const { withTransaction } = await import('../services/bookingLocks');
      const s = await seed();
      await pool.query(`UPDATE enrollments SET status = 'withdrawn', completed = $2, completed_at = CASE WHEN $2 THEN now() END WHERE id = $1`, [s.enrollmentId, completed]);
      const before = await everything();
      await expect(withTransaction(async (db) => {
        const { enrollment } = (await lockProgram(db, school.tid, s.enrollmentId))!;
        return insertIssuedCertificateRow(db, school.tid, {
          enrollment, serialNumber: newBtwSerial(), issueDate: '2026-11-21', issuedByInstructorId: null, recordedBy: school.users.owner,
          preparedBy: school.users.owner, approvedBy: school.users.owner, approvalRequestId: null, reissueOfCertificateId: null,
        });
      })).rejects.toMatchObject({ statusCode: 409, message: WITHDRAWN });
      expect(await everything()).toBe(before);
    });

    it('marked completed and withdrawn at once: on neither list, and no way through', async () => {
      const oddly = async (s: Seeded) => {
        await pool.query(`UPDATE enrollments SET status = 'withdrawn', completed = true, completed_at = now() WHERE id = $1`, [s.enrollmentId]);
        return s;
      };
      const [btw, de, room] = [await oddly(await seed({}, '2010-03-15')), await oddly(await online()), await oddly(await inClass())];
      expect([await listed(btw, 'worklist'), await listed(de, 'worklist'), await listed(de), await listed(room)]).toEqual([false, false, false, false]);
      for (const s of [btw, de]) {
        await refusedAndUntouched(() => issue(s, form(`ODD-${s.enrollmentId.slice(0, 8)}`)));
        await refusedAndUntouched(() => askToIssue(s, 'record', form(`ODD-${s.enrollmentId.slice(0, 8)}`)));
      }
      const serial = newBtwSerial();
      await refusedAndUntouched(() => worksheet(btw, serial), `${serial}: ${WITHDRAWN}`);
    });
  });

  describe('at the same moment', () => {
    it.each([
      ['complete and issue', inClass, (s: Seeded) => completeAndIssue(s)],
      ['record', async () => { const s = await seed(); expectStatus(await complete(s), 200); return s; }, (s: Seeded) => issue(s, form(newBtwSerial()))],
    ])('withdrawn after the first look of "%s", before it has the lock: refused', async (_how, make, act) => {
      const s = await make();
      expectRefused(await whileChanging(s, nowWithdrawn(s), () => act(s)));
      expect(await certificatesOf(s)).toEqual([]);
      expect(await program(s)).toMatchObject({ status: 'withdrawn', completed: false });
    });

    it.each([
      ['Withdraw', withdraw, 'complete and issue'],
      ['Withdraw', withdraw, 'an approval'],
      ['Drop student', drop, 'complete and issue'],
      ['Drop student', drop, 'an approval'],
    ])(`%s and issuing, ${ROUNDS} rounds: one of the two, and no deadlock`, async (_leave, leave, how) => {
      for (let i = 0; i < ROUNDS; i++) {
        const s = await inClass();
        const requestId: string | null = how === 'an approval' ? expectStatus(await askToIssue(s, 'complete_and_issue'), 201).data.id : null;
        const act = () => (requestId ? approve(requestId) : completeAndIssue(s));
        const calls = i % 2 ? [act(), leave(s)] : [leave(s), act()];
        const [a, b] = await Promise.all(calls);
        const issued = i % 2 ? a : b;
        const { status, completed, withdrawn_at } = await program(s);
        const certificates = await certificatesOf(s);
        expect([200, 201, 409], issued.text).toContain(issued.status);
        expect([a.status, b.status].every((code) => code < 500), `${a.text} ${b.text}`).toBe(true);
        if (issued.status === 409) {
          expect(issued.body.error).toBe(WITHDRAWN);
          expect([status, completed, certificates.length]).toEqual(['withdrawn', false, 0]);
        } else {
          // No trace of a withdrawal either: it never came first and was then overwritten.
          expect([status, completed, withdrawn_at, certificates.length]).toEqual(['completed', true, null, 1]);
        }
      }
    });
  });

  describe('unchanged', () => {
    it('in class: complete and issue, and by request', async () => {
      const [direct, asked] = [await inClass(), await inClass()];
      expectStatus(await completeAndIssue(direct), 201);
      const { id } = expectStatus(await askToIssue(asked, 'complete_and_issue'), 201).data;
      expectStatus(await approve(id), 200);
      for (const s of [direct, asked]) {
        expect(await program(s)).toMatchObject({ status: 'completed', completed: true });
        expect(await certificatesOf(s)).toMatchObject([{ status: 'issued', form_type: 'DL_400B' }]);
      }
    });

    it('online: completed, on the list, recorded', async () => {
      const s = await online();
      expectStatus(await complete(s), 200);
      expect(await listed(s)).toBe(true);
      expectStatus(await issue(s, form('ONLINE-1')), 201);
      expect(await certificatesOf(s)).toMatchObject([{ status: 'issued', form_type: 'DL_400C' }]);
    });

    it('behind the wheel from the worksheet, then void with a replacement', async () => {
      const s = await seed();
      expectStatus(await complete(s), 200);
      const [result] = expectStatus(await worksheet(s, newBtwSerial()), 200).data.results;
      expect(result.status).toBe('issued');
      expectStatus(await voidIt(result.certificateId, form(newBtwSerial())), 200);
      expect(await certificatesOf(s)).toMatchObject([{ status: 'void' }, { status: 'issued', reissue_of_certificate_id: result.certificateId }]);
    });

    it('another school gets a 404, withdrawn or not', async () => {
      for (const leave of [false, true]) {
        const s = await inClass();
        if (leave) expectStatus(await withdraw(s), 200);
        const before = await everything();
        expect((await completeAndIssue(s, form(), 'owner', other)).status).toBe(404);
        expect((await issue(s, form(), 'owner', other)).status).toBe(404);
        expect((await send('/approvals', { requestType: 'certificate_issue', subjectId: s.enrollmentId, amount: null, reasonCode: null, note: null, details: { ...form(), mode: 'complete_and_issue' } }, 'staff', other)).status).toBe(404);
        expect(await everything()).toBe(before);
      }
    });
  });
});
