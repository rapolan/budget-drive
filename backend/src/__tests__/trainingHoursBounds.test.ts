import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * Training hours (enrollments.hours_required) are checked at the route layer
 * on every route that accepts them (fix/phase1-polish, docs/ARCHITECTURE.md
 * section 91): more than 0 and at most 200, a number. Only when sent -
 * undefined and null mean "not provided", so an edit that leaves the box
 * alone (StudentModal doesn't send it) never trips on an existing value.
 *
 * Bodies are what the screens send:
 *   - StudentModal create: its whole form + fullName + initialEnrollment.
 *   - StudentModal create with staged guardians: { student: <that>, guardians }.
 *   - StudentModal edit: the form, with hoursRequired only when changed.
 *   - EnrollmentSubPanel "Add enrollment": { programType, hoursRequired } with
 *     hoursRequired = Number(box) or undefined (JSON drops it).
 *   - EnrollmentSubPanel "Enroll in BTW": { hoursRequired, permit, externalDeCompleted }.
 *   - PATCH /enrollments/:id: enrollmentsApi.update (no screen sends hours today).
 *
 * Services are mocked: this file tests routing and validation only.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const studentService = { createStudent: vi.fn(), createStudentWithGuardian: vi.fn(), updateStudent: vi.fn() };
vi.mock('../services/studentService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/studentService')>();
  return { ...actual, ...studentService };
});
const enrollmentService = { createEnrollment: vi.fn(), enrollInBtw: vi.fn(), updateEnrollment: vi.fn() };
vi.mock('../services/enrollmentService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/enrollmentService')>();
  return { ...actual, ...enrollmentService };
});

const JWT_SECRET = 'test-jwt-secret-at-least-32-characters-long';
const TENANT_ID = 'tenant-abc-123';
const STUDENT_ID = '11111111-1111-4111-8111-111111111111';
const ENROLLMENT_ID = '22222222-2222-4222-8222-222222222222';
const token = () =>
  jwt.sign({ userId: 'staff-user', tenantId: TENANT_ID, email: 'staff@example.com', role: 'staff' }, JWT_SECRET, { expiresIn: '1h' });

/** StudentModal's form as it submits it (create). */
function studentForm(overrides: Record<string, unknown> = {}) {
  return {
    fullName: 'Ava Thompson',
    firstName: 'Ava',
    lastName: 'Thompson',
    middleName: '',
    email: 'ava@example.test',
    phone: '(213) 555-0101',
    dateOfBirth: '2007-05-01',
    address: '',
    addressLine1: '1 Main St',
    addressLine2: '',
    city: 'Los Angeles',
    state: 'CA',
    zipCode: '90001',
    pickupAddressDifferentFromHome: false,
    pickupAddressLine1: '',
    pickupAddressLine2: '',
    pickupCity: '',
    pickupState: '',
    pickupZipCode: '',
    emergencyContactFirstName: '',
    emergencyContactLastName: '',
    emergencyContactPhone: '',
    emergencyContact2FirstName: '',
    emergencyContact2LastName: '',
    emergencyContact2Phone: '',
    hoursRequired: 6,
    learnerPermitNumber: '',
    learnerPermitIssueDate: '',
    learnerPermitExpiration: '',
    notes: '',
    initialEnrollment: { programType: 'driver_training' },
    ...overrides,
  };
}

async function send(method: 'post' | 'put' | 'patch', path: string, body: object) {
  const { default: app } = await import('../app');
  mockQuery.mockResolvedValueOnce(queryResult([{ role: 'staff', status: 'active' }])); // requireRole lookup
  return request(app)[method](path).set('Authorization', `Bearer ${token()}`).send(body);
}

beforeEach(() => {
  resetMockQuery();
  vi.clearAllMocks();
  studentService.createStudent.mockResolvedValue({ id: STUDENT_ID });
  studentService.createStudentWithGuardian.mockResolvedValue({ student: { id: STUDENT_ID }, guardians: [] });
  studentService.updateStudent.mockResolvedValue({ id: STUDENT_ID });
  enrollmentService.createEnrollment.mockResolvedValue({ id: ENROLLMENT_ID });
  enrollmentService.enrollInBtw.mockResolvedValue({ student: { id: STUDENT_ID }, enrollment: { id: ENROLLMENT_ID } });
  enrollmentService.updateEnrollment.mockResolvedValue({ id: ENROLLMENT_ID });
});

type Route = {
  name: string;
  method: 'post' | 'put' | 'patch';
  path: string;
  body: (hours: unknown) => object;
  service: () => ReturnType<typeof vi.fn>;
};

