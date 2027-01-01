import { vi } from 'vitest';
import { apiClient } from '@/api/client';

/**
 * The answers of a made-up school for the tests of the Payments page
 * (docs/ARCHITECTURE.md §136). Amounts come as text, as PostgreSQL gives them.
 * The HTTP client is what is replaced, so that the tests see what really leaves the browser.
 */
export const TENANT_NOW = {
  timezone: 'America/Los_Angeles', today: '2026-12-31', tomorrow: '2027-01-01', currentTime: '12:00',
  weekStart: '2026-12-27', weekEnd: '2027-01-02', monthBoundaries: { start: '2026-12-01', end: '2026-12-31' },
};
type Params = Record<string, unknown>;
const summary = (start: unknown, net: number, count: number, refunded: number) => ({
  start, collected: { amount: net + refunded, count }, refunded: { amount: refunded, count: refunded ? 1 : 0 }, net, outstanding: 0, paidNotYetScheduled: 1770,
  collectedByMethod: net ? [{ paymentMethod: 'cash', amount: 500, count: 2 }, { paymentMethod: 'zelle', amount: 125, count: 1 }] : [],
});
const line = (over: Params) => ({
  id: 'l', kind: 'payment', paymentId: 'p', day: '2026-12-31', time: '14:10', studentId: 's-1', studentName: 'Ava Kim', amount: '150.00', shownAmount: '150.00', status: 'confirmed',
  method: 'cash', reasonCode: null, feeKind: null, receiptNumber: 'BDP-AAAA000001', byName: 'Sam Owner', dayTotal: '25.00', ...over,
});
export const LINES = [
  line({ id: 'l1', paymentId: 'p-1' }),
  line({ id: 'l2', paymentId: 'p-2', kind: 'refund', time: '11:00', studentName: 'Ben Ray', amount: '-125.00', shownAmount: '-125.00', receiptNumber: 'BDP-AAAA000002' }),
  line({ id: 'l3', paymentId: 'p-3', day: '2026-12-30', kind: 'void', reasonCode: 'wrong_student', time: '09:00', studentName: 'Cleo Diaz', amount: '-70.00', shownAmount: '-70.00', dayTotal: '-70.00', byName: null }),
  line({ id: 'l4', paymentId: 'p-4', day: '2026-12-27', time: null, status: 'pending', studentName: 'Dan Poe', amount: '0', shownAmount: '85.00', method: 'check', dayTotal: '0.00' }),
];
const person = (over: Params) => ({ studentId: 's-1', studentName: 'Ava Kim', lifecycleStatus: 'active', totalDue: '600.00', paid: '150.00', owes: '450.00', ahead: '0', writtenOff: '0', status: 'partial', unknown: false, lastPayment: { day: '2026-12-31', amount: '150.00' }, ...over });
export const PEOPLE = [
  person({}),
  person({ studentId: 's-2', studentName: 'Ben Ray', owes: '0', ahead: '150.00', paid: '750.00', status: 'paid', lastPayment: { day: '2026-12-21', amount: '750.00' } }),
  person({ studentId: 's-3', studentName: 'Cleo Diaz', lifecycleStatus: 'dropped', owes: '0', paid: '0', writtenOff: '100.00', status: 'written_off', lastPayment: null }),
];
const taught = (over: Params) => ({
  studentId: 's-1', studentName: 'Ava Kim', enrollmentId: 'e-1', amountOwed: '150.00', studentAmountOwed: '150.00', oldestUnpaidLessonDate: '2026-12-26', ageBucket: '0-30', daysSinceOldest: 5,
  lastPaymentDate: null, lastPaymentAmount: null, paymentArrangement: null, closeOutAvailable: true, writeOffAvailable: false, closeOutReasonCode: null, ...over,
});
const fee = (over: Params) => ({ id: 'f-1', studentId: 's-4', studentName: 'Dan Poe', studentArchived: false, amount: '50.00', kind: 'no_show', lessonDate: '2026-12-21', payee: 'instructor', owedToId: 'i-1', owedToName: 'Marcus Lee', ...over });
export const PAYMENT = {
  id: 'p-1', studentId: 's-1', studentName: 'Ava Kim', studentArchived: false, enrollmentId: 'e-1', programType: 'driver_training', amount: '450.00', date: '2026-12-12', paymentMethod: 'credit',
  paymentType: 'lesson_payment', status: 'confirmed', displayStatus: 'partially_refunded', notes: null, referenceNumber: null, feeKind: null, receiptNumber: 'BDP-AAAA000001',
  recordedOn: '2026-12-12', recordedAt: '10:20', recordedByName: 'Riley Desk', corrects: null, correctedBy: null, netPaid: '325.00',
  adjustments: [{ id: 'a-1', paymentId: 'p-1', adjustmentType: 'refund', amount: '125.00', reasonCode: 'other', note: 'lesson not needed', refundMethod: 'cash', createdAtDateLocal: '2026-12-28', createdAtTimeLocal: '16:20', createdByName: 'Sam Owner' }],
};

