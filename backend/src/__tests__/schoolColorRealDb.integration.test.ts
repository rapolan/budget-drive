import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * PUT /tenant/settings checks the school color (docs/ARCHITECTURE.md section
 * 99), through the real route and a real database: a color that isn't a
 * complete #RRGGBB is a 400 that changes nothing. The Branding box used to
 * save a half-typed "#3". Body = what Settings > Branding sends
 * ({ logoUrl, primaryColor }). Fake data only; gated on TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const PASSWORD_HASH = '$2b$10$' + 'x'.repeat(53);
const URL_PATH = '/api/v1/tenant/settings';

describe.skipIf(!TEST_DATABASE_URL)('real-Postgres: the school color', () => {
  let pool: Pool;
  let app: import('express').Express;
  const stamp = Date.now();
  const tenants: string[] = [];
  const users: string[] = [];
  let mine: { id: string; owner: string; admin: string };
  let other: { id: string; owner: string; admin: string };

  async function makeSchool(label: string) {
    const id = (
      await pool.query(
        `INSERT INTO tenants (name, slug, email, status, plan_tier) VALUES ($1, $2, $3, 'active', 'basic') RETURNING id`,
        [`Color ${label} School`, `color-${label}-${stamp}`, `color-${label}-${stamp}@example.com`]
      )
    ).rows[0].id as string;
    tenants.push(id);
    await pool.query(`INSERT INTO tenant_settings (tenant_id, business_name, timezone) VALUES ($1, $2, 'America/Los_Angeles')`, [
      id,
      `Color ${label} School`,
    ]);
    const login = async (role: string) => {
      const email = `color-${label}-${role}-${stamp}@example.com`;
      const userId = (
        await pool.query(`INSERT INTO users (email, password_hash, full_name) VALUES ($1, $2, $3) RETURNING id`, [email, PASSWORD_HASH, `Color ${role}`])
      ).rows[0].id as string;
      users.push(userId);
      await pool.query(`INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status) VALUES ($1, $2, $3, 'active')`, [userId, id, role]);
      return jwt.sign({ userId, tenantId: id, email, role, tv: 0 }, JWT_SECRET, { expiresIn: '1h' });
    };
    return { id, owner: await login('owner'), admin: await login('admin') };
  }

  const row = async (tenantId: string) => (await pool.query(`SELECT * FROM tenant_settings WHERE tenant_id = $1`, [tenantId])).rows[0];
  const put = (token: string, body: object) => request(app).put(URL_PATH).set('Authorization', `Bearer ${token}`).send(body);

  beforeAll(async () => {
    const u = new URL(TEST_DATABASE_URL as string);
    process.env.DB_HOST = u.hostname;
    process.env.DB_PORT = u.port || '5432';
    process.env.DB_NAME = u.pathname.replace(/^\//, '');
    process.env.DB_USER = decodeURIComponent(u.username);
    process.env.DB_PASSWORD = decodeURIComponent(u.password);
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    app = (await import('../app')).default;
    mine = await makeSchool('mine');
    other = await makeSchool('other');
  });

  beforeEach(async () => {
    await pool.query(`UPDATE tenant_settings SET primary_color = '#059669', logo_url = NULL WHERE tenant_id = ANY($1)`, [tenants]);
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(`DELETE FROM user_tenant_memberships WHERE tenant_id = ANY($1)`, [tenants]);
    await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [tenants]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [users]);
    await pool.end();
  });

  it.each([['#3'], ['red'], ['#12345G'], [123456], [''], ['#3B82F6FF'], [['#3B82F6']]])(
    '%j is refused with a plain message and the row is unchanged',
    async (primaryColor) => {
      const before = await row(mine.id);
      const res = await put(mine.owner, { logoUrl: 'https://example.com/new-logo.png', primaryColor });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Brand color must be # and 6 characters (0-9, A-F), like #3B82F6.');
      expect(await row(mine.id)).toEqual(before);
    }
  );

  it('a complete color saves, for this school only', async () => {
    const otherBefore = await row(other.id);
    const res = await put(mine.owner, { logoUrl: '', primaryColor: '#FACC15' });
    expect(res.status).toBe(200);
    expect(res.body.data.primaryColor).toBe('#FACC15');
    expect((await row(mine.id)).primary_color).toBe('#FACC15');
    expect(await row(other.id)).toEqual(otherBefore);
  });

  it.each([
    ['absent', { businessTagline: 'Drive safe' }],
    ['null (not provided)', { businessTagline: 'Drive safe', primaryColor: null }],
  ])('%s leaves the color unchanged and saves the rest', async (_label, body) => {
    const res = await put(mine.owner, body);
    expect(res.status).toBe(200);
    expect(await row(mine.id)).toMatchObject({ primary_color: '#059669', business_tagline: 'Drive safe' });
  });

  it('is still owner-only: an admin gets 403 and nothing changes', async () => {
    const before = await row(mine.id);
    const res = await put(mine.admin, { logoUrl: '', primaryColor: '#FACC15' });
    expect(res.status).toBe(403);
    expect(await row(mine.id)).toEqual(before);
  });
});
