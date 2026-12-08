import { describe, it, expect, vi } from 'vitest';
import { mockQuery, mockGetClient } from './mocks/database';

vi.mock('../config/database', () => ({ query: mockQuery, getClient: mockGetClient }));

/**
 * Deny by default, for the WHOLE API (docs/ARCHITECTURE.md §69, §70).
 *
 * Reads every route the running app actually registers - every router and
 * the routes registered straight on the app - and fails if any route has no
 * explicit permission rule (a requireRole / allowRoles / allowAnyRole /
 * allowOwnAccount / publicRoute middleware, which carries `allowedRoles`),
 * on the route itself or on its router (treasury's router-wide gate). A
 * route added later without a rule fails CI here.
 *
 * It also pins, as exact lists that must be changed on purpose:
 *   - which routes are public (no sign-in at all);
 *   - which routes an instructor may reach (each narrows them to their own
 *     lessons / assigned students in the controller and strips money);
 *   - which non-GET routes a viewer may reach (viewer is read-only: only
 *     their own account, and booking checks that change nothing).
 */

type Handle = { allowedRoles?: readonly string[]; public?: true; stack?: Layer[] };
type Layer = {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: Handle }[] };
  name?: string;
  regexp?: RegExp;
  handle: Handle;
};
type FoundRoute = { key: string; rule: readonly string[] | null; isPublic: boolean; ruleBeforeHandler: boolean };

