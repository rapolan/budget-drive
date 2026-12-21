import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';

/**
 * Real-Postgres proof of what lands on an instructor's calendar
 * (docs/ARCHITECTURE.md §93), through the real loaders (Google Calendar
 * sync's single-lesson load and the ICS feed's batch load):
 *  - a minor's guardians (primary first, at most 2, this school's only);
 *    a minor with no guardian and an adult get the emergency contact;
 *  - progress from studentProgressService ("Lesson 3 · 4 of 6 hours done");
 *  - the previous completed lesson's after-lesson note, by another
 *    instructor, and never an older one;
 *  - nothing private (student notes, email, permit number, date of birth);
 *  - saving a note re-syncs the student's upcoming events on the OTHER
 *    instructor's calendar too;
 *  - a non-active instructor gets no Google writes and no ICS feed.
 *
 * Gated behind TEST_DATABASE_URL like the other *RealDb.integration tests.
 * Google itself is faked (@googleapis/calendar and the OAuth client); the
 * connection rows, lessons and notes are real.
 */

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const mockEventsInsert = vi.fn();
const mockEventsUpdate = vi.fn();
vi.mock('@googleapis/calendar', () => ({
  calendar: vi.fn(() => ({
    events: { insert: mockEventsInsert, update: mockEventsUpdate, delete: vi.fn() },
    calendars: { delete: vi.fn() },
  })),
}));

vi.mock('../services/googleCalendarService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/googleCalendarService')>();
  return { ...actual, getAuthenticatedClient: vi.fn().mockResolvedValue({}) };
});

function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (ymd: string) => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
};

