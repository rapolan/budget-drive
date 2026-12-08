import { describe, it, expect, vi } from 'vitest';
import { mockQuery, mockGetClient } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

/**
 * Deny by default for /students routes (docs/ARCHITECTURE.md §69).
 *
 * Reads every route the running app actually registers - from every
 * router, not one file - and fails if a /students route has no explicit
 * permission rule (a requireRole / allowAnyRole middleware, which carries
 * `allowedRoles`) placed before its handler. A /students route added later
 * without a rule fails CI here.
 *
 * It also pins exactly which /students routes an instructor may reach: an
 * instructor-callable route must narrow them to their own assigned
 * students and strip money in the controller, so adding one is a decision
 * that must update this list on purpose.
 */

type Layer = {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: { allowedRoles?: readonly string[] } }[] };
  name?: string;
  handle: { stack?: Layer[] };
};

function collectRoutes(stack: Layer[], found: { key: string; rule: readonly string[] | null; ruleBeforeHandler: boolean }[] = []) {
  for (const layer of stack) {
    if (layer.route) {
      const handlers = layer.route.stack;
      const ruleIndex = handlers.findIndex((h) => Array.isArray(h.handle.allowedRoles));
      for (const method of Object.keys(layer.route.methods)) {
        found.push({
          key: `${method.toUpperCase()} ${layer.route.path}`,
          rule: ruleIndex >= 0 ? handlers[ruleIndex].handle.allowedRoles! : null,
          ruleBeforeHandler: ruleIndex >= 0 && ruleIndex < handlers.length - 1,
        });
      }
    } else if (layer.name === 'router' && layer.handle.stack) {
      collectRoutes(layer.handle.stack, found);
    }
  }
  return found;
}

async function studentRoutes() {
  const { default: app } = await import('../app');
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  return collectRoutes(stack).filter((r) => r.key.split(' ')[1].startsWith('/students'));
}

describe('every /students route has an explicit permission rule (deny by default)', () => {
  it('finds the /students routes from the running app (sanity: the walk sees them)', async () => {
    const routes = await studentRoutes();
    expect(routes.length).toBeGreaterThanOrEqual(25); // 29 when this was written
    expect(routes.map((r) => r.key)).toContain('GET /students/:id');
    expect(routes.map((r) => r.key)).toContain('POST /students/:studentId/fee-flags/mark-paid');
  });

  it('no /students route is missing a rule, and every rule runs before the handler', async () => {
    const routes = await studentRoutes();
    const missing = routes.filter((r) => r.rule === null).map((r) => r.key);
    expect(missing, `routes with no requireRole/allowAnyRole rule: ${missing.join(', ')}`).toEqual([]);
    const late = routes.filter((r) => r.rule !== null && !r.ruleBeforeHandler).map((r) => r.key);
    expect(late, `routes whose rule is not before the handler: ${late.join(', ')}`).toEqual([]);
  });

  it('instructors reach only these /students routes (each narrows them in the controller)', async () => {
    const routes = await studentRoutes();
    const instructorRoutes = routes.filter((r) => r.rule?.includes('instructor')).map((r) => r.key).sort();
    expect(instructorRoutes).toEqual(
      [
        'GET /students', // own assigned students only, no money
        'GET /students/:id', // assigned only (403), no money
        'GET /students/:id/enrollments', // assigned only (403), no money
        'GET /students/:id/guardians', // assigned only (403)
        'GET /students/instructor/:instructorId', // own roster only (403), no money
      ].sort()
    );
    // ...and every write is closed to them.
    const instructorWrites = routes.filter((r) => r.rule?.includes('instructor') && !r.key.startsWith('GET '));
    expect(instructorWrites).toEqual([]);
  });
});
