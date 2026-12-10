import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mockQuery, resetMockQuery, queryResult, mockGetClient, mockClientQuery, mockClientRelease, resetMockClient } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

vi.mock('../services/treasuryService', () => ({
  default: { createTransaction: vi.fn() },
}));
vi.mock('../services/Ledger', () => ({
  ledger: { anchorAction: vi.fn(), recordPayment: vi.fn() },
}));
vi.mock('../services/lessonInviteService', () => ({
  default: { sendLessonInviteForLesson: vi.fn().mockResolvedValue(false) },
  sendLessonInviteForLesson: vi.fn().mockResolvedValue(false),
}));

const TENANT_ID = 'tenant-abc';
const STUDENT_ID = 'student-1';
const ENROLLMENT_ID = 'enrollment-1';
const LESSON_ID = 'lesson-1';
const USER_ID = 'user-admin-1';

function feeFlagRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'flag-1',
    tenant_id: TENANT_ID,
    student_id: STUDENT_ID,
    enrollment_id: ENROLLMENT_ID,
    lesson_id: LESSON_ID,
    amount: '50.00',
    reason: 'No-show',
    status: 'outstanding',
    waived_by: null,
    waived_reason: null,
    waived_at: null,
    paid_payment_id: null,
    paid_at: null,
    payee: 'instructor',
    created_at: new Date('2026-08-10'),
    updated_at: new Date('2026-08-10'),
    ...overrides,
  };
}

