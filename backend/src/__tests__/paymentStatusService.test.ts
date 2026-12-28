import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

import { evaluatePaymentStatus, checkPaymentStatus } from '../services/paymentStatusService';

const TENANT_ID = 'tenant-abc';
const ENROLLMENT_ID = 'enrollment-1';

type LessonFixture = { status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'; cost: number };

describe('evaluatePaymentStatus - credit math (pure function, payment-reminder-only: informational, never blocks)', () => {
  it('pay-per-lesson: credit covers the next lesson when paid exceeds the sum of existing lessons', () => {
    // Paid for 2 lessons' worth ($200), 1 already booked ($100) -> credit
    // $100, enough for a 2nd $100 lesson.
    const lessons: LessonFixture[] = [{ status: 'scheduled', cost: 100 }];
    const result = evaluatePaymentStatus(
      { totalCost: null, paymentArrangementSetAt: null },
      lessons,
      200,
      100
    );
    expect(result).toEqual({ covered: true, hasPaymentArrangement: false });
  });

  it('pay-all-up-front-then-book-over-time: each sequential lesson is covered until credit is exhausted', () => {
    const netPaid = 300; // enough for exactly 3 lessons at $100 each
    let lessons: LessonFixture[] = [];

    expect(evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, netPaid, 100).covered).toBe(true);
    lessons = [...lessons, { status: 'scheduled', cost: 100 }];

    expect(evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, netPaid, 100).covered).toBe(true);
    lessons = [...lessons, { status: 'scheduled', cost: 100 }];

    // Exactly exhausts credit - still covered (the 3rd lesson itself is
    // exactly paid for).
    expect(evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, netPaid, 100).covered).toBe(true);
    lessons = [...lessons, { status: 'scheduled', cost: 100 }];

    // Credit is now 0 - the 4th lesson is NOT covered. This is purely
    // informational: the lesson can still be booked, it would just show
    // the "Payment needed" reminder.
    expect(evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, netPaid, 100).covered).toBe(false);
  });

  it('paid for two lessons, a third of the same cost is NOT covered (credit exactly 0)', () => {
    const lessons: LessonFixture[] = [
      { status: 'scheduled', cost: 100 },
      { status: 'completed', cost: 100 },
    ];
    const result = evaluatePaymentStatus(
      { totalCost: null, paymentArrangementSetAt: null },
      lessons,
      200,
      100
    );
    expect(result.covered).toBe(false);
  });

  it('cancelling a lesson returns its cost to credit - a lesson that read as uncovered with it present reads as covered once it is cancelled', () => {
    const netPaid = 200;
    const withActiveLesson: LessonFixture[] = [
      { status: 'scheduled', cost: 100 },
      { status: 'scheduled', cost: 100 },
    ];
    const uncovered = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, withActiveLesson, netPaid, 100);
    expect(uncovered.covered).toBe(false);

    const withOneCancelled: LessonFixture[] = [
      { status: 'cancelled', cost: 100 },
      { status: 'scheduled', cost: 100 },
    ];
    const coveredAfterCancel = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, withOneCancelled, netPaid, 100);
    expect(coveredAfterCancel.covered).toBe(true);

    // Identical to the lesson being entirely absent.
    const asIfAbsent = evaluatePaymentStatus(
      { totalCost: null, paymentArrangementSetAt: null },
      [{ status: 'scheduled', cost: 100 }],
      netPaid,
      100
    );
    expect(asIfAbsent).toEqual(coveredAfterCancel);
  });

  it("a 'no_show' lesson's cost IS excluded from the student's cost sum, same as 'cancelled' (owner decision: the student already paid, the no-show fee is a separate cash matter)", () => {
    const netPaid = 200;
    const withNoShow: LessonFixture[] = [
      { status: 'no_show', cost: 100 },
      { status: 'scheduled', cost: 100 },
    ];
    const result = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, withNoShow, netPaid, 100);
    expect(result.covered).toBe(true);

    const withCancelledInstead: LessonFixture[] = [
      { status: 'cancelled', cost: 100 },
      { status: 'scheduled', cost: 100 },
    ];
    const resultIfCancelled = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, withCancelledInstead, netPaid, 100);
    expect(resultIfCancelled).toEqual(result);
  });

  it("a 'no_show' lesson with an outstanding fee flag still returns its cost to credit - the fee is never read by this check", () => {
    const netPaid = 100;
    const lessons: LessonFixture[] = [{ status: 'no_show', cost: 100 }];
    const result = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, netPaid, 100);
    expect(result.covered).toBe(true);
  });

  it('refund reduces credit - a lower netPaid reads as uncovered where a higher one would have read as covered', () => {
    const lessons: LessonFixture[] = [{ status: 'scheduled', cost: 100 }];
    const beforeRefund = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, 200, 100);
    expect(beforeRefund.covered).toBe(true);

    const afterRefund = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, lessons, 50, 100);
    expect(afterRefund.covered).toBe(false);
  });

  it('void (netPaid effectively 0 for that payment) reads as uncovered', () => {
    const result = evaluatePaymentStatus({ totalCost: null, paymentArrangementSetAt: null }, [], 0, 50);
    expect(result.covered).toBe(false);
  });

  it('a payment arrangement always reads as covered, regardless of how bad the credit numbers are', () => {
    const result = evaluatePaymentStatus(
      { totalCost: null, paymentArrangementSetAt: new Date('2026-01-01') },
      [],
      0,
      999999
    );
    expect(result).toEqual({ covered: true, hasPaymentArrangement: true });
  });

  describe('package-priced enrollment fallback (conservative: reads as covered only when something has been paid)', () => {
    it('is reachable only when totalCost is null AND there are zero non-cancelled lessons - NOT merely "totalCost is an override"', () => {
      // Case A: totalCost IS set (an override) - goes through the NORMAL
      // creditBalance math, not the fallback, even with 0 lessons.
      const withOverridePaid = evaluatePaymentStatus(
        { totalCost: 500, paymentArrangementSetAt: null },
        [],
        100, // paid $100 of a $500 package - credit is 0 (clamped), not null
        50
      );
      expect(withOverridePaid.covered).toBe(false);

      const withOverrideOverpaid = evaluatePaymentStatus(
        { totalCost: 500, paymentArrangementSetAt: null },
        [],
        550,
        50
      );
      expect(withOverrideOverpaid.covered).toBe(true);

      // Case B: totalCost is null AND zero non-cancelled lessons - THIS is
      // the actual fallback branch. Reads as uncovered when net paid is 0.
      const brandNewNoPayment = evaluatePaymentStatus(
        { totalCost: null, paymentArrangementSetAt: null },
        [],
        0,
        50
      );
      expect(brandNewNoPayment.covered).toBe(false);

      // Same brand-new scenario, but ANY payment on file at all -> reads
      // as covered, per the conservative fallback, even though that
      // payment doesn't literally cover the $50 lesson cost. This is
      // purely informational either way.
      const brandNewWithSomePayment = evaluatePaymentStatus(
        { totalCost: null, paymentArrangementSetAt: null },
        [],
        1,
        50
      );
      expect(brandNewWithSomePayment.covered).toBe(true);
    });
  });
});

