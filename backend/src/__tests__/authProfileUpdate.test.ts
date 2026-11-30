import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

// PATCH /api/v1/auth/me - the self-service profile update. It may change
// ONLY the caller's own full_name and phone. The target user id and tenant
// always come from the verified JWT, never the body.

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-aaa';
const USER_ID = 'user-self';

function token(overrides: Record<string, unknown> = {}) {
  return jwt.sign(
    { userId: USER_ID, tenantId: TENANT_ID, email: 'self@example.com', role: 'instructor', ...overrides },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function currentUserRow(overrides: Record<string, unknown> = {}) {
  return {
    id: USER_ID,
    email: 'self@example.com',
    full_name: 'Sam Rivera',
    phone: null,
    profile_photo_url: null,
    email_verified: true,
    last_login_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    role: 'instructor',
    membership_status: 'active',
    instructor_id: null,
    ...overrides,
  };
}

async function patchMe(body: unknown, authToken: string | null = token()) {
  const { default: app } = await import('../app');
  const req = request(app).patch('/api/v1/auth/me');
  if (authToken) req.set('Authorization', `Bearer ${authToken}`);
  return req.send(body as object);
}

describe('PATCH /api/v1/auth/me', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('updates the caller\'s own name and phone, trimmed, and returns the refreshed user in the standard envelope', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ id: USER_ID }])) // UPDATE ... RETURNING id
      .mockResolvedValueOnce(queryResult([currentUserRow({ full_name: "Mary-Jane O'Brien", phone: '(619) 555-0100' })]));

    const res = await patchMe({ fullName: "  Mary-Jane O'Brien  ", phone: ' (619) 555-0100 ' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      message: 'Profile updated',
      data: { id: USER_ID, fullName: "Mary-Jane O'Brien", phone: '(619) 555-0100', role: 'instructor' },
    });

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('UPDATE users');
    // user id and tenant come from the JWT; then the trimmed name and phone
    expect(params).toEqual([USER_ID, TENANT_ID, "Mary-Jane O'Brien", '(619) 555-0100']);
  });

  it('accepts accented, non-Latin and exactly-100-character names', async () => {
    for (const name of ['José Núñez-Peña', '李小龍', 'Zoë "ZZ" Müller', 'a'.repeat(100)]) {
      resetMockQuery();
      mockQuery
        .mockResolvedValueOnce(queryResult([{ id: USER_ID }]))
        .mockResolvedValueOnce(queryResult([currentUserRow({ full_name: name })]));

      const res = await patchMe({ fullName: name });

      expect(res.status, name).toBe(200);
      expect(mockQuery.mock.calls[0][1][2]).toBe(name);
    }
  });

  it('leaves phone untouched when it is not sent, and clears it when sent as null or blank', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ id: USER_ID }])).mockResolvedValueOnce(queryResult([currentUserRow()]));
    await patchMe({ fullName: 'Sam Rivera' });
    expect(mockQuery.mock.calls[0][0]).not.toContain('phone');
    expect(mockQuery.mock.calls[0][1]).toEqual([USER_ID, TENANT_ID, 'Sam Rivera']);

    for (const phone of [null, '   ']) {
      resetMockQuery();
      mockQuery.mockResolvedValueOnce(queryResult([{ id: USER_ID }])).mockResolvedValueOnce(queryResult([currentUserRow()]));
      await patchMe({ fullName: 'Sam Rivera', phone });
      expect(mockQuery.mock.calls[0][0]).toContain('phone = $4');
      expect(mockQuery.mock.calls[0][1]).toEqual([USER_ID, TENANT_ID, 'Sam Rivera', null]);
    }
  });

  it.each(['owner', 'admin', 'staff', 'instructor'])('is available to the %s role', async (role) => {
    mockQuery.mockResolvedValueOnce(queryResult([{ id: USER_ID }])).mockResolvedValueOnce(queryResult([currentUserRow({ role })]));

    const res = await patchMe({ fullName: 'Sam Rivera' }, token({ role }));

    expect(res.status).toBe(200);
  });

  it.each([
    ['email', { email: 'attacker@example.com' }],
    ['role', { role: 'owner' }],
    ['tenantId', { tenantId: 'tenant-bbb' }],
    ['tenant_id', { tenant_id: 'tenant-bbb' }],
    ['userId', { userId: 'someone-else' }],
    ['id', { id: 'someone-else' }],
    ['membershipStatus', { membershipStatus: 'active' }],
  ])('rejects a body carrying "%s" with 400 and changes nothing', async (field, extra) => {
    const res = await patchMe({ fullName: 'Sam Rivera', ...extra });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toContain(field);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('only ever updates the id from the token, even when the body names another user', async () => {
    const res = await patchMe({ fullName: 'Sam Rivera', userId: 'victim-user' });

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each([
    ['missing name', {}],
    ['empty name', { fullName: '' }],
    ['whitespace-only name', { fullName: '   \t ' }],
    ['null name', { fullName: null }],
    ['non-string name', { fullName: 42 }],
    ['101-character name', { fullName: 'a'.repeat(101) }],
    ['control characters', { fullName: 'Sam\u0000Rivera' }],
    ['phone too long', { fullName: 'Sam Rivera', phone: '1'.repeat(21) }],
    ['phone with letters', { fullName: 'Sam Rivera', phone: 'call me' }],
    ['non-string phone', { fullName: 'Sam Rivera', phone: 5551234 }],
  ])('rejects %s with 400 and writes nothing', async (_label, body) => {
    const res = await patchMe(body);

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('requires authentication', async () => {
    const noToken = await patchMe({ fullName: 'Sam Rivera' }, null);
    const badToken = await patchMe({ fullName: 'Sam Rivera' }, 'not-a-real-token');

    expect(noToken.status).toBe(401);
    expect(badToken.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('scopes the write to an ACTIVE membership in the token\'s tenant and 404s when there is none', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([])); // no matching active membership -> nothing updated

    const res = await patchMe({ fullName: 'Sam Rivera' }, token({ tenantId: 'tenant-not-mine' }));

    expect(res.status).toBe(404);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/user_tenant_memberships/);
    expect(sql).toMatch(/m\.tenant_id = \$2/);
    expect(sql).toMatch(/m\.status = 'active'/);
    expect(params.slice(0, 2)).toEqual([USER_ID, 'tenant-not-mine']);
  });
});
