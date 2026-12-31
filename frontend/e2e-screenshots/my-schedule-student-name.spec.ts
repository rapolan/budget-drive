import { test, expect } from '@playwright/test';

const API = process.env.E2E_API_URL || 'http://localhost:4100/api/v1';

/**
 * Screenshots the fix for "Unknown Student" on the instructor's My
 * Schedule page (/my/today): the roster-based student lookup
 * (studentsApi.getByInstructor, filtered to that instructor's ACTIVE
 * driver_training enrollments) missed any lesson whose student wasn't on
 * the instructor's own roster - a covering instructor, a reassigned
 * student, or a lesson simply booked with a different instructor than
 * the one the student's enrollment currently names.
 *
 * Fix: the lesson list endpoints now join `students` server-side and
 * return `studentName` on every lesson row; the frontend prefers that
 * over the roster lookup.
 *
 * Reproduces the bug live: creates a fresh throwaway instructor ("Roster
 * Instructor") and a fresh student whose enrollment is assigned to that
 * roster instructor, then books a lesson for that student with a
 * DIFFERENT instructor (an existing one, invited fresh so this test never
 * needs or guesses that instructor's real password) - a covering-
 * instructor scenario, exactly the case the roster-based lookup used to
 * miss. Logs in as the covering instructor and confirms the real name
 * appears on /my/today, not "Unknown Student".
 *
 * Not part of the general suite. Requires both dev servers already
 * running (backend :4100, frontend :5273 - see docs/TESTING.md §2.94). Uses
 * direct API calls (not the shared admin.json storageState the other
 * screenshot specs use) since it needs to log in as a different role
 * (instructor) partway through - same technique as
 * a staff-session swap, and the same
 * invite+accept API sequence invite-flow-end-to-end.spec.ts uses.
 */

const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'AdminPassword123!';
const COVERING_INSTRUCTOR_EMAIL = `covering-instructor-${Date.now()}@example.com`;
const COVERING_INSTRUCTOR_PASSWORD = 'CoveringInstructor123!';