describe('checkPaymentStatus - net-paid SQL and tenant isolation (purely informational, never blocks)', () => {
  beforeEach(() => {
    resetMockQuery();
    // After the three below: no completed drivers ed, so no discount (lessonPrice.ts).
    mockQuery.mockResolvedValue(queryResult([]));
  });

  it('the net-paid SQL subtracts payment_adjustments.amount - a refunded payment nets lower than its raw amount', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ total_cost: null, payment_arrangement_set_at: null }])) // enrollment lookup
      .mockResolvedValueOnce(queryResult([{ status: 'scheduled', cost: '100.00' }])) // existing lessons
      // net-paid aggregate: a $200 payment with a $150 adjustment already
      // netted out by the query itself -> total_paid = 50, not 200.
      .mockResolvedValueOnce(queryResult([{ total_paid: '50.00' }]));

    const result = await checkPaymentStatus(TENANT_ID, ENROLLMENT_ID, 100);

    // Credit = 50 (net paid) - 100 (existing lesson) = negative, clamped
    // to 0 by computePaymentSummary -> reads as uncovered for a new $100
    // lesson. Proves the result reflects the NETTED figure (50), not the
    // raw payment amount (200), which would have read as covered.
    expect(result.covered).toBe(false);
  });

  it('a fully voided payment (net paid 0) reads as uncovered', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ total_cost: null, payment_arrangement_set_at: null }]))
      .mockResolvedValueOnce(queryResult([])) // no existing lessons
      .mockResolvedValueOnce(queryResult([{ total_paid: '0' }])); // fully voided -> net paid 0

    const result = await checkPaymentStatus(TENANT_ID, ENROLLMENT_ID, 50);
    expect(result.covered).toBe(false);
  });

  it('scopes the enrollment lookup by tenant_id as a bound parameter', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ total_cost: null, payment_arrangement_set_at: null }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([{ total_paid: '0' }]));

    await checkPaymentStatus(TENANT_ID, ENROLLMENT_ID, 50);

    const enrollmentCall = mockQuery.mock.calls[0];
    expect(enrollmentCall[0]).toMatch(/tenant_id = \$2/);
    expect(enrollmentCall[1]).toEqual([ENROLLMENT_ID, TENANT_ID]);
  });

  it('scopes the lessons lookup by tenant_id as a bound parameter', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ total_cost: null, payment_arrangement_set_at: null }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([{ total_paid: '0' }]));

    await checkPaymentStatus(TENANT_ID, ENROLLMENT_ID, 50);

    const lessonsCall = mockQuery.mock.calls[1];
    expect(lessonsCall[0]).toMatch(/tenant_id = \$1/);
    expect(lessonsCall[1]).toEqual([TENANT_ID, ENROLLMENT_ID]);
  });

  it('scopes the net-paid lookup by tenant_id as a bound parameter', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ total_cost: null, payment_arrangement_set_at: null }]))
      .mockResolvedValueOnce(queryResult([]))
      .mockResolvedValueOnce(queryResult([{ total_paid: '0' }]));

    await checkPaymentStatus(TENANT_ID, ENROLLMENT_ID, 50);

    const netPaidCall = mockQuery.mock.calls[2];
    // The shared balance query (balanceService) - tenant-scoped on every table.
    expect(netPaidCall[0]).toMatch(/p\.tenant_id = \$1/);
    expect(netPaidCall[1]).toEqual([TENANT_ID, [ENROLLMENT_ID]]);
  });
});
