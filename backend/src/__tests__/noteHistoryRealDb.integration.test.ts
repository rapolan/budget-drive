import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool, type Role } from './fixtures/correctionSchool';
import { ownDatabase, type OwnDatabase } from './fixtures/ownDatabase';

/**
 * Real-Postgres proof of the history of after-lesson notes (docs/ARCHITECTURE.md
 * §72, §28): every version is kept, who sees which, removing a text for good,
 * no text in audit_log any more, and what an instructor who only covers a
 * lesson sees. Bodies are the app's own: CompleteLessonDialog, LessonNoteWindow,
 * NoteHistory. Fake data only. Gated behind TEST_DATABASE_URL.
 */
const resync = vi.hoisted(() => vi.fn(async (_tenantId: string, _studentId: string) => undefined));
vi.mock('../services/googleCalendarSyncService', async (original) => ({
  ...(await original<object>()), syncLessonToGoogle: async () => undefined, queueStudentCalendarResync: resync,
  removeLessonEventFromInstructorCalendar: async () => undefined,
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const REMOVE = { reason: 'private_information' };
const OFFICE = ['owner', 'admin', 'staff'] as const;

interface Version {
  id: string; version: number; kind: string; note: string | null; writtenOn: string | null; writtenByName: string | null;
  removedOn: string | null; removedByName: string | null; removedReason: string | null; isNewest: boolean;
}

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the history of after-lesson notes', () => {
  let own: OwnDatabase;
  let pool: Pool;
  let app: import('express').Express;
  let school: CorrectionSchool;
  let other: CorrectionSchool;
  let today = '';

  beforeAll(async () => {
    own = await ownDatabase();
    Object.assign(process.env, parseDbUrl(own.url), { JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long' });
    pool = new Pool({ connectionString: own.url });
    app = (await import('../app')).default;
    [school, other] = [await createCorrectionSchool(pool, app), await createCorrectionSchool(pool, app)];
    today = (await pool.query(`SELECT (now() AT TIME ZONE (SELECT timezone FROM tenant_settings WHERE tenant_id = $1))::date::text AS d`, [school.tenantId])).rows[0].d;
  });
  afterAll(async () => {
    for (const s of [school, other]) await s.removeAll();
    await pool.end();
    await (await import('../config/database')).default.end();
    await own.drop();
  });
  beforeEach(() => { resync.mockClear(); });

  /** A completed lesson of the signed-in instructor, reviewed `days` ago, of a new student on nobody's roster. */
  async function lessonOf({ s = school, instructorId = s.mine, status = 'completed', days = 0, date = '2026-12-01', studentId = '' } = {}) {
    const student = studentId || (await s.student());
    const enrollmentId = (await pool.query('SELECT id FROM enrollments WHERE student_id = $1', [student])).rows[0].id as string;
    const id = (await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, date, start_time, end_time, duration, cost, lesson_type, status, reviewed_at, notes)
       VALUES ($1, $2, $3, $4, '09:00', '11:00', 120, 111, 'behind_wheel', $5, CASE WHEN $5 = 'scheduled' THEN NULL ELSE (now() AT TIME ZONE 'UTC') - make_interval(days => $6) END, 'OFFICESECRET') RETURNING id`,
      [s.tenantId, enrollmentId, instructorId, date, status, days]
    )).rows[0].id as string;
    return { id, studentId: student, enrollmentId };
  }
  const write = (id: string, instructorNote: string | null, s = school) => s.send('patch', `/lessons/${id}/instructor-note`, 'instructor', { instructorNote });
  const ask = (id: string, role: Role = 'owner', s = school) => s.send('get', `/lessons/${id}/instructor-note/versions`, role);
  const versions = async (id: string, role: Role = 'owner') => {
    const answer = await ask(id, role);
    expect(answer.status, answer.text).toBe(200);
    return answer.body.data as Version[];
  };
  const remove = (id: string, versionId: string, role: Role = 'owner', body: object = REMOVE, s = school) =>
    s.send('post', `/lessons/${id}/instructor-note/versions/${versionId}/remove-text`, role, body);
  const stored = async (id: string) =>
    (await pool.query('SELECT version, note, written_by, removed_by, removed_reason FROM lesson_note_versions WHERE lesson_id = $1 ORDER BY version', [id])).rows;
  const noteOn = async (id: string) => (await pool.query('SELECT instructor_note FROM lessons WHERE id = $1', [id])).rows[0].instructor_note as string | null;
  const lines = async (id: string) =>
    (await pool.query(`SELECT actor_user_id, old_value, new_value FROM audit_log WHERE subject_id = $1 AND action = 'lesson.instructor_note' ORDER BY created_at, id`, [id])).rows;
  const wrote = async (id: string, ...texts: (string | null)[]) => { for (const text of texts) expect((await write(id, text)).status).toBe(200); };

  describe('every version is kept', () => {
    it('written, changed, cleared, written again: four versions, newest first, and the lesson has the newest', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'First', 'Second', null, 'Third');
      const list = await versions(id);
      expect(list.map((v) => [v.version, v.kind, v.note, v.isNewest])).toEqual([
        [4, 'text', 'Third', true], [3, 'cleared', null, false], [2, 'text', 'Second', false], [1, 'text', 'First', false],
      ]);
      for (const v of list) expect(v).toMatchObject({ writtenOn: today, writtenByName: 'Fake instructor', removedOn: null, removedByName: null, removedReason: null });
      expect(await noteOn(id)).toBe('Third');
    });

    it('completing with a note is the first version', async () => {
      const { id } = await lessonOf({ status: 'scheduled' });
      expect((await school.mark(id, 'complete', { allowCorrection: false, instructorNote: 'With completing' }, 'instructor')).status).toBe(200);
      expect(await stored(id)).toMatchObject([{ version: 1, note: 'With completing', written_by: school.users.instructor }]);
    });

    it('the same text again: no version, no line, and nothing sent to the calendar', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Same');
      resync.mockClear();
      const before = await school.everything();
      const answer = await write(id, '  Same ');
      expect(answer.status).toBe(200);
      expect(answer.body.data).toMatchObject({ id, instructorNote: 'Same' });
      expect(await school.everything()).toBe(before);
      expect(await stored(id)).toHaveLength(1);
      expect(resync).not.toHaveBeenCalled();
      // Clearing what is empty is the same.
      const empty = await lessonOf();
      expect((await write(empty.id, null)).status).toBe(200);
      expect(await stored(empty.id)).toEqual([]);
    });

    it('the rules for writing are as they were: 7 days, completed, their own', async () => {
      const [late, scheduled, theirs] = [await lessonOf({ days: 8 }), await lessonOf({ status: 'scheduled' }), await lessonOf({ instructorId: await school.instructor() })];
      for (const { id } of [late, scheduled, theirs]) {
        expect((await write(id, 'No')).status).toBe(403);
        expect(await stored(id)).toEqual([]);
        expect(await noteOn(id)).toBeNull();
      }
      const mine = await lessonOf();
      for (const role of [...OFFICE, 'viewer'] as const) {
        expect((await school.send('patch', `/lessons/${mine.id}/instructor-note`, role, { instructorNote: 'No' })).status).toBe(403);
      }
      expect((await other.send('patch', `/lessons/${mine.id}/instructor-note`, 'instructor', { instructorNote: 'No' })).status).toBe(404);
    });

    it('two saves at the same moment: both are kept, one after the other, and the lesson has the last', async () => {
      const { id } = await lessonOf();
      const answers = await Promise.all(['One', 'Two', 'Three', 'Four'].map((text) => write(id, text)));
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200]);
      const rows = await stored(id);
      expect(rows.map((r) => r.version)).toEqual([1, 2, 3, 4]);
      expect(rows.map((r) => r.note).sort()).toEqual(['Four', 'One', 'Three', 'Two']);
      expect(await noteOn(id)).toBe(rows[3].note);
    });

    it('the same text twice at the same moment is one version', async () => {
      const { id } = await lessonOf();
      expect((await Promise.all([write(id, 'Twice'), write(id, 'Twice')])).map((a) => a.status)).toEqual([200, 200]);
      expect(await stored(id)).toHaveLength(1);
    });

    it('if the line in audit_log can\'t be written, nothing is saved', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Kept');
      await pool.query(`CREATE OR REPLACE FUNCTION test_refuse_note_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`);
      await pool.query(`CREATE TRIGGER test_refuse_note_line BEFORE INSERT ON audit_log FOR EACH ROW WHEN (NEW.subject_id = '${id}') EXECUTE FUNCTION test_refuse_note_line()`);
      try {
        expect((await write(id, 'Lost')).status).toBe(500);
        expect((await remove(id, (await versions(id))[0].id)).status).toBe(500);
      } finally {
        await pool.query('DROP TRIGGER test_refuse_note_line ON audit_log');
        await pool.query('DROP FUNCTION test_refuse_note_line()');
      }
      expect(await noteOn(id)).toBe('Kept');
      expect(await stored(id)).toMatchObject([{ note: 'Kept', removed_by: null }]);
    });

    it('a note the old app wrote after the migration gets its version, with its date and without a name, on reading and on writing', async () => {
      for (const next of ['read', 'write'] as const) {
        const { id } = await lessonOf();
        await wrote(id, 'New app');
        await pool.query(`UPDATE lessons SET instructor_note = 'Old app', instructor_note_updated_at = '2026-12-05T20:00:00Z' WHERE id = $1`, [id]);
        if (next === 'write') await wrote(id, 'Newest');
        const list = await versions(id);
        expect(list.map((v) => v.note)).toEqual([...(next === 'write' ? ['Newest'] : []), 'Old app', 'New app']);
        expect(list.find((v) => v.note === 'Old app')).toMatchObject({ writtenOn: '2026-12-05', writtenByName: null });
        // Once, however often it is read.
        expect(await versions(id)).toEqual(list);
      }
    });

    it('a user who is gone: the version stays, without a name', async () => {
      const { id } = await lessonOf();
      await pool.query(
        `INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at) VALUES ($1, $2, 1, 'By someone gone', gen_random_uuid(), now())`,
        [school.tenantId, id]
      );
      await pool.query(`UPDATE lessons SET instructor_note = 'By someone gone' WHERE id = $1`, [id]);
      expect(await versions(id)).toMatchObject([{ note: 'By someone gone', writtenByName: null }]);
    });
  });

  describe('the database refuses to change a version', () => {
    it('no change, no delete, no truncate; "text removed" once, and only with who, when and why', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Original');
      const row = 'WHERE lesson_id = $1';
      for (const change of [
        `note = 'Other'`, `note = NULL`, 'version = 9', 'written_at = now()', 'written_by = NULL', 'tenant_id = gen_random_uuid()',
        `removed_at = now(), removed_by = gen_random_uuid(), removed_reason = 'other'`,
        `note = NULL, removed_at = now(), removed_by = gen_random_uuid(), removed_reason = 'other', written_by = NULL`,
      ]) await expect(pool.query(`UPDATE lesson_note_versions SET ${change} ${row}`, [id]), change).rejects.toThrow(/never changes/);
      for (const part of [`removed_reason = 'other'`, 'removed_by = gen_random_uuid()', `removed_by = gen_random_uuid(), removed_reason = 'because'`]) {
        await expect(pool.query(`UPDATE lesson_note_versions SET note = NULL, removed_at = now(), ${part} ${row}`, [id]), part).rejects.toThrow(/check constraint/);
      }
      await expect(pool.query(`DELETE FROM lesson_note_versions ${row}`, [id])).rejects.toThrow(/never deleted/);
      await expect(pool.query('TRUNCATE lesson_note_versions')).rejects.toThrow(/never deleted/);
      expect(await stored(id)).toMatchObject([{ note: 'Original', removed_by: null }]);

      const gone = `note = NULL, removed_at = now(), removed_by = gen_random_uuid(), removed_reason = 'other'`;
      await pool.query(`UPDATE lesson_note_versions SET ${gone} ${row}`, [id]);
      for (const change of [gone, `note = 'Back', removed_at = NULL, removed_by = NULL, removed_reason = NULL`]) {
        await expect(pool.query(`UPDATE lesson_note_versions SET ${change} ${row}`, [id])).rejects.toThrow(/never changes/);
      }
    });

    it('a version belongs to a lesson of its own school', async () => {
      const { id } = await lessonOf();
      await expect(pool.query(`INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note) VALUES ($1, $2, 1, 'x')`, [other.tenantId, id])).rejects.toThrow(/same school/);
    });

    it('deleting a lesson, or an enrollment with its lessons, works as before and takes the versions along', async () => {
      const [one, two] = [await lessonOf(), await lessonOf()];
      for (const { id } of [one, two]) await wrote(id, 'A', 'B');
      expect((await pool.query('DELETE FROM lessons WHERE id = $1', [one.id])).rowCount).toBe(1);
      expect((await pool.query('DELETE FROM enrollments WHERE id = $1', [two.enrollmentId])).rowCount).toBe(1);
      for (const { id } of [one, two]) expect(await stored(id)).toEqual([]);
    });

    it('deleting a student in the app: refused with a lesson, as before; without one it works', async () => {
      const { studentId, id } = await lessonOf();
      await wrote(id, 'A');
      const { deleteStudent } = await import('../services/studentService');
      await expect(deleteStudent(studentId, school.tenantId)).rejects.toMatchObject({ statusCode: 409 });
      expect(await stored(id)).toHaveLength(1);
      const none = await school.student();
      await deleteStudent(none, school.tenantId);
      expect((await pool.query('SELECT 1 FROM students WHERE id = $1', [none])).rows).toEqual([]);
    });
  });

  describe('who sees the older versions', () => {
    it('owner, admin and staff: all; the instructor who wrote them: theirs; a viewer: none, only the newest on the lesson', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Older text', 'Newest text');
      for (const role of [...OFFICE, 'instructor'] as const) expect((await versions(id, role)).map((v) => v.note), role).toEqual(['Newest text', 'Older text']);
      const refused = await ask(id, 'viewer');
      expect(refused.status).toBe(403);
      expect(refused.text).not.toContain('text"');
      const lesson = await school.send('get', `/lessons/${id}`, 'viewer');
      expect(lesson.body.data.instructorNote).toBe('Newest text');
      expect(lesson.text).not.toContain('Older text');
    });

    it('an instructor gets only what they wrote themselves, and nothing of a colleague\'s lesson', async () => {
      const { id } = await lessonOf();
      await pool.query(
        `INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at) VALUES ($1, $2, 1, 'By somebody else', $3, now())`,
        [school.tenantId, id, school.users.admin]
      );
      await pool.query(`UPDATE lessons SET instructor_note = 'By somebody else' WHERE id = $1`, [id]);
      await wrote(id, 'By me');
      expect((await versions(id, 'instructor')).map((v) => v.note)).toEqual(['By me']);
      expect(await versions(id)).toHaveLength(2);

      await pool.query('UPDATE lessons SET instructor_id = $2 WHERE id = $1', [id, await school.instructor()]);
      const refused = await ask(id, 'instructor');
      expect(refused.status).toBe(403);
      expect(refused.text).not.toContain('By me');
    });

    it('another school: 404 for everybody, and nothing said', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Theirs');
      const [{ id: versionId }] = await versions(id);
      for (const role of [...OFFICE, 'instructor'] as const) {
        const answer = await ask(id, role, other);
        expect(answer.status, role).toBe(404);
        expect(answer.text).not.toContain('Theirs');
      }
      expect((await remove(id, versionId, 'owner', REMOVE, other)).status).toBe(404);
      expect(await noteOn(id)).toBe('Theirs');
      // Also not through a lesson of their own.
      const own = await lessonOf({ s: other });
      expect((await remove(own.id, versionId, 'owner', REMOVE, other)).status).toBe(404);
      const mine = await lessonOf();
      expect((await remove(mine.id, versionId)).status).toBe(404);
      expect(await stored(id)).toMatchObject([{ note: 'Theirs', removed_by: null }]);
    });
  });

  describe('removing a text', () => {
    /** The text is nowhere in the table, on the lesson, or in what the app sends of either. */
    const nowhere = async (id: string, text: string) => {
      const { rows } = await pool.query(
        `SELECT 1 FROM lesson_note_versions v WHERE v::text LIKE $1 UNION ALL SELECT 1 FROM lessons l WHERE l::text LIKE $1 UNION ALL SELECT 1 FROM audit_log a WHERE a::text LIKE $1`,
        [`%${text}%`]
      );
      expect(rows).toEqual([]);
      for (const path of [`/lessons/${id}`, `/lessons/${id}/instructor-note/versions`]) expect((await school.send('get', path, 'owner')).text).not.toContain(text);
      expect((await school.send('get', `/lessons/instructor/${school.mine}`, 'instructor')).text).not.toContain(text);
    };

    it('the newest: gone from the lesson and the table, never back to an older text, and the calendar is updated', async () => {
      const { id, studentId } = await lessonOf();
      await wrote(id, 'Older stays', 'ZEBRANEWEST');
      resync.mockClear();
      const answer = await remove(id, (await versions(id))[0].id, 'owner', { reason: 'wrong_student' });
      expect(answer.status, answer.text).toBe(200);
      expect(await noteOn(id)).toBeNull();
      await nowhere(id, 'ZEBRANEWEST');
      expect(await versions(id)).toMatchObject([
        { version: 2, kind: 'removed', note: null, isNewest: true, removedOn: today, removedByName: 'Fake owner', removedReason: 'wrong_student', writtenByName: 'Fake instructor' },
        { version: 1, kind: 'text', note: 'Older stays', isNewest: false },
      ]);
      expect(resync).toHaveBeenCalledWith(school.tenantId, studentId);
      // The last note of the student's next lesson is empty too, not the older one.
      const next = await lessonOf({ status: 'scheduled', date: '2027-03-03', studentId });
      const last = await school.send('get', `/lessons/student/${studentId}/last-completed-note?excludeLessonId=${next.id}`, 'owner');
      expect(last.body.data).toMatchObject({ instructorNote: null });
    });

    it('an older one: gone from the table, and the lesson keeps its note', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'ZEBRAOLDER', 'Newest stays');
      expect((await remove(id, (await versions(id))[1].id)).status).toBe(200);
      await nowhere(id, 'ZEBRAOLDER');
      expect(await noteOn(id)).toBe('Newest stays');
      expect((await versions(id)).map((v) => v.kind)).toEqual(['text', 'removed']);
    });

    it('works at any time, also long after, and on a lesson corrected since', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Long ago');
      await pool.query(`UPDATE lessons SET status = 'no_show', reviewed_at = '2025-01-01' WHERE id = $1`, [id]);
      expect((await remove(id, (await versions(id))[0].id)).status).toBe(200);
      expect(await noteOn(id)).toBeNull();
    });

    it('after it a new note can be written, and clearing nothing adds nothing', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Gone');
      await remove(id, (await versions(id))[0].id);
      await wrote(id, null, 'New');
      expect((await versions(id)).map((v) => v.kind)).toEqual(['text', 'removed']);
      expect(await noteOn(id)).toBe('New');
      expect((await lines(id)).map((l) => l.new_value.change)).toEqual(['written', 'removed', 'written']);
    });

    it('only the owner', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Stays');
      const [{ id: versionId }] = await versions(id);
      for (const role of ['admin', 'staff', 'viewer', 'instructor'] as const) expect((await remove(id, versionId, role)).status, role).toBe(403);
      expect(await noteOn(id)).toBe('Stays');
    });

    it('needs one of the three reasons', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Stays');
      const [{ id: versionId }] = await versions(id);
      for (const body of [{}, { reason: null }, { reason: '' }, { reason: 'because' }, { reason: ['other'] }]) expect((await remove(id, versionId, 'owner', body)).status).toBe(400);
      expect((await remove(id, 'not-an-id')).status).toBe(400);
      expect(await noteOn(id)).toBe('Stays');
      expect((await remove(id, versionId, 'owner', { reason: 'other' })).status).toBe(200);
    });

    it('twice, or a cleared version: 409, and nothing changes', async () => {
      const { id } = await lessonOf();
      await wrote(id, 'Once', null);
      const [cleared, once] = await versions(id);
      expect((await remove(id, cleared.id)).status).toBe(409);
      expect((await Promise.all([remove(id, once.id), remove(id, once.id)])).map((a) => a.status).sort()).toEqual([200, 409]);
      expect((await lines(id)).filter((l) => l.new_value.change === 'removed')).toHaveLength(1);
    });

    it('while a new note is saved: the removed text is gone either way, and the new one stays', async () => {
      for (let i = 0; i < 5; i++) {
        const { id } = await lessonOf();
        await wrote(id, `ZEBRARACE${i}`);
        const [{ id: versionId }] = await versions(id);
        const [removed, saved] = await Promise.all([remove(id, versionId), write(id, 'Saved meanwhile')]);
        expect([removed.status, saved.status]).toEqual([200, 200]);
        expect(await noteOn(id)).toBe('Saved meanwhile');
        await nowhere(id, `ZEBRARACE${i}`);
      }
    });
  });

  it('audit_log says that a note was written, changed, cleared and removed, by whom, and never a text', async () => {
    const { id } = await lessonOf();
    await wrote(id, 'QUAGGAONE', 'QUAGGATWO', null, 'QUAGGATHREE');
    await remove(id, (await versions(id))[0].id);
    const all = await lines(id);
    const { instructor, owner } = school.users;
    expect(all).toEqual([
      { actor_user_id: instructor, old_value: null, new_value: { change: 'written', version: 1 } },
      { actor_user_id: instructor, old_value: null, new_value: { change: 'changed', version: 2 } },
      { actor_user_id: instructor, old_value: null, new_value: { change: 'cleared', version: 3 } },
      { actor_user_id: instructor, old_value: null, new_value: { change: 'written', version: 4 } },
      { actor_user_id: owner, old_value: null, new_value: { change: 'removed', version: 4, reason: 'private_information' } },
    ]);
    expect((await pool.query(`SELECT 1 FROM audit_log a WHERE a::text LIKE '%QUAGGA%'`)).rows).toEqual([]);
  });

  describe('an instructor who only covers a lesson (§28)', () => {
    const shown = async (id: string, s = school) =>
      ((await s.send('get', `/lessons/instructor/${s.mine}`, 'instructor')).body.data as Record<string, any>[]).find((l) => l.id === id);
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    /** An earlier lesson by a colleague, with two versions of a note, and the one this instructor covers. */
    async function covered(options: Parameters<typeof lessonOf>[0] = {}) {
      const colleague = await school.instructor();
      const before = await lessonOf({ instructorId: colleague, date: '2026-11-20' });
      await pool.query(
        `INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at) VALUES ($1, $2, 1, 'OLDERSECRET', $3, now()), ($1, $2, 2, 'Practise parking', $3, now())`,
        [school.tenantId, before.id, school.users.admin]
      );
      await pool.query(`UPDATE lessons SET instructor_note = 'Practise parking' WHERE id = $1`, [before.id]);
      await pool.query(`UPDATE students SET email = 'secret-' || id || '@example.com', date_of_birth = '2011-02-03', learner_permit_number = 'PERMITSECRET', notes = 'OFFICESECRET' WHERE id = $1`, [before.studentId]);
      await pool.query('UPDATE enrollments SET hours_required = 6 WHERE id = $1', [before.enrollmentId]);
      return { before, now: await lessonOf({ status: 'scheduled', date: '2027-03-03', ...options, studentId: before.studentId }) };
    }

    it('sees the last note with its date and the hours, and nothing more', async () => {
      const { before, now } = await covered();
      const lesson = (await shown(now.id))!;
      expect(lesson.training).toEqual({
        progress: { track: 'hours', hoursCompleted: 2, hoursRequired: 6, lessonsCompleted: 1, lessonsToDo: 2, percentComplete: 33 },
        lastLessonNote: { date: '2026-11-20', note: 'Practise parking' },
      });
      const { notes: _own, ...rest } = lesson; // this lesson's booking note was always theirs to read
      const text = JSON.stringify(rest);
      for (const secret of ['secret-', '2011-02-03', 'PERMITSECRET', 'OFFICESECRET', 'OLDERSECRET', '"cost"', 'balance', 'paymentSummary', 'dateOfBirth']) expect(text, secret).not.toContain(secret);
      const last = await school.send('get', `/lessons/student/${before.studentId}/last-completed-note?excludeLessonId=${now.id}`, 'instructor');
      expect(last.status).toBe(200);
      expect(last.body.data).toEqual({ date: '2026-11-20', instructorNote: 'Practise parking' });
      // The colleague's lesson stays closed; the student is theirs by this lesson.
      expect((await school.send('get', `/lessons/${before.id}/instructor-note/versions`, 'instructor')).status).toBe(403);
      expect((await school.send('get', `/students/${before.studentId}`, 'instructor')).status).toBe(200);
    });

    it('the same numbers as on the list', async () => {
      const { before, now } = await covered();
      const cover = (await shown(now.id))!.training.progress;
      const roster = (await school.send('get', `/students/instructor/${school.mine}`, 'instructor')).body.data.find((s: { id: string }) => s.id === before.studentId);
      expect(roster.progress).toMatchObject(cover);
      expect(roster.lastLessonNote).toEqual((await shown(now.id))!.training.lastLessonNote);
    });

    it.each([
      ['marked completed 6 days ago', { status: 'completed', days: 6, date: ago(6) }, true, true],
      ['marked completed 8 days ago: the student is still theirs', { status: 'completed', days: 8, date: ago(8) }, false, true],
      ['cancelled', { status: 'cancelled' }, false, false],
      ['a no-show', { status: 'no_show' }, false, false],
    ])('%s', async (_what, options, withLesson, there) => {
      const { before, now } = await covered(options);
      const lesson = (await shown(now.id))!;
      expect(Boolean(lesson.training)).toBe(withLesson);
      expect(Boolean(lesson.contact)).toBe(there);
      const last = await school.send('get', `/lessons/student/${before.studentId}/last-completed-note?excludeLessonId=${now.id}`, 'instructor');
      expect(last.status).toBe(there ? 200 : 403);
      if (!there) expect(JSON.stringify(lesson) + last.text).not.toContain('Practise parking');
    });

    it('given to somebody else, another student\'s id, and another school: nothing', async () => {
      const { before, now } = await covered();
      const mine = await lessonOf({ status: 'scheduled', date: '2027-03-04' });
      const last = (lessonId: string, s = school) => s.send('get', `/lessons/student/${before.studentId}/last-completed-note?excludeLessonId=${lessonId}`, 'instructor');
      expect((await last(now.id, other)).status).toBe(404);
      await pool.query('UPDATE lessons SET instructor_id = $2 WHERE id = $1', [now.id, await school.instructor()]);
      expect((await last(now.id)).status).toBe(403);
      expect((await last(mine.id)).status).toBe(403); // a lesson of theirs, but another student's
      const all = await school.send('get', `/lessons/instructor/${school.mine}`, 'instructor');
      expect(all.text).not.toContain(before.studentId);
    });

    it('the office\'s answer from the same route is as it was', async () => {
      const { now } = await covered();
      for (const role of [...OFFICE, 'viewer'] as const) {
        const lesson = (await school.send('get', `/lessons/instructor/${school.mine}`, role)).body.data.find((l: { id: string }) => l.id === now.id);
        expect(lesson, role).not.toHaveProperty('training');
        expect(lesson, role).not.toHaveProperty('contact');
      }
    });
  });
});