/** The path a router is mounted at, read back from Express 4's mount regexp. */
function mountPath(layer: Layer): string {
  const source = layer.regexp?.source ?? '';
  const match = source.match(/^\^((?:\\\/[\w.-]+)+)/);
  return match ? match[1].replace(/\\\//g, '/') : '';
}

function collectRoutes(stack: Layer[], prefix = '', inherited: Handle | null = null, found: FoundRoute[] = []) {
  let routerRule = inherited;
  for (const layer of stack) {
    if (layer.route) {
      const handlers = layer.route.stack;
      const ruleIndex = handlers.findIndex((h) => Array.isArray(h.handle.allowedRoles));
      const rule = ruleIndex >= 0 ? handlers[ruleIndex].handle : routerRule;
      for (const method of Object.keys(layer.route.methods)) {
        found.push({
          key: `${method.toUpperCase()} ${prefix}${layer.route.path}`,
          rule: rule ? rule.allowedRoles! : null,
          isPublic: rule?.public === true,
          // A router-wide rule runs before every route in it by construction.
          ruleBeforeHandler: ruleIndex >= 0 ? ruleIndex < handlers.length - 1 : rule !== null,
        });
      }
    } else if (layer.name === 'router' && layer.handle.stack) {
      collectRoutes(layer.handle.stack, prefix + mountPath(layer), routerRule, found);
    } else if (Array.isArray(layer.handle.allowedRoles)) {
      // router.use(requireRole(...)) - applies to every later route in this router.
      routerRule = layer.handle;
    }
  }
  return found;
}

async function allRoutes() {
  const { default: app } = await import('../app');
  const stack = (app as unknown as { _router: { stack: Layer[] } })._router.stack;
  return collectRoutes(stack);
}

const API = '/api/v1';

describe('every API route has an explicit permission rule (deny by default)', () => {
  it('finds the routes from the running app (sanity: the walk sees every router)', async () => {
    const keys = (await allRoutes()).map((r) => r.key);
    expect(keys.length).toBeGreaterThanOrEqual(180); // 185 when this was written
    for (const sample of [
      `GET ${API}/students/:id`,
      `POST ${API}/students/:studentId/fee-flags/mark-paid`,
      `GET ${API}/treasury/balance`,
      `POST ${API}/auth/login`,
      `DELETE ${API}/users/:id`,
      'GET /health',
    ]) {
      expect(keys).toContain(sample);
    }
  });

  it('no route is missing a rule, and every rule runs before the handler', async () => {
    const routes = await allRoutes();
    const missing = routes.filter((r) => r.rule === null).map((r) => r.key);
    expect(missing, `routes with no permission rule: ${missing.join(', ')}`).toEqual([]);
    const late = routes.filter((r) => r.rule !== null && !r.ruleBeforeHandler).map((r) => r.key);
    expect(late, `routes whose rule is not before the handler: ${late.join(', ')}`).toEqual([]);
  });

  it('only these routes are public (no sign-in)', async () => {
    const routes = await allRoutes();
    expect(routes.filter((r) => r.isPublic).map((r) => r.key).sort()).toEqual(
      [
        'GET /health',
        `GET ${API}/calendar-feed/:token.ics`, // the feed token is the credential
        `POST ${API}/signup/validate-code`,
        `POST ${API}/signup`,
        `GET ${API}/google-calendar/oauth-callback`, // signed state parameter
        `POST ${API}/auth/login`,
        `GET ${API}/auth/invite-info`,
        `POST ${API}/auth/accept-invite`,
      ].sort()
    );
    // An empty rule that is not marked public would let nobody in - flag it.
    const emptyNotPublic = routes.filter((r) => r.rule?.length === 0 && !r.isPublic).map((r) => r.key);
    expect(emptyNotPublic).toEqual([]);
  });

  it('instructors reach only these routes (each narrows them to their own in the controller)', async () => {
    const routes = await allRoutes();
    const instructorRoutes = routes.filter((r) => r.rule?.includes('instructor')).map((r) => r.key).sort();
    expect(instructorRoutes).toEqual(
      [
        // Their own account
        `POST ${API}/auth/logout`,
        `GET ${API}/auth/me`,
        `PATCH ${API}/auth/me`,
        `POST ${API}/auth/change-password`,
        // The school's name and settings (every screen)
        `GET ${API}/tenant/current`,
        `GET ${API}/tenant/settings`,
        // My Schedule and lesson details: own lessons only (403), no price
        `GET ${API}/lessons/instructor/:instructorId`,
        `POST ${API}/lessons/:id/complete`,
        `POST ${API}/lessons/:id/no-show`,
        `POST ${API}/lessons/:id/cancel`,
        // My Students: assigned students only (403), no money (§69)
        `GET ${API}/students/instructor/:instructorId`,
        `GET ${API}/students`,
        `GET ${API}/students/:id`,
        `GET ${API}/students/:id/enrollments`,
        `GET ${API}/students/:id/guardians`,
        // My Profile: own record, own calendar feed, own Google connection
        `GET ${API}/instructors/me`,
        `GET ${API}/calendar-feed/feed/status/:instructorId`,
        `POST ${API}/calendar-feed/feed/setup/:instructorId`,
        `GET ${API}/google-calendar/connect/:instructorId`,
        `GET ${API}/google-calendar/status/:instructorId`,
        `POST ${API}/google-calendar/disconnect/:instructorId`,
        `POST ${API}/google-calendar/resync/:instructorId`,
        // Still open to instructors, closed in the follow-up PR (Step 1):
        // no instructor screen calls them.
        `GET ${API}/guardians`,
        `GET ${API}/guardians/candidates`,
        `GET ${API}/guardians/exact-match`,
        `GET ${API}/guardians/:id`,
        `GET ${API}/guardians/:id/students`,
        `GET ${API}/enrollments/:id`,
        `GET ${API}/enrollments/:id/withdrawal-transcript`,
        `GET ${API}/enrollments/:id/payment-status`,
        `GET ${API}/instructors/:instructorId/fee-flags`,
      ].sort()
    );
  });

  it('viewer is read-only: the only non-GET routes it reaches are its own account and booking checks that change nothing', async () => {
    const routes = await allRoutes();
    const viewerWrites = routes
      .filter((r) => r.rule?.includes('viewer') && !r.key.startsWith('GET '))
      .map((r) => r.key)
      .sort();
    expect(viewerWrites).toEqual(
      [
        `POST ${API}/auth/logout`,
        `PATCH ${API}/auth/me`, // own name and phone
        `POST ${API}/auth/change-password`,
        // POST for the request body; they compute and change nothing
        `POST ${API}/availability/find-slots`,
        `POST ${API}/availability/find-slots-ranked`,
        `POST ${API}/availability/check-conflicts`,
        `POST ${API}/availability/validate-booking`,
      ].sort()
    );
  });
});
