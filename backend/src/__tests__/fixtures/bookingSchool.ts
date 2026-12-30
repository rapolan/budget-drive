import type { Pool } from 'pg';
import { removePayments } from './removePayments';

/** Small fake schools for the real-database booking tests (docs/ARCHITECTURE.md §106). */
export function parseDbUrl(url: string) {
  const u = new URL(url);
  return {
    DB_HOST: u.hostname,
    DB_PORT: u.port || '5432',
    DB_NAME: u.pathname.replace(/^\//, ''),
    DB_USER: decodeURIComponent(u.username),
    DB_PASSWORD: decodeURIComponent(u.password),
  };
}

let serial = 0;
const unique = (label: string) => `${label}-${Date.now()}-${process.pid}-${++serial}`;

export interface BookingSchool {
  tenantId: string;
  /** Open every day 06:00-22:00 unless `hours` says otherwise. */
  instructor(hours?: Array<{ day?: number; from: string; to: string; max?: number | null }>): Promise<string>;
  student(): Promise<string>;
  /** An active school car, unless `c` says otherwise. */
  car(c?: { owner?: string; type?: 'school_owned' | 'instructor_owned' | 'leased'; status?: 'active' | 'maintenance' | 'inactive' | 'retired' }): Promise<string>;
  lesson(l: { instructorId: string; studentId: string; date: string; from: string; to: string; vehicleId?: string | null; status?: string }): Promise<string>;
  timeOff(t: { instructorId: string; first: string; last: string; from?: string; to?: string; approved?: boolean }): Promise<string>;
  /** Lessons that hold their time, as plain text. */
  live(date: string): Promise<Array<{ id: string; instructor_id: string; student_id: string; vehicle_id: string | null; start: string; end: string }>>;
  remove(): Promise<void>;
}

export async function createBookingSchool(
  pool: Pool,
  settings: { timezone?: string; buffer?: number; backToBack?: boolean; maxPerDay?: number; perStudent?: number } = {}
): Promise<BookingSchool> {
  const id = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0].id as string;
  const slug = unique('booking');
  const tenantId = await id(
    `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $1, 'booking@example.com', 'active', 'basic') RETURNING id`,
    [slug]
  );
  await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone, max_lessons_per_student_per_day) VALUES ($1, $2, $3, $4)`, [
    tenantId, slug, settings.timezone ?? 'America/Los_Angeles', settings.perStudent ?? 9,
  ]);
  await pool.query(
    `INSERT INTO scheduling_settings (tenant_id, buffer_time_between_lessons, allow_back_to_back_lessons, default_max_students_per_day)
     VALUES ($1, $2, $3, $4)`,
    [tenantId, settings.buffer ?? 30, settings.backToBack ?? false, settings.maxPerDay ?? 9]
  );

  const enrollments = new Map<string, string>();
  return {
    tenantId,
    async instructor(hours = [{ from: '06:00', to: '22:00' }]) {
      const instructorId = await id(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status, zip_code)
         VALUES ($1, 'Fake Instructor', $2, '555-0100', '2026-01-01', 'active', '92101') RETURNING id`,
        [tenantId, `${unique('i')}@example.com`]
      );
      for (const h of hours) {
        for (const day of h.day === undefined ? [0, 1, 2, 3, 4, 5, 6] : [h.day]) {
          await pool.query(
            `INSERT INTO instructor_availability (instructor_id, tenant_id, day_of_week, start_time, end_time, is_active, max_students)
             VALUES ($1, $2, $3, $4, $5, true, $6)`,
            [instructorId, tenantId, day, h.from, h.to, h.max ?? null]
          );
        }
      }
      return instructorId;
    },
    async student() {
      const studentId = await id(
        `INSERT INTO students (tenant_id, full_name, first_name, last_name, email, date_of_birth, zip_code)
         VALUES ($1, 'Fake Student', 'Fake', 'Student', $2, '2000-01-01', '92101') RETURNING id`,
        [tenantId, `${unique('s')}@example.com`]
      );
      enrollments.set(studentId, await id(
        `INSERT INTO enrollments (tenant_id, student_id, program_type, status, hours_required)
         VALUES ($1, $2, 'driver_training', 'active', 30) RETURNING id`,
        [tenantId, studentId]
      ));
      return studentId;
    },
    car: ({ owner, type = owner ? 'instructor_owned' : 'school_owned', status = 'active' } = {}) => id(
      `INSERT INTO vehicles (tenant_id, ownership_type, owner_instructor_id, make, model, year, license_plate, registration_expiration, insurance_expiration, status)
       VALUES ($1, $3, $4, 'Toyota', 'Corolla', 2024, $2, '2030-01-01', '2030-01-01', $5) RETURNING id`,
      [tenantId, unique('').slice(-20), type, owner ?? null, status]
    ),
    lesson: (l) => id(
      `INSERT INTO lessons (tenant_id, instructor_id, vehicle_id, date, start_time, end_time, duration, lesson_type, cost, enrollment_id, status)
       VALUES ($1, $2, $3, $4, $5::time, $6::time, EXTRACT(EPOCH FROM ($6::time - $5::time)) / 60, 'behind_wheel', 0, $7, $8) RETURNING id`,
      [tenantId, l.instructorId, l.vehicleId ?? null, l.date, l.from, l.to, enrollments.get(l.studentId), l.status ?? 'scheduled']
    ),
    timeOff: (t) => id(
      `INSERT INTO instructor_time_off (tenant_id, instructor_id, start_date, end_date, start_time, end_time, reason, is_approved)
       VALUES ($1, $2, $3, $4, $5, $6, 'personal', $7) RETURNING id`,
      [tenantId, t.instructorId, t.first, t.last, t.from ?? null, t.to ?? null, t.approved ?? true]
    ),
    async live(date) {
      const { rows } = await pool.query(
        `SELECT l.id, l.instructor_id, e.student_id, l.vehicle_id, to_char(l.start_time, 'HH24:MI') AS start, to_char(l.end_time, 'HH24:MI') AS end
           FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id
          WHERE l.tenant_id = $1 AND l.date = $2 AND l.status NOT IN ('cancelled', 'no_show')
          ORDER BY l.start_time, l.id`,
        [tenantId, date]
      );
      return rows;
    },
    async remove() {
      await removePayments(pool, tenantId);
      await pool.query('DELETE FROM notification_queue WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM lessons WHERE tenant_id = $1', [tenantId]);
      await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    },
  };
}
