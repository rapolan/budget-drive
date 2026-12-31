import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import request from 'supertest';
import { parseDbUrl } from './fixtures/bookingSchool';
import { teamSchools, type TeamPerson } from './fixtures/teamSchools';

/**
 * Real-Postgres: the calendar link belongs to calendarFeedService alone
 * (docs/ARCHITECTURE.md §93). An instructor record never carries it, and only
 * the office and the instructor's own login are given the address. Fake data
 * only. Gated behind TEST_DATABASE_URL.
 */
const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const API = '/api/v1';

// What InstructorModal sends, to add and to update.
const instructorForm = (email: string) => ({
  fullName: 'Fake Instructor', firstName: 'Fake', middleName: '', lastName: 'Instructor', email, phone: '555-0101',
  dateOfBirth: '', addressLine1: '', addressLine2: '', city: '', state: '', zipCode: '',
  instructorLicenseNumber: '', instructorLicenseExpiration: '',
  isDeTeacher: false, deCredentialNumber: '', deCredentialExpiration: '',
  employmentType: 'w2_employee', hireDate: '2026-01-01', hourlyRate: null, notes: '',
});

describe.runIf(TEST_DATABASE_URL)('real-Postgres: the calendar link is not part of an instructor record', () => {
  let pool: Pool;
  let app: import('express').Express;
  let make: ReturnType<typeof teamSchools>;
  let school: string;
  let mine: string;
  let other: string;
  let token: string;
  const people: Record<string, TeamPerson> = {};
  const as = (role: string) => make.session(people[role], school);

  beforeAll(async () => {
    Object.assign(process.env, parseDbUrl(TEST_DATABASE_URL!));
    vi.resetModules();
    app = (await import('../app')).default;
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    make = teamSchools(pool);
    school = await make.school();
    mine = await make.instructor(school);
    other = await make.instructor(school);
    for (const role of ['owner', 'admin', 'staff', 'viewer']) people[role] = await make.person(school, role);
    people.instructor = await make.person(school, 'instructor', mine);
    people.colleague = await make.person(school, 'instructor', other);
    const made = await request(app).post(`${API}/calendar-feed/feed/setup/${mine}`).set(await as('instructor'));
    token = /calendar-feed\/([^/]+)\.ics$/.exec(made.body.feedUrl)![1];
  });
  afterAll(async () => {
    await make.remove();
    await pool.end();
  });

  const expectNoLink = (res: request.Response, status = 200) => {
    expect(res.status).toBe(status);
    expect(res.text).not.toMatch(/calendar_?feed_?token/i);
    expect(res.text).not.toContain(token);
  };

  it.each(['owner', 'admin', 'staff', 'viewer'])('%s: the list and one record', async (role) => {
    const list = await request(app).get(`${API}/instructors`).set(await as(role));
    expectNoLink(list);
    expect(list.body.data.map((i: { id: string }) => i.id)).toContain(mine);
    const one = await request(app).get(`${API}/instructors/${mine}`).set(await as(role));
    expectNoLink(one);
    expect(one.body.data).toMatchObject({ id: mine, fullName: 'Fake Instructor' });
  });

  it.each(['owner', 'admin', 'staff'])('%s: the answer of an update', async (role) => {
    const { rows } = await pool.query('SELECT email FROM instructors WHERE id = $1', [mine]);
    expectNoLink(await request(app).put(`${API}/instructors/${mine}`).set(await as(role)).send(instructorForm(rows[0].email)));
  });

  it.each(['owner', 'admin'])('%s: the answer of adding one', async (role) => {
    expectNoLink(await request(app).post(`${API}/instructors`).set(await as(role)).send(instructorForm(make.newEmail())), 201);
  });

  it("the instructor's own record", async () => {
    const res = await request(app).get(`${API}/instructors/me`).set(await as('instructor'));
    expectNoLink(res);
    expect(res.body.data.id).toBe(mine);
  });

  describe('the status of a calendar link', () => {
    const status = async (role: string, id = mine) =>
      request(app).get(`${API}/calendar-feed/feed/status/${id}`).set(await as(role));

    it.each(['owner', 'admin', 'staff', 'instructor'])('%s: with the address', async (role) => {
      const res = await status(role);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ hasCalendarFeed: true, feedUrl: expect.stringMatching(new RegExp(`/api/v1/calendar-feed/${token}\\.ics$`)) });
    });

    it('viewer: only whether there is one', async () => {
      const res = await status('viewer');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ hasCalendarFeed: true, feedUrl: null });
      expect((await status('viewer', other)).body).toEqual({ hasCalendarFeed: false, feedUrl: null });
    });

    it('another instructor: refused', async () => {
      const res = await status('colleague');
      expect(res.status).toBe(403);
      expect(res.text).not.toContain(token);
    });
  });
});
