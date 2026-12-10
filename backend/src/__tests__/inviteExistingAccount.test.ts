import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery }));

// Closing the invite account-takeover hole. A users row is global (one per
// email), so an invite link must never let its holder set the password of an
// account that already belongs to someone:
//  - brand-new account (no password, no active membership): original flow
//  - existing account: the password is never changed, and the caller must be
//    signed in as THAT account before the membership is activated.

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc';
const INVITED_USER_ID = 'user-victim';
const rawToken = 'f'.repeat(64);
const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

const sessionFor = (userId: string, tenantId = 'some-other-school') =>
  jwt.sign({ userId, tenantId, email: `${userId}@example.com`, role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });

function pendingMembership(overrides: Record<string, unknown> = {}) {
  return {
    id: 'membership-1',
    user_id: INVITED_USER_ID,
    tenant_id: TENANT_ID,
    role: 'staff',
    status: 'invited',
    invite_token_hash: hashToken(rawToken),
    invite_token_expires_at: new Date(Date.now() + 60 * 60 * 1000),
    ...overrides,
  };
}

const accountState = (hasPassword: boolean, hasActiveMembership: boolean) =>
  queryResult([{ has_password: hasPassword, has_active_membership: hasActiveMembership }]);

function primeExistingAccountAccept(opts: { hasPassword?: boolean; hasActive?: boolean } = {}) {
  mockQuery
    .mockResolvedValueOnce(queryResult([pendingMembership()]))
    .mockResolvedValueOnce(accountState(opts.hasPassword ?? true, opts.hasActive ?? true));
}

function primeActivation() {
  mockQuery
    .mockResolvedValueOnce(
      queryResult([{ id: 'membership-1', user_id: INVITED_USER_ID, tenant_id: TENANT_ID, role: 'staff', status: 'active' }])
    )
    .mockResolvedValueOnce(queryResult([{ id: INVITED_USER_ID, email: 'victim@example.com', role: 'staff', membership_status: 'active' }]));
}

const sqlOf = () => mockQuery.mock.calls.map(([sql]) => String(sql));
const wroteUsersRow = () => sqlOf().some((sql) => /UPDATE\s+users/i.test(sql));
const activatedMembership = () => sqlOf().some((sql) => /SET status = 'active'/.test(sql));

