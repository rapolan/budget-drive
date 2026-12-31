import type { Pool } from 'pg';
import jwt from 'jsonwebtoken';

/**
 * Fake schools and people for the Team page's and the calendar link's
 * real-database tests (docs/ARCHITECTURE.md §72 and §93).
 */
let serial = 0;
const unique = (label: string) => `team-${label}-${Date.now()}-${process.pid}-${++serial}`;

export interface TeamPerson { id: string; email: string; fullName: string; phone: string }

export function teamSchools(pool: Pool) {
  const schools: string[] = [];
  const emails: string[] = [];
  const id = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rows[0].id as string;

  return {
    async school(): Promise<string> {
      const slug = unique('school');
      const tenantId = await id(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $1, 'team@example.com', 'active', 'basic') RETURNING id`,
        [slug]
      );
      await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`, [tenantId, slug]);
      schools.push(tenantId);
      return tenantId;
    },
    /** Somebody with a filled-in account and an active membership. */
    async person(tenantId: string, role: string, instructorId: string | null = null): Promise<TeamPerson> {
      const email = `${unique(role)}@example.com`;
      const fullName = `Fake ${role} ${serial}`;
      const phone = `555-01${String(serial % 100).padStart(2, '0')}`;
      emails.push(email);
      const userId = await id(
        `INSERT INTO users (email, password_hash, full_name, phone, profile_photo_url, email_verified, last_login_at)
         VALUES ($1, repeat('x', 60), $2, $3, 'https://example.com/fake.png', true, NOW()) RETURNING id`,
        [email, fullName, phone]
      );
      await pool.query(
        `INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, instructor_id) VALUES ($1, $2, $3, 'active', $4)`,
        [userId, tenantId, role, instructorId]
      );
      return { id: userId, email, fullName, phone };
    },
    newEmail(): string {
      const email = `${unique('new')}@example.com`;
      emails.push(email);
      return email;
    },
    instructor: (tenantId: string) =>
      id(
        `INSERT INTO instructors (tenant_id, full_name, email, phone, hire_date, status)
         VALUES ($1, 'Fake Instructor', $2, '555-0100', '2026-01-01', 'active') RETURNING id`,
        [tenantId, `${unique('i')}@example.com`]
      ),
    /** The header of a session that was opened now. */
    async session(person: { id: string; email: string }, tenantId: string): Promise<{ Authorization: string }> {
      const { rows } = await pool.query('SELECT token_version FROM users WHERE id = $1', [person.id]);
      const claims = { userId: person.id, tenantId, email: person.email, role: 'staff', tv: rows[0].token_version };
      return { Authorization: `Bearer ${jwt.sign(claims, process.env.JWT_SECRET!, { expiresIn: '1h' })}` };
    },
    async remove(): Promise<void> {
      await pool.query('DELETE FROM user_tenant_memberships WHERE tenant_id = ANY($1)', [schools]);
      await pool.query('DELETE FROM instructors WHERE tenant_id = ANY($1)', [schools]);
      await pool.query('DELETE FROM users WHERE email = ANY($1)', [emails]);
      await pool.query('DELETE FROM tenant_settings WHERE tenant_id = ANY($1)', [schools]);
      await pool.query('DELETE FROM tenants WHERE id = ANY($1)', [schools]);
    },
  };
}