describe('feeFlagService', () => {
  beforeEach(() => {
    resetMockQuery();
    resetMockClient();
  });

  it('createFeeFlag inserts an outstanding flag with amount/reason/source lesson', async () => {
    const { createFeeFlag } = await import('../services/feeFlagService');

    mockQuery.mockResolvedValueOnce(queryResult([feeFlagRow()]));

    const flag = await createFeeFlag(TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'No-show');

    expect(flag.status).toBe('outstanding');
    expect(flag.amount).toBe('50.00');
    expect(flag.reason).toBe('No-show');
    expect(flag.lessonId).toBe(LESSON_ID);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO fee_flags/);
    expect(params).toEqual([TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'No-show']);
  });

  it('getOutstandingFlagsForStudent returns only outstanding flags, oldest first', async () => {
    const { getOutstandingFlagsForStudent } = await import('../services/feeFlagService');

    mockQuery.mockResolvedValueOnce(queryResult([feeFlagRow()]));

    const flags = await getOutstandingFlagsForStudent(TENANT_ID, STUDENT_ID);

    expect(flags).toHaveLength(1);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/status = 'outstanding'/);
    expect(sql).toMatch(/ORDER BY created_at ASC/);
  });

  it('waiveFeeFlag records who and why, and moves status to waived', async () => {
    const { waiveFeeFlag } = await import('../services/feeFlagService');

    mockQuery.mockResolvedValueOnce(
      queryResult([feeFlagRow({ status: 'waived', waived_by: USER_ID, waived_reason: 'Family emergency', waived_at: new Date() })])
    );

    const flag = await waiveFeeFlag('flag-1', TENANT_ID, USER_ID, 'Family emergency');

    expect(flag.status).toBe('waived');
    expect(flag.waivedBy).toBe(USER_ID);
    expect(flag.waivedReason).toBe('Family emergency');

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/status = 'waived'/);
    expect(params).toEqual([USER_ID, 'Family emergency', 'flag-1', TENANT_ID]);
  });

  it('waiveFeeFlag throws 404 when no outstanding flag matches', async () => {
    const { waiveFeeFlag } = await import('../services/feeFlagService');

    mockQuery.mockResolvedValueOnce(queryResult([]));

    await expect(waiveFeeFlag('flag-1', TENANT_ID, USER_ID, 'reason')).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('createFeeFlag stores the payee from the school\'s setting at creation (§72), in the INSERT itself', async () => {
    const { createFeeFlag } = await import('../services/feeFlagService');
    mockQuery.mockResolvedValueOnce(queryResult([feeFlagRow({ payee: 'school' })]));

    const flag = await createFeeFlag(TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'No-show');

    expect(flag.payee).toBe('school');
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/payee\)/);
    expect(sql).toMatch(/SELECT ts\.cancellation_fee_payee FROM tenant_settings ts WHERE ts\.tenant_id = \$1/);
  });

  it('no code path sets a flag to "cleared" any more (§72: completing a lesson no longer clears fees)', () => {
    for (const file of ['../services/feeFlagService.ts', '../services/lessonService.ts']) {
      const source = readFileSync(resolve(__dirname, file), 'utf8');
      expect(source, file).not.toMatch(/status\s*=\s*'cleared'/);
    }
  });

  describe('recordPaymentForFeeFlag - Constraint A payee gating (the flag\'s own payee, §72)', () => {
    it('throws 403 and creates no payment when the flag is owed to the instructor', async () => {
      const { recordPaymentForFeeFlag } = await import('../services/feeFlagService');

      mockQuery.mockResolvedValueOnce(queryResult([feeFlagRow({ payee: 'instructor' })])); // outstanding flag lookup

      await expect(recordPaymentForFeeFlag('flag-1', TENANT_ID, USER_ID)).rejects.toMatchObject({
        statusCode: 403,
      });

      // Only the flag read happened - no settings read, no payment INSERT.
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('creates exactly one payment and marks the flag paid when the flag is owed to the school', async () => {
      const { recordPaymentForFeeFlag } = await import('../services/feeFlagService');

      mockQuery
        .mockResolvedValueOnce(queryResult([feeFlagRow({ payee: 'school' })])) // outstanding flag lookup
        .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // paymentService.createPayment's student check
        .mockResolvedValueOnce(queryResult([{ id: ENROLLMENT_ID, student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])) // paymentService.createPayment's active driver_training enrollment lookup
        .mockResolvedValueOnce(queryResult([{ id: LESSON_ID }])) // paymentService.createPayment's lesson check
        .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])) // paymentService.createPayment's own getTenantSettings (no data.date passed)
        .mockResolvedValueOnce(
          queryResult([{ id: 'payment-1', tenant_id: TENANT_ID, student_id: STUDENT_ID, amount: 50, payment_type: 'cancellation_fee', status: 'confirmed' }])
        ) // INSERT INTO payments
        .mockResolvedValueOnce(queryResult([feeFlagRow({ status: 'paid', paid_payment_id: 'payment-1', paid_at: new Date() })])); // UPDATE fee_flags

      const flag = await recordPaymentForFeeFlag('flag-1', TENANT_ID, USER_ID);

      expect(flag.status).toBe('paid');
      expect(flag.paidPaymentId).toBe('payment-1');

      const paymentInsertCall = mockQuery.mock.calls.find(
        ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO payments')
      );
      expect(paymentInsertCall).toBeDefined();
    });
  });

  describe('markStudentFeesPaid - one-click "Paid" for all of a student\'s outstanding fees', () => {
    const PAID = { method: 'zelle' as const, paidOn: '2026-08-01' };

    it('instructor payee: each flag -> "paid to instructor" with method, date and who marked it, logged, no payment record, one transaction', async () => {
      const { markStudentFeesPaid } = await import('../services/feeFlagService');

      // The school's time zone (for "not a future date") is a plain read
      // through the module-level query, never the transactional client.
      mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, timezone: 'America/Los_Angeles' }]));

      const paidRow = (id: string) =>
        feeFlagRow({ id, status: 'paid_to_instructor', instructor_paid_method: 'zelle', instructor_paid_marked_by: USER_ID, instructor_paid_marked_at: new Date() });
      mockClientQuery
        .mockResolvedValueOnce(queryResult([])) // BEGIN
        .mockResolvedValueOnce(
          queryResult([feeFlagRow({ id: 'flag-1' }), feeFlagRow({ id: 'flag-2' })])
        ) // outstanding flags for student (FOR UPDATE)
        .mockResolvedValueOnce(queryResult([paidRow('flag-1')])) // mark flag-1
        .mockResolvedValueOnce(queryResult([])) // audit_log flag-1
        .mockResolvedValueOnce(queryResult([paidRow('flag-2')])) // mark flag-2
        .mockResolvedValueOnce(queryResult([])) // audit_log flag-2
        .mockResolvedValueOnce(queryResult([])); // COMMIT

      const flags = await markStudentFeesPaid(TENANT_ID, STUDENT_ID, USER_ID, PAID);

      expect(flags).toHaveLength(2);
      expect(flags.every(f => f.status === 'paid_to_instructor')).toBe(true);
      expect(flags.every(f => f.instructorPaidOn === '2026-08-01')).toBe(true);
      expect(mockGetClient).toHaveBeenCalledTimes(1);
      expect(mockClientRelease).toHaveBeenCalledTimes(1);

      const calls = mockClientQuery.mock.calls;
      const clientCalls = calls.map(([sql]) => sql);
      expect(clientCalls[0]).toBe('BEGIN');
      expect(clientCalls[clientCalls.length - 1]).toBe('COMMIT');
      // Method, date and the marker go on the flag; only an outstanding
      // instructor-payee flag can move.
      const mark = calls.find(([sql]) => typeof sql === 'string' && sql.includes("SET status = 'paid_to_instructor'"))!;
      expect(mark[0]).toMatch(/status = 'outstanding' AND payee = 'instructor'/);
      expect(mark[1]).toEqual(['flag-1', TENANT_ID, 'zelle', '2026-08-01', USER_ID]);
      // Logged in the append-only audit log, old -> new.
      const audits = calls.filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO audit_log'));
      expect(audits).toHaveLength(2);
      expect(audits[0][1]).toContain('fee_flag.paid_to_instructor');
      // No payment INSERT anywhere in this transaction - instructor-payee
      // fees never create a payment record.
      expect(clientCalls.some(sql => typeof sql === 'string' && sql.includes('INSERT INTO payments'))).toBe(false);
    });

    it('instructor payee without a method or date -> 400, nothing marked, rolled back', async () => {
      const { markStudentFeesPaid } = await import('../services/feeFlagService');
      mockQuery.mockResolvedValue(queryResult([{ tenant_id: TENANT_ID, timezone: 'America/Los_Angeles' }]));

      for (const body of [undefined, { paidOn: '2026-08-01' }, { method: 'zelle' as const }, { method: 'check' as never, paidOn: '2026-08-01' }, { method: 'cash' as const, paidOn: '2099-01-01' }]) {
        resetMockClient();
        mockClientQuery
          .mockResolvedValueOnce(queryResult([])) // BEGIN
          .mockResolvedValueOnce(queryResult([feeFlagRow({ id: 'flag-1' })])) // outstanding flags
          .mockResolvedValueOnce(queryResult([])); // ROLLBACK
        await expect(markStudentFeesPaid(TENANT_ID, STUDENT_ID, USER_ID, body), JSON.stringify(body)).rejects.toMatchObject({ statusCode: 400 });
        const clientCalls = mockClientQuery.mock.calls.map(([sql]) => sql);
        expect(clientCalls).toContain('ROLLBACK');
        expect(clientCalls.some(sql => typeof sql === 'string' && sql.startsWith('UPDATE'))).toBe(false);
      }
    });

    it('school payee: creates a real payment per flag (mirrors recordPaymentForFeeFlag exactly), all in one transaction; no method or date needed', async () => {
      const { markStudentFeesPaid } = await import('../services/feeFlagService');

      // getActiveDriverTrainingEnrollment and the time-zone read inside
      // paymentService.createPayment are plain reads that always go through
      // the module-level query, never the transactional client - only the
      // writes are passed dbQuery. The payee comes from the flag itself.
      mockQuery
        .mockResolvedValueOnce(
          queryResult([{ id: ENROLLMENT_ID, student_id: STUDENT_ID, tenant_id: TENANT_ID, program_type: 'driver_training', status: 'active' }])
        ) // createPayment's active driver_training enrollment lookup
        .mockResolvedValueOnce(queryResult([{ timezone: 'America/Los_Angeles' }])); // createPayment's own getTenantSettings (no data.date passed) - also a plain module-level read, never dbQuery

      mockClientQuery
        .mockResolvedValueOnce(queryResult([])) // BEGIN
        .mockResolvedValueOnce(queryResult([feeFlagRow({ id: 'flag-1', payee: 'school' })])) // outstanding flags for student (one flag)
        // recordPaymentForFeeFlag('flag-1', ...) internals, all on the same client:
        .mockResolvedValueOnce(queryResult([feeFlagRow({ id: 'flag-1', payee: 'school' })])) // outstanding flag lookup
        .mockResolvedValueOnce(queryResult([{ id: STUDENT_ID }])) // createPayment's student check
        .mockResolvedValueOnce(queryResult([{ id: LESSON_ID }])) // createPayment's lesson check
        .mockResolvedValueOnce(
          queryResult([{ id: 'payment-1', tenant_id: TENANT_ID, student_id: STUDENT_ID, amount: 50, payment_type: 'cancellation_fee', status: 'confirmed' }])
        ) // INSERT INTO payments
        .mockResolvedValueOnce(queryResult([feeFlagRow({ id: 'flag-1', status: 'paid', paid_payment_id: 'payment-1' })])) // UPDATE fee_flags -> paid
        .mockResolvedValueOnce(queryResult([])); // COMMIT

      const flags = await markStudentFeesPaid(TENANT_ID, STUDENT_ID, USER_ID);

      expect(flags).toHaveLength(1);
      expect(flags[0].status).toBe('paid');
      expect(flags[0].paidPaymentId).toBe('payment-1');

      const clientCalls = mockClientQuery.mock.calls.map(([sql]) => sql);
      expect(clientCalls[0]).toBe('BEGIN');
      expect(clientCalls[clientCalls.length - 1]).toBe('COMMIT');
      expect(clientCalls.some(sql => typeof sql === 'string' && sql.includes('INSERT INTO payments'))).toBe(true);
    });

    it('rolls back the whole transaction and creates nothing if one flag in the batch fails', async () => {
      const { markStudentFeesPaid } = await import('../services/feeFlagService');

      mockQuery.mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, timezone: 'America/Los_Angeles' }])); // time zone

      mockClientQuery
        .mockResolvedValueOnce(queryResult([])) // BEGIN
        .mockResolvedValueOnce(
          queryResult([feeFlagRow({ id: 'flag-1' }), feeFlagRow({ id: 'flag-2' })])
        ) // outstanding flags for student
        .mockResolvedValueOnce(queryResult([feeFlagRow({ id: 'flag-1', status: 'paid_to_instructor' })])) // mark flag-1 succeeds
        .mockResolvedValueOnce(queryResult([])) // audit_log flag-1
        .mockRejectedValueOnce(new Error('connection lost')) // mark flag-2 fails
        .mockResolvedValueOnce(queryResult([])); // ROLLBACK

      await expect(markStudentFeesPaid(TENANT_ID, STUDENT_ID, USER_ID, PAID)).rejects.toThrow('connection lost');

      const clientCalls = mockClientQuery.mock.calls.map(([sql]) => sql);
      expect(clientCalls).toContain('ROLLBACK');
      expect(clientCalls).not.toContain('COMMIT');
      expect(mockClientRelease).toHaveBeenCalledTimes(1);
    });

    it('returns an empty array and rolls back cleanly when the student has no outstanding fees', async () => {
      const { markStudentFeesPaid } = await import('../services/feeFlagService');

      mockClientQuery
        .mockResolvedValueOnce(queryResult([])) // BEGIN
        .mockResolvedValueOnce(queryResult([])) // outstanding flags for student - none
        .mockResolvedValueOnce(queryResult([])); // ROLLBACK

      const flags = await markStudentFeesPaid(TENANT_ID, STUDENT_ID, USER_ID);

      expect(flags).toEqual([]);
      const clientCalls = mockClientQuery.mock.calls.map(([sql]) => sql);
      expect(clientCalls).toContain('ROLLBACK');
      expect(clientCalls).not.toContain('COMMIT');
    });
  });
});