describe('real-Postgres: calendar event content and who gets it', () => {
  let pool: Pool;
  let feed: typeof import('../services/calendarFeedService');
  let lessonService: typeof import('../services/lessonService');
  let googleCalendarService: typeof import('../services/googleCalendarService');
  let deriveGoogleEventId: (id: string) => string;

  const stamp = Date.now();
  let tenantId: string;
  let otherTenantId: string;
  let mariaId: string; // instructor A
  let jamesId: string; // instructor B
  let mariaUserId: string;
  let jamesUserId: string;
  let vehicleId: string;

  // The minor with guardians.
  let avaId: string;
  let avaOlderLessonId: string;
  let avaPrevLessonId: string; // completed by James, 7 days ago
  let avaNextLessonId: string; // scheduled with Maria, in 7 days
  let avaPrevDate: string;

  async function makeStudent(opts: { name: string; dob: string | null; emergency: string | null }) {
    const r = await pool.query(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth, phone, email,
                             emergency_contact_phone, learner_permit_number, notes)
       VALUES ($1, $2, $3, 'Test', $4, '555-0100', $5, $6, $7, 'SECRET-OFFICE-NOTE')
       RETURNING id`,
      [tenantId, opts.name, opts.name.split(' ')[0], opts.dob, `${opts.name.split(' ')[0].toLowerCase()}.private@example.test`, opts.emergency, `PERMIT-${stamp}`]
    );
    const studentId = r.rows[0].id as string;
    const e = await pool.query(
      `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
       VALUES ($1, $2, 'driver_training', 'active', 6.00) RETURNING id`,
      [tenantId, studentId]
    );
    return { studentId, enrollmentId: e.rows[0].id as string };
  }

  async function makeLesson(opts: {
    enrollmentId: string;
    instructorId: string;
    dayOffset: number;
    status: string;
    notes?: string | null;
    instructorNote?: string | null;
    lessonNumber?: number | null;
  }) {
    const r = await pool.query(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, vehicle_id, date, start_time, end_time, duration,
                            lesson_type, status, notes, instructor_note, lesson_number, cost, reviewed_at)
       VALUES ($1, $2, $3, $4, CURRENT_DATE + $5::int, '10:00', '12:00', 120, 'behind_wheel', $6, $7, $8, $9, 75,
               CASE WHEN $6 = 'completed' THEN (now() AT TIME ZONE 'UTC') END)
       RETURNING id, date::text AS date`,
      [tenantId, opts.enrollmentId, opts.instructorId, vehicleId, opts.dayOffset, opts.status, opts.notes ?? null, opts.instructorNote ?? null, opts.lessonNumber ?? null]
    );
    return r.rows[0] as { id: string; date: string };
  }

  async function makeGuardian(tid: string, studentId: string, first: string, phone: string, isPrimary: boolean, createdAt: string) {
    const g = await pool.query(
      `INSERT INTO guardians (tenant_id, first_name, last_name, phone, email) VALUES ($1, $2, 'Thompson', $3, $4) RETURNING id`,
      [tid, first, phone, `${first.toLowerCase()}.guardian@example.test`]
    );
    await pool.query(
      `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary, created_at)
       VALUES ($1, $2, $3, 'mother', $4, $5)`,
      [tid, studentId, g.rows[0].id, isPrimary, createdAt]
    );
  }

  async function makeInstructorWithLogin(tid: string, name: string) {
    const i = await pool.query(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
       VALUES ($1, $2, $3, '555-0300', CURRENT_DATE, 'active') RETURNING id`,
      [tid, name, `${name.split(' ')[0].toLowerCase()}-${stamp}@example.test`]
    );
    const u = await pool.query(
      `INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`,
      [`${name.split(' ')[0].toLowerCase()}-user-${stamp}@example.test`, 'x'.repeat(60), name]
    );
    await pool.query(
      `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, 'instructor', 'active', $3)`,
      [u.rows[0].id, tid, i.rows[0].id]
    );
    await pool.query(
      `INSERT INTO google_calendar_connections (tenant_id, instructor_id, google_calendar_id, encrypted_access_token, encrypted_refresh_token, access_token_expires_at)
       VALUES ($1, $2, $3, 'enc-a', 'enc-r', now() + interval '1 hour')`,
      [tid, i.rows[0].id, `cal-${name.split(' ')[0].toLowerCase()}`]
    );
    return { instructorId: i.rows[0].id as string, userId: u.rows[0].id as string };
  }

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL));
    vi.resetModules();
    feed = await import('../services/calendarFeedService');
    lessonService = await import('../services/lessonService');
    googleCalendarService = await import('../services/googleCalendarService');
    ({ deriveGoogleEventId } = await import('../services/googleCalendarSyncService'));
    pool = new Pool({ connectionString: TEST_DATABASE_URL });

    const t = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Calendar Content School', $1, 'cal-content@example.test', 'active', 'basic') RETURNING id`,
      [`cal-content-${stamp}`]
    );
    tenantId = t.rows[0].id;
    await pool.query(
      `INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, 'Calendar Content School', 'America/Los_Angeles')`,
      [tenantId]
    );
    const t2 = await pool.query(
      `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ('Other School', $1, 'cal-other@example.test', 'active', 'basic') RETURNING id`,
      [`cal-other-${stamp}`]
    );
    otherTenantId = t2.rows[0].id;

    ({ instructorId: mariaId, userId: mariaUserId } = await makeInstructorWithLogin(tenantId, 'Maria Lopez'));
    ({ instructorId: jamesId, userId: jamesUserId } = await makeInstructorWithLogin(tenantId, 'James Carter'));

    const v = await pool.query(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + 365, CURRENT_DATE + 365, 'active') RETURNING id`,
      [tenantId, `CAL-${stamp}`]
    );
    vehicleId = v.rows[0].id;

    // Ava: 16, three guardians (primary created second), plus a link from
    // ANOTHER school that must never show.
    const dob16 = (await pool.query(`SELECT (CURRENT_DATE - interval '16 years')::date::text AS d`)).rows[0].d;
    const ava = await makeStudent({ name: 'Ava Minor', dob: dob16, emergency: '555-0199' });
    avaId = ava.studentId;
    await makeGuardian(tenantId, avaId, 'Henry', '555-0122', false, '2026-01-01 10:00');
    await makeGuardian(tenantId, avaId, 'Grace', '555-0111', true, '2026-01-02 10:00');
    await makeGuardian(tenantId, avaId, 'Ivy', '555-0133', false, '2026-01-03 10:00');
    await makeGuardian(otherTenantId, avaId, 'Stranger', '555-0666', false, '2025-01-01 10:00');

    avaOlderLessonId = (await makeLesson({ enrollmentId: ava.enrollmentId, instructorId: mariaId, dayOffset: -14, status: 'completed', instructorNote: 'OLDER-NOTE-SHOULD-NOT-SHOW' })).id;
    const prev = await makeLesson({ enrollmentId: ava.enrollmentId, instructorId: jamesId, dayOffset: -7, status: 'completed', instructorNote: 'Work on lane changes' });
    avaPrevLessonId = prev.id;
    avaPrevDate = prev.date;
    avaNextLessonId = (await makeLesson({ enrollmentId: ava.enrollmentId, instructorId: mariaId, dayOffset: 7, status: 'scheduled', notes: 'Pick up at the side gate', lessonNumber: 3 })).id;
    void avaOlderLessonId;
  });

  // The schools are left in place: role_history and audit_log refuse
  // deletes by design (§72), so a tenant cascade can't remove them. Every
  // name is stamped, so reruns never collide.
  afterAll(async () => {
    if (!TEST_DATABASE_URL) return;
    // Let the fire-and-forget re-sync from the note test finish first.
    await new Promise((r) => setTimeout(r, 300));
    await pool.end();
  });

  it('minor with guardians: guardians (primary first, max 2, this school only), real progress, the previous note by another instructor, the office note', async () => {
    if (!TEST_DATABASE_URL) return;
    const lesson = await feed.getLessonForCalendarEvent(avaNextLessonId, tenantId);
    expect(lesson).not.toBeNull();
    const content = feed.buildLessonEventContent(lesson!, 'America/Los_Angeles');
    const text = content.description;

    expect(text).toContain('Student phone: 555-0100');
    expect(text).toContain('Guardian: Grace Thompson, 555-0111');
    expect(text).toContain('Guardian: Henry Thompson, 555-0122');
    expect(text.indexOf('Grace')).toBeLessThan(text.indexOf('Henry'));
    expect(text).not.toContain('Ivy');
    expect(text).not.toContain('Stranger');
    expect(text).not.toContain('Emergency contact');

    expect(text).toContain('Lesson 3 · 4 of 6 hours done');
    expect(text).toContain('Notes: Pick up at the side gate');
    expect(text).toContain(`Last lesson (${shortDate(avaPrevDate)}, James): Work on lane changes`);
    expect(text).not.toContain('OLDER-NOTE-SHOULD-NOT-SHOW');
  });

  it('never on the calendar: student record notes, older notes, money, date of birth, permit number, email', async () => {
    if (!TEST_DATABASE_URL) return;
    const lesson = await feed.getLessonForCalendarEvent(avaNextLessonId, tenantId);
    const c = feed.buildLessonEventContent(lesson!, 'America/Los_Angeles');
    const all = `${c.summary}\n${c.description}\n${c.location}`;
    const dob = (await pool.query('SELECT date_of_birth::text AS d FROM students WHERE id = $1', [avaId])).rows[0].d as string;
    for (const forbidden of ['SECRET-OFFICE-NOTE', 'OLDER-NOTE-SHOULD-NOT-SHOW', `PERMIT-${stamp}`, '@', 'example.test', dob, dob.slice(0, 4), '$', '75', 'balance']) {
      expect(all).not.toContain(forbidden);
    }
  });

  it('the ICS feed carries the same content (batch loader)', async () => {
    if (!TEST_DATABASE_URL) return;
    const ics = await feed.generateICSFeed(mariaId, tenantId);
    const unfolded = ics.replace(/\\,/g, ',').replace(/\\n/g, '\n');
    expect(unfolded).toContain('Guardian: Grace Thompson, 555-0111');
    expect(unfolded).toContain('Lesson 3 · 4 of 6 hours done');
    expect(unfolded).toContain(`Last lesson (${shortDate(avaPrevDate)}, James): Work on lane changes`);
    expect(unfolded).not.toContain('SECRET-OFFICE-NOTE');
    expect(unfolded).not.toContain('OLDER-NOTE-SHOULD-NOT-SHOW');
  });

  it('minor with no guardian: "Emergency contact: <phone>"', async () => {
    if (!TEST_DATABASE_URL) return;
    const dob15 = (await pool.query(`SELECT (CURRENT_DATE - interval '15 years')::date::text AS d`)).rows[0].d;
    const s = await makeStudent({ name: 'Ben Alone', dob: dob15, emergency: '555-0177' });
    const l = await makeLesson({ enrollmentId: s.enrollmentId, instructorId: mariaId, dayOffset: 3, status: 'scheduled' });
    const c = feed.buildLessonEventContent((await feed.getLessonForCalendarEvent(l.id, tenantId))!, 'America/Los_Angeles');
    expect(c.description).toContain('Emergency contact: 555-0177');
    expect(c.description).not.toContain('Guardian');
    expect(c.description).toContain('0 of 6 hours done');
    expect(c.description).not.toContain('Last lesson');
  });

  it('adult with a guardian linked: "Emergency contact", never the guardian', async () => {
    if (!TEST_DATABASE_URL) return;
    const s = await makeStudent({ name: 'Carl Adult', dob: '1990-03-03', emergency: '555-0188' });
    await makeGuardian(tenantId, s.studentId, 'Dora', '555-0144', true, '2026-01-01 10:00');
    const l = await makeLesson({ enrollmentId: s.enrollmentId, instructorId: mariaId, dayOffset: 4, status: 'scheduled' });
    const c = feed.buildLessonEventContent((await feed.getLessonForCalendarEvent(l.id, tenantId))!, 'America/Los_Angeles');
    expect(c.description).toContain('Emergency contact: 555-0188');
    expect(c.description).not.toContain('Dora');
    // Adults are on the lessons track (studentProgressService).
    expect(c.description).toContain('0 of 1 lessons done');
  });

  it('James saves a note: Maria\'s upcoming event for that student is re-synced with it', async () => {
    if (!TEST_DATABASE_URL) return;
    mockEventsInsert.mockReset().mockResolvedValue({ data: {} });
    mockEventsUpdate.mockReset().mockResolvedValue({ data: {} });

    await lessonService.writeInstructorNote(
      avaPrevLessonId,
      tenantId,
      { userId: jamesUserId, instructorId: jamesId },
      'Parallel parking next'
    );

    const mariaEventId = deriveGoogleEventId(avaNextLessonId);
    await vi.waitFor(
      () => {
        const call = mockEventsInsert.mock.calls.find(([args]) => args.requestBody?.id === mariaEventId);
        expect(call).toBeDefined();
        expect(call![0].calendarId).toBe('cal-maria');
        expect(call![0].requestBody.description).toContain(
          `Last lesson (${shortDate(avaPrevDate)}, James): Parallel parking next`
        );
      },
      { timeout: 5000 }
    );
  });

  it('a non-active instructor: no syncable Google connection and no ICS feed', async () => {
    if (!TEST_DATABASE_URL) return;
    expect(await googleCalendarService.getSyncableConnectionRow(mariaId, tenantId)).not.toBeNull();
    expect(await googleCalendarService.getSyncableConnectionRow(mariaId, otherTenantId)).toBeNull();

    const token = await feed.getOrCreateFeedToken(mariaId, tenantId);
    expect(await feed.getInstructorByFeedToken(token)).not.toBeNull();

    // Login suspended.
    await pool.query(`UPDATE user_tenant_memberships SET status = 'suspended' WHERE user_id = $1 AND tenant_id = $2`, [mariaUserId, tenantId]);
    expect(await googleCalendarService.getSyncableConnectionRow(mariaId, tenantId)).toBeNull();
    await pool.query(`UPDATE user_tenant_memberships SET status = 'active' WHERE user_id = $1 AND tenant_id = $2`, [mariaUserId, tenantId]);

    // Instructor deactivated.
    await pool.query(`UPDATE instructors SET status = 'inactive' WHERE id = $1`, [mariaId]);
    expect(await googleCalendarService.getSyncableConnectionRow(mariaId, tenantId)).toBeNull();
    expect(await feed.getInstructorByFeedToken(token)).toBeNull();

    mockEventsInsert.mockReset();
    const { syncLessonToGoogle } = await import('../services/googleCalendarSyncService');
    await syncLessonToGoogle(avaNextLessonId, mariaId, tenantId);
    expect(mockEventsInsert).not.toHaveBeenCalled();

    await pool.query(`UPDATE instructors SET status = 'active' WHERE id = $1`, [mariaId]);
  });
});
