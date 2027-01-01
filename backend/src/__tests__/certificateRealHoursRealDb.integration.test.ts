import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { certificateFingerprint } from '../utils/canonicalCertificate';

/**
 * Real-Postgres proof of docs/ARCHITECTURE.md §125: a certificate and a
 * completed program are recorded with the hours really done, and each record
 * can be checked later from its line in the audit log. Fake data only.
 *
 * Gated behind TEST_DATABASE_URL, like every other *RealDb test here.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TZ = 'America/Los_Angeles';
const ROUNDS = 20;

type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
interface School { tid: string; users: Record<Role, string>; identities: Record<Role, string>; instructorId: string }
interface L { minutes: number; kind?: 'behind_wheel' | 'classroom' | 'road_test_prep'; status?: string }
interface Seeded { school: School; studentId: string; enrollmentId: string; lessonIds: string[] }
type Json = null | string | number | boolean | Json[] | { [key: string]: Json };
type Pairs = [string, string][];
// Rows and answers as they come: read, never written, by these tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** Both written here a second time on purpose, from the words in §125, so the app doesn't check itself. */
const canonical = (value: Json): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
};
const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const completionHashOf = (facts: Json) => sha256(canonical(facts));
const fingerprintOf = (salt: string, facts: Pairs) => sha256(`${salt}\n${JSON.stringify(facts)}`);

const CERTIFICATE_FIELDS = [
  'v', 'certificateId', 'tenantId', 'serialNumber', 'formType', 'status', 'issueDate', 'enrollmentId', 'programType', 'completionDate',
  'hoursRequired', 'hoursTaught', 'hoursElsewhere', 'hoursTotal',
  'issuedByInstructorId', 'preparedByIdentityId', 'approvedByIdentityId', 'reissueOfCertificateId', 'voidedOn',
];
const four = ([hoursRequired, hoursTaught, hoursElsewhere, hoursTotal]: string[]) => ({ hoursRequired, hoursTaught, hoursElsewhere, hoursTotal });