describe('lessonService fee-flag side effects', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('noShowLesson sets an outstanding fee flag using the tenant cancellation fee amount', async () => {
    const { noShowLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, enrollment_id: ENROLLMENT_ID, status: 'scheduled' }])) // assertLessonReviewable
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, enrollment_id: ENROLLMENT_ID, status: 'no_show' }])) // UPDATE lessons
      .mockResolvedValueOnce(queryResult([{ full_name: 'Jane Doe' }])) // student name lookup for notification
      .mockResolvedValueOnce(queryResult([{ id: 'notif-1' }])) // notification INSERT
      .mockResolvedValueOnce(queryResult([{ tenant_id: TENANT_ID, cancellation_fee_amount: '75.00' }])) // getTenantSettings for fee flag
      .mockResolvedValueOnce(queryResult([feeFlagRow({ amount: '75.00' })])); // fee_flags INSERT

    await noShowLesson(LESSON_ID, TENANT_ID, USER_ID);

    const feeFlagInsertCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO fee_flags')
    );
    expect(feeFlagInsertCall).toBeDefined();
    const [, params] = feeFlagInsertCall!;
    expect(params).toEqual([TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 75, 'No-show']);
  });

  it('completeLesson no longer touches the student\'s fee flags (§72) - an outstanding flag stays outstanding', async () => {
    const { completeLesson } = await import('../services/lessonService');

    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'scheduled' }])) // assertLessonReviewable
      .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, status: 'completed' }])); // UPDATE lessons

    await completeLesson(LESSON_ID, TENANT_ID, USER_ID);

    const feeFlagCall = mockQuery.mock.calls.find(
      ([sql]) => typeof sql === 'string' && sql.includes('fee_flags')
    );
    expect(feeFlagCall).toBeUndefined();
  });

  describe('cancelLesson fee-window check', () => {
    function cancelMockSequence(lessonRow: Record<string, unknown> & { date: Date }, settingsRow: Record<string, unknown>) {
      mockQuery
        .mockResolvedValueOnce(queryResult([{ id: LESSON_ID, tenant_id: TENANT_ID, student_id: STUDENT_ID, enrollment_id: ENROLLMENT_ID, status: 'scheduled' }])) // assertLessonReviewable
        .mockResolvedValueOnce(queryResult([{ enrollment_id: ENROLLMENT_ID, ...lessonRow }])) // UPDATE lessons
        .mockResolvedValueOnce(queryResult([{ email: 'student@example.com' }])) // student email
        .mockResolvedValueOnce(queryResult([{ email: 'instructor@example.com' }])) // instructor email
        .mockResolvedValueOnce(queryResult([])) // notification_queue insert (student)
        .mockResolvedValueOnce(queryResult([])) // notification_queue insert (instructor)
        .mockResolvedValueOnce(queryResult([])) // cancel pending reminders
        .mockResolvedValueOnce(queryResult([settingsRow])) // getTenantSettings for fee-window check
        // timezone-audit: cancelLesson's fee-window check now reads the
        // lesson's date via its own dedicated `SELECT date::text` query,
        // never a JS Date pg would otherwise parse - same date value the
        // lessonRow above already carries, read as a plain string.
        .mockResolvedValueOnce(queryResult([{ date: lessonRow.date.toISOString().slice(0, 10) }])); // SELECT date::text
    }

    it('a cancellation inside the fee window sets a flag', async () => {
      const { cancelLesson } = await import('../services/lessonService');

      // Lesson starts 5 hours from now (UTC timezone keeps the math trivial).
      const startInstant = new Date(Date.now() + 5 * 60 * 60 * 1000);
      cancelMockSequence(
        {
          id: LESSON_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          status: 'cancelled',
          date: startInstant,
          start_time: startInstant.toISOString().slice(11, 19),
        },
        { tenant_id: TENANT_ID, timezone: 'UTC', cancellation_fee_window_hours: 24, cancellation_fee_amount: '50.00' }
      );
      mockQuery.mockResolvedValueOnce(queryResult([feeFlagRow({ reason: 'Late cancellation' })])); // fee_flags INSERT

      await cancelLesson(LESSON_ID, TENANT_ID, USER_ID);

      const feeFlagInsertCall = mockQuery.mock.calls.find(
        ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO fee_flags')
      );
      expect(feeFlagInsertCall).toBeDefined();
      const [, params] = feeFlagInsertCall!;
      expect(params).toEqual([TENANT_ID, STUDENT_ID, ENROLLMENT_ID, LESSON_ID, 50, 'Late cancellation']);
    });

    it('a cancellation outside the fee window sets no flag', async () => {
      const { cancelLesson } = await import('../services/lessonService');

      // Lesson starts 48 hours from now - outside a 24h window.
      const startInstant = new Date(Date.now() + 48 * 60 * 60 * 1000);
      cancelMockSequence(
        {
          id: LESSON_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          status: 'cancelled',
          date: startInstant,
          start_time: startInstant.toISOString().slice(11, 19),
        },
        { tenant_id: TENANT_ID, timezone: 'UTC', cancellation_fee_window_hours: 24, cancellation_fee_amount: '50.00' }
      );

      await cancelLesson(LESSON_ID, TENANT_ID, USER_ID);

      const feeFlagInsertCall = mockQuery.mock.calls.find(
        ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO fee_flags')
      );
      expect(feeFlagInsertCall).toBeUndefined();
    });

    it('a past-lesson (queue correction) cancellation sets no flag', async () => {
      const { cancelLesson } = await import('../services/lessonService');

      // Lesson started 3 hours ago - "hours until start" is negative.
      const startInstant = new Date(Date.now() - 3 * 60 * 60 * 1000);
      cancelMockSequence(
        {
          id: LESSON_ID,
          tenant_id: TENANT_ID,
          student_id: STUDENT_ID,
          status: 'cancelled',
          date: startInstant,
          start_time: startInstant.toISOString().slice(11, 19),
        },
        { tenant_id: TENANT_ID, timezone: 'UTC', cancellation_fee_window_hours: 24, cancellation_fee_amount: '50.00' }
      );

      await cancelLesson(LESSON_ID, TENANT_ID, USER_ID);

      const feeFlagInsertCall = mockQuery.mock.calls.find(
        ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO fee_flags')
      );
      expect(feeFlagInsertCall).toBeUndefined();
    });
  });
});

describe('Constraint A - fee flags are structurally isolated from revenue', () => {
  it('instructorService.getInstructorEarnings never references fee_flags', () => {
    const source = readFileSync(resolve(__dirname, '../services/instructorService.ts'), 'utf8');
    expect(source).not.toMatch(/fee_flags/);
  });

  it('feeFlagService never writes students.total_paid or students.outstanding_balance', () => {
    const source = readFileSync(resolve(__dirname, '../services/feeFlagService.ts'), 'utf8');
    expect(source).not.toMatch(/total_paid/);
    expect(source).not.toMatch(/outstanding_balance/);
  });
});
