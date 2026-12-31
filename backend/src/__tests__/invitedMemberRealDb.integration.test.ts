import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { teamSchools, type TeamPerson } from './fixtures/teamSchools';

/**
 * Real-Postgres: an invited person before they accept (docs/ARCHITECTURE.md
 * §72). The answers carry a fixed list of fields, only accepting makes somebody
 * active, and an invitation never ends a session. Requests are what
 * TeamSettings.tsx and InstructorModal.tsx send. Fake data only. Gated behind
 * TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const API = '/api/v1';
const INVITED = ['email', 'id', 'instructorId', 'invitedAt', 'membershipId', 'membershipStatus', 'role'];
const NOT_ACCEPTED = "This person hasn't accepted the invitation yet.";

type Row = Record<string, unknown>;
type Headers = { Authorization: string };

describe.runIf(TEST_DATABASE_URL)('real-Postgres: invited, and not accepted yet', () => {
  let pool: Pool;
  let app: import('express').Express;
  let make: ReturnType<typeof teamSchools>;
  let school: string;
  let elsewhere: string;
  let owner: Headers;

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!), { RATE_LIMIT_MAX_REQUESTS: '100000' });
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    make = teamSchools(pool);
    school = await make.school();
    elsewhere = await make.school();
    owner = await make.session(await make.person(school, 'owner'), school);
  });
  afterAll(async () => {
    await make.remove();
    await pool.end();
  });

  const invite = async (email: string, role = 'staff', rest: Row = {}) => {
    const res = await request(app).post(`${API}/users/invite`).set(owner).send({ email, role, ...rest });
    expect(res.status).toBe(201);
    return res;
  };
  const linkToken = (res: request.Response) => new URL(res.body.data.inviteLink).searchParams.get('token')!;
  const accept = (token: string, body: Row = {}, headers: Partial<Headers> = {}) =>
    request(app).post(`${API}/auth/accept-invite`).set(headers).send({ token, ...body });
  const patch = (id: string, body: Row) => request(app).patch(`${API}/users/${id}`).set(owner).send(body);
  const remove = (id: string) => request(app).delete(`${API}/users/${id}`).set(owner);
  const inList = async (id: string): Promise<Row> => {
    const res = await request(app).get(`${API}/users`).set(owner);
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(/invite_?token/i);
    return res.body.data.find((u: Row) => u.id === id);
  };
  const one = async (id: string) => request(app).get(`${API}/users/${id}`).set(owner);
  const membership = async (id: string) =>
    (await pool.query('SELECT * FROM user_tenant_memberships WHERE user_id = $1 AND tenant_id = $2', [id, school])).rows[0];
  const userId = async (email: string) => (await pool.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id as string;
  const version = async (id: string) => Number((await pool.query('SELECT token_version AS v FROM users WHERE id = $1', [id])).rows[0].v);
  const signedIn = async (session: Headers) => (await request(app).get(`${API}/auth/me`).set(session)).status === 200;
  /** Somebody who works at the other school, with the session they have open there. */
  const colleague = async () => {
    const person = await make.person(elsewhere, 'staff');
    return { ...person, session: await make.session(person, elsewhere) };
  };
  const invitedColleague = async (role = 'staff', rest: Row = {}) => {
    const person = await colleague();
    return { ...person, token: linkToken(await invite(person.email, role, rest)) };
  };

  describe('what the answers carry', () => {
    const fourAnswers = async (email: string) => {
      const invited = await invite(email);
      const id = await userId(email);
      const { inviteLink, ...fromInvite } = invited.body.data;
      expect(inviteLink).toMatch(/\/accept-invite\?token=[0-9a-f]{64}$/);
      const single = await one(id);
      const patched = await patch(id, { role: 'admin' });
      expect(patched.status).toBe(200);
      return { id, texts: [single.text, patched.text, invited.text], answers: { invite: fromInvite, list: await inList(id), one: single.body.data, patch: patched.body.data } };
    };

    it('exactly the allowed fields, the same for an email with an account and for a new one', async () => {
      const person = await colleague();
      const known = await fourAnswers(person.email);
      const fresh = await fourAnswers(make.newEmail());

      for (const { id, answers, texts } of [known, fresh]) {
        const { id: membershipId } = await membership(id);
        for (const [name, answer] of Object.entries(answers)) {
          expect(Object.keys(answer as Row).sort(), name).toEqual(INVITED);
          expect(answer, name).toMatchObject({ id, membershipId, membershipStatus: 'invited', instructorId: null, invitedAt: expect.any(String) });
        }
        expect(answers.patch.role).toBe('admin');
        for (const text of texts) expect(text).not.toMatch(/invite_?token(hash|_hash|expires|_expires)/i);
      }
      expect(known.answers.list).toMatchObject({ email: person.email });
      for (const text of [...known.texts, JSON.stringify(known.answers)]) {
        expect(text).not.toContain(person.fullName);
        expect(text).not.toContain(person.phone);
      }
    });

    it('inviting the same person again, and an instructor with their record', async () => {
      const person = await colleague();
      await invite(person.email);
      const instructorId = await make.instructor(school);
      const { inviteLink, ...again } = (await invite(person.email, 'instructor', { instructorId })).body.data;
      expect(inviteLink).toBeTruthy();
      expect(Object.keys(again).sort()).toEqual(INVITED);
      expect(again).toMatchObject({ id: person.id, role: 'instructor', instructorId });
    });

    it('an active member: as before, and without the fields of an invitation link', async () => {
      const person = await make.person(school, 'staff');
      expect(await inList(person.id)).toMatchObject({ fullName: person.fullName, phone: person.phone, emailVerified: true, membershipStatus: 'active' });
      const patched = await patch(person.id, { role: 'viewer' });
      expect(patched.body.data).toMatchObject({ userId: person.id, tenantId: school, role: 'viewer', status: 'active' });
      const added = await request(app).post(`${API}/users`).set(owner).send({ email: make.newEmail(), fullName: 'Fake Added', role: 'staff' });
      expect(added.status).toBe(201);
      expect(added.body.data).toMatchObject({ fullName: 'Fake Added', status: 'active' });
      for (const res of [patched, added, await one(person.id)]) expect(res.text).not.toMatch(/invite_?token/i);
    });

    it('after accepting, the Team page shows name and phone', async () => {
      const person = await invitedColleague();
      expect((await accept(person.token, {}, person.session)).status).toBe(200);
      const shown = { email: person.email, fullName: person.fullName, phone: person.phone, membershipStatus: 'active' };
      expect(await inList(person.id)).toMatchObject(shown);
      expect((await one(person.id)).body.data).toMatchObject(shown);

      const email = make.newEmail();
      const token = linkToken(await invite(email));
      expect((await accept(token, { password: 'a-fake-password-1', fullName: 'Fake Newcomer' })).status).toBe(200);
      expect(await inList(await userId(email))).toMatchObject({ email, fullName: 'Fake Newcomer', membershipStatus: 'active' });
    });
  });

  describe('only accepting makes somebody active', () => {
    it.each(['active', 'suspended', 'declined'])('invited to %s is refused, and nothing changes', async (status) => {
      const person = await invitedColleague();
      const before = await membership(person.id);
      for (const body of [{ status }, { status, role: 'viewer' }]) {
        const res = await patch(person.id, body);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(NOT_ACCEPTED);
      }
      expect(await membership(person.id)).toEqual(before);
      expect(await version(person.id)).toBe(0);
      expect((await accept(person.token, {}, person.session)).status).toBe(200);
    });

    it('role and linked instructor can change, by the same owner rules', async () => {
      const person = await invitedColleague();
      const instructorId = await make.instructor(school);
      expect((await patch(person.id, { role: 'instructor', instructorId })).body.data).toMatchObject({ role: 'instructor', instructorId });
      const admin = await make.session(await make.person(school, 'admin'), school);
      expect((await request(app).patch(`${API}/users/${person.id}`).set(admin).send({ role: 'admin' })).status).toBe(403);
      expect(await membership(person.id)).toMatchObject({ role: 'instructor', status: 'invited', instructor_id: instructorId });
    });

    it('an active member can still be suspended and made active again', async () => {
      const person = await make.person(school, 'staff');
      expect((await patch(person.id, { status: 'suspended' })).status).toBe(200);
      expect((await patch(person.id, { status: 'active' })).body.data.status).toBe('active');
    });
  });

  describe('an invitation signs nobody out', () => {
    it('removing it', async () => {
      const person = await invitedColleague();
      expect((await remove(person.id)).status).toBe(200);
      expect(await membership(person.id)).toBeUndefined();
      expect(await version(person.id)).toBe(0);
      expect(await signedIn(person.session)).toBe(true);
    });

    it('changing its role or its instructor', async () => {
      const person = await invitedColleague();
      const instructorId = await make.instructor(school);
      for (const body of [{ role: 'viewer' }, { role: 'instructor', instructorId }]) {
        expect((await patch(person.id, body)).status).toBe(200);
      }
      expect(await version(person.id)).toBe(0);
      expect(await signedIn(person.session)).toBe(true);
    });

    it.each([
      ['removing', (id: string) => remove(id)],
      ['a new role', (id: string) => patch(id, { role: 'viewer' })],
      ['suspending', (id: string) => patch(id, { status: 'suspended' })],
    ])('an active member: %s still does', async (_what, change) => {
      const person = await invitedColleague();
      await accept(person.token, {}, person.session);
      expect((await change(person.id)).status).toBe(200);
      expect(await version(person.id)).toBe(1);
      expect(await signedIn(person.session)).toBe(false);
    });
  });

  describe('accepted at the same moment', () => {
    /** The row is being accepted: `change` has to wait for it, and then sees an active member. */
    const whileAccepting = async (person: TeamPerson, change: () => request.Test) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE user_tenant_memberships SET status = 'active', accepted_at = NOW(), invite_token_hash = NULL, invite_token_expires_at = NULL
            WHERE user_id = $1 AND tenant_id = $2`,
          [person.id, school]
        );
        const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
        const answer = change().then((res) => res);
        await vi.waitFor(async () => {
          const waiting = await pool.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [rows[0].pid]);
          expect(waiting.rowCount).toBe(1);
        }, { timeout: 10000 });
        await client.query('COMMIT');
        return await answer;
      } finally {
        client.release();
      }
    };

    it('and removed: signed out', async () => {
      const person = await invitedColleague();
      expect((await whileAccepting(person, () => remove(person.id))).status).toBe(200);
      expect(await membership(person.id)).toBeUndefined();
      expect(await version(person.id)).toBe(1);
      expect(await signedIn(person.session)).toBe(false);
    });

    it('and given another role: signed out', async () => {
      const person = await invitedColleague();
      expect((await whileAccepting(person, () => patch(person.id, { role: 'viewer' }))).status).toBe(200);
      expect(await membership(person.id)).toMatchObject({ role: 'viewer', status: 'active' });
      expect(await version(person.id)).toBe(1);
    });

    it.each([
      ['invited again', (p: TeamPerson) => request(app).post(`${API}/users/invite`).set(owner).send({ email: p.email, role: 'viewer' }), 409],
      ['sent a new link', (p: TeamPerson) => request(app).post(`${API}/users/${p.id}/resend-invite`).set(owner).send({}), 400],
    ])('and %s: refused, the member stays as accepted', async (_what, change, status) => {
      const person = await invitedColleague();
      expect((await whileAccepting(person, () => change(person))).status).toBe(status);
      expect(await membership(person.id)).toMatchObject({ role: 'staff', status: 'active', invite_token_hash: null });
      expect(await signedIn(person.session)).toBe(true);
    });

    it('twenty times both at once: whoever got in and was removed is signed out, nobody else', async () => {
      for (let n = 0; n < 20; n++) {
        const person = await invitedColleague();
        // One of the two a few milliseconds later, so that each is first sometimes.
        const late = (ms: number) => new Promise((done) => setTimeout(done, ms));
        await Promise.all([
          late(n % 5 * 3).then(() => accept(person.token, {}, person.session)),
          remove(person.id).then((res) => expect(res.status).toBe(200)),
        ]);
        expect(await membership(person.id)).toBeUndefined();
        const { rowCount } = await pool.query('SELECT 1 FROM role_history WHERE user_id = $1 AND tenant_id = $2', [person.id, school]);
        const gotIn = rowCount! > 0;
        expect(await version(person.id)).toBe(gotIn ? 1 : 0);
        expect(await signedIn(person.session)).toBe(!gotIn);
      }
    });
  });
});
