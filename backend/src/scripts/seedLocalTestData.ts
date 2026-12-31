/**
 * Full fake test data for a LOCAL database (chore/local-test-env,
 * docs/TESTING.md section 2.94 "Local test environment").
 *
 * Runs AFTER the standard seed (npm run seed: database/seeds/*.sql) and adds
 * everything that seed leaves out, so every feature can be tried by hand:
 * owner/staff/viewer logins, a second school and a person in both, a pending
 * team invite, a signup code, driver-education classroom cohorts and online
 * students, dual-program students, archived/held students, dropped
 * students (one holding credit to refund, one still owing), payment
 * adjustments and arrangements, cancelled lessons and lessons today, time
 * off, instructor licenses expiring/expired, permits expiring, a student
 * turning 18, voided certificates.
 *
 * Everything goes through the real service functions (never raw INSERTs),
 * so every row is something the app itself could have produced. All names,
 * emails (@example.com) and phones (555-01xx) are fake. Dates are relative to
 * the school's own "today" (its timezone), so the data never goes stale.
 *
 * Refuses to run against anything but a local, non-production database
 * (database/seedGuard.js) - checked before any database module is loaded.
 *
 * Usage (normally via `npm run local-env`):
 *   npm run build && node dist/scripts/seedLocalTestData.js
 * Prints a human summary, and one machine-readable line starting with
 * LOCAL_ENV_SUMMARY: for the launcher.
 */

// eslint-disable-next-line @typescript-eslint/no-var-requires
const seedGuard = require('../../database/seedGuard') as {
  assertLocalSeedTarget: (env: NodeJS.ProcessEnv, options?: { requireLocalPrefix?: boolean }, scriptName?: string) => void;
};

/** The standard seed's school (database/seeds/001_budget_driving_school.sql). */
const SCHOOL_A_ID = '55654b9d-6d7f-46e0-ade2-be606abfe00a';
const INSTRUCTOR_A = '10000000-0000-0000-0000-00000000000a';
const INSTRUCTOR_B = '10000000-0000-0000-0000-00000000000b';
const INSTRUCTOR_C = '10000000-0000-0000-0000-00000000000c';

/** Password for every login this script creates (the standard seed keeps its own). */
export const LOCAL_TEST_PASSWORD = 'LocalTest123!';
const MARKER_EMAIL = 'owner@example.com';

export interface LocalEnvLogin {
  role: string;
  email: string;
  password: string;
  school: string;
  note?: string;
}

export interface LocalEnvSummary {
  schools: Array<{ id: string; name: string }>;
  logins: LocalEnvLogin[];
  /** Path + query, to append to the frontend's base URL. */
  inviteLinkPath: string;
  /** Path + fragment (the signup page reads the code from the #fragment). */
  signupLinkPath: string;
  studentsCreated: number;
}

const log = (msg: string) => console.log(`[local-data] ${msg}`);

