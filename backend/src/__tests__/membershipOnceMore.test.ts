import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockOwnersGetClient, mockQuery, resetMockQuery, queryResult } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockOwnersGetClient }));

/**
 * When a membership change is made a second time (docs/ARCHITECTURE.md §72):
 * only after role_history_ends_after_it_starts, and only once. That it works
 * on a real database is in invitedMemberRealDb.integration.test.ts.
 */
const refusal = (code: string, constraint?: string) => Object.assign(new Error('refused'), { code, constraint });
const MET_ANOTHER = refusal('23514', 'role_history_ends_after_it_starts');

describe('a membership change that the database refuses', () => {
  let member: { role: string; status: string; instructor_id: null };
  let others: number;
  let writes: number;

  beforeEach(() => {
    resetMockQuery();
    member = { role: 'staff', status: 'active', instructor_id: null };
    others = 1;
    writes = 0;
  });

  /** The reads answer from the state above; each write gets the next refusal, or is saved. */
  const database = (...refusals: Error[]) =>
    mockQuery.mockImplementation(async (sql: string) => {
      if (/COUNT\(\*\)/.test(sql)) return queryResult([{ count: String(others) }]);
      if (/^\s*SELECT role FROM/.test(sql)) return queryResult([{ role: 'owner' }]);
      if (/^\s*SELECT/.test(sql)) return queryResult([member]);
      const refused = refusals[writes++];
      if (refused) throw refused;
      return queryResult([{ ...member, id: 'm', user_id: 'member', tenant_id: 'school' }]);
    });

  const changes: Array<[string, () => Promise<unknown>]> = [
    ['removing', async () => (await import('../services/userService')).removeUserFromTenant('member', 'school', 'owner', 'caller')],
    ['another role', async () => (await import('../services/userService')).updateUserMembership('member', 'school', { role: 'viewer' }, 'caller', 'owner')],
  ];

  describe.each(changes)('%s', (_what, change) => {
    it('is made once more after that one constraint', async () => {
      database(MET_ANOTHER);
      await change();
      expect(writes).toBe(2);
    });

    it('is not made a third time', async () => {
      database(MET_ANOTHER, MET_ANOTHER);
      await expect(change()).rejects.toBe(MET_ANOTHER);
      expect(writes).toBe(2);
    });

    it.each([
      ['another check', refusal('23514', 'role_history_role_check')],
      ['another code with that name', refusal('23505', 'role_history_ends_after_it_starts')],
      ['a deadlock', refusal('40P01')],
      ['a lost connection', new Error('Connection terminated unexpectedly')],
    ])('is not made again after %s', async (_error, error) => {
      database(error);
      await expect(change()).rejects.toBe(error);
      expect(writes).toBe(1);
    });

    it('is refused on the second try for who is the last owner by then', async () => {
      database(MET_ANOTHER);
      const read = mockQuery.getMockImplementation()!;
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        try {
          return await read(sql, params);
        } catch (error) {
          member = { ...member, role: 'owner' };
          others = 0;
          throw error;
        }
      });
      await expect(change()).rejects.toThrow(/last owner/);
      expect(writes).toBe(1);
    });
  });
});
