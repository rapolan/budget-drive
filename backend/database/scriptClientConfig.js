/**
 * Connection settings for operator scripts run by hand against a database
 * (bootstrap-first-tenant.js).
 *
 * `options: '-c timezone=UTC'` matches the app's own pool
 * (backend/src/config/database.ts, docs/ARCHITECTURE.md section 45): every
 * `timestamp without time zone` column stores UTC wall-clock. Without it,
 * NOW() / DEFAULT now() in a script's session uses the Postgres SERVER's
 * own default zone, so a script run against a non-UTC server writes
 * created_at / onboarding_completed_at hours off from everything the app
 * writes (fix/go-live-bootstrap). Kept in its own module so a test can load
 * it without running a script's main().
 */
function scriptClientConfig(env = process.env) {
  return {
    host: env.DB_HOST || 'localhost',
    port: env.DB_PORT ? parseInt(env.DB_PORT, 10) : 5432,
    user: env.DB_USER || 'postgres',
    password: env.DB_PASSWORD,
    database: env.DB_NAME || 'driving_school',
    options: '-c timezone=UTC',
  };
}

module.exports = { scriptClientConfig };
