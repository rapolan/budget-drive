import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockQuery, resetMockQuery, queryResult } from './mocks/database';

/**
 * An instructor who leaves (instructor deactivated or terminated, or their
 * login suspended or removed) is disconnected from Google Calendar at once
 * (googleCalendarService.disconnect deletes the school's calendar from their
 * Google account), non-blocking, and their ICS feed address stops working.
 * docs/ARCHITECTURE.md §93.
 */

vi.mock('../config/database', () => ({ query: mockQuery }));

const mockDisconnect = vi.fn();
vi.mock('../services/googleCalendarService', () => ({
  disconnect: (...args: unknown[]) => mockDisconnect(...args),
  getConnectionRow: vi.fn(),
  getSyncableConnectionRow: vi.fn(),
  getAuthenticatedClient: vi.fn(),
  GOOGLE_API_TIMEOUT_MS: 10_000,
}));

const TENANT_ID = 'tenant-1';
const INSTRUCTOR_ID = 'instructor-1';
const USER_ID = 'user-9';
const CALLER_ID = 'owner-1';

const feedTokenCleared = () =>
  mockQuery.mock.calls.some(
    ([sql, params]) =>
      /UPDATE instructors\s+SET calendar_feed_token = NULL/i.test(String(sql)) &&
      Array.isArray(params) &&
      params.includes(INSTRUCTOR_ID) &&
      params.includes(TENANT_ID)
  );

beforeEach(() => {
  resetMockQuery();
  mockDisconnect.mockReset();
  mockDisconnect.mockResolvedValue(undefined);
  vi.resetModules();
});

describe('instructor deactivated (instructorService)', () => {
  it.each(['inactive', 'on_leave', 'terminated'])('status -> %s: Google Calendar disconnected and feed address revoked', async (status) => {
    mockQuery.mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, tenant_id: TENANT_ID, status }]));
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateInstructor } = await import('../services/instructorService');

    await updateInstructor(INSTRUCTOR_ID, TENANT_ID, { status } as never, CALLER_ID);

    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalledWith(INSTRUCTOR_ID, TENANT_ID));
    await vi.waitFor(() => expect(feedTokenCleared()).toBe(true));
  });

  it('status stays active, or another field changes: nothing is disconnected', async () => {
    mockQuery.mockResolvedValue(queryResult([{ id: INSTRUCTOR_ID, tenant_id: TENANT_ID, status: 'active' }]));
    const { updateInstructor } = await import('../services/instructorService');

    await updateInstructor(INSTRUCTOR_ID, TENANT_ID, { status: 'active' } as never, CALLER_ID);
    await updateInstructor(INSTRUCTOR_ID, TENANT_ID, { phone: '555-0100' } as never, CALLER_ID);
    await new Promise((r) => setTimeout(r, 20));

    expect(mockDisconnect).not.toHaveBeenCalled();
    expect(feedTokenCleared()).toBe(false);
  });

  it('Delete instructor (terminate): disconnected', async () => {
    mockQuery.mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID }]));
    mockQuery.mockResolvedValue(queryResult([]));
    const { deleteInstructor } = await import('../services/instructorService');

    await deleteInstructor(INSTRUCTOR_ID, TENANT_ID);

    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalledWith(INSTRUCTOR_ID, TENANT_ID));
  });

  it('a failing disconnect never fails the deactivation', async () => {
    mockDisconnect.mockRejectedValue(new Error('Google down'));
    mockQuery.mockResolvedValueOnce(queryResult([{ id: INSTRUCTOR_ID, tenant_id: TENANT_ID, status: 'inactive' }]));
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateInstructor } = await import('../services/instructorService');

    await expect(updateInstructor(INSTRUCTOR_ID, TENANT_ID, { status: 'inactive' } as never, CALLER_ID)).resolves.toMatchObject({
      id: INSTRUCTOR_ID,
    });
    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalled());
  });
});