const page = (data: unknown[]) => ({ success: true, data, pagination: { page: 1, limit: 50, total: data.length, totalPages: 1 } });
const FRESH: Record<string, (params: Params) => unknown> = {
  '/payments/period-summary': (p) => ({ success: true, data: p.all ? summary(null, 9000, 60, 300) : p.start === p.end ? summary(p.start, 200, 2, 0) : p.start === '2026-11-01' ? summary(p.start, 3000, 20, 0) : summary(p.start, 3935, 25, 125) }),
  '/payments/lines': () => page(LINES),
  '/payments/students': () => ({ ...page(PEOPLE), counts: { all: 61, owes: 15, ahead: 9 } }),
  '/payments/who-owes-you': () => ({ success: true, data: [
    taught({}),
    taught({ enrollmentId: 'e-2', studentId: 's-5', studentName: 'Eve Long', amountOwed: '100.00', studentAmountOwed: '100.00', closeOutAvailable: false, writeOffAvailable: true, closeOutReasonCode: 'moved_away', lastPaymentDate: '2026-12-20', lastPaymentAmount: '50.00', ageBucket: '61+' }),
  ] }),
  '/payments/unpaid-fees': () => ({ success: true, data: [fee({}), fee({ id: 'f-2', studentId: 's-6', studentName: 'Fay Moss', amount: '25.00', kind: 'late_cancellation', lessonDate: '2026-12-18', payee: 'school', owedToId: null, owedToName: null })] }),
  '/payments/not-started': () => ({ success: true, data: [{ studentId: 's-7', studentName: 'Gus Hill', enrollmentId: 'e-7', programType: 'driver_training', amountOwed: '295.00', paid: '0' }] }),
  '/payments/credits-to-refund': () => ({ success: true, data: [{ studentId: 's-8', studentName: 'Hal Orr', credit: '200.00', lifecycleStatus: 'dropped', enrollments: [] }] }),
  '/payments/p-1/details': () => ({ success: true, data: PAYMENT }),
  '/payments/by-instructor': () => ({ success: true, data: [
    { instructorId: 'i-1', instructorName: 'Marcus Lee', lessons: 24, hours: '46.50', lessonValue: '2210.00' },
    { instructorId: 'i-2', instructorName: 'Devon Ash', lessons: 1, hours: '2.00', lessonValue: '145.50' },
  ] }),
  '/payments/export': () => 'Row Type,Date',
};

export function paymentsServer() {
  const calls: { url: string; params: Params }[] = [];
  const answers = { ...FRESH };
  vi.spyOn(apiClient, 'get').mockImplementation((async (url: string, config?: { params?: Params }) => {
    const params = Object.fromEntries(Object.entries(config?.params ?? {}).filter(([, v]) => v !== undefined));
    calls.push({ url, params });
    return { data: answers[url] ? answers[url](params) : { success: true, data: [] } };
  }) as typeof apiClient.get);
  return {
    calls,
    answers,
    asked: (url: string) => calls.filter((c) => c.url === url).map((c) => c.params),
    fail: (url: string, status = 500) => {
      answers[url] = () => {
        throw Object.assign(new Error('failed'), { response: { status } });
      };
    },
    works: (url: string) => {
      answers[url] = FRESH[url];
    },
  };
}

/** A laptop or a phone, for useMediaQuery. */
export const screenIs = (wide: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: wide && query.includes('min-width'), media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  }) as MediaQueryList);
