import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';

/**
 * Real-Postgres, and a made-up Google: what an event keeps of a student, and
 * for how long (docs/ARCHITECTURE.md §93). Fake data only. Gated behind
 * TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

interface Event { summary: string; description: string; location: string; start: { dateTime: string }; end: { dateTime: string }; status: string }
type Call = { calendarId: string; eventId?: string; requestBody?: Partial<Event> & { id?: string } };

/** calendar id -> event id -> event. */
const google = vi.hoisted(() => ({
  calendars: new Map<string, Map<string, unknown>>(),
  down: new Set<string>(),
  answer: 503 as number | undefined,
  calls: [] as string[],
}));
const logged = vi.hoisted(() => [] as unknown[][]);

vi.mock('@googleapis/calendar', () => {
  const answer = (status: number | undefined) => Object.assign(new Error('Ava Minor 555-0100'), status ? { status } : {});
  const open = (kind: string, calendarId: string) => {
    google.calls.push(`${kind} ${calendarId}`);
    if (google.down.has(calendarId)) throw answer(google.answer);
    if (!google.calendars.has(calendarId)) google.calendars.set(calendarId, new Map());
    return google.calendars.get(calendarId)!;
  };
  return {
    calendar: () => ({
      events: {
        insert: async ({ calendarId, requestBody: { id, ...event } = {} }: Call) => {
          const events = open('insert', calendarId);
          if (events.has(id!)) throw answer(409);
          events.set(id!, event);
        },
        update: async ({ calendarId, eventId, requestBody }: Call) => void open('update', calendarId).set(eventId!, requestBody),
        patch: async ({ calendarId, eventId, requestBody }: Call) => {
          const events = open('patch', calendarId);
          if (!events.has(eventId!)) throw answer(404);
          events.set(eventId!, { ...(events.get(eventId!) as Event), ...requestBody });
        },
      },
    }),
  };
});
vi.mock('../services/googleCalendarService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/googleCalendarService')>()),
  getAuthenticatedClient: vi.fn().mockResolvedValue({}),
}));
vi.mock('../utils/logger', async (importOriginal) => {
  const note = (...args: unknown[]) => void logged.push(args);
  const logger = { info: note, warn: note, error: note, debug: note };
  return { ...(await importOriginal<object>()), default: logger, logger, createLogger: () => logger };
});

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the details in a calendar event', () => {
  let pool: Pool;
  let appPool: Pool;
  let sync: typeof import('../services/googleCalendarSyncService');
  let details: typeof import('../services/calendarDetailsService');
  let feed: typeof import('../services/calendarFeedService');
  let today: string;
  let serial = 0;
  const stamp = `${Date.now()}-${process.pid}`;
  const pauses: number[] = [];
  const pause = async (ms: number) => void pauses.push(ms);

  interface School { tenantId: string; enrollmentId: string; vehicleId: string; instructor: string; calendar: string }
  const id = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0].id as string;

  const instructorAt = async (tenantId: string) => {
    const n = ++serial;
    const instructor = await id(
      `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status) VALUES ($1, 'Maria Made-Up', $2, '555-0300', '2026-01-01', 'active') RETURNING id`,
      [tenantId, `maria-${n}-${stamp}@example.com`]
    );
    const user = await id(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, repeat('x', 60), 'Maria Made-Up') RETURNING id`, [`login-${n}-${stamp}@example.com`]);
    await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, 'instructor', 'active', $3)`, [user, tenantId, instructor]);
    const calendar = `calendar-${n}`;
    await pool.query(
      `INSERT INTO google_calendar_connections (tenant_id, instructor_id, google_calendar_id, encrypted_access_token, encrypted_refresh_token, access_token_expires_at)
       VALUES ($1, $2, $3, 'a', 'r', now() + interval '1 hour')`,
      [tenantId, instructor, calendar]
    );
    return { instructor, calendar };
  };
  const makeSchool = async (timezone = LA): Promise<School> => {
    const slug = `cal-details-${++serial}-${stamp}`;
    const tenantId = await id(`INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $1, 'school@example.com', 'active', 'basic') RETURNING id`, [slug]);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, $3)`, [tenantId, slug, timezone]);
    const studentId = await id(
      `INSERT INTO students (tenant_id, full_name, first_name, last_name, date_of_birth, phone, emergency_contact_phone)
       VALUES ($1, 'Ava Minor', 'Ava', 'Minor', CURRENT_DATE - 5900, '555-0100', '555-0199') RETURNING id`,
      [tenantId]
    );
    const guardianId = await id(`INSERT INTO guardians (tenant_id, first_name, last_name, phone) VALUES ($1, 'Grace', 'Guardian', '555-0111') RETURNING id`, [tenantId]);
    await pool.query(`INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary) VALUES ($1, $2, $3, 'mother', true)`, [tenantId, studentId, guardianId]);
    const enrollmentId = await id(`INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required) VALUES ($1, $2, 'driver_training', 'active', 6) RETURNING id`, [tenantId, studentId]);
    const vehicleId = await id(
      `INSERT INTO vehicles (tenant_id, ownership_type, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, 'school_owned', 'Toyota', 'Corolla', 2024, $2, CURRENT_DATE + 365, CURRENT_DATE + 365, 'active') RETURNING id`,
      [tenantId, `D${serial}`]
    );
    return { tenantId, enrollmentId, vehicleId, ...(await instructorAt(tenantId)) };
  };
  const makeLesson = (school: School, days: number, status: string, instructor = school.instructor) =>
    id(
      `INSERT INTO lessons (tenant_id, enrollment_id, instructor_id, vehicle_id, date, start_time, end_time, duration, lesson_type, status, notes, pickup_address, cost)
       VALUES ($1, $2, $3, $4, $5::date + $6::int, '10:00', '12:00', 120, 'behind_wheel', $7, 'Side gate code', '12 Pickup Lane', 75) RETURNING id`,
      [school.tenantId, school.enrollmentId, instructor, school.vehicleId, today, days, status]
    );
  const eventOf = (school: { calendar: string }, lessonId: string) =>
    google.calendars.get(school.calendar)?.get(sync.deriveGoogleEventId(lessonId)) as Event | undefined;
  const PRIVATE = ['555-0100', 'Grace', '555-0111', '555-0199', '12 Pickup Lane', 'Side gate code'];
  const privateIn = (event: Event) => PRIVATE.filter((text) => JSON.stringify(event).includes(text));
  const ALL = ['555-0100', 'Grace', '555-0111', '12 Pickup Lane', 'Side gate code'];

  /** An event of before this rule: written while the lesson was booked and near, and then the lesson became what it is. */
  const olderEvent = async (school: School, days: number, status: string, instructor = school.instructor) => {
    const lessonId = await makeLesson(school, 1, 'scheduled', instructor);
    await sync.syncLessonToGoogle(lessonId, instructor, school.tenantId);
    await pool.query(`UPDATE lessons SET date = $2::date + $3::int, status = $4 WHERE id = $1`, [lessonId, today, days, status]);
    return lessonId;
  };
  const run = (school: School) => details.takeDetailsOutOfOldEvents(school.tenantId, pause);

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    sync = await import('../services/googleCalendarSyncService');
    details = await import('../services/calendarDetailsService');
    feed = await import('../services/calendarFeedService');
    appPool = (await import('../config/database')).default;
    today = (await import('../utils/tenantTime')).tenantToday(LA);
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
  });
  afterAll(async () => {
    await pool?.end();
    await appPool?.end();
  });
  beforeEach(() => {
    google.down.clear();
    google.answer = 503;
    google.calls.length = 0;
    pauses.length = 0;
    logged.length = 0;
  });

  it.each([
    ['booked', 3, 'scheduled', ALL],
    ['given 90 days ago', -90, 'completed', ALL],
    ['given 91 days ago', -91, 'completed', []],
    ['never marked, 91 days ago', -91, 'scheduled', []],
    ['cancelled', 3, 'cancelled', []],
    ['a no-show', -1, 'no_show', []],
  ])('a lesson that is %s: what is written', async (_what, days, status, shown) => {
    const school = await makeSchool();
    const lessonId = await makeLesson(school, days, status);
    await sync.syncLessonToGoogle(lessonId, school.instructor, school.tenantId);
    const event = eventOf(school, lessonId)!;
    expect(privateIn(event)).toEqual(shown);
    expect(event.summary).toContain('Ava Minor');
    expect(event.description).toContain('Duration: 2 hours');
    expect(event.status).toBe(status === 'cancelled' ? 'cancelled' : 'confirmed');
    // What was written without details is not looked at again.
    google.calls.length = 0;
    expect(await run(school)).toEqual({ cleaned: 0, failed: 0 });
    expect(google.calls).toEqual([]);
  });

  it('the calendar link leaves out the same', async () => {
    const school = await makeSchool();
    await makeLesson(school, -2, 'no_show');
    await makeLesson(school, 2, 'cancelled');
    const ics = (await feed.generateICSFeed(school.instructor, school.tenantId)).replace(/\\/g, '');
    expect(PRIVATE.filter((text) => ics.includes(text))).toEqual([]);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    await makeLesson(school, 4, 'scheduled');
    expect(await feed.generateICSFeed(school.instructor, school.tenantId)).toContain('12 Pickup Lane');
  });

  it('older events: the details go out, and everything else stays', async () => {
    const school = await makeSchool();
    const old = await olderEvent(school, -91, 'completed');
    const noShow = await olderEvent(school, -5, 'no_show');
    const cancelled = await olderEvent(school, 5, 'cancelled');
    const recent = await olderEvent(school, -90, 'completed');
    const coming = await olderEvent(school, 5, 'scheduled');
    const before = eventOf(school, old)!;
    expect(privateIn(before)).toEqual(ALL);
    google.calls.length = 0;

    expect(await run(school)).toEqual({ cleaned: 3, failed: 0 });

    for (const lessonId of [old, noShow, cancelled]) expect(privateIn(eventOf(school, lessonId)!)).toEqual([]);
    for (const lessonId of [recent, coming]) expect(privateIn(eventOf(school, lessonId)!)).toEqual(ALL);
    const after = eventOf(school, old)!;
    expect({ ...after, description: '', location: '' }).toEqual({ ...before, description: '', location: '' });
    expect(after.description).toContain('hours done');
    expect(google.calls).toEqual(Array(3).fill(`patch ${school.calendar}`));

    // Twice is safe, and the second time asks Google nothing.
    google.calls.length = 0;
    expect(await run(school)).toEqual({ cleaned: 0, failed: 0 });
    expect(google.calls).toEqual([]);
  });

  it.each([['down', 503], ['too busy', 429], ['gone without an answer', undefined], ['closed to us', 401]])('Google is %s: one try, nothing is lost, and the next run does it', async (_what, status) => {
    const school = await makeSchool();
    const other = await instructorAt(school.tenantId);
    const lessons = [await olderEvent(school, -100, 'completed'), await olderEvent(school, -100, 'completed')];
    const theirs = await olderEvent(school, -100, 'completed', other.instructor);
    google.calls.length = 0;
    google.down.add(school.calendar);
    google.answer = status;

    expect(await run(school)).toEqual({ cleaned: 1, failed: 1 });
    expect(google.calls.filter((call) => call.endsWith(school.calendar))).toHaveLength(1);
    expect(privateIn(eventOf(other, theirs)!)).toEqual([]);
    expect(privateIn(eventOf(school, lessons[0])!)).toEqual(ALL);

    google.down.clear();
    expect(await run(school)).toEqual({ cleaned: 2, failed: 0 });
    for (const lessonId of lessons) expect(privateIn(eventOf(school, lessonId)!)).toEqual([]);
  });

  it('an event that somebody took out of the calendar stays out', async () => {
    const school = await makeSchool();
    const lessonId = await olderEvent(school, -100, 'completed');
    google.calendars.get(school.calendar)!.clear();
    google.calls.length = 0;
    expect(await run(school)).toEqual({ cleaned: 1, failed: 0 });
    expect(google.calls).toEqual([`patch ${school.calendar}`]);
    expect(eventOf(school, lessonId)).toBeUndefined();
    expect(await run(school)).toEqual({ cleaned: 0, failed: 0 });
  });

  it('put back from cancelled to booked: the details come back, also when the daily job is busy with it', async () => {
    const school = await makeSchool();
    const lessonId = await olderEvent(school, 5, 'cancelled');
    await sync.syncLessonToGoogle(lessonId, school.instructor, school.tenantId);
    expect(privateIn(eventOf(school, lessonId)!)).toEqual([]);
    const backToBooked = async () => {
      await pool.query(`UPDATE lessons SET status = 'scheduled' WHERE id = $1`, [lessonId]);
      await sync.syncLessonToGoogle(lessonId, school.instructor, school.tenantId);
    };
    await backToBooked();
    expect(privateIn(eventOf(school, lessonId)!)).toEqual(ALL);
    expect(eventOf(school, lessonId)!.status).toBe('confirmed');

    // Cancelled without reaching Google, and put back while the job runs.
    await pool.query(`UPDATE lessons SET status = 'cancelled' WHERE id = $1`, [lessonId]);
    await Promise.all([run(school), backToBooked()]);
    expect(privateIn(eventOf(school, lessonId)!)).toEqual(ALL);
    // And it is still known as one with details, for later.
    await pool.query(`UPDATE lessons SET status = 'no_show' WHERE id = $1`, [lessonId]);
    expect(await run(school)).toEqual({ cleaned: 1, failed: 0 });
  });

  it('small groups with a pause after every event, and only this school', async () => {
    const school = await makeSchool();
    const other = await makeSchool();
    const theirs = await olderEvent(other, -100, 'completed');
    const count = details.GROUP_SIZE + 3;
    for (let i = 0; i < count; i++) await olderEvent(school, -100 - i, 'completed');
    expect(await run(school)).toEqual({ cleaned: count, failed: 0 });
    expect(pauses).toHaveLength(count + 1);
    expect(Math.min(...pauses)).toBeGreaterThanOrEqual(300);
    expect(privateIn(eventOf(other, theirs)!)).toEqual(ALL);
  });

  it('a server that is shutting down stops before the next event', async () => {
    const school = await makeSchool();
    await olderEvent(school, -100, 'completed');
    await olderEvent(school, -100, 'completed');
    let asked = 0;
    expect(await details.takeDetailsOutOfOldEvents(school.tenantId, pause, () => asked++ < 1)).toEqual({ cleaned: 1, failed: 0 });
  });

  it('nothing is written for an instructor who is not active any more', async () => {
    const school = await makeSchool();
    await olderEvent(school, -100, 'completed');
    await pool.query(`UPDATE instructors SET status = 'inactive' WHERE id = $1`, [school.instructor]);
    google.calls.length = 0;
    expect(await run(school)).toEqual({ cleaned: 0, failed: 0 });
    expect(google.calls).toEqual([]);
  });

  it("each school's own day, at one and the same moment", async () => {
    const [west, east] = [await makeSchool('Pacific/Pago_Pago'), await makeSchool('Pacific/Kiritimati')];
    const { tenantToday } = await import('../utils/tenantTime');
    // Kiritimati is a day ahead of Pago Pago at every moment (25 hours).
    const day = tenantToday('Pacific/Pago_Pago');
    const same = async (school: School) => {
      const lessonId = await olderEvent(school, 1, 'completed');
      await pool.query(`UPDATE lessons SET date = $2::date - 90 WHERE id = $1`, [lessonId, day]);
      return lessonId;
    };
    await same(west);
    await same(east);
    expect(await run(west)).toEqual({ cleaned: 0, failed: 0 });
    expect(await run(east)).toEqual({ cleaned: 1, failed: 0 });
  });

  it('the log has counts, never a name or a detail, also when Google answers with one', async () => {
    const school = await makeSchool();
    const bad = await instructorAt(school.tenantId);
    await olderEvent(school, -100, 'completed');
    await olderEvent(school, -100, 'completed', bad.instructor);
    google.down.add(bad.calendar);
    logged.length = 0;
    await details.takeDetailsOutEverywhere(pause);
    const lines = JSON.stringify(logged);
    expect(logged).toContainEqual(['Details taken out of old calendar events', { tenantId: school.tenantId, cleaned: 1, failed: 1 }]);
    for (const text of [...PRIVATE, 'Ava', 'Minor', 'Maria']) expect(lines).not.toContain(text);
  });
});
