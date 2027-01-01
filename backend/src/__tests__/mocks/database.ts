import { vi } from 'vitest';

/**
 * Shared mock for `query()` from `config/database`. Import and register
 * with `vi.mock('../../config/database', () => ({ query: mockQuery }))`
 * at the top of a test file (before any service import), then configure
 * return values per-test with `mockQuery.mockResolvedValueOnce(...)`.
 */
export const mockQuery = vi.fn();

export const resetMockQuery = () => {
  mockQuery.mockReset();
  mockCars.active = [];
  mockCars.lessons = [];
};

/**
 * The school's cars and the lessons that have one (services/bookingCars.ts):
 * none, unless a test fills them in.
 */
export const mockCars = {
  active: [] as { id: string; ownership_type: string; owner_instructor_id: string | null }[],
  lessons: [] as { id: string; vehicle_id: string; date: string; start_time: string; end_time: string }[],
};

/**
 * `query()` for the search and for booking: reads of the cars are answered from
 * mockCars, and every other query takes the next answer queued on mockQuery.
 */
export const mockQueryWithCars = async (sql: string, params?: unknown[]) => {
  if (sql.includes("status = 'active' ORDER BY created_at, id")) return queryResult(mockCars.active);
  if (sql.includes('vehicle_id IS NOT NULL')) return queryResult(mockCars.lessons);
  if (sql.startsWith('SELECT instructor_id, vehicle_id FROM lessons')) return queryResult([]);
  return mockQuery(sql, params);
};

/** `query()` for a school without any hours from another school (§123): those reads find nothing, the rest is queued on mockQuery. */
export const mockQueryNoHoursElsewhere = async (sql: string, params?: unknown[]) =>
  sql.includes('FROM other_school_hours') ? queryResult([]) : mockQuery(sql, params);

export const queryResult = (rows: any[]) => ({
  rows,
  rowCount: rows.length,
});

/**
 * requireRole's fresh membership lookup - the first `query()` a gated route
 * makes, before any validator or handler. Queue it before the handler's own
 * results: `mockRoleLookup('staff')`.
 */
export const mockRoleLookup = (role: string) =>
  mockQuery.mockResolvedValueOnce(queryResult([{ role, status: 'active' }]));

/** Matches the SQL of that lookup, to tell it apart from handler queries. */
export const ROLE_LOOKUP_SQL = /FROM user_tenant_memberships/;

/**
 * Shared mock for `getClient()` from `config/database`, used by services
 * that run a real BEGIN/COMMIT transaction (e.g. studentGuardianService's
 * primary-guardian promotion). Register alongside mockQuery:
 * `vi.mock('../../config/database', () => ({ query: mockQuery, getClient: mockGetClient }))`
 * then configure `mockClientQuery.mockResolvedValueOnce(...)` per-call in
 * BEGIN/UPDATE/UPDATE/COMMIT order.
 */
export const mockClientQuery = vi.fn();
export const mockClientRelease = vi.fn();
export const mockGetClient = vi.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));

export const resetMockClient = () => {
  mockClientQuery.mockReset();
  mockClientRelease.mockReset();
  mockGetClient.mockClear();
};

/**
 * `query()` of the transaction that completes a program or issues a certificate
 * (services/programRecords.ts, §125): BEGIN/COMMIT/ROLLBACK and the audit line
 * answer themselves, no lesson was given here or at another school, and every
 * other query takes the next answer queued on mockQuery.
 */
export const mockRecordQuery = async (sql: string, params?: unknown[]) =>
  /^(BEGIN|COMMIT|ROLLBACK)$|INSERT INTO audit_log|^SELECT duration, lesson_type, status FROM lessons/.test(sql.trim())
    ? queryResult([])
    : mockQueryNoHoursElsewhere(sql, params);

export const mockRecordGetClient = async () => ({ query: mockRecordQuery, release: () => undefined });

/**
 * `getClient()` for the booking and marking transactions (services/bookingLocks.ts,
 * lessonService's markLesson), in tests that queue answers on mockQuery in call
 * order: BEGIN, savepoints, the locks, the lesson's line in audit_log and COMMIT/ROLLBACK
 * answer themselves, the locked re-read of the lesson repeats
 * the first read, and every other query takes the next queued answer.
 */
export const mockBookingGetClient = async () => ({
  query: async (sql: string, params?: unknown[]) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$|SAVEPOINT|pg_advisory_xact_lock|FOR KEY SHARE$|INSERT INTO audit_log/.test(sql)) return queryResult([]);
    // The program is still active when the booking looks once more (§106).
    if (/^SELECT status FROM enrollments .* FOR SHARE$/.test(sql)) return queryResult([{ status: 'active' }]);
    if (/FOR UPDATE OF l$/.test(sql.trim())) {
      const firstRead = mockQuery.mock.calls.findLastIndex(([text]) => String(text).includes('existing_date_text'));
      return mockQuery.mock.results[firstRead].value;
    }
    return mockQueryWithCars(sql, params);
  },
  release: () => undefined,
});

/**
 * `getClient()` for the transactions that save a payment (paymentService,
 * feeFlagService): BEGIN/COMMIT/ROLLBACK and the payment's line in audit_log
 * answer themselves, every other query takes the next answer queued on mockQuery.
 */
export const mockPaymentGetClient = async () => ({
  query: async (sql: string, params?: unknown[]) =>
    /^(BEGIN|COMMIT|ROLLBACK)$|INSERT INTO audit_log/.test(sql.trim()) ? queryResult([]) : mockQuery(sql, params),
  release: () => undefined,
});

/**
 * `getClient()` for a change that takes an owner away (userService, §72):
 * BEGIN/COMMIT/ROLLBACK and the lock on the owners answer themselves, the
 * membership that is read again repeats the first read, and every other query
 * takes the next answer queued on mockQuery.
 */
export const mockOwnersGetClient = async () => ({
  query: async (sql: string, params?: unknown[]) => {
    if (/^(BEGIN|COMMIT|ROLLBACK)$|FOR NO KEY UPDATE$/.test(sql.trim())) return queryResult([]);
    if (/^SELECT role, (status, )?instructor_id FROM user_tenant_memberships/.test(sql.trim())) {
      const firstRead = mockQuery.mock.calls.findLastIndex(([text]) => text === sql);
      return mockQuery.mock.results[firstRead].value;
    }
    return mockQuery(sql, params);
  },
  release: () => undefined,
});