test('Today shows the real student name for a lesson outside the instructor\'s roster (covering/reassigned)', async ({ page, request }) => {
  const adminLoginRes = await request.post(API + '/auth/login', {
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(adminLoginRes.ok()).toBe(true);
  const adminLoginBody = await adminLoginRes.json();
  const adminToken = adminLoginBody.data.token;
  const authHeaders = { Authorization: `Bearer ${adminToken}` };

  // Two fresh throwaway instructors - never touches the real seeded
  // instructor's own account, login, or availability schedule.
  const coveringInstructorRes = await request.post(API + '/instructors', {
    headers: authHeaders,
    data: {
      fullName: 'Covering Instructor E2E',
      email: `covering-instructor-record-${Date.now()}@example.com`,
      phone: '555-0188',
    },
  });
  expect(coveringInstructorRes.ok()).toBe(true);
  const coveringInstructor = (await coveringInstructorRes.json()).data;

  // Open 24/7 availability for the covering instructor, so the lesson
  // created below can never fail validation for an unrelated reason
  // (outside_working_hours) - this test is about the roster/studentName
  // lookup, not about picking a time that happens to fall inside some
  // particular schedule. Uses the weekly-grid-editor endpoint
  // (PUT .../week), not POST .../schedule - the latter's INSERT
  // unconditionally references a `notes` column that doesn't exist on
  // `instructor_availability` in this schema (a separate, pre-existing
  // bug, out of scope for this task).
  const scheduleRes = await request.put(`${API}/availability/instructor/${coveringInstructor.id}/week`, {
    headers: authHeaders,
    data: {
      days: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, isActive: true, startTime: '00:00', endTime: '23:59' })),
    },
  });
  expect(scheduleRes.ok()).toBe(true);

  // A fresh throwaway instructor, used only as the student's roster
  // assignment target - never logged into.
  const rosterInstructorRes = await request.post(API + '/instructors', {
    headers: authHeaders,
    data: {
      fullName: 'Roster Instructor E2E',
      email: `roster-instructor-${Date.now()}@example.com`,
      phone: '555-0177',
    },
  });
  expect(rosterInstructorRes.ok()).toBe(true);
  const rosterInstructorBody = await rosterInstructorRes.json();
  const rosterInstructorId = rosterInstructorBody.data.id;

  // A fresh minor student (avoids the adult email requirement) whose
  // enrollment is assigned to the roster instructor, NOT the covering
  // instructor who will actually give this lesson.
  const studentRes = await request.post(API + '/students', {
    headers: authHeaders,
    data: {
      fullName: 'Covering Case Student E2E',
      dateOfBirth: '2009-01-01',
      emergencyContactPhone: '555-0199',
      assignedInstructorId: rosterInstructorId,
    },
  });
  expect(studentRes.ok()).toBe(true);
  const studentBody = await studentRes.json();
  const studentId = studentBody.data.id;

  // This tenant has "payment before booking" enabled (§2.71) - a brand
  // new enrollment's very first lesson is blocked unless something has
  // been paid on file yet (no totalCost override to derive a credit
  // balance from). Record a payment so the lesson booked below isn't
  // rejected for an unrelated reason.
  const paymentRes = await request.post(API + '/payments', {
    headers: authHeaders,
    data: { studentId, amount: 100, paymentMethod: 'cash' },
  });
  expect(paymentRes.ok()).toBe(true);

  const settingsRes = await request.get(API + '/tenant/settings', { headers: authHeaders });
  const settingsBody = await settingsRes.json();
  const lessonDate: string = settingsBody.data.tenantNow?.today ?? new Date().toISOString().split('T')[0];

  // Book the lesson with the COVERING instructor instead of the roster
  // instructor - the student's enrollment stays assigned to the roster
  // instructor throughout, so this student never appears on the covering
  // instructor's own roster. No vehicleId - let auto-assignment pick a
  // free one, since a fixed vehicle id can collide with another lesson
  // already on the same date/time from an earlier run.
  const lessonRes = await request.post(API + '/lessons', {
    headers: authHeaders,
    data: {
      studentId,
      instructorId: coveringInstructor.id,
      date: lessonDate,
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      lessonType: 'behind_wheel',
      cost: 50,
    },
  });
  expect(lessonRes.ok()).toBe(true);

  // Invite a brand-new login for the covering instructor's EXISTING
  // instructor record - this test never needs or guesses that
  // instructor's real password.
  const inviteRes = await request.post(API + '/users/invite', {
    headers: authHeaders,
    data: { email: COVERING_INSTRUCTOR_EMAIL, role: 'instructor', instructorId: coveringInstructor.id },
  });
  expect(inviteRes.ok()).toBe(true);
  const inviteBody = await inviteRes.json();
  const inviteToken = new URL(inviteBody.data.inviteLink).searchParams.get('token');
  expect(inviteToken).toBeTruthy();

  const acceptRes = await request.post(API + '/auth/accept-invite', {
    data: { token: inviteToken, password: COVERING_INSTRUCTOR_PASSWORD },
  });
  expect(acceptRes.ok()).toBe(true);

  const instructorLoginRes = await request.post(API + '/auth/login', {
    data: { email: COVERING_INSTRUCTOR_EMAIL, password: COVERING_INSTRUCTOR_PASSWORD },
  });
  expect(instructorLoginRes.ok()).toBe(true);
  const instructorLoginBody = await instructorLoginRes.json();

  // Switch the page's session to the covering instructor.
  await page.goto('/login');
  await page.evaluate(
    ({ token, tenantId }) => {
      localStorage.setItem('auth_token', token);
      localStorage.setItem('tenant_id', tenantId);
    },
    { token: instructorLoginBody.data.token, tenantId: instructorLoginBody.data.tenantId }
  );

  await page.goto('/my/today');
  await page.waitForTimeout(800);

  await expect(page.getByText('Covering Case Student E2E')).toBeVisible();
  await expect(page.getByText('Unknown Student')).toHaveCount(0);

  await page.screenshot({
    path: 'e2e-screenshots/__screenshots__/my-schedule-student-name-outside-roster.png',
    fullPage: false,
  });
});
