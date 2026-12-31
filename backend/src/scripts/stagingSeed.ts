/**
 * Practice data for the STAGING environment (feat/staging-env,
 * docs/OPERATIONS.md section 12).
 *
 *   npm run staging:seed                 load the practice school into an EMPTY database
 *   npm run staging:seed -- --reset      remove staging's Google calendars, WIPE the
 *                                        database, run every migration, load it again
 *   add --yes to skip the 10-second pause before a reset
 *
 * Refuses unless every safety layer in ./stagingSeedGuard.ts agrees
 * (APP_ENV=staging, Railway environment "staging", PRODUCTION_DB_HOST set and
 * not the host in use, and no school in the database but the practice one) -
 * all checked before anything is written. A reset prints what it is about to
 * delete before deleting it.
 *
 * One fake school, "Practice Driving School (TEST)": names are invented,
 * every email is @example.test (a reserved domain that can never receive
 * mail), every phone is 555-01xx. Everything goes through the real service
 * functions (the same approach as seedLocalTestData.ts), so every row is
 * something the app itself could have produced. Lesson dates are relative to
 * the school's own "now" (its timezone), so every reset gives a realistic
 * "today": lessons done earlier today, later today, tomorrow, this week and
 * in past weeks.
 *
 * Environment (values never printed):
 *   STAGING_SEED_PASSWORD           password for every test login (required, 12+ characters)
 *   STAGING_SCHOOL_NAME             default "Practice Driving School (TEST)"
 *   STAGING_TIMEZONE                default America/Los_Angeles
 *   STAGING_LESSON_COST             default 75     (dollars per lesson)
 *   STAGING_LESSON_MINUTES          default 120
 *   STAGING_CANCEL_WINDOW_HOURS     default 24     (late-cancellation window)
 *   STAGING_CANCEL_FEE              default 25     (dollars; payee = instructor; 0 = fee off,
 *                                                   no practice fee record)
 */

import path from 'path';
import dotenv from 'dotenv';
import { spawnSync } from 'child_process';
import { Client } from 'pg';
import {
  PRACTICE_SCHOOL_SLUG,
  checkSeedPassword,
  checkStagingDatabase,
  checkStagingEnv,
  describeWipe,
  Verdict,
  WipeFacts,
} from './stagingSeedGuard';
import { practiceLateFeeToRecord, practiceFeeNote } from './stagingPracticeFee';

const BACKEND_DIR = path.resolve(__dirname, '..', '..');
const EMAIL_DOMAIN = 'example.test';

// backend/.env, as run-all-migrations.js reads it (never overrides a variable
// already set - on Railway there is no .env file). Loaded BEFORE the guard,
// so the guard checks exactly what this process will use.
dotenv.config({ path: path.join(BACKEND_DIR, '.env'), quiet: true });

const args = new Set(process.argv.slice(2));
const RESET = args.has('--reset');
const SKIP_PAUSE = args.has('--yes');

const say = (msg: string) => console.log(`[staging-seed] ${msg}`);

function refuse(verdict: Verdict, what: string): void {
  if (verdict.ok) return;
  console.error(`\nREFUSED (${what}): ${verdict.reason}`);
  console.error('Nothing was written.\n');
  process.exit(1);
}

function numberSetting(name: string, fallback: number, { min, max }: { min: number; max: number }): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    console.error(`\nREFUSED: ${name}="${raw}" must be a number from ${min} to ${max}.\n`);
    process.exit(1);
  }
  return n;
}

export interface PracticeSettings {
  schoolName: string;
  timezone: string;
  lessonCost: number;
  lessonMinutes: number;
  cancelWindowHours: number;
  cancelFee: number;
}

function readSettings(): PracticeSettings {
  const timezone = (process.env.STAGING_TIMEZONE || 'America/Los_Angeles').trim();
  if (!Intl.supportedValuesOf('timeZone').includes(timezone)) {
    console.error(`\nREFUSED: STAGING_TIMEZONE="${timezone}" is not a timezone name (e.g. America/Los_Angeles).\n`);
    process.exit(1);
  }
  const lessonMinutes = numberSetting('STAGING_LESSON_MINUTES', 120, { min: 30, max: 240 });
  if (lessonMinutes % 30 !== 0) {
    console.error('\nREFUSED: STAGING_LESSON_MINUTES must be a multiple of 30.\n');
    process.exit(1);
  }
  return {
    schoolName: (process.env.STAGING_SCHOOL_NAME || 'Practice Driving School (TEST)').trim(),
    timezone,
    lessonCost: numberSetting('STAGING_LESSON_COST', 75, { min: 0, max: 1000 }),
    lessonMinutes,
    cancelWindowHours: numberSetting('STAGING_CANCEL_WINDOW_HOURS', 24, { min: 0, max: 168 }),
    cancelFee: numberSetting('STAGING_CANCEL_FEE', 25, { min: 0, max: 1000 }),
  };
}