describe('acceptInvite for an EXISTING account (service)', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('never changes the password and never writes the users row, even when a password is supplied and the right user is signed in', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept();
    primeActivation();

    const result = await userService.acceptInvite(rawToken, 'attacker-chosen-password', 'Attacker Name', INVITED_USER_ID);

    expect(result).toBeDefined();
    expect(wroteUsersRow()).toBe(false); // no password_hash, no full_name write
    expect(activatedMembership()).toBe(true);
    // nothing about the supplied password reached the database
    expect(JSON.stringify(mockQuery.mock.calls)).not.toContain('attacker-chosen-password');
  });

  it('works without any password at all when the right user is signed in', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept();
    primeActivation();

    await expect(userService.acceptInvite(rawToken, undefined, undefined, INVITED_USER_ID)).resolves.toBeDefined();
  });

  it('401: a link on its own (nobody signed in) cannot attach the account; nothing is written', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept();

    await expect(userService.acceptInvite(rawToken, 'attacker-chosen-password')).rejects.toMatchObject({ statusCode: 401 });

    expect(wroteUsersRow()).toBe(false);
    expect(activatedMembership()).toBe(false);
  });

  it('403: a different signed-in user (e.g. the admin who created the invite) cannot accept it; nothing is written', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept();

    await expect(
      userService.acceptInvite(rawToken, 'attacker-chosen-password', undefined, 'user-attacker')
    ).rejects.toMatchObject({ statusCode: 403 });

    expect(wroteUsersRow()).toBe(false);
    expect(activatedMembership()).toBe(false);
  });

  it('an account with an active membership elsewhere counts as existing even if its password is unset - and cannot be claimed from a link (409)', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept({ hasPassword: false, hasActive: true });

    await expect(
      userService.acceptInvite(rawToken, 'attacker-chosen-password', undefined, INVITED_USER_ID)
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(wroteUsersRow()).toBe(false);
    expect(activatedMembership()).toBe(false);
  });

  it('a membership that was activated by a concurrent request cannot be activated twice (400)', async () => {
    const userService = await import('../services/userService');
    primeExistingAccountAccept();
    mockQuery.mockResolvedValueOnce(queryResult([])); // UPDATE ... WHERE status = 'invited' matched nothing

    await expect(userService.acceptInvite(rawToken, undefined, undefined, INVITED_USER_ID)).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('expired and already-used tokens are still rejected before any account lookup', async () => {
    const userService = await import('../services/userService');

    mockQuery.mockResolvedValueOnce(queryResult([pendingMembership({ invite_token_expires_at: new Date(Date.now() - 1000) })]));
    await expect(userService.acceptInvite(rawToken, undefined, undefined, INVITED_USER_ID)).rejects.toThrow(/expired/i);

    resetMockQuery();
    mockQuery.mockResolvedValueOnce(queryResult([])); // reused: membership no longer 'invited' / hash cleared
    await expect(userService.acceptInvite(rawToken, undefined, undefined, INVITED_USER_ID)).rejects.toThrow(
      /invalid or already-used/i
    );
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe('acceptInvite for a BRAND-NEW account (service) - original flow unchanged', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('sets the password with a guarded UPDATE (password_hash IS NULL) and activates, with nobody signed in', async () => {
    const userService = await import('../services/userService');
    mockQuery
      .mockResolvedValueOnce(queryResult([pendingMembership()]))
      .mockResolvedValueOnce(accountState(false, false))
      .mockResolvedValueOnce(queryResult([{ id: INVITED_USER_ID }]));
    primeActivation();

    await userService.acceptInvite(rawToken, 'a-good-password-1', 'New Person');

    const update = mockQuery.mock.calls.find(([sql]) => /UPDATE\s+users/i.test(String(sql)))!;
    expect(String(update[0])).toContain('password_hash IS NULL');
    expect(activatedMembership()).toBe(true);
  });

  it('requires a password (400) and writes nothing without one', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(queryResult([pendingMembership()])).mockResolvedValueOnce(accountState(false, false));

    await expect(userService.acceptInvite(rawToken)).rejects.toMatchObject({ statusCode: 400 });

    expect(wroteUsersRow()).toBe(false);
  });

  it('loses a race for the password: if someone else already set one, nothing is overwritten (400) and the membership stays invited', async () => {
    const userService = await import('../services/userService');
    mockQuery
      .mockResolvedValueOnce(queryResult([pendingMembership()]))
      .mockResolvedValueOnce(accountState(false, false))
      .mockResolvedValueOnce(queryResult([])); // UPDATE ... WHERE password_hash IS NULL matched nothing

    await expect(userService.acceptInvite(rawToken, 'a-good-password-1')).rejects.toMatchObject({ statusCode: 400 });

    expect(activatedMembership()).toBe(false);
  });
});

describe('POST /api/v1/auth/accept-invite (HTTP)', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('existing account, signed in as that account: 200 without any password', async () => {
    const { default: app } = await import('../app');
    primeExistingAccountAccept();
    primeActivation();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set('Authorization', `Bearer ${sessionFor(INVITED_USER_ID)}`)
      .send({ token: rawToken });

    expect(res.status).toBe(200);
    expect(wroteUsersRow()).toBe(false);
  });

  it('existing account, not signed in: 401 even though a password is supplied', async () => {
    const { default: app } = await import('../app');
    primeExistingAccountAccept();

    const res = await request(app).post('/api/v1/auth/accept-invite').send({ token: rawToken, password: 'attacker-chosen-password' });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
    expect(wroteUsersRow()).toBe(false);
  });

  it('existing account, a DIFFERENT user (another school\'s admin) signed in: 403', async () => {
    const { default: app } = await import('../app');
    primeExistingAccountAccept();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set('Authorization', `Bearer ${sessionFor('user-attacker', TENANT_ID)}`) // even a session in the invite's own school
      .send({ token: rawToken, password: 'attacker-chosen-password' });

    expect(res.status).toBe(403);
    expect(wroteUsersRow()).toBe(false);
  });

  it('a stale or garbage Authorization header does not break a brand-new invitee\'s link (old links work exactly as before)', async () => {
    const { default: app } = await import('../app');
    mockQuery
      .mockResolvedValueOnce(queryResult([pendingMembership()]))
      .mockResolvedValueOnce(accountState(false, false))
      .mockResolvedValueOnce(queryResult([{ id: INVITED_USER_ID }]));
    primeActivation();

    const res = await request(app)
      .post('/api/v1/auth/accept-invite')
      .set('Authorization', 'Bearer not-a-real-token')
      .send({ token: rawToken, password: 'a-good-password-1' });

    expect(res.status).toBe(200);
  });

  it('requires a token', async () => {
    const { default: app } = await import('../app');

    const res = await request(app).post('/api/v1/auth/accept-invite').send({ password: 'a-good-password-1' });

    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('invite-info tells the page whether the invite is for an existing account', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  const row = (overrides: Record<string, unknown>) =>
    queryResult([
      {
        email: 'victim@example.com',
        full_name: 'Victim Person',
        has_password: true,
        has_active_membership: true,
        invite_token_expires_at: new Date(Date.now() + 60_000),
        ...overrides,
      },
    ]);

  it('existing account: existingAccount true and the name is withheld', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(row({}));

    expect(await userService.getInviteInfo(rawToken)).toEqual({
      email: 'victim@example.com',
      fullName: null,
      existingAccount: true,
    });
  });

  it('an account known only by an active membership elsewhere (no password) is existing too', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(row({ has_password: false, has_active_membership: true }));

    expect((await userService.getInviteInfo(rawToken)).existingAccount).toBe(true);
  });

  it('brand-new invitee: existingAccount false, name still pre-fillable', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(row({ has_password: false, has_active_membership: false, full_name: 'Typed Earlier' }));

    expect(await userService.getInviteInfo(rawToken)).toEqual({
      email: 'victim@example.com',
      fullName: 'Typed Earlier',
      existingAccount: false,
    });
  });

  it('exposes nothing else about the account (no password flags, ids or tenant) over HTTP, and needs no login', async () => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(row({}));

    const res = await request(app).get(`/api/v1/auth/invite-info?token=${rawToken}`);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(['email', 'existingAccount', 'fullName']);
  });
});

describe('createUserAndAddToTenant never attaches an existing account', () => {
  beforeEach(() => {
    resetMockQuery();
  });

  it('409s for an email that already has an account, before any write', async () => {
    const userService = await import('../services/userService');
    mockQuery.mockResolvedValueOnce(queryResult([{ id: 'user-existing' }]));

    await expect(
      // 'staff', so the owner-only rule for admins (§72) is not what refuses it.
      userService.createUserAndAddToTenant(TENANT_ID, { email: 'Victim@Example.com', password: 'whatever-123' }, 'staff')
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][0]).not.toMatch(/password_hash|full_name|phone/); // only the id is looked up
  });
});