describe.runIf(TEST_DATABASE_URL)('real-Postgres: certificates and completions with the hours really done', () => {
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
    const tid = await insert('tenants', { name: `Hours ${mark}`, slug: `hours-${mark}`, email: `${mark}@example.com`, status: 'active', plan_tier: 'basic' });
    tenants.push(tid);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, license_number) VALUES ($1, 'Hours', $2, 'E4321')`, [tid, TZ]);
    const people = {} as Record<Role, string>;
    const identities = {} as Record<Role, string>;
    const instructorId = await insert('instructors', { tenant_id: tid, full_name: 'Ivy Instructor', email: `i-${mark}@example.com`, phone: '555-0199', hire_date: '2026-01-01' });
    for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as Role[]) {
      people[role] = await insert('users', { email: `${role}-${mark}@example.com`, password_hash: `$2b$10$${'x'.repeat(53)}`, full_name: `Fossa ${role}` });
      users.push(people[role]);
      identities[role] = (await pool.query('SELECT identity_id FROM users WHERE id = $1', [people[role]])).rows[0].identity_id;
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`, [people[role], tid, role, role === 'instructor' ? instructorId : null]);
    }
    return { tid, users: people, identities, instructorId };
  }

  /** An adult, unless told otherwise, on hours, with an active program: behind the wheel, 6 hours required. */
  async function seed(lessons: L[] = [], enrollment: Record<string, unknown> = {}, student: Record<string, unknown> = {}, at = school): Promise<Seeded> {
    const studentId = await insert('students', { tenant_id: at.tid, full_name: 'Mia Fake', first_name: 'Mia', last_name: 'Fake', date_of_birth: '1990-03-15', ...student });
    const enrollmentId = await insert('enrollments', { tenant_id: at.tid, student_id: studentId, program_type: 'driver_training', hours_required: 6, status: 'active', track_override: 'hours', ...enrollment });
    const lessonIds: string[] = [];
    for (const [i, l] of lessons.entries())
      lessonIds.push(await insert('lessons', {
        tenant_id: at.tid, instructor_id: at.instructorId, enrollment_id: enrollmentId, date: `2026-02-0${i + 1}`,
        start_time: '09:00', end_time: '11:00', duration: l.minutes, lesson_type: l.kind ?? 'behind_wheel', cost: 0, status: l.status ?? 'completed',
      }));
    return { school: at, studentId, enrollmentId, lessonIds };
  }
  const elsewhere = (s: Seeded, minutes: number, over: Record<string, unknown> = {}) =>
    insert('other_school_hours', { tenant_id: s.school.tid, enrollment_id: s.enrollmentId, school_name: 'Golden State', minutes, proof_date: '2025-11-14', proof_kind: 'transcript', added_by: s.school.users.owner, ...over });
  const de = (over: Record<string, unknown> = {}) => ({ program_type: 'driver_education', hours_required: 30, total_cost: 0, de_delivery_mode: 'online', track_override: null, ...over });
  /** Driver education in class, all four days attended, not completed yet. */
  async function inClass(over: Record<string, unknown> = {}, student: Record<string, unknown> = {}): Promise<Seeded> {
    const s = await seed([], de({ de_delivery_mode: 'classroom', ...over }), student);
    const cohortId = await insert('de_cohorts', { tenant_id: school.tid, name: 'Hyena class', teacher_instructor_id: school.instructorId, capacity: 10 });
    await insert('de_cohort_enrollments', { tenant_id: school.tid, cohort_id: cohortId, enrollment_id: s.enrollmentId });
    for (const day of [1, 2, 3, 4]) {
      const session = await insert('de_cohort_sessions', { tenant_id: school.tid, cohort_id: cohortId, curriculum_day: day, session_date: `2026-01-0${day + 4}` });
      await insert('de_attendance', { tenant_id: school.tid, enrollment_id: s.enrollmentId, session_id: session, present: true });
    }
    return s;
  }

  const send = (url: string, body: object | undefined, role: Role = 'owner', at = school, method: 'post' | 'put' | 'get' = 'post') => {
    const req = request(app)[method](`/api/v1${url}`).set('Authorization',
      `Bearer ${jwt.sign({ userId: at.users[role], tenantId: at.tid, email: 'o@example.com', role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' })}`);
    return body === undefined ? req : req.send(body);
  };
  const expectStatus = (res: request.Response, status: number) => {
    expect(res.status, res.text).toBe(status);
    return res.body;
  };

  // ---- The bodies as frontend/src/api sends them --------------------------
  const complete = (s: Seeded, role: Role = 'owner') => send(`/enrollments/${s.enrollmentId}/complete`, {}, role);
  const reopen = (s: Seeded) => send(`/enrollments/${s.enrollmentId}/reopen`, { reason: 'One lesson was missing' });
  let nextSerial = 0;
  const newSerial = () => `HRS-${String((nextSerial += 1)).padStart(5, '0')}`;
  const form = (serialNumber = newSerial()) => ({ serialNumber, issueDate: '2026-11-21', issuedByInstructorId: school.instructorId as string | null });
  const issue = (s: Seeded, body = form(), role: Role = 'owner') => send(`/enrollments/${s.enrollmentId}/certificate`, body, role);
  const completeAndIssue = (s: Seeded, body = form(), role: Role = 'owner') => send(`/enrollments/${s.enrollmentId}/complete-and-issue-de-certificate`, body, role);
  const ask = (requestType: string, subjectId: string, details: object, note: string | null = null) =>
    send('/approvals', { requestType, subjectId, amount: null, reasonCode: null, note, details }, 'staff');
  const approve = (id: string, role: Role = 'admin') => send(`/approvals/${id}/approve`, { confirmSnapshotHash: null }, role);
  const voidIt = (certificateId: string, reissue: object | null) => send(`/certificates/${certificateId}/void-issued`, { reason: 'Misprint', reissue });
  const addHours = (s: Seeded, hours: number) =>
    send(`/enrollments/${s.enrollmentId}/other-school-hours`, { schoolName: 'Golden State', hours, proofDate: '2025-11-14', proofKind: 'transcript', proofSeen: true });
  const correctToNoShow = (lessonId: string) => send(`/lessons/${lessonId}/no-show`, { allowCorrection: true });

  // ---- What is stored -----------------------------------------------------
  const program = async (s: Seeded): Promise<Any> =>
    (await pool.query(`SELECT *, to_char(completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_iso FROM enrollments WHERE id = $1`, [s.enrollmentId])).rows[0];
  const certificate = async (id: string): Promise<Any> => (await pool.query('SELECT * FROM certificates WHERE id = $1', [id])).rows[0];
  const certificatesOf = async (s: Seeded): Promise<Any[]> => (await pool.query('SELECT * FROM certificates WHERE enrollment_id = $1 ORDER BY created_at', [s.enrollmentId])).rows;
  const lines = async (subjectId: string, action: string): Promise<Any[]> =>
    (await pool.query('SELECT * FROM audit_log WHERE subject_id = $1 AND action = $2 ORDER BY created_at, id', [subjectId, action])).rows;

  /** The check from §125 for a certificate: the line's facts and the certificate's salt give its fingerprint. */
  async function checkCertificate(id: string): Promise<Record<string, string>> {
    const row = await certificate(id);
    const all = await lines(id, 'certificate.issued');
    expect(all).toHaveLength(1);
    const { version, facts, fingerprint } = all[0].new_value;
    expect(version).toBe('bdp.certificate.v2');
    expect(facts.map(([name]: [string, string]) => name)).toEqual(CERTIFICATE_FIELDS);
    for (const [name, value] of facts) expect(typeof value, name).toBe('string');
    expect(fingerprintOf(row.salt, facts)).toBe(row.fingerprint);
    expect(fingerprint).toBe(row.fingerprint);
    const other = facts.map(([name, value]: [string, string]) => [name, name === 'hoursTotal' ? `${value}1` : value]);
    expect(fingerprintOf(row.salt, other)).not.toBe(row.fingerprint);
    const read = Object.fromEntries(facts);
    expect(read).toMatchObject({ v: version, certificateId: id, tenantId: row.tenant_id, serialNumber: row.serial_number, enrollmentId: row.enrollment_id, status: 'issued', voidedOn: '' });
    return read;
  }
  /** The same for a completed program. */
  async function checkCompletion(s: Seeded): Promise<Record<string, string>> {
    const row = await program(s);
    const last = (await lines(s.enrollmentId, 'enrollment.completed')).at(-1);
    expect(last, 'a line in the audit log').toBeDefined();
    const { completionHash, version, facts } = last.new_value;
    expect(version).toBe('bdp.completion.v2');
    expect(Object.keys(last.new_value).sort()).toEqual(['completionHash', 'facts', 'version']);
    expect(completionHashOf(facts)).toBe(row.completion_hash);
    expect(completionHash).toBe(row.completion_hash);
    expect(completionHashOf({ ...facts, hoursTotal: `${facts.hoursTotal}1` })).not.toBe(row.completion_hash);
    expect(facts).toEqual({ v: version, enrollmentId: s.enrollmentId, programType: row.program_type, completedAt: row.completed_iso ?? facts.completedAt, ...four([facts.hoursRequired, facts.hoursTaught, facts.hoursElsewhere, facts.hoursTotal]) });
    return facts;
  }
  /** Completes, records a certificate, and gives the four hours of both records after checking both. */
  async function bothRecords(s: Seeded) {
    expectStatus(await complete(s), 200);
    const done = await checkCompletion(s);
    const cert = await checkCertificate(expectStatus(await issue(s), 201).data.id);
    const hoursOf = (r: Record<string, string>) => [r.hoursRequired, r.hoursTaught, r.hoursElsewhere, r.hoursTotal];
    expect(hoursOf(cert)).toEqual(hoursOf(done));
    return hoursOf(done);
  }

  /** The app's own audit writer, failing for one action. */
  async function whileAuditFails(action: string, act: () => Promise<void>) {
    const auditService = await import('../services/auditService');
    const real = auditService.recordAudit;
    const broken = vi.spyOn(auditService, 'recordAudit').mockImplementation(async (entry, db) => {
      if ((entry.action as string) === action) throw new Error('audit is down');
      return real(entry, db);
    });
    try {
      await act();
      expect(broken.mock.calls.map(([entry]) => entry.action)).toContain(action);
    } finally {
      broken.mockRestore();
    }
  }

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
    for (const table of ['certificate_stock_serials', 'certificate_stock_batches', 'certificates', 'approval_requests', 'audit_log', 'other_school_hours', 'student_close_outs', 'notification_queue', 'fee_flags', 'de_attendance', 'de_cohort_enrollments', 'de_cohort_sessions', 'de_cohorts', 'lessons', 'enrollments', 'students'])
      await client.query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    await client.query('COMMIT');
    client.release();
    await pool.query('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [tenants]);
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users]);
    await pool.end();
    await appPool.end();
  });

  describe('the hours in both records', () => {
    it('completed at 3 of 6 hours: 6 required, 3 taught, 3 in total', async () => {
      expect(await bothRecords(await seed([{ minutes: 120 }, { minutes: 60 }]))).toEqual(['6.00', '3.00', '0.00', '3.00']);
    });

    it('4 hours here and 2 elsewhere; a removed entry, an older classroom lesson and lessons that did not happen are not in it', async () => {
      const s = await seed([{ minutes: 120 }, { minutes: 120 }, { minutes: 120, kind: 'classroom' }, { minutes: 60, kind: 'road_test_prep' }, { minutes: 120, status: 'cancelled' }, { minutes: 120, status: 'no_show' }]);
      await elsewhere(s, 120);
      await elsewhere(s, 60, { removed_by: school.users.owner, removed_at: new Date() });
      expect(await bothRecords(s)).toEqual(['6.00', '4.00', '2.00', '6.00']);
    });

    it('1.75 hours elsewhere and three lessons of 100 minutes are exact', async () => {
      const s = await seed([{ minutes: 100 }, { minutes: 100 }, { minutes: 100 }]);
      await elsewhere(s, 105);
      expect(await bothRecords(s)).toEqual(['6.00', '5.00', '1.75', '6.75']);
    });

    it('minutes are added up before they become hours: 50 here and 50 elsewhere are 1.67, as in the archive (§124)', async () => {
      const s = await seed([{ minutes: 50 }]);
      await elsewhere(s, 50);
      expect(await bothRecords(s)).toEqual(['6.00', '0.83', '0.83', '1.67']);
    });

    it('nothing driven at all: zeros, not empty', async () => {
      expect(await bothRecords(await seed())).toEqual(['6.00', '0.00', '0.00', '0.00']);
    });

    it.each([
      ['online, 24.5 hours entered', () => seed([], de({ manual_completed_hours: 24.5 })), '24.50'],
      ['online, none entered', () => seed([], de()), ''],
      ['online, 0 entered', () => seed([], de({ manual_completed_hours: 0 })), '0.00'],
      ['in class, 28 hours entered', () => inClass({ manual_completed_hours: 28 }), '28.00'],
      ['in class, none entered', () => inClass(), ''],
    ])('driver education %s: exactly that, never the required hours', async (_case, make, total) => {
      expect(await bothRecords(await make())).toEqual(['30.00', '', '', total]);
    });

    it('the facts are in the order of version 1, with who, when and the school\'s own day', async () => {
      const s = await seed([{ minutes: 120 }]);
      expectStatus(await complete(s), 200);
      await pool.query(`UPDATE enrollments SET completed_at = '2026-11-21 05:00:00' WHERE id = $1`, [s.enrollmentId]);
      const { id } = expectStatus(await issue(s, form(), 'admin'), 201).data;
      const facts = await checkCertificate(id);
      // 05:00 UTC is the evening before at the school.
      expect(facts).toEqual({
        v: 'bdp.certificate.v2', certificateId: id, tenantId: school.tid, serialNumber: facts.serialNumber, formType: 'DL_400D', status: 'issued', issueDate: '2026-11-21',
        enrollmentId: s.enrollmentId, programType: 'driver_training', completionDate: '2026-11-20', ...four(['6.00', '2.00', '0.00', '2.00']),
        issuedByInstructorId: school.instructorId, preparedByIdentityId: school.identities.admin, approvedByIdentityId: school.identities.admin, reissueOfCertificateId: '', voidedOn: '',
      });
    });
  });

  describe('every way to issue a certificate can be checked', () => {
    const done = async () => {
      const s = await seed([{ minutes: 120 }, { minutes: 60 }]);
      expectStatus(await complete(s), 200);
      return s;
    };
    const THREE = four(['6.00', '3.00', '0.00', '3.00']);

    it('directly: the line is as before, with the version and the facts', async () => {
      const s = await done();
      const { id } = expectStatus(await issue(s), 201).data;
      expect(await checkCertificate(id)).toMatchObject(THREE);
      const row = await certificate(id);
      const [line] = await lines(id, 'certificate.issued');
      expect(line).toMatchObject({ tenant_id: school.tid, actor_user_id: school.users.owner, subject_type: 'certificate', old_value: null });
      const { version: _v, facts: _f, ...asBefore } = line.new_value;
      expect(asBefore).toEqual({
        enrollmentId: s.enrollmentId, serialNumber: row.serial_number, fingerprint: row.fingerprint,
        preparedBy: school.users.owner, approvedBy: school.users.owner, samePerson: true, approvalRequestId: row.approval_request_id,
      });
    });

    it('after approval: prepared by one person, approved by another', async () => {
      const s = await done();
      const asked = expectStatus(await ask('certificate_issue', s.enrollmentId, { ...form(), mode: 'record' }), 201).data;
      const { certificateId } = expectStatus(await approve(asked.id), 200).data.request.result;
      expect(await checkCertificate(certificateId)).toMatchObject({ ...THREE, preparedByIdentityId: school.identities.staff, approvedByIdentityId: school.identities.admin });
      const [line] = await lines(certificateId, 'certificate.issued');
      expect(line).toMatchObject({ actor_user_id: school.users.admin, new_value: { samePerson: false, approvalRequestId: asked.id } });
    });

    it.each(['directly', 'after approval'])('complete and issue %s: both records', async (how) => {
      const s = await inClass({ manual_completed_hours: 26 });
      let id: string;
      if (how === 'directly') id = expectStatus(await completeAndIssue(s), 201).data.certificate.id;
      else {
        const asked = expectStatus(await ask('certificate_issue', s.enrollmentId, { ...form(), mode: 'complete_and_issue' }), 201).data;
        id = expectStatus(await approve(asked.id), 200).data.request.result.certificateId;
      }
      const hours = four(['30.00', '', '', '26.00']);
      expect(await checkCertificate(id)).toMatchObject({ ...hours, formType: 'DL_400B' });
      expect(await checkCompletion(s)).toMatchObject(hours);
      const all = await lines(s.enrollmentId, 'enrollment.completed');
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ actor_user_id: how === 'directly' ? school.users.owner : school.users.admin, subject_type: 'enrollment', old_value: null });
    });

    it.each(['directly', 'after approval'])('a replacement %s: with the hours of that moment', async (how) => {
      const s = await done();
      const first = expectStatus(await issue(s), 201).data.id as string;
      const before = await certificate(first);
      expectStatus(await correctToNoShow(s.lessonIds[1]), 200);
      let id: string;
      if (how === 'directly') id = expectStatus(await voidIt(first, form()), 200).data.replacement.id;
      else {
        const asked = expectStatus(await ask('certificate_void', first, { reissue: form() }, 'Misprint'), 201).data;
        id = expectStatus(await approve(asked.id), 200).data.request.result.replacementCertificateId;
      }
      expect(await checkCertificate(id)).toMatchObject({ ...four(['6.00', '2.00', '0.00', '2.00']), reissueOfCertificateId: first });
      expect((await lines(id, 'certificate.issued'))[0].new_value.reissueOfCertificateId).toBe(first);
      // The first one still gives its own three hours.
      expect(await checkCertificate(first)).toMatchObject(THREE);
      expect(await certificate(first)).toMatchObject({ status: 'void', salt: before.salt, fingerprint: before.fingerprint });
    });

    it('from a worksheet', async () => {
      const s = await done();
      const first = `HRW${Date.now() % 1000}0001`;
      expectStatus(await send('/certificate-stock/batches', { formType: 'DL_400D', firstSerial: first, lastSerial: first, receivedOn: '2026-11-03', issuedBeforeBdp: null }), 201);
      const entry = {
        serialNumber: first, expectedVersion: 0, outcome: 'issued', studentId: s.studentId, enrollmentId: s.enrollmentId, issueDate: '2026-11-21',
        recordMatchesWorksheet: true, voidReason: null, spoiledReturned: false, confirmNotAssigned: true, studentChanges: null,
      };
      await pool.query(`UPDATE students SET learner_permit_number = 'I1234567' WHERE id = $1`, [s.studentId]);
      const { results } = expectStatus(await send('/certificate-stock/worksheet', { instructorId: school.instructorId, entries: [entry] }), 200).data;
      expect(await checkCertificate(results[0].certificateId)).toMatchObject({ ...THREE, serialNumber: first });
    });

    it('called without a transaction of its own, it makes one', async () => {
      const s = await done();
      const { recordCertificate } = await import('../services/certificateService');
      expect(await checkCertificate((await recordCertificate(s.enrollmentId, school.tid, form(), school.users.owner)).id)).toMatchObject(THREE);
      const t = await done();
      await whileAuditFails('certificate.issued', async () => {
        await expect(recordCertificate(t.enrollmentId, school.tid, form(), school.users.owner)).rejects.toThrow('audit is down');
      });
      expect(await certificatesOf(t)).toEqual([]);
    });
  });

  it('the old lines can still be checked after everything has changed', async () => {
    const s = await seed([{ minutes: 120 }, { minutes: 120 }]);
    expectStatus(await complete(s), 200);
    const first = await checkCompletion(s);
    const { completion_hash: firstHash } = await program(s);
    const { id } = expectStatus(await issue(s), 201).data;
    expectStatus(await correctToNoShow(s.lessonIds[0]), 200);
    expectStatus(await reopen(s), 200);
    expectStatus(await addHours(s, 3.5), 201);
    await pool.query('UPDATE enrollments SET hours_required = 8 WHERE id = $1', [s.enrollmentId]);
    expect((await program(s)).completion_hash, 'reopening keeps it').toBe(firstHash);
    expectStatus(await voidIt(id, null), 200);
    expect(await checkCertificate(id)).toMatchObject(four(['6.00', '4.00', '0.00', '4.00']));
    expectStatus(await complete(s), 200);
    expect(await checkCompletion(s)).toMatchObject(four(['8.00', '2.00', '3.50', '5.50']));
    const all = await lines(s.enrollmentId, 'enrollment.completed');
    expect(all).toHaveLength(2);
    expect(all[0].new_value).toMatchObject({ completionHash: firstHash, facts: first });
    expect(completionHashOf(all[0].new_value.facts)).toBe(firstHash);
  });

  it('a certificate from before keeps its version 1 fingerprint when it is read, voided and replaced; the replacement is version 2', async () => {
    const s = await seed([{ minutes: 120 }, { minutes: 60 }], { status: 'completed', completed: true, completed_at: '2026-03-01 18:00:00', completion_hash: 'a'.repeat(64) });
    const id = crypto.randomUUID();
    const salt = crypto.randomBytes(32).toString('hex');
    const serial = newSerial();
    // As the code before §125 made it: the 6 required hours as completed.
    const fingerprint = certificateFingerprint(salt, {
      certificateId: id, tenantId: school.tid, serialNumber: serial, formType: 'DL_400D', status: 'issued', issueDate: '2026-03-02', enrollmentId: s.enrollmentId,
      programType: 'driver_training', completionDate: '2026-03-01', hoursCompleted: '6.00', issuedByInstructorId: school.instructorId,
      preparedByIdentityId: school.identities.owner, approvedByIdentityId: school.identities.owner, reissueOfCertificateId: null, voidedOn: null,
    });
    await insert('certificates', {
      id, tenant_id: school.tid, enrollment_id: s.enrollmentId, serial_number: serial, form_type: 'DL_400D', issue_date: '2026-03-02', status: 'issued', salt, fingerprint,
      issued_by_instructor_id: school.instructorId, prepared_by: school.users.owner, approved_by: school.users.owner,
    });
    const before = await certificate(id);
    for (const url of ['/certificates/log', `/certificates/${id}`, `/certificates/for-enrollments?enrollmentIds=${s.enrollmentId}`, `/students/${s.studentId}`])
      expectStatus(await send(url, undefined, 'owner', school, 'get'), 200);
    expect(await certificate(id)).toEqual(before);
    const { replacement } = expectStatus(await voidIt(id, form()), 200).data;
    expect(await certificate(id)).toMatchObject({ status: 'void', salt, fingerprint, completion_hash: before.completion_hash });
    expect(await lines(id, 'certificate.issued')).toEqual([]);
    expect(await checkCertificate(replacement.id)).toMatchObject({ ...four(['6.00', '3.00', '0.00', '3.00']), reissueOfCertificateId: id });
    // The program's old hash isn't made again either.
    expect((await program(s)).completion_hash).toBe('a'.repeat(64));
  });

  describe('when the line in the audit log fails, nothing is saved', () => {
    const stock = async () => {
      const serial = `HRF${String(Date.now()).slice(-4)}${String((nextSerial += 1)).padStart(4, '0')}`;
      expectStatus(await send('/certificate-stock/batches', { formType: 'DL_400D', firstSerial: serial, lastSerial: serial, receivedOn: '2026-11-03', issuedBeforeBdp: null }), 201);
      return serial;
    };
    const stockRow = async (serial: string) => (await pool.query('SELECT state, version, certificate_id FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2', [school.tid, serial])).rows[0];

    it('completing', async () => {
      const s = await seed([{ minutes: 120 }]);
      const before = await program(s);
      await whileAuditFails('enrollment.completed', async () => { expectStatus(await complete(s), 500); });
      expect(await program(s)).toEqual(before);
      expectStatus(await complete(s), 200);
    });

    it('issuing: no certificate, the stock number is still unused', async () => {
      const s = await seed([{ minutes: 120 }]);
      expectStatus(await complete(s), 200);
      const serial = await stock();
      await whileAuditFails('certificate.issued', async () => { expectStatus(await issue(s, form(serial)), 500); });
      expect(await certificatesOf(s)).toEqual([]);
      expect(await stockRow(serial)).toMatchObject({ state: 'in_office', certificate_id: null });
      expect(await lines(s.enrollmentId, 'certificate.issued')).toEqual([]);
      expectStatus(await issue(s, form(serial)), 201);
    });

    it.each(['enrollment.completed', 'certificate.issued'])('complete and issue, %s: neither of the two', async (action) => {
      const s = await inClass();
      const before = await program(s);
      await whileAuditFails(action, async () => { expectStatus(await completeAndIssue(s), 500); });
      expect(await program(s)).toEqual(before);
      expect(await certificatesOf(s)).toEqual([]);
      expect(await lines(s.enrollmentId, 'enrollment.completed')).toEqual([]);
    });

    it('replacing: the old certificate is not voided', async () => {
      const s = await seed([{ minutes: 120 }]);
      expectStatus(await complete(s), 200);
      const { id } = expectStatus(await issue(s), 201).data;
      const before = await certificate(id);
      const serial = await stock();
      await whileAuditFails('certificate.issued', async () => { expectStatus(await voidIt(id, form(serial)), 500); });
      expect(await certificatesOf(s)).toEqual([before]);
      expect(await stockRow(serial)).toMatchObject({ state: 'in_office', certificate_id: null });
    });
  });

  describe(`at the same moment, ${ROUNDS} times each`, () => {
    const rounds = (act: () => Promise<void>) => async () => {
      for (let i = 0; i < ROUNDS; i++) await act();
    };
    const statuses = (...answers: request.Response[]) => answers.map((a) => a.status).sort();

    it('two completions: one line, one hash', rounds(async () => {
      const s = await seed([{ minutes: 120 }]);
      const [a, b] = await Promise.all([complete(s), complete(s, 'admin')]);
      expect(statuses(a, b)).toEqual([200, 200]);
      expect([a.body.message, b.body.message].sort()).toEqual(['Already marked complete', 'Enrollment marked complete']);
      expect(a.body.data).toEqual(b.body.data);
      expect(await lines(s.enrollmentId, 'enrollment.completed')).toHaveLength(1);
      await checkCompletion(s);
    }));

    it('completing and adding hours: the hours are in it, or they are refused', rounds(async () => {
      const s = await seed([{ minutes: 120 }]);
      const [done, added] = await Promise.all([complete(s), addHours(s, 2)]);
      expect(done.status, done.text).toBe(200);
      expect([201, 409], added.text).toContain(added.status);
      expect(await checkCompletion(s)).toMatchObject(four(added.status === 201 ? ['6.00', '2.00', '2.00', '4.00'] : ['6.00', '2.00', '0.00', '2.00']));
    }));

    it('completing, and removing hours', rounds(async () => {
      const s = await seed([{ minutes: 120 }]);
      const entry = await elsewhere(s, 120);
      const [done, removed] = await Promise.all([complete(s), send(`/enrollments/${s.enrollmentId}/other-school-hours/${entry}/remove`, undefined)]);
      expect(done.status, done.text).toBe(200);
      expect([200, 409], removed.text).toContain(removed.status);
      expect(await checkCompletion(s)).toMatchObject(four(removed.status === 200 ? ['6.00', '2.00', '0.00', '2.00'] : ['6.00', '2.00', '2.00', '4.00']));
    }));

    it('completing and correcting a lesson: just before or just after, never a mix', rounds(async () => {
      const s = await seed([{ minutes: 120 }, { minutes: 60 }]);
      await elsewhere(s, 60);
      const [done, corrected] = await Promise.all([complete(s), correctToNoShow(s.lessonIds[1])]);
      expect(statuses(done, corrected), `${done.text} ${corrected.text}`).toEqual([200, 200]);
      const { hoursTaught, hoursElsewhere, hoursTotal } = await checkCompletion(s);
      expect([['3.00', '1.00', '4.00'], ['2.00', '1.00', '3.00']]).toContainEqual([hoursTaught, hoursElsewhere, hoursTotal]);
    }));

    it('two people issuing for the same program: one certificate, the other is refused as before', rounds(async () => {
      const s = await seed([{ minutes: 120 }]);
      expectStatus(await complete(s), 200);
      const [a, b] = await Promise.all([issue(s), issue(s, form(), 'admin')]);
      expect(statuses(a, b)).toEqual([201, 409]);
      const all = await certificatesOf(s);
      expect(all).toHaveLength(1);
      await checkCertificate(all[0].id);
    }));

    it('two people completing and issuing for the same student in class', rounds(async () => {
      const s = await inClass();
      const [a, b] = await Promise.all([completeAndIssue(s), completeAndIssue(s, form(), 'admin')]);
      expect(statuses(a, b)).toEqual([201, 400]);
      expect(await certificatesOf(s)).toHaveLength(1);
      expect(await lines(s.enrollmentId, 'enrollment.completed')).toHaveLength(1);
      await checkCompletion(s);
    }));

    it('completing and issuing, while somebody else holds the student and then wants the program: they wait, they do not block each other', rounds(async () => {
      const s = await inClass();
      const client = await pool.connect();
      try {
        // As Drop student and Archive do: the student first, then the program.
        await client.query('BEGIN');
        await client.query('SELECT 1 FROM students WHERE id = $1 FOR UPDATE', [s.studentId]);
        const answer = completeAndIssue(s).then((r) => r);
        await new Promise((r) => setTimeout(r, 40));
        await client.query('SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE', [s.enrollmentId]);
        await client.query('COMMIT');
        expectStatus(await answer, 201);
      } finally {
        client.release();
      }
    }));
  });

  describe('nothing leaks, and nothing new is shown', () => {
    it('no name, contact, address, birth date, note or other school, and no salt, in the lines, the answers or the log', async () => {
      // The zip code is a word too: five digits can turn up by chance in a random id or fingerprint.
      const words = {
        full_name: 'Zebra Quagga Okapi', first_name: 'Zebra', middle_name: 'Quagga', last_name: 'Okapi', email: 'walrus.test', phone: '555-7391',
        address: 'Tapir Road', address_line1: 'Ibex Street', city: 'Gecko City', zip_code: 'Quoll', notes: 'Marmot note',
        emergency_contact_first_name: 'Puffin', emergency_contact_phone: '555-8264', learner_permit_number: 'PERMITBADGER',
      };
      const person = () => ({ ...words, email: `narwhal-${(nextSerial += 1)}@walrus.test`, date_of_birth: '1991-08-17' });
      const logged: string[] = [];
      const spies = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args) => { logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')); }));
      const answers: string[] = [];
      const all: Seeded[] = [];
      try {
        const s = await seed([{ minutes: 60 }], {}, person());
        await pool.query(`UPDATE lessons SET notes = 'Ferret lesson', pickup_address = 'Moose Court' WHERE id = $1`, [s.lessonIds[0]]);
        await elsewhere(s, 60, { school_name: 'Pelican Academy' });
        // What it earned stands beside the enrollment, with whom to text (§122), and holds no more than that.
        const { badges, ...completed } = (await complete(s)).body;
        expect(badges).toEqual([{ studentId: s.studentId, firstName: 'Zebra', hoursRequired: 6, badges: expect.any(Array), textTo: { who: 'student', firstName: 'Zebra', phone: '555-7391' } }]);
        answers.push(JSON.stringify(completed));
        const first = await issue(s);
        const second = await voidIt(first.body.data.id, form());
        answers.push(first.text, second.text, (await voidIt(second.body.data.replacement.id, null)).text);
        const asked = await ask('certificate_issue', s.enrollmentId, { ...form(), mode: 'record' });
        const c = await inClass({}, person());
        // An approval's answer has always shown the picture that was approved (§123), the other school's name too.
        const approved = (await approve(asked.body.data.id)).body;
        expect(JSON.stringify(approved.data.request.snapshot)).toContain('Pelican');
        delete approved.data.request.snapshot;
        answers.push(JSON.stringify(approved), (await completeAndIssue(c)).text);
        await whileAuditFails('certificate.issued', async () => {
          const broken = await seed([{ minutes: 60 }], {}, person());
          await complete(broken);
          answers.push((await issue(broken)).text);
        });
        all.push(s, c);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
      expect(answers).toHaveLength(7);
      const certificates = (await Promise.all(all.map(certificatesOf))).flat();
      expect(certificates).toHaveLength(4);
      const audit = (await pool.query('SELECT * FROM audit_log WHERE subject_id = ANY($1::uuid[])', [[...certificates.map((c) => c.id), ...all.map((s) => s.enrollmentId)]])).rows;
      expect(audit.filter((l) => l.action === 'certificate.issued')).toHaveLength(4);
      expect(audit.filter((l) => l.action === 'enrollment.completed')).toHaveLength(2);
      const salts = certificates.map((c) => c.salt as string);
      const typed = Object.values(words).flatMap((v) => (/\d/.test(v) ? [v] : v.split(' ').filter((w) => w.length > 4)));
      for (const [where, text] of [['audit log', JSON.stringify(audit)], ['answers', answers.join()], ['log', logged.join('\n')]])
        for (const word of [...typed, '1991-08-17', 'Ferret', 'Moose', 'Pelican', 'Fossa', 'Ivy', '"salt"', ...salts])
          expect(text.toLowerCase().includes(word.toLowerCase()), `${word} in ${where}`).toBe(false);
    });

    it('no answer of the app has the facts or the new line', async () => {
      const s = await seed([{ minutes: 60 }]);
      const answers = [await complete(s), await issue(s)];
      const { id } = answers[1].body.data;
      const get = (url: string) => send(url, undefined, 'owner', school, 'get');
      for (const url of [
        `/students/${s.studentId}`, '/students?limit=100', '/students/overview?limit=100', `/students/${s.studentId}/enrollments`, `/enrollments/${s.enrollmentId}`, '/certificates/log', `/certificates/${id}`,
        `/certificates/for-enrollments?enrollmentIds=${s.enrollmentId}`, '/certificates/worklist', '/certificates/de-worklist', '/approvals?view=waiting', '/approvals?view=decided',
        '/approvals?view=mine', '/certificate-stock/summary', `/lessons?studentId=${s.studentId}`,
      ]) {
        const res = await get(url);
        expect([200, 404], url).toContain(res.status);
        answers.push(res);
      }
      expect(answers.filter((a) => a.status === 404).length).toBeLessThan(4);
      for (const { text } of answers) expect(text).not.toMatch(/bdp\.(certificate|completion)|enrollment\.completed|"facts"|hoursTaught|"salt"/);
    });

    it('nothing in the app shows the audit log; one rule reads one id from it', () => {
      const root = path.resolve(__dirname, '..');
      const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.startsWith('__tests__'));
      const having = (what: RegExp) => files.filter((f) => what.test(readFileSync(path.join(root, f), 'utf8')));
      expect(having(/(FROM|JOIN)\s+audit_log/i).sort()).toEqual([path.join('services', 'auditService.ts'), path.join('services', 'balanceService.ts')]);
      // Which payment was a fee's before it was voided (§67): only that id, and only from that action.
      const balance = readFileSync(path.join(root, 'services', 'balanceService.ts'), 'utf8');
      expect(balance.match(/FROM\s+audit_log/gi)).toHaveLength(1);
      expect(balance.replace(/\s+/g, ' ')).toContain("SELECT (line.old_value->>'paidPaymentId')::uuid, ${feeKindSql('ff.reason')} FROM audit_log line");
      expect(balance).toContain("line.action = '${UNPAID_AFTER_VOID}'");
      expect(having(/getAuditForSubject/)).toEqual([path.join('services', 'auditService.ts')]);
    });
  });

  describe('as before', () => {
    const camel = (row: Record<string, unknown>) =>
      JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'salt').map(([k, v]) => [k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()), v]))));
    const stored = async (table: string, id: string) => camel((await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0]);

    it('the answers of complete, issue, approve, void and reissue: the stored rows, field by field, without the salt', async () => {
      const s = await seed([{ minutes: 60 }]);
      const e = () => stored('enrollments', s.enrollmentId);
      const c = (id: string) => stored('certificates', id);
      const r = (id: string) => stored('approval_requests', id);

      // The badges it earned are the one thing beside it (§122).
      expect(expectStatus(await complete(s), 200)).toEqual({ success: true, data: await e(), badges: expect.any(Array), message: 'Enrollment marked complete' });
      expect(expectStatus(await complete(s), 200)).toEqual({ success: true, alreadyComplete: true, data: await e(), message: 'Already marked complete' });
      const issued = expectStatus(await issue(s), 201);
      expect(issued).toEqual({ success: true, data: await c(issued.data.id), message: 'Certificate recorded' });
      const reissued = expectStatus(await voidIt(issued.data.id, form()), 200);
      const second = reissued.data.replacement.id;
      expect(reissued).toEqual({ success: true, data: { voided: await c(issued.data.id), replacement: await c(second) }, message: 'Certificate voided and reissued' });
      expect(expectStatus(await voidIt(second, null), 200)).toEqual({ success: true, data: { voided: await c(second), replacement: null }, message: 'Certificate voided' });

      const asked = expectStatus(await ask('certificate_issue', s.enrollmentId, { ...form(), mode: 'record' }), 201);
      const approved = expectStatus(await approve(asked.data.id), 200);
      expect(approved.data.request.result).toEqual({ certificateId: expect.any(String) });
      expect(approved).toEqual({ success: true, data: { request: await r(asked.data.id), result: await c(approved.data.request.result.certificateId) }, message: 'Approved' });

      const k = await inClass();
      const both = expectStatus(await completeAndIssue(k), 201);
      expect(both).toEqual({ success: true, data: { enrollment: await stored('enrollments', k.enrollmentId), certificate: await c(both.data.certificate.id) }, message: 'Enrollment completed and certificate recorded' });
      expect(both.data.enrollment.completionReason).toBe('All 4 curriculum days attended');
    });

    it.each(['record', 'complete_and_issue'])('a request (%s) has the same facts and the same hash as before, so one that was waiting is approved without a second look', async (mode) => {
      const s = mode === 'record' ? await seed([{ minutes: 60 }]) : await inClass();
      if (mode === 'record') expectStatus(await complete(s), 200);
      const asked = expectStatus(await ask('certificate_issue', s.enrollmentId, { ...form(), mode }), 201).data;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
      const asBefore = {
        enrollmentId: s.enrollmentId, studentId: s.studentId, lessonsStillScheduled: 0, dobOnFile: true, issuedCertificateId: null, serialAlreadyRecorded: false,
        ...(mode === 'record'
          ? { programType: 'driver_training', deDeliveryMode: null, completed: true, completionDate: today, hoursRequired: '6.00', hoursCompleted: '1.00', lessonsCompleted: 1, classroomDaysAttended: null }
          : { programType: 'driver_education', deDeliveryMode: 'classroom', completed: false, completionDate: null, hoursRequired: '30.00', hoursCompleted: '0.00', lessonsCompleted: 0, classroomDaysAttended: 4 }),
      };
      expect(asked.snapshot).toEqual(asBefore);
      expect(asked.snapshotHash).toBe(sha256(canonical(asBefore)));
      expect(expectStatus(await approve(asked.id), 200).data.request).toMatchObject({ status: 'approved', reconfirmed: false });
    });

    it('the refusals: words, codes and order', async () => {
      const refused = async (answer: Promise<request.Response>, status: number, words: string, code?: string) => {
        const res = await answer;
        expect([res.status, res.body.error, res.body.code]).toEqual([status, words, code]);
      };
      const withdrawn = await seed([], { status: 'withdrawn' });
      await refused(complete(withdrawn), 409, "This program was withdrawn, so it can't be marked complete.");
      // Not active comes before the birth date, the birth date before the guardian.
      await refused(complete(await seed([], { status: 'suspended' }, { date_of_birth: null })), 409, "This program is not active, so it can't be marked complete.");
      const noDob = await complete(await seed([], {}, { date_of_birth: null }));
      expect([noDob.status, noDob.body.code]).toEqual([400, 'DOB_REQUIRED']);
      await refused(complete(await seed([], {}, { date_of_birth: '2011-03-15' })), 400, 'Cannot mark program complete: this minor student has no linked guardian');
      const active = await seed();
      await refused(issue(active), 400, 'Cannot record a certificate for an enrollment that is not completed');
      const c = await inClass();
      expectStatus(await completeAndIssue(c), 201);
      await refused(completeAndIssue(c), 400, 'This enrollment is already marked complete');
      await refused(completeAndIssue(await inClass({}, { date_of_birth: '2011-03-15' })), 400, 'Cannot mark program complete: this minor student has no linked guardian');
      for (const s of [withdrawn, active]) expect(await lines(s.enrollmentId, 'enrollment.completed')).toEqual([]);
    });

    it('the roles, and another school finds nothing', async () => {
      const s = await seed([{ minutes: 60 }]);
      for (const role of ['viewer', 'instructor'] as Role[]) expectStatus(await complete(s, role), 403);
      expectStatus(await send(`/enrollments/${s.enrollmentId}/complete`, {}, 'owner', other), 404);
      expect((await program(s)).completed).toBe(false);
      expectStatus(await complete(s), 200);
      for (const role of ['staff', 'viewer', 'instructor'] as Role[]) expectStatus(await issue(s, form(), role), 403);
      expectStatus(await send(`/enrollments/${s.enrollmentId}/certificate`, form(), 'owner', other), 404);
      expect(await certificatesOf(s)).toEqual([]);
      expectStatus(await issue(s, form(), 'admin'), 201);
    });

    it('nothing is written to a chain', async () => {
      const s = await seed([{ minutes: 60 }]);
      expectStatus(await complete(s), 200);
      const { id } = expectStatus(await issue(s), 201).data;
      expect([(await program(s)).ledger_txid, (await certificate(id)).ledger_txid]).toEqual([null, null]);
    });
  });
});
