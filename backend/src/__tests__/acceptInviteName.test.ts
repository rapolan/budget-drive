import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

// Accepting an invite now also saves the invitee's full name, and a new
// GET /auth/invite-info lets the form pre-fill it. Old invite pages that
// only send a password must keep working.

const TENANT_ID = 'tenant-abc';
const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const rawToken = 'e'.repeat(64);

function pendingMembership(overrides: Record<string, unknown> = {}) {
  return {
    id: 'membership-1',
    user_id: 'user-1',
    tenant_id: TENANT_ID,
    role: 'staff',
    status: 'invited',
    invite_token_hash: hashToken(rawToken),
    invite_token_expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24),
    ...overrides,
  };
}

function primeAcceptInvite() {
  mockQuery
    .mockResolvedValueOnce(queryResult([pendingMembership()])) // membership lookup
    .mockResolvedValueOnce(queryResult([{ has_password: false, has_active_membership: false }])) // brand-new account
    .mockResolvedValueOnce(queryResult([{ id: 'user-1' }])) // UPDATE users (password + name) RETURNING id
    .mockResolvedValueOnce(queryResult([{ id: 'membership-1', user_id: 'user-1', tenant_id: TENANT_ID, role: 'staff', status: 'active' }]))
    .mockResolvedValueOnce(queryResult([{ id: 'user-1', email: 'invitee@example.com', role: 'staff', membership_status: 'active' }]));
}

const userUpdateCall = () =>
  mockQuery.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('UPDATE users'))!;

describe('userService.acceptInvite saves the invitee name', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('sets the name together with the password in the same UPDATE', async () => {
    const userService = await import('../services/userService');
    primeAcceptInvite();

    await userService.acceptInvite(rawToken, 'new-password-123', "Siobhán O'Neil");

    const [sql, params] = userUpdateCall();
    expect(sql).toContain('password_hash = $1');
    expect(params[1]).toBe('user-1'); // the invited user, found via the token
    expect(params[2]).toBe("Siobhán O'Neil");
  });

  it('never overwrites a name already on the account (COALESCE keeps an existing one)', async () => {
    const userService = await import('../services/userService');
    primeAcceptInvite();

    await userService.acceptInvite(rawToken, 'new-password-123', 'Someone Else');

    const [sql] = userUpdateCall();
    expect(sql).toContain(`COALESCE(NULLIF(BTRIM(full_name), ''), $3)`);
  });

  it('old-link fallback: with no name the invite still activates and the name parameter is NULL (kept as-is)', async () => {
    const userService = await import('../services/userService');
    primeAcceptInvite();

    const result = await userService.acceptInvite(rawToken, 'new-password-123');

    expect(result).toBeDefined();
    expect(userUpdateCall()[1][2]).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(5); // lookup, account state, user update, membership update, fetch
  });
});

describe('POST /api/v1/auth/accept-invite with a name', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('trims the name and passes it to the service', async () => {
    const { default: app } = await import('../app');
    primeAcceptInvite();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: rawToken, password: 'new-password-123', fullName: '  Zoë Müller  ' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(userUpdateCall()[1][2]).toBe('Zoë Müller');
  });

  it('old links still work: a body with only token + password returns 200', async () => {
    const { default: app } = await import('../app');
    primeAcceptInvite();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: rawToken, password: 'new-password-123' });

    expect(res.status).toBe(200);
    expect(userUpdateCall()[1][2]).toBeNull();
  });

  it('a blank name is treated as "not provided", not an error (old-client fallback)', async () => {
    const { default: app } = await import('../app');
    primeAcceptInvite();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: rawToken, password: 'new-password-123', fullName: '   ' });

    expect(res.status).toBe(200);
    expect(userUpdateCall()[1][2]).toBeNull();
  });

  it('rejects an over-long or non-text name with 400 before touching the database', async () => {
    const { default: app } = await import('../app');

    const tooLong = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: rawToken, password: 'new-password-123', fullName: 'a'.repeat(101) });
    const notText = await request(app)
      .post('/api/v1/auth/accept-invite')
      .send({ token: rawToken, password: 'new-password-123', fullName: { x: 1 } });

    expect(tooLong.status).toBe(400);
    expect(notText.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('invite lookup (GET /api/v1/auth/invite-info)', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('returns only the invitee email and any name already on file', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(
      queryResult([{ email: 'invitee@example.com', full_name: 'Existing Name', has_password: false, has_active_membership: false, invite_token_expires_at: new Date(Date.now() + 60_000) }])
    );

    const info = await userService.getInviteInfo(rawToken);

    expect(info).toEqual({ email: 'invitee@example.com', fullName: 'Existing Name', existingAccount: false });
    expect(mockQuery.mock.calls[0][1]).toEqual([hashToken(rawToken)]);
  });

  it('reports a null name for a brand-new invitee', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(
      queryResult([{ email: 'invitee@example.com', full_name: null, has_password: false, has_active_membership: false, invite_token_expires_at: new Date(Date.now() + 60_000) }])
    );

    expect((await userService.getInviteInfo(rawToken)).fullName).toBeNull();
  });

  it('rejects an unknown/used token and an expired token', async () => {
    const userService = await import('../services/userService');

    mockQuery.mockResolvedValueOnce(queryResult([]));
    await expect(userService.getInviteInfo(rawToken)).rejects.toThrow(/invalid or already-used/i);

    mockQuery.mockResolvedValueOnce(
      queryResult([{ email: 'invitee@example.com', full_name: null, has_password: false, has_active_membership: false, invite_token_expires_at: new Date(Date.now() - 60_000) }])
    );
    await expect(userService.getInviteInfo(rawToken)).rejects.toThrow(/expired/i);
  });

  it('the route needs no login, requires a token, and returns the standard envelope', async () => {
    const { default: app } = await import('../app');

    const missing = await request(app).get('/api/v1/auth/invite-info');
    expect(missing.status).toBe(400);

    mockQuery.mockResolvedValueOnce(
      queryResult([{ email: 'invitee@example.com', full_name: null, has_password: false, has_active_membership: false, invite_token_expires_at: new Date(Date.now() + 60_000) }])
    );
    const ok = await request(app).get(`/api/v1/auth/invite-info?token=${rawToken}`);

    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ success: true, data: { email: 'invitee@example.com', fullName: null, existingAccount: false } });
  });
});
