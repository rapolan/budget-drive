import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';

/**
 * Every statement in the source that writes to payments. Each one here has its
 * line in audit_log (docs/ARCHITECTURE.md §107), or a reason why not. A new one
 * fails this test: write its line with paymentAudit.ts, in the same
 * transaction, test it in paymentLogbookRealDb, and put it on the list.
 */
const KNOWN: Record<string, string[]> = {
  // insertPayment, updatePayment, markPaymentAsReceived, insertCorrectedPaymentTx.
  'backend/src/services/paymentService.ts': ['INSERT', 'UPDATE', 'UPDATE', 'INSERT'],
  // Fake data for a database on this computer. No line.
  'backend/database/seeds/001_budget_driving_school.sql': ['INSERT', 'INSERT'],
  'frontend/e2e-screenshots/booking-payment-fill.sql': ['INSERT'],
  'frontend/e2e-screenshots/booking-phone-fill.sql': ['INSERT'],
  'frontend/e2e-screenshots/booking-several-fill.sql': ['INSERT'],
  'frontend/e2e-screenshots/fees-part-2-fill.sql': ['INSERT'],
  'frontend/e2e-screenshots/payments-locked-fill.sql': ['INSERT'],
};

const TABLE = String.raw`(?:ONLY\s+)?(?:"?public"?\s*\.\s*)?"?payments"?(?![\w"])`;
const WRITES = new RegExp(
  [
    String.raw`\b(INSERT)\s+INTO\s+${TABLE}`, String.raw`\b(UPDATE)\s+${TABLE}`, String.raw`\b(DELETE)\s+FROM\s+${TABLE}`,
    String.raw`\b(MERGE)\s+INTO\s+${TABLE}`, String.raw`\b(TRUNCATE)\s+(?!ON\b)(?:TABLE\s+)?[^;'"\x60]*?\bpayments\b`, String.raw`\b(COPY)\s+${TABLE}`,
  ].join('|'),
  'gi'
);
/** Comments out: they may talk about a write. */
const withoutComments = (text: string, file: string) =>
  file.endsWith('.sql') ? text.replace(/--.*$/gm, '') : text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(?:\/\/|#).*$/gm, '');
const writesIn = (text: string, file = 'x.ts') =>
  [...withoutComments(text, file).matchAll(WRITES)].map((m) => m.slice(1).find(Boolean)!.toUpperCase());

const ROOT = path.resolve(__dirname, '../../..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  if (['node_modules', 'dist', '.git', '__tests__', 'coverage'].includes(name)) return [];
  return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx|js|mjs|cjs|sql|sh|ps1)$/.test(name) ? [full] : [];
});

describe('writes to payments', () => {
  it('are the ones on the list, and no others', () => {
    const found: Record<string, string[]> = {};
    for (const file of [...files(path.join(ROOT, 'backend')), ...files(path.join(ROOT, 'frontend')), ...files(path.join(ROOT, 'ops'))]) {
      const writes = writesIn(readFileSync(file, 'utf8'), file);
      if (writes.length > 0) found[path.relative(ROOT, file).split(path.sep).join('/')] = writes;
    }
    expect(found).toEqual(KNOWN);
  });

  it('are found however they are written', () => {
    for (const sql of [
      'insert into payments (id)', 'INSERT INTO\n   public.payments', 'UPDATE payments p SET', 'UPDATE ONLY "public"."payments" SET', 'delete from payments',
      'DELETE FROM ONLY payments USING x', 'MERGE INTO payments p', 'TRUNCATE students, payments', 'TRUNCATE TABLE payments CASCADE', 'COPY payments FROM STDIN',
    ]) expect([sql, writesIn(sql)]).toEqual([sql, [sql.split(/\s/)[0].toUpperCase()]]);
    for (const other of ['INSERT INTO payment_adjustments', 'UPDATE payments_old SET', 'SELECT * FROM payments FOR UPDATE OF p', '// DELETE FROM payments', 'BEFORE UPDATE ON payments']) {
      expect([other, writesIn(other)]).toEqual([other, []]);
    }
  });
});
