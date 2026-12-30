import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Pool } from 'pg';
import { parseDbUrl } from './fixtures/bookingSchool';
import { createCorrectionSchool, type CorrectionSchool } from './fixtures/correctionSchool';

/**
 * Real-Postgres proof of what POST /payments and PUT /payments/:id take
 * (docs/ARCHITECTURE.md §107): the rules of a payment taken while booking
 * (§127), and only what the app knows. The body is PaymentModal's own.
 * Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const NUMBER = 'The payment amount must be a number above 0.';
const LARGE = 'The payment amount is too large.';
const DECIMALS = 'The payment amount can have at most 2 decimals.';
const METHOD = 'The payment method must be one of: cash, credit, zelle, venmo, check, paypal';
const TYPE = 'The payment type must be one of: lesson_payment, package, registration_fee, late_fee, refund, cancellation_fee';
const STATUS = 'The payment status must be confirmed or pending.';
const DATE = 'The payment date must be a real date (YYYY-MM-DD).';

/** Refused by both routes, with the same words. */
const REFUSED: Array<[string, object, string]> = [
  ['-50', { amount: -50 }, NUMBER],
  ['0', { amount: 0 }, NUMBER],
  ['0 as text', { amount: '0' }, NUMBER],
  ['0.00 as text', { amount: '0.00' }, NUMBER],
  ['-50 as text', { amount: '-50' }, NUMBER],
  ['words', { amount: 'abc' }, NUMBER],
  ['1e3 as text', { amount: '1e3' }, NUMBER],
  ['true', { amount: true }, NUMBER],
  ['a list', { amount: [50] }, NUMBER],
  ['an object', { amount: {} }, NUMBER],
  ['too large', { amount: 1e11 }, LARGE],
  ['too large as text', { amount: '10000000000' }, LARGE],
  ['3 decimals', { amount: 1.005 }, DECIMALS],
  ['3 decimals as text', { amount: '20.555' }, DECIMALS],
  ['no such method', { paymentMethod: 'bitcoin' }, METHOD],
  ['an empty method', { paymentMethod: '' }, METHOD],
  ['a method nobody can choose', { paymentMethod: 'debit' }, METHOD],
  ['bsv while BSV is off', { paymentMethod: 'bsv' }, METHOD],
  ['mnee while BSV is off', { paymentMethod: 'mnee' }, METHOD],
  ['no such type', { paymentType: 'banana' }, TYPE],
  ['an empty type', { paymentType: '' }, TYPE],
  ['refunded', { status: 'refunded' }, STATUS],
  ['failed', { status: 'failed' }, STATUS],
  ['no such status', { status: 'paid' }, STATUS],
  ['an empty status', { status: '' }, STATUS],
  ['a day that does not exist', { date: '2026-02-31' }, DATE],
  ['a date that is a word', { date: 'yesterday' }, DATE],
  ['a date that is a number', { date: 20261201 }, DATE],
  ['notes that are no text', { notes: { a: 1 } }, 'The note must be text.'],
  ['a reference that is no text', { referenceNumber: 1042 }, 'The reference number must be text.'],
  ['a reference that is too long', { referenceNumber: 'x'.repeat(101) }, 'The reference number must be 100 characters or fewer.'],
  ['a transaction id that is no text', { bsvTransactionId: 7 }, 'The transaction ID must be text.'],
  ['a transaction id that is too long', { bsvTransactionId: 'x'.repeat(256) }, 'The transaction ID must be 255 characters or fewer.'],
];