const routes: Route[] = [
  { name: 'POST /students (create)', method: 'post', path: '/api/v1/students', body: (h) => studentForm({ hoursRequired: h }), service: () => studentService.createStudent },
  {
    name: 'POST /students/with-guardian (create with staged guardians)',
    method: 'post',
    path: '/api/v1/students/with-guardian',
    body: (h) => ({
      student: studentForm({ hoursRequired: h, dateOfBirth: '2010-05-01', email: '' }),
      guardians: [{ mode: 'new', firstName: 'Pat', lastName: 'Thompson', email: 'pat@example.test', phone: undefined, relationship: 'mother', isPrimary: true }],
    }),
    service: () => studentService.createStudentWithGuardian,
  },
  {
    name: 'PUT /students/:id (edit, box changed)',
    method: 'put',
    path: `/api/v1/students/${STUDENT_ID}`,
    body: (h) => {
      const { initialEnrollment: _ignored, ...form } = studentForm({ hoursRequired: h });
      return { ...form, initialEnrollment: undefined };
    },
    service: () => studentService.updateStudent,
  },
  {
    name: 'POST /students/:id/enrollments (Add enrollment)',
    method: 'post',
    path: `/api/v1/students/${STUDENT_ID}/enrollments`,
    body: (h) => ({ programType: 'driver_training', hoursRequired: h }),
    service: () => enrollmentService.createEnrollment,
  },
  {
    name: 'POST /students/:id/enroll-in-btw (Enroll in BTW)',
    method: 'post',
    path: `/api/v1/students/${STUDENT_ID}/enroll-in-btw`,
    body: (h) => ({ hoursRequired: h, permit: undefined, externalDeCompleted: undefined }),
    service: () => enrollmentService.enrollInBtw,
  },
  {
    name: 'PATCH /enrollments/:id',
    method: 'patch',
    path: `/api/v1/enrollments/${ENROLLMENT_ID}`,
    body: (h) => ({ hoursRequired: h }),
    service: () => enrollmentService.updateEnrollment,
  },
];

describe.each(routes)('training hours on $name', ({ method, path, body, service }) => {
  it.each([
    [0, 'Training hours must be more than 0.'],
    [-2, 'Training hours must be more than 0.'],
    ['abc', 'Training hours must be a number.'],
    ['', 'Training hours must be a number.'],
    [true, 'Training hours must be a number.'],
    [200.5, 'Training hours must be 200 or less.'],
    [600, 'Training hours must be 200 or less.'],
  ])('%j is refused with a clear 400 and nothing is saved', async (hours, message) => {
    const res = await send(method, path, body(hours));
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
    expect(service()).not.toHaveBeenCalled();
  });

  it.each([[6], [7.5], [0.5], [200], ['8']])('%j is accepted', async (hours) => {
    const res = await send(method, path, body(hours));
    expect(res.status).toBeLessThan(300);
    expect(service()).toHaveBeenCalledTimes(1);
  });

  it('not sent (undefined) or null is "not provided" and passes', async () => {
    for (const hours of [undefined, null]) {
      const res = await send(method, path, body(hours));
      expect(res.status, String(hours)).toBeLessThan(300);
    }
  });
});

describe('a valid number arrives at the service as a number', () => {
  it('"8" from a text box reaches updateStudent as 8', async () => {
    const res = await send('put', `/api/v1/students/${STUDENT_ID}`, { firstName: 'Ava', hoursRequired: '8' });
    expect(res.status).toBe(200);
    expect(studentService.updateStudent).toHaveBeenCalledWith(STUDENT_ID, TENANT_ID, expect.objectContaining({ hoursRequired: 8 }), 'staff-user');
  });

  it('an edit that leaves the box alone (no hoursRequired) is never checked: the rest saves', async () => {
    const { hoursRequired: _omitted, initialEnrollment: _none, ...form } = studentForm();
    const res = await send('put', `/api/v1/students/${STUDENT_ID}`, form);
    expect(res.status).toBe(200);
    expect(studentService.updateStudent.mock.calls[0][2]).not.toHaveProperty('hoursRequired');
  });
});

describe('Settings > General: the default hours follow the same ceiling', () => {
  it.each([
    ['defaultHoursRequired', 250, 'Default Hours Required per Student must be 200 or less.'],
    ['defaultDeHoursRequired', 250, 'Default Hours Required per Driver Education Enrollment must be 200 or less.'],
  ])('%s = %s is refused', async (field, value, message) => {
    const { default: app } = await import('../app');
    mockQuery.mockResolvedValueOnce(queryResult([{ role: 'owner', status: 'active' }]));
    const ownerToken = jwt.sign({ userId: 'owner-user', tenantId: TENANT_ID, email: 'o@example.com', role: 'owner' }, JWT_SECRET, { expiresIn: '1h' });
    const res = await request(app).put('/api/v1/tenant/settings').set('Authorization', `Bearer ${ownerToken}`).send({ [field]: value });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(message);
  });
});