async function main(): Promise<void> {
  // 1. Refuse non-local / production targets BEFORE loading any module that
  //    opens a database pool.
  seedGuard.assertLocalSeedTarget(process.env, {}, 'seedLocalTestData');

  const { query, getClient } = await import('../config/database');
  const tenantTime = await import('../utils/tenantTime');
  const studentService = await import('../services/studentService');
  const enrollmentService = await import('../services/enrollmentService');
  const classroomService = await import('../services/classroomService');
  const attendanceService = await import('../services/classroomAttendanceService');
  const certificateService = await import('../services/certificateService');
  const paymentService = await import('../services/paymentService');
  const adjustmentService = await import('../services/adjustmentService');
  const closeOutService = await import('../services/closeOutService');
  const instructorService = await import('../services/instructorService');
  const lessonService = await import('../services/lessonService');
  const availabilityService = await import('../services/availabilityService');
  const userService = await import('../services/userService');
  const authService = await import('../services/authService');
  const tenantSignupService = await import('../services/tenantSignupService');
  const { generateCode } = await import('./signupInviteCli');

  // 2. The standard seed must already be loaded; this script must not run twice.
  const schoolA = await query(`SELECT id, name FROM tenants WHERE id = $1`, [SCHOOL_A_ID]);
  if (schoolA.rows.length === 0) {
    throw new Error('The standard seed is not loaded (no "Budget Driving School"). Run `npm run seed` first.');
  }
  const already = await query(`SELECT 1 FROM users WHERE email = $1`, [MARKER_EMAIL]);
  if (already.rows.length > 0) {
    throw new Error(`Full test data is already loaded in this database (${MARKER_EMAIL} exists). Use a fresh database.`);
  }
  const schoolAName: string = schoolA.rows[0].name;
  const admin = await query(`SELECT id FROM users WHERE email = 'admin@example.com'`);
  if (admin.rows.length === 0) throw new Error('Seed admin admin@example.com not found. Run `npm run seed` first.');
  const adminId: string = admin.rows[0].id;

  const settings = await query(`SELECT timezone FROM tenant_settings WHERE tenant_id = $1`, [SCHOOL_A_ID]);
  const tz = tenantTime.resolveTenantTimezone(settings.rows[0]?.timezone);
  const today = tenantTime.tenantToday(tz);
  const day = (offset: number) => tenantTime.addTenantDays(today, offset, tz);
  // DATE values are passed as plain 'YYYY-MM-DD' strings: pg sends them
  // untouched, so no machine-timezone shift can move a birthday or a permit.
  const asDate = (dateStr: string) => dateStr as unknown as Date;
  const yearsAgo = (years: number, extraDays = 0) => {
    const [y, m, d] = day(extraDays).split('-').map(Number);
    return `${y - years}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  log(`School "${schoolAName}", timezone ${tz}, today ${today}`);

  let students = 0;
  let phoneSeq = 200;
  const phone = () => `(213) 555-0${phoneSeq++}`;
  const enrollmentOf = async (studentId: string, programType: 'driver_training' | 'driver_education') =>
    (await query(
      `SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = $3 ORDER BY created_at DESC LIMIT 1`,
      [studentId, SCHOOL_A_ID, programType]
    )).rows[0].id as string;

  // Books a 1-hour lesson on the first free weekday slot from `dayOffset`
  // (instructor availability is Mon-Fri 9-5), trying each instructor. A
  // conflict (409) just moves on to the next slot.
  const book = async (
    studentId: string,
    dayOffset: number,
    opts: { instructors?: string[]; cost?: number; exactDay?: boolean } = {}
  ) => {
    const instructors = opts.instructors ?? [INSTRUCTOR_A, INSTRUCTOR_B, INSTRUCTOR_C];
    for (let d = dayOffset; d < dayOffset + (opts.exactDay ? 1 : 21); d++) {
      const date = day(d);
      const weekday = tenantTime.tenantDayOfWeek(date, tz);
      if (weekday === 0 || weekday === 6) continue;
      for (let hour = 9; hour <= 15; hour++) {
        for (const instructorId of instructors) {
          try {
            return await lessonService.createLesson(SCHOOL_A_ID, {
              studentId,
              instructorId,
              date,
              startTime: `${String(hour).padStart(2, '0')}:00`,
              endTime: `${String(hour + 1).padStart(2, '0')}:00`,
              duration: 60,
              cost: opts.cost ?? 75,
            }, adminId);
          } catch (err) {
            if ((err as { statusCode?: number }).statusCode !== 409) throw err;
          }
        }
      }
    }
    return null;
  };

  const adultStudent = async (first: string, last: string, age: number, extra: Record<string, unknown> = {},
    initial: Parameters<typeof studentService.createStudent>[3] = { programType: 'driver_training' }) => {
    const s = await studentService.createStudent(SCHOOL_A_ID, {
      fullName: `${first} ${last}`,
      firstName: first,
      lastName: last,
      email: `${first}.${last}@example.com`.toLowerCase(),
      phone: phone(),
      dateOfBirth: asDate(yearsAgo(age, -40)),
      addressLine1: `${100 + phoneSeq} Test Ave`,
      city: 'Los Angeles',
      state: 'CA',
      zipCode: '90001',
      ...extra,
    }, adminId, initial);
    students++;
    return s;
  };

  const minorStudent = async (first: string, last: string, dob: string,
    initial: { programType: 'driver_training' } | { programType: 'driver_education'; deDeliveryMode: 'classroom' | 'online' } = { programType: 'driver_training' },
    extra: Record<string, unknown> = {}, guardian?: { existingId?: string; first?: string }) => {
    const s = await studentService.createStudentWithGuardian(SCHOOL_A_ID, {
      student: {
        fullName: `${first} ${last}`,
        firstName: first,
        lastName: last,
        phone: phone(),
        dateOfBirth: asDate(dob),
        addressLine1: `${100 + phoneSeq} Test Ave`,
        city: 'Los Angeles',
        state: 'CA',
        zipCode: '90002',
        initialEnrollment: initial,
        ...extra,
      },
      guardians: guardian?.existingId
        ? [{ mode: 'existing', guardianId: guardian.existingId, relationship: 'father', isPrimary: true }]
        : [{ mode: 'new', firstName: guardian?.first ?? 'Pat', lastName: last, phone: phone(), email: `${(guardian?.first ?? 'pat').toLowerCase()}.${last.toLowerCase()}@example.com`, relationship: 'mother', isPrimary: true }],
    } as Parameters<typeof studentService.createStudentWithGuardian>[1], adminId);
    students++;
    return s;
  };

  // ============ LOGINS: every role in school A ============
  const logins: LocalEnvLogin[] = [
    { role: 'admin', email: 'admin@example.com', password: 'AdminPassword123!', school: schoolAName, note: 'standard seed' },
    { role: 'instructor', email: 'marcus.webb@example.com', password: 'InstructorPass123!', school: schoolAName, note: 'standard seed; license expiring soon' },
    { role: 'instructor', email: 'renee.okafor@example.com', password: 'InstructorPass123!', school: schoolAName, note: 'standard seed; license expired; vacation in 2 weeks' },
    { role: 'instructor', email: 'devon.ashby@example.com', password: 'InstructorPass123!', school: schoolAName, note: 'standard seed; classroom (DE) teacher' },
  ];
  for (const [role, email, name] of [
    ['owner', 'owner@example.com', 'Sam Owner'],
    ['staff', 'staff@example.com', 'Riley Staff'],
    ['viewer', 'viewer@example.com', 'Casey Viewer'],
  ] as const) {
    await userService.createUserAndAddToTenant(SCHOOL_A_ID, { email, fullName: name, password: LOCAL_TEST_PASSWORD }, role, adminId, 'owner');
    logins.push({ role, email, password: LOCAL_TEST_PASSWORD, school: schoolAName });
  }
  log('Logins: owner, staff, viewer added');

  // ============ INSTRUCTORS: licenses, DE teacher, time off ============
  await instructorService.updateInstructor(INSTRUCTOR_A, SCHOOL_A_ID, { instructorLicenseExpiration: asDate(day(20)) }, adminId);
  await instructorService.updateInstructor(INSTRUCTOR_B, SCHOOL_A_ID, { instructorLicenseExpiration: asDate(day(-10)) }, adminId);
  await instructorService.updateInstructor(INSTRUCTOR_C, SCHOOL_A_ID, { instructorLicenseExpiration: asDate(day(400)), isDeTeacher: true }, adminId);
  await availabilityService.createTimeOff(SCHOOL_A_ID, INSTRUCTOR_B, {
    startDate: asDate(day(14)), endDate: asDate(day(16)), reason: 'vacation', notes: 'Family trip (fake)',
  });
  await availabilityService.createTimeOff(SCHOOL_A_ID, INSTRUCTOR_C, {
    startDate: asDate(day(-1)), endDate: asDate(day(-1)), reason: 'sick',
  });
  log('Instructors: license expiring (A) / expired (B) / DE teacher (C); time off for B and C');

  // ============ BEHIND-THE-WHEEL ============
  const ava = await adultStudent('Ava', 'Mitchell', 20);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: ava.id, amount: 150, paymentMethod: 'credit', paymentType: 'lesson_payment' }, adminId);
  await book(ava.id, 0, { exactDay: true }); // today, if a weekday
  await book(ava.id, 3);

  const marcus = await adultStudent('Marcus', 'Lee', 22);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: marcus.id, amount: 100, paymentMethod: 'cash', paymentType: 'lesson_payment' }, adminId);
  await book(marcus.id, 0, { exactDay: true, instructors: [INSTRUCTOR_C] }); // a second lesson today

  // Minor with no guardian linked (created through the plain path).
  await studentService.createStudent(SCHOOL_A_ID, {
    fullName: 'Chloe Ramirez', firstName: 'Chloe', lastName: 'Ramirez', phone: phone(),
    dateOfBirth: asDate(yearsAgo(16)), addressLine1: '77 Palm St', city: 'Los Angeles', state: 'CA', zipCode: '90003',
    emergencyContactFirstName: 'Diane', emergencyContactLastName: 'Ramirez', emergencyContactPhone: phone(),
  }, adminId, { programType: 'driver_training' });
  students++;

  const diego = await adultStudent('Diego', 'Fuentes', 19);
  const missed = await book(diego.id, -9);
  if (missed) await lessonService.noShowLesson(missed.id, SCHOOL_A_ID, adminId);

  const nora = await adultStudent('Nora', 'Quinn', 21);
  const cancelled = await book(nora.id, 5);
  if (cancelled) await lessonService.cancelLesson(cancelled.id, SCHOOL_A_ID, adminId);
  const done1 = await book(nora.id, -14);
  if (done1) await lessonService.completeLesson(done1.id, SCHOOL_A_ID, adminId);
  const done2 = await book(nora.id, -7);
  if (done2) await lessonService.completeLesson(done2.id, SCHOOL_A_ID, adminId);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: nora.id, amount: 225, paymentMethod: 'zelle', paymentType: 'lesson_payment' }, adminId);

  const ethan = await minorStudent('Ethan', 'Brooks', yearsAgo(17));
  const ethanBtw = await enrollmentOf(ethan.student.id, 'driver_training');
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: ethan.student.id, amount: 400, paymentMethod: 'zelle', paymentType: 'lesson_payment' }, adminId);
  await enrollmentService.markEnrollmentCompleted(ethanBtw, SCHOOL_A_ID, {}, adminId);
  await certificateService.recordCertificate(ethanBtw, SCHOOL_A_ID, { serialNumber: 'LT-BTW-0001', issueDate: day(-5) }, adminId);

  const julian = await adultStudent('Julian', 'Ortiz', 24);
  await enrollmentService.withdrawEnrollment(await enrollmentOf(julian.id, 'driver_training'), SCHOOL_A_ID, { reason: 'Moved out of state' }, adminId);

  await adultStudent('Priya', 'Shah', 18, {
    learnerPermitNumber: 'LT-PMT-0001', learnerPermitIssueDate: asDate(day(-340)), learnerPermitExpiration: asDate(day(20)),
  });
  // Turns 18 in 10 days: a minor today, with a guardian.
  await minorStudent('Theo', 'Grant', yearsAgo(18, 10));
  log('Behind-the-wheel students: lessons today, ready to book, no guardian, no-show fee, cancelled + completed lessons, certificate, withdrawn, permit expiring, turning 18');

  // ============ AN INSTRUCTOR'S PAST STUDENTS (docs/ARCHITECTURE.md §28) ============
  // By the lessons Marcus Webb (A) taught: lately and finished (with contact),
  // more than 90 days ago (no contact), more than 12 months ago (on no list).
  const marcusUser = (await query(`SELECT id FROM users WHERE email = 'marcus.webb@example.com'`)).rows[0].id as string;
  const taughtByA = async (studentId: string, offset: number, note: string) => {
    const l = await book(studentId, offset, { instructors: [INSTRUCTOR_A], cost: 0 });
    if (!l) return;
    await lessonService.completeLesson(l.id, SCHOOL_A_ID, adminId);
    await lessonService.writeInstructorNote(l.id, SCHOOL_A_ID, { userId: marcusUser, instructorId: INSTRUCTOR_A }, note);
  };
  const lena = await minorStudent('Lena', 'Ortega', yearsAgo(17));
  await taughtByA(lena.student.id, -60, 'Calm in traffic. Practise parallel parking.');
  await enrollmentService.markEnrollmentCompleted(await enrollmentOf(lena.student.id, 'driver_training'), SCHOOL_A_ID, {}, adminId);
  const milo = await minorStudent('Milo', 'Hart', yearsAgo(16));
  await taughtByA(milo.student.id, -130, 'Good freeway merge.');
  const nina = await adultStudent('Nina', 'Flores', 22);
  await taughtByA(nina.id, -400, 'More than a year ago.');
  log('Past students of Marcus Webb: Lena Ortega (with contact), Milo Hart (more than 90 days ago), Nina Flores (more than 12 months ago, on no list)');

  // ============ DROPPED STUDENTS (docs/ARCHITECTURE.md §67) ============
  // Dropped through the real drop (closeOutService), with the preview's own
  // figures as the expected values - exactly what the Drop dialog sends.
  const dropViaService = async (studentId: string) => {
    const preview = await closeOutService.getCloseOutPreview(SCHOOL_A_ID, studentId);
    await closeOutService.closeOutStudent(SCHOOL_A_ID, studentId, adminId, {
      reasonCode: 'moved_away',
      note: null,
      expectedOutstanding: preview.totalOwed,
      expectedCredit: preview.totalCredit,
      expectedFutureLessonIds: preview.futureLessons.map((l) => l.id),
      lateFeeLessonIds: [],
      notifyStudent: false,
    });
  };
  // Prepaid, then dropped before the first lesson: the drop cancels both
  // lessons, the unknown cost counts as $0, so all $200 is credit -> Credits
  // to refund, Balance box "You owe them $200.00 credit", Archive "waiting
  // on a refund".
  const paige = await adultStudent('Paige', 'Prepaid', 23);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: paige.id, amount: 120, paymentMethod: 'cash', paymentType: 'lesson_payment' }, adminId);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: paige.id, amount: 80, paymentMethod: 'zelle', paymentType: 'lesson_payment' }, adminId);
  await book(paige.id, 4);
  await book(paige.id, 8);
  await dropViaService(paige.id);
  // Two completed lessons, $50 paid, then dropped: still owes -> Who owes
  // you, Balance box "Owes you ..." with Write off, Archive "waiting on an
  // unpaid balance".
  const owen = await adultStudent('Owen', 'Owes', 26);
  for (const offset of [-12, -5]) {
    const l = await book(owen.id, offset);
    if (l) await lessonService.completeLesson(l.id, SCHOOL_A_ID, adminId);
  }
  await book(owen.id, 6);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: owen.id, amount: 50, paymentMethod: 'cash', paymentType: 'lesson_payment' }, adminId);
  await dropViaService(owen.id);
  log('Dropped students: Paige Prepaid ($200 credit to refund), Owen Owes (dropped, still owes)');

  // ============ DRIVER EDUCATION: CLASSROOM ============
  const cohortA = await classroomService.createCohort(SCHOOL_A_ID, {
    name: 'Weekday Cohort A', capacity: 20,
    sessions: [-20, -13, -6, 1].map((o, i) => ({ curriculumDay: (i + 1) as 1 | 2 | 3 | 4, sessionDate: day(o) })),
  }, adminId);
  const cohortC = await classroomService.createCohort(SCHOOL_A_ID, {
    name: "Devon's Cohort", teacherInstructorId: INSTRUCTOR_C, capacity: 15,
    sessions: [-15, -8, -1, 6].map((o, i) => ({ curriculumDay: (i + 1) as 1 | 2 | 3 | 4, sessionDate: day(o) })),
  }, adminId);
  const sessionsOf = async (cohortId: string) =>
    (await query(`SELECT id FROM de_cohort_sessions WHERE cohort_id = $1 ORDER BY curriculum_day`, [cohortId])).rows.map((r: { id: string }) => r.id);
  const sessionsA = await sessionsOf(cohortA.id);
  const sessionsC = await sessionsOf(cohortC.id);
  const classroom = { programType: 'driver_education', deDeliveryMode: 'classroom' } as const;
  const attend = async (enrollmentId: string, sessionIds: string[]) => {
    for (const id of sessionIds) await attendanceService.recordAttendance(id, SCHOOL_A_ID, { enrollmentId, present: true }, adminId);
  };

  await minorStudent('Lily', 'Nakamura', yearsAgo(15), classroom); // no cohort yet
  const noah = await minorStudent('Noah', 'Kim', yearsAgo(15), classroom);
  const noahDe = await enrollmentOf(noah.student.id, 'driver_education');
  await classroomService.joinCohort(cohortA.id, SCHOOL_A_ID, noahDe);
  await attend(noahDe, sessionsA.slice(0, 2));
  const emma = await minorStudent('Emma', 'Castillo', yearsAgo(16), classroom);
  const emmaDe = await enrollmentOf(emma.student.id, 'driver_education');
  await classroomService.joinCohort(cohortA.id, SCHOOL_A_ID, emmaDe);
  await attend(emmaDe, sessionsA);
  const isabella = await minorStudent('Isabella', 'Ruiz', yearsAgo(16), classroom);
  const isabellaDe = await enrollmentOf(isabella.student.id, 'driver_education');
  await classroomService.joinCohort(cohortA.id, SCHOOL_A_ID, isabellaDe);
  await attend(isabellaDe, sessionsA);
  await enrollmentService.markEnrollmentCompleted(isabellaDe, SCHOOL_A_ID, {}, adminId);
  await certificateService.recordCertificate(isabellaDe, SCHOOL_A_ID, { serialNumber: 'LT-DEB-0001', issueDate: day(-2) }, adminId);
  const mason = await minorStudent('Mason', 'Perry', yearsAgo(15), classroom);
  const masonDe = await enrollmentOf(mason.student.id, 'driver_education');
  await classroomService.joinCohort(cohortA.id, SCHOOL_A_ID, masonDe);
  await attend(masonDe, sessionsA.slice(0, 3)); // missed day 4 - needs a make-up
  const zoe = await minorStudent('Zoe', 'Anderson', yearsAgo(16), classroom);
  const zoeDe = await enrollmentOf(zoe.student.id, 'driver_education');
  await classroomService.joinCohort(cohortC.id, SCHOOL_A_ID, zoeDe);
  await attend(zoeDe, sessionsC.slice(0, 1));
  log('Classroom: 2 cohorts; unassigned, 2/4, 4/4 awaiting certificate, completed + certificate, missing day 4, in teacher cohort');

  // ============ DRIVER EDUCATION: ONLINE ============
  const online = { programType: 'driver_education', deDeliveryMode: 'online' } as const;
  const aiden = await adultStudent('Aiden', 'Foster', 19, {}, online);
  await enrollmentService.updateEnrollment(await enrollmentOf(aiden.id, 'driver_education'), SCHOOL_A_ID, { manualCompletedHours: 12 }, adminId);
  const grace = await adultStudent('Grace', 'Bennett', 20, {}, online);
  const graceDe = await enrollmentOf(grace.id, 'driver_education');
  await enrollmentService.updateEnrollment(graceDe, SCHOOL_A_ID, { manualCompletedHours: 30 }, adminId);
  await enrollmentService.markEnrollmentCompleted(graceDe, SCHOOL_A_ID, {}, adminId);
  const lucas = await adultStudent('Lucas', 'Ferreira', 23, {}, online);
  const lucasDe = await enrollmentOf(lucas.id, 'driver_education');
  await enrollmentService.updateEnrollment(lucasDe, SCHOOL_A_ID, { manualCompletedHours: 30 }, adminId);
  await enrollmentService.markEnrollmentCompleted(lucasDe, SCHOOL_A_ID, {}, adminId);
  await certificateService.recordCertificate(lucasDe, SCHOOL_A_ID, { serialNumber: 'LT-DEC-0001', issueDate: day(-10) }, adminId);
  log('Online DE: in progress (12h), completed awaiting certificate, completed + certificate');

  // ============ DUAL PROGRAM ============
  const olivia = await minorStudent('Olivia', 'Martin', yearsAgo(16), online);
  const oliviaDe = await enrollmentOf(olivia.student.id, 'driver_education');
  await enrollmentService.updateEnrollment(oliviaDe, SCHOOL_A_ID, { manualCompletedHours: 30 }, adminId);
  await enrollmentService.markEnrollmentCompleted(oliviaDe, SCHOOL_A_ID, {}, adminId);
  await enrollmentService.enrollInBtw(olivia.student.id, SCHOOL_A_ID, {}, adminId);
  await book(olivia.student.id, 8, { cost: 150 }); // internal DE -> discount applies

  const ben = await adultStudent('Benjamin', 'Hayes', 18);
  await enrollmentService.withdrawEnrollment(await enrollmentOf(ben.id, 'driver_training'), SCHOOL_A_ID, { reason: 'Replaced by external-DE enrollment (test data)' }, adminId);
  await enrollmentService.enrollInBtw(ben.id, SCHOOL_A_ID, {
    externalDeCompleted: { date: asDate(day(-90)), provider: 'Sunrise Driving Academy (fake)' },
  }, adminId);
  await book(ben.id, 9, { cost: 150 }); // external DE -> no discount

  const charlotte = await minorStudent('Charlotte', 'Reed', yearsAgo(17), online);
  const charlotteDe = await enrollmentOf(charlotte.student.id, 'driver_education');
  await enrollmentService.updateEnrollment(charlotteDe, SCHOOL_A_ID, { manualCompletedHours: 30 }, adminId);
  await enrollmentService.markEnrollmentCompleted(charlotteDe, SCHOOL_A_ID, {}, adminId);
  const { enrollment: charlotteBtw } = await enrollmentService.enrollInBtw(charlotte.student.id, SCHOOL_A_ID, {}, adminId);
  await enrollmentService.markEnrollmentCompleted(charlotteBtw.id, SCHOOL_A_ID, {}, adminId);
  await certificateService.recordCertificate(charlotteDe, SCHOOL_A_ID, { serialNumber: 'LT-DEC-0002', issueDate: day(-40) }, adminId);
  await certificateService.recordCertificate(charlotteBtw.id, SCHOOL_A_ID, { serialNumber: 'LT-BTW-0002', issueDate: day(-3) }, adminId);

  const henry = await adultStudent('Henry', 'Coleman', 18);
  await enrollmentService.createEnrollment(henry.id, SCHOOL_A_ID, { programType: 'driver_education', deDeliveryMode: 'online', manualCompletedHours: 8 }, adminId);
  log('Dual program: DE internal + BTW discount, external DE (no discount), both completed, BTW + DE in progress');

  // ============ ARCHIVE ============
  // Archiving needs the money settled (docs/ARCHITECTURE.md §67): nothing
  // owed, no credit held, and a known cost. So each archived student first
  // pays exactly what the shared balance says they owe.
  const payWhatIsOwed = async (studentId: string) => {
    const owed = (await studentService.getStudentById(studentId, SCHOOL_A_ID))?.balance?.owed ?? 0;
    if (owed > 0) {
      await paymentService.createPayment(SCHOOL_A_ID, { studentId, amount: owed, paymentMethod: 'cash', paymentType: 'lesson_payment' }, adminId);
    }
  };
  const ella = await minorStudent('Ella', 'Wallace', yearsAgo(17), { programType: 'driver_training' }, {
    learnerPermitNumber: 'LT-PMT-0002', learnerPermitIssueDate: asDate(day(-400)), learnerPermitExpiration: asDate(day(-10)),
  });
  const ellaLesson = await book(ella.student.id, -30);
  if (ellaLesson) await lessonService.completeLesson(ellaLesson.id, SCHOOL_A_ID, adminId);
  await enrollmentService.markEnrollmentCompleted(await enrollmentOf(ella.student.id, 'driver_training'), SCHOOL_A_ID, {}, adminId);
  await payWhatIsOwed(ella.student.id);
  await studentService.archiveStudent(ella.student.id, SCHOOL_A_ID, adminId);

  const jack = await minorStudent('Jack', 'Sullivan', yearsAgo(16), online);
  const jackDe = await enrollmentOf(jack.student.id, 'driver_education');
  await enrollmentService.updateEnrollment(jackDe, SCHOOL_A_ID, { manualCompletedHours: 30 }, adminId);
  await enrollmentService.markEnrollmentCompleted(jackDe, SCHOOL_A_ID, {}, adminId);
  // The "completed last calendar year" archive rule needs a completion date in
  // a past year; markEnrollmentCompleted always stamps now, so this one field
  // is backdated directly (same as the original manual roster script).
  await query(`UPDATE enrollments SET completed_at = (date_trunc('year', NOW()) - interval '6 months') WHERE id = $1 AND tenant_id = $2`, [jackDe, SCHOOL_A_ID]);
  await payWhatIsOwed(jack.student.id);
  await studentService.archiveStudent(jack.student.id, SCHOOL_A_ID, adminId);

  const amelia = await minorStudent('Amelia', 'Price', yearsAgo(17), { programType: 'driver_training' }, {
    learnerPermitNumber: 'LT-PMT-0003', learnerPermitIssueDate: asDate(day(-400)), learnerPermitExpiration: asDate(day(-5)),
  });
  await enrollmentService.markEnrollmentCompleted(await enrollmentOf(amelia.student.id, 'driver_training'), SCHOOL_A_ID, {}, adminId);
  await studentService.holdStudentFromArchive(amelia.student.id, SCHOOL_A_ID, adminId, 'Family asked for more time (test data)');
  log('Archive: archived (permit expired), archived (DE last year), held');

  // ============ PAYMENTS ============
  const sam = await adultStudent('Samuel', 'Ward', 19); // unpaid, on an arrangement
  await adjustmentService.setPaymentArrangement(SCHOOL_A_ID, await enrollmentOf(sam.id, 'driver_training'), adminId, 'Pays $50 every other Friday (test data)');
  const victoria = await minorStudent('Victoria', 'Simmons', yearsAgo(16), { programType: 'driver_training' }, {}, { first: 'Gary' });
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: victoria.student.id, amount: 150, paymentMethod: 'check', paymentType: 'lesson_payment' }, adminId);
  // A sibling sharing Victoria's guardian.
  await minorStudent('Penelope', 'Simmons', yearsAgo(15), { programType: 'driver_training' }, {}, { existingId: victoria.guardians[0].guardian.id });
  const ryan = await adultStudent('Ryan', 'Fisher', 27);
  const ryanPay = await paymentService.createPayment(SCHOOL_A_ID, { studentId: ryan.id, amount: 300, paymentMethod: 'debit', paymentType: 'lesson_payment' }, adminId);
  await adjustmentService.createAdjustment(SCHOOL_A_ID, ryanPay.id, adminId, { adjustmentType: 'refund', amount: 50, reasonCode: 'entered_in_error', note: 'Overcharged by $50 (test data)', refundMethod: 'zelle' });
  const layla = await adultStudent('Layla', 'Cook', 20);
  const laylaDup = await paymentService.createPayment(SCHOOL_A_ID, { studentId: layla.id, amount: 75, paymentMethod: 'venmo', paymentType: 'lesson_payment' }, adminId);
  await paymentService.createPayment(SCHOOL_A_ID, { studentId: layla.id, amount: 75, paymentMethod: 'venmo', paymentType: 'lesson_payment' }, adminId);
  await adjustmentService.createAdjustment(SCHOOL_A_ID, laylaDup.id, adminId, { adjustmentType: 'void', reasonCode: 'duplicate_payment', note: 'Entered twice (test data)' });
  await certificateService.recordVoid(SCHOOL_A_ID, { serialNumber: 'LT-VOID-0001', voidReason: 'Spoiled - printer jam (test data)', issueDate: day(-1) }, adminId);
  log('Payments: arrangement, partial, sibling sharing a guardian, refund, voided duplicate; one voided certificate');

  // ============ TEAM: pending invite, a person in two schools ============
  const invite = await userService.inviteUserToTenant('new.hire@example.com', SCHOOL_A_ID, 'staff', adminId, undefined, 'admin');

  const passwordHash = await authService.hashPassword(LOCAL_TEST_PASSWORD);
  const client = await getClient();
  let schoolB: { tenantId: string; userId: string };
  let signupCode: string;
  try {
    await client.query('BEGIN');
    schoolB = await tenantSignupService.createTenantWithOwner({
      tenantName: 'Coastline Driving Academy',
      tenantSlugBase: 'coastline-driving-academy',
      tenantEmail: 'office@coastline.example.com',
      tenantPhone: '(310) 555-0100',
      city: 'Santa Monica',
      state: 'CA',
      ownerEmail: 'coastline.owner@example.com',
      ownerFullName: 'Jordan Coast',
      ownerPasswordHash: passwordHash,
      planTier: 'basic',
    }, client);
    signupCode = (await generateCode(client, { label: 'Local test signup', days: 14 })).rawCode;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await studentService.createStudent(schoolB.tenantId, {
    fullName: 'Coastline Student', firstName: 'Coastline', lastName: 'Student', email: 'coastline.student@example.com',
    phone: phone(), dateOfBirth: asDate(yearsAgo(25)), addressLine1: '1 Ocean Ave', city: 'Santa Monica', state: 'CA', zipCode: '90401',
  }, schoolB.userId, { programType: 'driver_training' });

  // In both schools: staff at A (signs in there by default - oldest
  // membership), and joins B through the real invite + accept flow.
  await userService.createUserAndAddToTenant(SCHOOL_A_ID, { email: 'two.schools@example.com', fullName: 'Alex Twoschools', password: LOCAL_TEST_PASSWORD }, 'staff', adminId, 'owner');
  // (createUserAndAddToTenant's returned `id` is the membership row's - look the user up.)
  const bothUserId: string = (await query(`SELECT id FROM users WHERE email = 'two.schools@example.com'`)).rows[0].id;
  const bothInvite = await userService.inviteUserToTenant('two.schools@example.com', schoolB.tenantId, 'staff', schoolB.userId, undefined, 'owner');
  await userService.acceptInvite(bothInvite.inviteToken, undefined, undefined, bothUserId);

  logins.push(
    { role: 'staff (2 schools)', email: 'two.schools@example.com', password: LOCAL_TEST_PASSWORD, school: `${schoolAName} + Coastline Driving Academy`, note: 'signs in to Budget Driving School' },
    { role: 'owner', email: 'coastline.owner@example.com', password: LOCAL_TEST_PASSWORD, school: 'Coastline Driving Academy', note: 'second school; starts in the onboarding wizard' },
  );
  log('Team: pending invite (new.hire@example.com), second school "Coastline Driving Academy", a person in both, a signup code');

  const summary: LocalEnvSummary = {
    schools: [{ id: SCHOOL_A_ID, name: schoolAName }, { id: schoolB.tenantId, name: 'Coastline Driving Academy' }],
    logins,
    inviteLinkPath: `/accept-invite?token=${invite.inviteToken}`,
    signupLinkPath: `/signup#code=${signupCode}`,
    studentsCreated: students + 1,
  };

  console.log(`\nFull test data loaded: ${summary.studentsCreated} more students, ${logins.length} logins, 2 schools.`);
  console.log(`LOCAL_ENV_SUMMARY:${JSON.stringify(summary)}`);
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`\n❌ Loading the full test data failed: ${err?.message ?? err}`);
      process.exit(1);
    });
}