describe.runIf(TEST_DATABASE_URL)('real-Postgres: what a payment may be', () => {
  let pool: Pool;
  let appPool: Pool;
  let app: import('express').Express;
  let ledger: typeof import('../services/Ledger').ledger;
  let s: CorrectionSchool;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    ({ ledger } = await import('../services/Ledger'));
    appPool = (await import('../config/database')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL, options: '-c timezone=UTC' });
    s = await createCorrectionSchool(pool, app);
  });
  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await s.removeAll();
    await pool.end();
    await appPool.end();
  });

  /** What PaymentModal sends, empty texts too. */
  const form = (studentId: string, more: object = {}) => ({
    studentId, amount: 120, paymentMethod: 'check', paymentType: 'lesson_payment', date: '2026-12-01', status: 'confirmed', notes: '', referenceNumber: '', ...more,
  });
  const rowOf = async (id: string) =>
    (await pool.query(`SELECT amount, payment_method, payment_type, status, notes, reference_number, bsv_transaction_id, date::text AS day FROM payments WHERE id = $1`, [id])).rows[0];
  const pending = async () => (await s.send('post', '/payments', 'staff', form(await s.student(), { status: 'pending' }))).body.data.id as string;
  /** BSV on, for the methods only: nothing goes to the ledger. */
  const withBsv = () => {
    Object.defineProperty(ledger, 'enabled', { value: true, configurable: true });
    vi.spyOn(ledger, 'recordPayment').mockResolvedValue({ txid: null } as never);
    vi.spyOn(ledger, 'recordTreasurySplit').mockResolvedValue({ txid: null } as never);
    return () => Object.defineProperty(ledger, 'enabled', { value: false, configurable: true });
  };

  describe('POST /payments', () => {
    it.each(REFUSED)('refused: %s', async (_name, more, message) => {
      const studentId = await s.student();
      const before = await s.everything();
      const res = await s.send('post', '/payments', 'staff', form(studentId, more));
      expect([res.status, res.body.error]).toEqual([400, message]);
      expect(await s.everything()).toBe(before);
    });

    it.each([
      ['a student that is no id', { studentId: 'nobody' }, 'A student is needed.'],
      ['a lesson that is no id', { lessonId: 'first' }, 'The lesson is not a valid one.'],
      ['no amount', { amount: null }, 'Missing required fields: amount'],
      ['an empty amount', { amount: '' }, 'Missing required fields: amount'],
    ])('refused: %s', async (_name, more, message) => {
      const res = await s.send('post', '/payments', 'staff', form(await s.student(), more));
      expect([res.status, res.body.error]).toEqual([400, message]);
    });

    it("the form's own body, with every way to pay it shows", async () => {
      for (const paymentMethod of ['cash', 'credit', 'zelle', 'venmo', 'check', 'paypal']) {
        const res = await s.send('post', '/payments', 'staff', form(await s.student(), { paymentMethod }));
        expect(res.status, paymentMethod).toBe(201);
        expect(await rowOf(res.body.data.id)).toEqual({
          amount: '120.00', payment_method: paymentMethod, payment_type: 'lesson_payment', status: 'confirmed', notes: null, reference_number: null, bsv_transaction_id: null, day: '2026-12-01',
        });
      }
    });

    it.each([[0.01, '0.01'], [0.29, '0.29'], [1.1, '1.10'], [9_999_999_999.99, '9999999999.99'], ['12.50', '12.50'], ['80', '80.00']])('%s is saved as %s', async (amount, saved) => {
      const res = await s.send('post', '/payments', 'staff', form(await s.student(), { amount }));
      expect(res.status).toBe(201);
      expect((await rowOf(res.body.data.id)).amount).toBe(saved);
    });

    it('null or left out is not given: cash, a lesson payment, confirmed, the day of the school', async () => {
      const today = (await pool.query(`SELECT (now() AT TIME ZONE 'America/Los_Angeles')::date::text AS day`)).rows[0].day;
      await pool.query(`UPDATE tenant_settings SET timezone = 'America/Los_Angeles' WHERE tenant_id = $1`, [s.tenantId]);
      const empty = { paymentMethod: null, paymentType: null, status: null, date: null, notes: null, referenceNumber: null, bsvTransactionId: null, lessonId: null };
      for (const body of [form(await s.student(), empty), form(await s.student(), { ...empty, date: '', lessonId: '' }), { studentId: await s.student(), amount: 120 }]) {
        const res = await s.send('post', '/payments', 'staff', body);
        expect(res.status).toBe(201);
        expect(await rowOf(res.body.data.id)).toMatchObject({ payment_method: 'cash', payment_type: 'lesson_payment', status: 'confirmed', day: today, notes: null });
      }
    });

    it('BSV and MNEE only when BSV is on', async () => {
      const off = withBsv();
      try {
        for (const paymentMethod of ['bsv', 'mnee']) {
          const res = await s.send('post', '/payments', 'staff', form(await s.student(), { paymentMethod }));
          expect([res.status, (await rowOf(res.body.data.id)).payment_method]).toEqual([201, paymentMethod]);
        }
        const other = await s.send('post', '/payments', 'staff', form(await s.student(), { paymentMethod: 'debit' }));
        expect([other.status, other.body.error]).toEqual([400, `${METHOD}, bsv, mnee`]);
      } finally {
        off();
      }
    });

    it('who may is asked first', async () => {
      expect((await s.send('post', '/payments', 'viewer', form(await s.student(), { amount: -50 }))).status).toBe(403);
      expect((await s.send('post', '/payments', 'instructor', form(await s.student(), { amount: -50 }))).status).toBe(403);
    });
  });

  describe('PUT /payments/:id', () => {
    it.each(REFUSED)('refused on a pending payment: %s', async (_name, more, message) => {
      const id = await pending();
      const before = await s.everything();
      const res = await s.send('put', `/payments/${id}`, 'owner', more);
      expect([res.status, res.body.error]).toEqual([400, message]);
      expect(await s.everything()).toBe(before);
    });

    it('an empty date is refused too: a payment that is there already has one', async () => {
      const res = await s.send('put', `/payments/${await pending()}`, 'owner', { date: '' });
      expect([res.status, res.body.error]).toEqual([400, DATE]);
    });

    it('good values are saved, null is not given, and null still empties a note and a reference', async () => {
      const id = await pending();
      expect((await s.send('put', `/payments/${id}`, 'owner', { amount: '20.50', paymentMethod: 'zelle', date: '2026-12-02', notes: 'later', referenceNumber: ' 77 ' })).status).toBe(200);
      expect(await rowOf(id)).toMatchObject({ amount: '20.50', payment_method: 'zelle', status: 'pending', day: '2026-12-02', notes: 'later', reference_number: '77' });
      expect((await s.send('put', `/payments/${id}`, 'owner', { amount: null, paymentMethod: null, date: null, status: null, notes: null, referenceNumber: null })).status).toBe(200);
      expect(await rowOf(id)).toMatchObject({ amount: '20.50', payment_method: 'zelle', status: 'pending', day: '2026-12-02', notes: null, reference_number: null });
      expect((await s.send('put', `/payments/${id}`, 'owner', { status: 'confirmed' })).status).toBe(200);
    });

    it('a confirmed payment: still the 409, with a value that would do', async () => {
      const id = (await s.send('post', '/payments', 'staff', form(await s.student()))).body.data.id;
      for (const body of [{ amount: 10 }, { status: 'pending' }, { date: '2026-12-02' }, { paymentMethod: 'cash' }]) {
        expect((await s.send('put', `/payments/${id}`, 'owner', body)).status, JSON.stringify(body)).toBe(409);
      }
      expect((await s.send('put', `/payments/${id}`, 'staff', { amount: -50 })).status).toBe(403);
    });
  });
});