describe('instructor login suspended or removed (userService)', () => {
  it('membership suspended: Google Calendar disconnected and feed address revoked', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }])) // current membership
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'instructor', status: 'suspended', instructor_id: INSTRUCTOR_ID }])
      ); // the UPDATE
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateUserMembership } = await import('../services/userService');

    await updateUserMembership(USER_ID, TENANT_ID, { status: 'suspended' }, CALLER_ID, 'owner');

    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalledWith(INSTRUCTOR_ID, TENANT_ID));
    await vi.waitFor(() => expect(feedTokenCleared()).toBe(true));
  });

  it('membership re-activated, or a member with no instructor record suspended: nothing is disconnected', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'instructor', status: 'active', instructor_id: INSTRUCTOR_ID }])
      )
      .mockResolvedValueOnce(queryResult([{ role: 'staff', instructor_id: null }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'staff', status: 'suspended', instructor_id: null }])
      );
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateUserMembership } = await import('../services/userService');

    await updateUserMembership(USER_ID, TENANT_ID, { status: 'active' }, CALLER_ID, 'owner');
    await updateUserMembership(USER_ID, TENANT_ID, { status: 'suspended' }, CALLER_ID, 'owner');
    await new Promise((r) => setTimeout(r, 20));

    expect(mockDisconnect).not.toHaveBeenCalled();
  });

  // The Team page sends only { role } (TeamSettings.tsx, usersApi.update):
  // the membership keeps its link to the instructor record.
  it.each(['staff', 'admin', 'viewer'] as const)(
    'role changed from instructor to %s (still at the school): Google Calendar disconnected and feed address revoked',
    async (role) => {
      mockQuery
        .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }])) // current membership
        .mockResolvedValueOnce(
          queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role, status: 'active', instructor_id: INSTRUCTOR_ID }])
        ); // the UPDATE
      mockQuery.mockResolvedValue(queryResult([]));
      const { updateUserMembership } = await import('../services/userService');

      await updateUserMembership(USER_ID, TENANT_ID, { role }, CALLER_ID, 'owner');

      await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalledWith(INSTRUCTOR_ID, TENANT_ID));
      await vi.waitFor(() => expect(feedTokenCleared()).toBe(true));
    }
  );

  it('role changed TO instructor, kept as instructor, or changed between two other roles: nothing is disconnected', async () => {
    mockQuery
      // staff -> instructor
      .mockResolvedValueOnce(queryResult([{ role: 'staff', instructor_id: INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'instructor', status: 'active', instructor_id: INSTRUCTOR_ID }])
      )
      // instructor -> instructor (same role sent again)
      .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'instructor', status: 'active', instructor_id: INSTRUCTOR_ID }])
      )
      // staff -> admin, a member linked to an instructor record (an owner or
      // office member who also teaches) never was an instructor login
      .mockResolvedValueOnce(queryResult([{ role: 'staff', instructor_id: INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'admin', status: 'active', instructor_id: INSTRUCTOR_ID }])
      );
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateUserMembership } = await import('../services/userService');

    await updateUserMembership(USER_ID, TENANT_ID, { role: 'instructor' }, CALLER_ID, 'owner');
    await updateUserMembership(USER_ID, TENANT_ID, { role: 'instructor' }, CALLER_ID, 'owner');
    await updateUserMembership(USER_ID, TENANT_ID, { role: 'admin' }, CALLER_ID, 'owner');
    await new Promise((r) => setTimeout(r, 20));

    expect(mockDisconnect).not.toHaveBeenCalled();
    expect(feedTokenCleared()).toBe(false);
  });

  it('role changed away from instructor: a failing disconnect never fails the role change', async () => {
    mockDisconnect.mockRejectedValue(new Error('Google down'));
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }]))
      .mockResolvedValueOnce(
        queryResult([{ user_id: USER_ID, tenant_id: TENANT_ID, role: 'staff', status: 'active', instructor_id: INSTRUCTOR_ID }])
      );
    mockQuery.mockResolvedValue(queryResult([]));
    const { updateUserMembership } = await import('../services/userService');

    await expect(updateUserMembership(USER_ID, TENANT_ID, { role: 'staff' }, CALLER_ID, 'owner')).resolves.toMatchObject({
      role: 'staff',
    });
    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalled());
  });

  it('membership removed: Google Calendar disconnected and feed address revoked', async () => {
    mockQuery
      .mockResolvedValueOnce(queryResult([{ role: 'instructor', instructor_id: INSTRUCTOR_ID }])) // current membership
      .mockResolvedValueOnce(queryResult([])); // the DELETE + token bump
    mockQuery.mockResolvedValue(queryResult([]));
    const { removeUserFromTenant } = await import('../services/userService');

    await removeUserFromTenant(USER_ID, TENANT_ID, 'owner', CALLER_ID);

    await vi.waitFor(() => expect(mockDisconnect).toHaveBeenCalledWith(INSTRUCTOR_ID, TENANT_ID));
    await vi.waitFor(() => expect(feedTokenCleared()).toBe(true));
  });
});
