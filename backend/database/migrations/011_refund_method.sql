-- How a refund was paid back (feat/drop-student-balance-box,
-- docs/ARCHITECTURE.md §67 "Refund credit").
--
-- payment_adjustments (migration 007) records WHAT was refunded and WHY,
-- but not HOW the school gave the money back (cash, check, Zelle...). The
-- "Refund credit" action asks for it per payment, defaulting to the
-- original payment's method, so the column holds exactly the same values
-- payments.payment_method allows (payments_payment_method_check in
-- 001_baseline.sql; the TypeScript list is backend/src/utils/paymentMethods.ts).
--
-- Nullable on purpose:
--   * every row written before this migration stays NULL - no backfill,
--     the history shows "Method not recorded" for those;
--   * a void never has a method (nothing is paid back by a void - it says
--     the payment never really happened).
-- The service requires a method on every NEW refund row (400 otherwise).
--
-- ADD COLUMN is DDL, not a row UPDATE, so the append-only triggers on
-- payment_adjustments (payment_adjustments_no_update / _no_delete, migration
-- 007) are untouched: inserts still work, UPDATE and DELETE are still
-- rejected. The ledger hash payload is unchanged (it never covered the
-- method), so every existing row's hash still verifies.

ALTER TABLE payment_adjustments
  ADD COLUMN refund_method text;

ALTER TABLE payment_adjustments
  ADD CONSTRAINT payment_adjustments_refund_method_check
    CHECK (
      refund_method IS NULL
      OR (
        adjustment_type = 'refund'
        AND refund_method IN (
          'bsv', 'mnee', 'stripe_card', 'paypal', 'cash',
          'check', 'debit', 'credit', 'venmo', 'zelle'
        )
      )
    );

-- Rollback note (manual - this repo has no down-migration tooling):
--   ALTER TABLE payment_adjustments DROP CONSTRAINT IF EXISTS payment_adjustments_refund_method_check;
--   ALTER TABLE payment_adjustments DROP COLUMN IF EXISTS refund_method;
--   DELETE FROM schema_migrations WHERE filename = '011_refund_method.sql';
-- Dropping the column loses how each refund was paid back; only safe before
-- any refund has been recorded with a method.