function rawClient(): Client {
  return new Client({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'driving_school',
    options: '-c timezone=UTC',
  });
}

async function readFacts(client: Client): Promise<WipeFacts> {
  const exists = async (table: string) =>
    (await client.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`public.${table}`])).rows[0].ok as boolean;
  const count = async (table: string) => (await exists(table) ? Number((await client.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n) : 0);
  const tenants = (await exists('tenants'))
    ? ((await client.query(`SELECT name, slug FROM tenants ORDER BY created_at`)).rows as WipeFacts['tenants'])
    : [];
  const db = (await client.query(`SELECT current_database() AS name`)).rows[0].name as string;
  return {
    database: db,
    host: process.env.DB_HOST || 'localhost',
    tenants,
    counts: {
      users: await count('users'),
      students: await count('students'),
      lessons: await count('lessons'),
      payments: await count('payments'),
      googleConnections: await count('google_calendar_connections'),
    },
  };
}

function runMigrations(): void {
  say('Running migrations (npm run migrate)...');
  const result = spawnSync(process.execPath, [path.join(BACKEND_DIR, 'database', 'run-all-migrations.js')], {
    cwd: BACKEND_DIR,
    env: process.env,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    console.error(`${result.stdout}\n${result.stderr}`);
    throw new Error('Migrations failed - nothing was seeded.');
  }
  const summary = result.stdout.split(/\r?\n/).find((l) => l.includes('Migration run complete'));
  say(summary ? summary.replace(/^[^A-Za-z]+/, '') : 'Migrations done.');
}

async function pause(seconds: number): Promise<void> {
  for (let s = seconds; s > 0; s--) {
    process.stdout.write(`\r  Wiping in ${s}s - press Ctrl+C to stop. `);
    await new Promise((r) => setTimeout(r, 1000));
  }
  process.stdout.write('\n');
}

/** Removes staging's calendars from instructors' Google accounts, using the stored tokens. */
async function cleanUpGoogle(): Promise<void> {
  const { query } = await import('../config/database');
  const googleCalendarService = await import('../services/googleCalendarService');
  const { calendar } = await import('@googleapis/calendar');
  const { keysToCamel } = await import('../utils/caseConversion');
  const { cleanupStagingGoogleCalendars, formatCleanupReport } = await import('./stagingGoogleCleanup');

  const rows = (
    await query(
      `SELECT c.*, i.full_name AS instructor_name,
              (SELECT count(*)::int FROM google_calendar_events e WHERE e.instructor_id = c.instructor_id AND e.tenant_id = c.tenant_id) AS event_count
         FROM google_calendar_connections c
         JOIN instructors i ON i.id = c.instructor_id AND i.tenant_id = c.tenant_id
        ORDER BY i.full_name`
    )
  ).rows;
  const connections = rows.map((r: Record<string, unknown>) => ({
    instructorName: r.instructor_name as string,
    eventCount: Number(r.event_count),
    row: keysToCamel(r) as unknown as import('../services/googleCalendarService').GoogleCalendarConnectionRow,
  }));
  const report = await cleanupStagingGoogleCalendars(connections, {
    getClient: (row) => googleCalendarService.getAuthenticatedClient(row),
    deleteCalendar: async (client, calendarId) => {
      await calendar({ version: 'v3', auth: client }).calendars.delete(
        { calendarId },
        { timeout: googleCalendarService.GOOGLE_API_TIMEOUT_MS }
      );
    },
  });
  console.log(formatCleanupReport(report));
}

async function wipe(client: Client): Promise<void> {
  // The append-only tables (audit log, approvals, certificates, stock...)
  // refuse DELETE and TRUNCATE by design, and no code path bypasses that.
  // A reset therefore drops the whole schema and rebuilds it with the
  // migrations: the database is staging's own, holding nothing but the
  // practice school (checked above).
  say('Wiping: DROP SCHEMA public CASCADE, then a fresh schema...');
  await client.query('DROP SCHEMA public CASCADE');
  await client.query('CREATE SCHEMA public AUTHORIZATION CURRENT_USER');
}

async function main(): Promise<void> {
  // 1. Environment checks - before connecting to anything.
  refuse(checkStagingEnv(process.env), 'staging:seed');
  refuse(checkSeedPassword(process.env.STAGING_SEED_PASSWORD), 'staging:seed');
  const settings = readSettings();

  // 2. What is in the database - before writing anything.
  const client = rawClient();
  await client.connect();
  try {
    const facts = await readFacts(client);
    refuse(checkStagingDatabase(facts), 'staging:seed');
    const loaded = facts.tenants.some((t) => t.slug === PRACTICE_SCHOOL_SLUG);
    if (!RESET && loaded) {
      console.error('\nThe practice school is already loaded. To start again from fresh data use (docs/OPERATIONS.md section 12.6): cd /app && node dist/scripts/stagingSeed.js --reset\n');
      process.exit(1);
    }
    if (RESET) {
      console.log(`\n${describeWipe(facts)}\n`);
      if (!SKIP_PAUSE) await pause(10);
      if (facts.counts.googleConnections > 0) await cleanUpGoogle();
      else say('No Google Calendar connections to clean up.');
      await wipe(client);
    }
  } finally {
    await client.end();
  }

  runMigrations();
  // The services log every step at info level; keep the screen to this
  // script's own lines (warnings and errors still show).
  console.info = () => undefined;
  console.debug = () => undefined;
  const summary = await seed(settings, process.env.STAGING_SEED_PASSWORD!);
  printSummary(summary, settings);
}

// ---------------------------------------------------------------------------
// The practice school
// ---------------------------------------------------------------------------

interface SeedSummary {
  logins: Array<{ role: string; email: string }>;
  counts: Record<string, number>;
  today: string;
  now: string;
  lessonsByDay: Array<{ date: string; label: string; count: number }>;
  notes: string[];
}

async function seed(s: PracticeSettings, password: string): Promise<SeedSummary> {
  const { query, getClient } = await import('../config/database');
  const tenantTime = await import('../utils/tenantTime');
  const tenantService = await import('../services/tenantService');
  const tenantSignupService = await import('../services/tenantSignupService');
  const authService = await import('../services/authService');
  const userService = await import('../services/userService');
  const instructorService = await import('../services/instructorService');
  const availabilityService = await import('../services/availabilityService');
  const vehicleService = await import('../services/vehicleService');
  const studentService = await import('../services/studentService');
  const enrollmentService = await import('../services/enrollmentService');
  const lessonService = await import('../services/lessonService');
  const paymentService = await import('../services/paymentService');
  const adjustmentService = await import('../services/adjustmentService');
  const approvalService = await import('../services/approvalService');
  const feeFlagService = await import('../services/feeFlagService');
  const stock = await import('../services/certificateStockService');

  const notes: string[] = [];
  const email = (local: string) => `${local}@${EMAIL_DOMAIN}`;

  // ---- School + owner -----------------------------------------------------
  const db = await getClient();
  let tenantId: string;
  let ownerId: string;
  try {
    await db.query('BEGIN');
    const created = await tenantSignupService.createTenantWithOwner(
      {
        tenantName: s.schoolName,
        tenantSlugBase: PRACTICE_SCHOOL_SLUG,
        tenantEmail: email('office'),
        tenantPhone: '(213) 555-0100',
        addressLine1: '100 Practice Way',
        city: 'Los Angeles',
        state: 'CA',
        zipCode: '90012',
        licenseNumber: 'TEST-0000',
        ownerEmail: email('owner'),
        ownerFullName: 'Olivia Owner (TEST)',
        ownerPasswordHash: await authService.hashPassword(password),
        onboardingCompleted: true,
      },
      db
    );
    await db.query('COMMIT');
    tenantId = created.tenantId;
    ownerId = created.userId;
    if (created.tenantSlug !== PRACTICE_SCHOOL_SLUG) throw new Error(`Unexpected school slug ${created.tenantSlug}`);
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    db.release();
  }
  const owner = { userId: ownerId, role: 'owner' as const };

  await tenantService.updateTenantSettings(
    tenantId,
    {
      timezone: s.timezone,
      defaultLessonCost: s.lessonCost,
      standardLessonLengthMinutes: s.lessonMinutes,
      cancellationFeeWindowHours: s.cancelWindowHours,
      cancellationFeeAmount: s.cancelFee,
      cancellationFeePayee: 'instructor',
      staffCanIssueCertificates: true,
      supportEmail: email('office'),
    },
    ownerId
  );
  say(`School "${s.schoolName}" (${s.timezone}), lesson $${s.lessonCost} / ${s.lessonMinutes} min, late-cancel ${s.cancelWindowHours}h / $${s.cancelFee} to the instructor, staff can issue certificates`);

  // ---- Logins --------------------------------------------------------------
  const logins: SeedSummary['logins'] = [{ role: 'owner', email: email('owner') }];
  const userIdOf = async (address: string) => (await query(`SELECT id FROM users WHERE email = $1`, [address])).rows[0].id as string;
  const addLogin = async (role: 'admin' | 'staff' | 'viewer' | 'instructor', local: string, fullName: string) => {
    await userService.createUserAndAddToTenant(tenantId, { email: email(local), fullName, password }, role, ownerId, 'owner');
    logins.push({ role, email: email(local) });
    return userIdOf(email(local));
  };
  const adminId = await addLogin('admin', 'admin', 'Adam Admin (TEST)');
  const staffId = await addLogin('staff', 'staff', 'Sasha Staff (TEST)');
  await addLogin('viewer', 'viewer', 'Victor Viewer (TEST)');
  const admin = { userId: adminId, role: 'admin' as const };
  const staff = { userId: staffId, role: 'staff' as const };

  // ---- Instructors (each with a login), schedule, vehicles ---------------
  const tz = s.timezone;
  const today = tenantTime.tenantToday(tz);
  const day = (offset: number) => tenantTime.addTenantDays(today, offset, tz);
  const asDate = (d: string) => d as unknown as Date;
  const yearsAgo = (years: number, extraDays = 0) => {
    const [y, m, d] = day(extraDays).split('-').map(Number);
    return `${y - years}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  const instructors: Record<'maria' | 'james' | 'priya', string> = { maria: '', james: '', priya: '' };
  /** By instructor: their login. */
  const instructorUsers: Record<string, string> = {};
  const instructorSpecs = [
    ['maria', 'Maria Lopez (TEST)', '(213) 555-0111'],
    ['james', 'James Carter (TEST)', '(213) 555-0112'],
    ['priya', 'Priya Nair (TEST)', '(213) 555-0113'],
  ] as const;
  for (const [key, fullName, phone] of instructorSpecs) {
    const local = `instructor.${key}`;
    const instructor = await instructorService.createInstructor(
      tenantId,
      {
        fullName,
        email: email(local),
        phone,
        employmentType: 'w2_employee',
        hourlyRate: 25,
        instructorLicenseNumber: `TEST-I-${key.toUpperCase()}`,
        instructorLicenseExpiration: asDate(day(key === 'james' ? 25 : 500)),
      },
      ownerId
    );
    instructors[key] = instructor.id;
    const userId = await addLogin('instructor', local, fullName);
    instructorUsers[instructor.id] = userId;
    await userService.updateUserMembership(userId, tenantId, { instructorId: instructor.id }, ownerId, 'owner');
    // Mon-Sat 7am-8pm, so "earlier today" and "later today" fit any weekday.
    await availabilityService.setInstructorSchedule(
      tenantId,
      instructor.id,
      [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: '07:00', endTime: '20:00' }))
    );
  }
  await vehicleService.createVehicle(tenantId, { ownershipType: 'school_owned', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST001' });
  await vehicleService.createVehicle(tenantId, { ownershipType: 'school_owned', make: 'Honda', model: 'Civic', year: 2021, licensePlate: 'TEST002' });
  say('Logins: owner, admin, staff, viewer, 3 instructors; 2 cars');

  // ---- Students ------------------------------------------------------------
  let phoneSeq = 120;
  const phone = () => `(213) 555-0${phoneSeq++}`;
  const studentIds: Record<string, string> = {};
  const adult = async (first: string, last: string, age: number, extra: Record<string, unknown> = {}) => {
    const st = await studentService.createStudent(
      tenantId,
      {
        fullName: `${first} ${last}`,
        firstName: first,
        lastName: last,
        email: email(`${first}.${last}`.toLowerCase()),
        phone: phone(),
        dateOfBirth: asDate(yearsAgo(age, -40)),
        addressLine1: `${200 + phoneSeq} Practice Ave`,
        city: 'Los Angeles',
        state: 'CA',
        zipCode: '90012',
        ...extra,
      },
      adminId,
      { programType: 'driver_training' }
    );
    studentIds[first] = st.id;
    return st.id;
  };
  const minor = async (first: string, last: string, age: number, extra: Record<string, unknown> = {}) => {
    const created = await studentService.createStudentWithGuardian(
      tenantId,
      {
        student: {
          fullName: `${first} ${last}`,
          firstName: first,
          lastName: last,
          phone: phone(),
          dateOfBirth: asDate(yearsAgo(age, -60)),
          addressLine1: `${200 + phoneSeq} Practice Ave`,
          city: 'Los Angeles',
          state: 'CA',
          zipCode: '90012',
          initialEnrollment: { programType: 'driver_training' },
          ...extra,
        },
        guardians: [
          { mode: 'new', firstName: 'Pat', lastName: last, phone: phone(), email: email(`pat.${last}`.toLowerCase()), relationship: 'mother', isPrimary: true },
        ],
      } as Parameters<typeof studentService.createStudentWithGuardian>[1],
      adminId
    );
    studentIds[first] = created.student.id;
    return created.student.id;
  };
  const btwEnrollment = async (studentId: string) =>
    (
      await query(
        `SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_training' ORDER BY created_at DESC LIMIT 1`,
        [studentId, tenantId]
      )
    ).rows[0].id as string;
  const pay = (studentId: string, amount: number, paymentMethod: string) =>
    paymentService.createPayment(tenantId, { studentId, amount, paymentMethod, paymentType: 'lesson_payment' }, staffId);

  // ---- Lessons, relative to the school's "now" -----------------------------
  const nowHour = Number(tenantService.getTenantNow(tz).currentTime.slice(0, 2));
  const hours = s.lessonMinutes / 60;
  const hhmm = (h: number, extraMin = 0) => {
    const total = Math.round(h * 60) + extraMin;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  // Books one lesson at `startHour` on the day `offset` from today, or the
  // next free hour that day; a lesson for a later day (never today) moves to
  // the next day when that one is full or a Sunday (no instructor works
  // Sundays - a 409). Returns null if nothing fits.
  const book = async (studentId: string, offset: number, startHour: number, instructorId: string) => {
    const lastOffset = offset === 0 ? 0 : offset + 2;
    for (let o = offset; o <= lastOffset; o++) {
      if (tenantTime.tenantDayOfWeek(day(o), tz) === 0) continue; // Sunday
      for (let h = o === offset ? startHour : 8; h + hours <= 20; h++) {
        if (h < 6) continue;
        // A taken slot is expected here (409, tried again an hour later);
        // keep the service's conflict warning off the screen. Anything
        // else is rethrown and shown.
        const [warn, error] = [console.warn, console.error];
        console.warn = console.error = () => undefined;
        try {
          return await lessonService.createLesson(
            tenantId,
            {
              studentId,
              instructorId,
              date: day(o),
              startTime: hhmm(h),
              endTime: hhmm(h, s.lessonMinutes),
              duration: s.lessonMinutes,
              cost: s.lessonCost,
            },
            staffId
          );
        } catch (err) {
          if ((err as { statusCode?: number }).statusCode !== 409) throw err;
        } finally {
          console.warn = warn;
          console.error = error;
        }
      }
    }
    notes.push(`No free slot for a lesson on ${day(offset)} from ${startHour}:00 - skipped`);
    return null;
  };
  const complete = async (lesson: { id: string } | null) => {
    if (lesson) await lessonService.completeLesson(lesson.id, tenantId, ownerId);
  };
  /** Done, with the after-lesson note its instructor wrote (§72). */
  const completeWithNote = async (lesson: { id: string } | null, instructorId: string, note: string) => {
    await complete(lesson);
    if (lesson) await lessonService.writeInstructorNote(lesson.id, tenantId, { userId: instructorUsers[instructorId], instructorId }, note);
  };
  // Past weeks fall on a weekday-ish hour; today's lessons sit around "now".
  const { maria, james, priya } = instructors;
  const cost = s.lessonCost;

  // Ava: lesson done earlier today, one this week; paid by debit with $25 too
  // much, refunded in cash (a REFUND).
  const ava = await adult('Ava', 'Thompson', 19);
  await complete(await book(ava, -7, 10, maria));
  if (nowHour - hours - 2 >= 6) await complete(await book(ava, 0, nowHour - hours - 2, maria));
  else notes.push(`It is ${nowHour}:00 - too early for "earlier today" lessons; Ava's is tomorrow instead`);
  if (nowHour - hours - 2 < 6) await book(ava, 1, 8, maria);
  await book(ava, 3, 15, maria);
  const avaPay = await pay(ava, cost * 3 + 25, 'debit');
  await adjustmentService.createAdjustment(tenantId, avaPay.id, adminId, {
    adjustmentType: 'refund',
    amount: 25,
    reasonCode: 'overpaid',
    note: 'Paid $25 too much at the counter (practice data)',
    refundMethod: 'cash',
  });

  // Ben: two lessons done, one earlier today still to be marked (Review
  // queue / instructor "complete a lesson"); paid for one -> OWES A BALANCE.
  const ben = await adult('Ben', 'Ortiz', 22);
  await complete(await book(ben, -14, 9, james));
  await complete(await book(ben, -7, 9, james));
  if (nowHour - hours >= 6) await book(ben, 0, nowHour - hours, james);
  else await book(ben, 2, 9, james);
  await pay(ben, cost, 'cash');

  // Chloe: paid five lessons ahead, one done, three booked -> HOLDS CREDIT
  // ("Paid ahead"); one of them later today.
  const chloe = await adult('Chloe', 'Park', 24);
  await complete(await book(chloe, -7, 13, priya));
  if (nowHour + 1 + hours <= 20) await book(chloe, 0, nowHour + 1, priya);
  else notes.push(`It is ${nowHour}:00 - too late for "later today" lessons; Chloe's is tomorrow instead`);
  if (nowHour + 1 + hours > 20) await book(chloe, 1, 15, priya);
  await book(chloe, 2, 10, priya);
  await book(chloe, 5, 10, priya);
  await pay(chloe, cost * 5, 'zelle');

  // Daniel: tomorrow's lesson cancelled late by the student -> a LATE-CANCEL
  // FEE owed to the instructor (fee flag, payee instructor).
  const daniel = await adult('Daniel', 'Reyes', 20);
  await pay(daniel, cost, 'cash');
  const lateCancel = await book(daniel, 1, 9, james);
  if (lateCancel) {
    await lessonService.cancelLesson(lateCancel.id, tenantId, staffId, false, 'student_requested');
    const flagged = await query(`SELECT 1 FROM fee_flags WHERE lesson_id = $1 AND tenant_id = $2`, [lateCancel.id, tenantId]);
    // Tomorrow 9am may be outside the window at this hour: record the fee the
    // cancel itself would have recorded inside it (same service call) -
    // never with the fee off ($0 = no fee record, section 92).
    const feeToRecord = practiceLateFeeToRecord(s.cancelFee, flagged.rows.length > 0);
    if (feeToRecord !== null) {
      await feeFlagService.createFeeFlag(tenantId, daniel, lateCancel.enrollmentId, lateCancel.id, feeToRecord, 'Late cancellation');
    }
  }
  const feeNote = practiceFeeNote(s.cancelFee);
  if (feeNote) notes.push(feeNote);
  await book(daniel, 4, 11, james);

  // Emma: paid for two; staff asked for a $50 refund -> PENDING APPROVAL.
  const emma = await adult('Emma', 'Wilson', 31);
  await book(emma, 1, 13, priya);
  await book(emma, 4, 13, priya);
  const emmaPay = await pay(emma, cost * 2, 'credit');
  await approvalService.createRequest(tenantId, staff, {
    requestType: 'payment_refund',
    subjectId: emmaPay.id,
    amount: 50,
    reasonCode: 'lesson_cancelled',
    note: 'Student cancelled a lesson in advance and asked for the money back (practice data)',
    details: { refundMethod: 'credit' },
  });

  // Felix (17, guardian): three lessons done = hours complete, training
  // marked complete -> READY FOR A BEHIND-THE-WHEEL CERTIFICATE; his worksheet
  // (Maria holds his DL 400D) is waiting to be recorded.
  const felix = await minor('Felix', 'Nguyen', 17, {
    learnerPermitNumber: 'TESTP0001',
    learnerPermitIssueDate: asDate(day(-200)),
    learnerPermitExpiration: asDate(day(165)),
  });
  for (const off of [-21, -14, -7]) await complete(await book(felix, off, 15, maria));
  await pay(felix, cost * 3, 'check');
  await enrollmentService.markEnrollmentCompleted(await btwEnrollment(felix), tenantId, {}, ownerId);

  // Grace: completed and certificate already ISSUED from Maria's worksheet.
  const grace = await adult('Grace', 'Kim', 18, {
    learnerPermitNumber: 'TESTP0002',
    learnerPermitIssueDate: asDate(day(-250)),
    learnerPermitExpiration: asDate(day(115)),
  });
  for (const off of [-28, -21, -14]) await complete(await book(grace, off, 11, maria));
  await pay(grace, cost * 3, 'cash');
  await enrollmentService.markEnrollmentCompleted(await btwEnrollment(grace), tenantId, {}, ownerId);

  // Henry: one lesson, then WITHDRAWN.
  const henry = await adult('Henry', 'Adams', 27);
  await complete(await book(henry, -10, 14, james));
  await pay(henry, cost, 'cash');
  await enrollmentService.withdrawEnrollment(await btwEnrollment(henry), tenantId, { reason: 'Moved out of the area (practice data)' }, ownerId);

  // Isla (16, guardian): later today / tomorrow / this week.
  const isla = await minor('Isla', 'Brown', 16);
  if (nowHour + 2 + hours <= 20) await book(isla, 0, nowHour + 2, maria);
  await book(isla, 1, 10, maria);
  await book(isla, 5, 15, maria);
  await pay(isla, cost * 2, 'venmo');

  // Jack: a payment typed as $10 short, then CORRECTED by the admin.
  const jack = await adult('Jack', 'Miller', 45);
  await book(jack, 3, 9, james);
  const jackPay = await pay(jack, cost - 10, 'cash');
  await approvalService.actDirectly(tenantId, admin, {
    requestType: 'payment_correction',
    subjectId: jackPay.id,
    note: `Typed $${cost - 10} instead of $${cost} (practice data)`,
    details: { amount: cost, date: today, paymentMethod: 'cash', referenceNumber: null },
  });

  // An instructor's Past students (docs/ARCHITECTURE.md section 28), by the
  // lessons they taught. Lena: finished lately, so Maria still has her phone
  // number; James taught her once too. Milo: Maria's last lesson is more than
  // 90 days ago, so no contact, though his program is still active. Nina: more
  // than 12 months ago, on no instructor's list any more.
  const lena = await minor('Lena', 'Ortega', 17);
  await complete(await book(lena, -70, 9, maria));
  await completeWithNote(await book(lena, -55, 9, maria), maria, 'Calm in traffic. Practise parallel parking.');
  await completeWithNote(await book(lena, -48, 9, james), james, 'Ready for the test.');
  await pay(lena, cost * 3, 'cash');
  await enrollmentService.markEnrollmentCompleted(await btwEnrollment(lena), tenantId, {}, ownerId);
  const milo = await minor('Milo', 'Hart', 16);
  await complete(await book(milo, -130, 9, maria));
  await completeWithNote(await book(milo, -120, 9, maria), maria, 'Good freeway merge.');
  await pay(milo, cost * 2, 'cash');
  const nina = await adult('Nina', 'Flores', 22);
  await complete(await book(nina, -400, 9, maria));
  await pay(nina, cost, 'cash');

  // Kai: brand new, nothing booked - practise a first booking and payment.
  await adult('Kai', 'Patel', 18);
  say('Students: lessons earlier/later today, tomorrow, this week, past weeks; balance owed, credit, late cancel, pending refund, certificate-ready, withdrawn, refund, correction; past students of Maria with and without contact');

  // ---- Certificate forms (DL 400D with instructors, DL 400B batch) --------
  const versions = async (serials: string[]) =>
    (
      await query(`SELECT serial_number, version FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = ANY($2::text[])`, [
        tenantId,
        serials,
      ])
    ).rows.map((r: { serial_number: string; version: number }) => ({ serialNumber: r.serial_number, expectedVersion: r.version }));
  const range = (prefix: string, from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(6, '0')}`);

  await stock.receiveBatch(tenantId, owner, { formType: 'DL_400D', firstSerial: 'TD000101', lastSerial: 'TD000150', receivedOn: day(-30) });
  await stock.receiveBatch(tenantId, owner, { formType: 'DL_400B', firstSerial: 'TB000201', lastSerial: 'TB000225', receivedOn: day(-30) });
  await stock.handOut(tenantId, admin, { instructorId: maria, serials: await versions(range('TD', 101, 110)) });
  await stock.handOut(tenantId, admin, { instructorId: james, serials: await versions(range('TD', 111, 115)) });
  const [f101, f102] = await versions(['TD000101', 'TD000102']);
  await stock.recordWorksheet(tenantId, admin, {
    instructorId: maria,
    entries: [
      { ...f101, outcome: 'issued', studentId: grace, recordMatchesWorksheet: true, issueDate: day(-12) },
      { ...f102, outcome: 'voided', voidReason: 'Spoiled - wrong date written (practice data)', spoiledReturned: true },
    ],
  });
  say('Forms: DL 400D TD000101-150 (Maria holds 103-110, James 111-115, 101 issued, 102 voided), DL 400B TB000201-225 in the office');

  // ---- Counts and the dates generated -------------------------------------
  const counts: Record<string, number> = {};
  for (const [label, sql] of [
    ['schools', 'SELECT count(*)::int AS n FROM tenants'],
    ['logins', 'SELECT count(*)::int AS n FROM user_tenant_memberships WHERE tenant_id = $1'],
    ['instructors', 'SELECT count(*)::int AS n FROM instructors WHERE tenant_id = $1'],
    ['students', 'SELECT count(*)::int AS n FROM students WHERE tenant_id = $1'],
    ['lessons', 'SELECT count(*)::int AS n FROM lessons WHERE tenant_id = $1'],
    ['payments', 'SELECT count(*)::int AS n FROM payments WHERE tenant_id = $1'],
    ['payment adjustments (refunds)', 'SELECT count(*)::int AS n FROM payment_adjustments WHERE tenant_id = $1'],
    ['approval requests waiting', `SELECT count(*)::int AS n FROM approval_requests WHERE tenant_id = $1 AND status = 'pending'`],
    ['late-cancel fees owed to instructor', `SELECT count(*)::int AS n FROM fee_flags WHERE tenant_id = $1 AND status = 'outstanding' AND payee = 'instructor'`],
    ['certificate forms', 'SELECT count(*)::int AS n FROM certificate_stock_serials WHERE tenant_id = $1'],
    ['certificates issued', `SELECT count(*)::int AS n FROM certificates WHERE tenant_id = $1 AND status = 'issued'`],
  ] as const) {
    counts[label] = Number((await query(sql, sql.includes('$1') ? [tenantId] : [])).rows[0].n);
  }
  const byDay = (
    await query(
      `SELECT date::text AS date, count(*)::int AS n FROM lessons WHERE tenant_id = $1 GROUP BY date ORDER BY date`,
      [tenantId]
    )
  ).rows as Array<{ date: string; n: number }>;
  const label = (d: string) => {
    const diff = tenantTime.daysBetweenTenantDates(today, d);
    return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff < 0 ? `${-diff} days ago` : `in ${diff} days`;
  };

  return {
    logins,
    counts,
    today,
    now: tenantService.getTenantNow(tz).currentTime,
    lessonsByDay: byDay.map((r) => ({ date: r.date, label: label(r.date), count: r.n })),
    notes,
  };
}

function printSummary(summary: SeedSummary, s: PracticeSettings): void {
  const line = '='.repeat(68);
  console.log(`\n${line}\n PRACTICE DATA LOADED - "${s.schoolName}"\n${line}`);
  console.log(` School "now": ${summary.today} ${summary.now} (${s.timezone})`);
  console.log('\n Counts:');
  for (const [k, v] of Object.entries(summary.counts)) console.log(`   ${String(v).padStart(4)}  ${k}`);
  console.log('\n Lessons by day:');
  for (const d of summary.lessonsByDay) console.log(`   ${d.date}  ${d.label.padEnd(12)} ${d.count}`);
  console.log('\n Test logins (password: the STAGING_SEED_PASSWORD variable):');
  for (const l of summary.logins) console.log(`   ${l.role.padEnd(11)} ${l.email}`);
  for (const n of summary.notes) console.log(` Note: ${n}`);
  console.log(`${line}\n`);
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`\nstaging:seed failed: ${err?.message ?? err}`);
      process.exit(1);
    });
}
