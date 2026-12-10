-- Each fee flag records who it is owed to (feat/roles-model,
-- docs/ARCHITECTURE.md §72).
--
-- Until now every read used the school's CURRENT
-- tenant_settings.cancellation_fee_payee, so changing that setting silently
-- changed who every old flag was owed to. From here on:
--   * a new flag takes the setting at the moment it is created;
--   * every read, and every action (instructor "Paid to me", office Mark
--     paid / record payment), uses the flag's own payee - never the current
--     setting.
--
-- Backfill for existing rows:
--   * a flag with a linked school payment record (paid_payment_id) -> 'school'
--     (the school recorded the money, so it was owed to the school);
--   * every other flag -> the tenant's current cancellation_fee_payee
--     (the only record there is), 'instructor' if the tenant has no settings
--     row (the column default in tenant_settings).
--
-- The per-tenant counts are printed (RAISE NOTICE) before the backfill, so
-- whoever applies this sees exactly what each school's flags got. The same
-- report as a read-only query, to run BEFORE applying:
--
--   SELECT ff.tenant_id,
--          count(*)                                                        AS total_flags,
--          count(*) FILTER (WHERE ff.paid_payment_id IS NOT NULL
--                              OR ts.cancellation_fee_payee = 'school')     AS will_be_school,
--          count(*) FILTER (WHERE ff.paid_payment_id IS NULL
--                              AND COALESCE(ts.cancellation_fee_payee, 'instructor') = 'instructor')
--                                                                          AS will_be_instructor,
--          count(*) FILTER (WHERE ff.paid_payment_id IS NOT NULL)          AS with_payment_record
--     FROM fee_flags ff
--     LEFT JOIN tenant_settings ts ON ts.tenant_id = ff.tenant_id
--    GROUP BY ff.tenant_id ORDER BY ff.tenant_id;
--
-- Add, backfill and NOT NULL happen in one transaction.

BEGIN;

ALTER TABLE fee_flags ADD COLUMN payee text;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT ff.tenant_id,
           count(*) AS total_flags,
           count(*) FILTER (WHERE ff.paid_payment_id IS NOT NULL
                               OR ts.cancellation_fee_payee = 'school') AS will_be_school,
           count(*) FILTER (WHERE ff.paid_payment_id IS NULL
                               AND COALESCE(ts.cancellation_fee_payee, 'instructor') = 'instructor') AS will_be_instructor,
           count(*) FILTER (WHERE ff.paid_payment_id IS NOT NULL) AS with_payment_record
      FROM fee_flags ff
      LEFT JOIN tenant_settings ts ON ts.tenant_id = ff.tenant_id
     GROUP BY ff.tenant_id
     ORDER BY ff.tenant_id
  LOOP
    RAISE NOTICE 'fee_flags.payee backfill: tenant % - % flags, % school, % instructor, % with a payment record',
      r.tenant_id, r.total_flags, r.will_be_school, r.will_be_instructor, r.with_payment_record;
  END LOOP;
END;
$$;

UPDATE fee_flags ff
   SET payee = CASE
                 WHEN ff.paid_payment_id IS NOT NULL THEN 'school'
                 ELSE COALESCE((SELECT ts.cancellation_fee_payee FROM tenant_settings ts
                                 WHERE ts.tenant_id = ff.tenant_id), 'instructor')
               END;

ALTER TABLE fee_flags ALTER COLUMN payee SET NOT NULL;
ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_payee_check CHECK (payee IN ('instructor', 'school'));

-- "Paid to instructor" only ever applies to a flag owed to the instructor.
ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_paid_to_instructor_payee
  CHECK (status <> 'paid_to_instructor' OR payee = 'instructor');

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling):
--   ALTER TABLE fee_flags DROP CONSTRAINT IF EXISTS fee_flags_paid_to_instructor_payee,
--     DROP CONSTRAINT IF EXISTS fee_flags_payee_check, DROP COLUMN IF EXISTS payee;
--   DELETE FROM schema_migrations WHERE filename = '014_fee_flag_payee.sql';
-- Dropping the column loses who each flag was owed to; reads would go back
-- to the current setting.
