import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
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
const ROLES = ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const;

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
        // After-lesson note on their own completed lesson, 7 days (§72)
        `PATCH ${API}/lessons/:id/instructor-note`,
        // Its versions: the ones they wrote, of their own lesson (§72)
        `GET ${API}/lessons/:id/instructor-note/versions`,
        // The last after-lesson note: assigned students, and a lesson they teach (§72, §28)
        `GET ${API}/lessons/student/:studentId/last-completed-note`,
        // My Students: assigned students only (403), no money (§69)
        `GET ${API}/students/instructor/:instructorId`,
        `GET ${API}/students`,
        // The Students page (§108): the same narrowing as the list above
        `GET ${API}/students/overview`,
        `GET ${API}/students/:id`,
        // A student's own page (§111): the row of /students/overview, own students only
        `GET ${API}/students/:id/overview`,
        // Their badges (§122): own students only (403)
        `GET ${API}/students/:id/badges`,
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
        // Fees from their own lessons only (another instructor's -> 403),
        // trimmed to student, lesson date, amount and status (§71)
        `GET ${API}/instructors/:instructorId/fee-flags`,
        // What to collect for a colleague, with their own lessons (§72): own id only.
        `GET ${API}/instructors/:instructorId/fees-to-collect`,
        // Their only write about money: "Paid to me" on their own
        // instructor-payee flag (§72), logged, no undo
        `POST ${API}/fee-flags/:id/paid-to-me`,
        // Their own earnings: lessons, hours, hourly rate, own fee flags -
        // no prices, gross or net (§72)
        `GET ${API}/instructors/:id/earnings`,
        // My certificates: the forms they hold and what the office recorded
        // for them - read-only, no DOB or permit number (§74)
        `GET ${API}/certificate-stock/mine`,
      ].sort()
    );
  });

  it('every role against every route matches the pinned matrix (fixtures/routeRoleMatrix.txt)', async () => {
    const routes = await allRoutes();
    const row = (r: FoundRoute) =>
      `${r.isPublic ? 'public   ' : ROLES.map((role, i) => (r.rule?.includes(role) ? 'OASVI'[i] : '-')).join(' ')}  ${r.key}`;
    const actual = routes.map(row).sort();
    // \r?\n: a Windows checkout (core.autocrlf) has CRLF line endings.
    const pinned = readFileSync(join(__dirname, 'fixtures', 'routeRoleMatrix.txt'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.startsWith('#'))
      .sort();
    // toEqual, not a snapshot: a changed rule must be changed in the table by hand.
    expect(actual).toEqual(pinned);
  });

  describe('the role model (§72), read from the same rules', () => {
    const reach = async (role: string, key: string) => {
      const route = (await allRoutes()).find((r) => r.key === key);
      expect(route, key).toBeDefined();
      return route!.rule?.includes(role) ?? false;
    };

    it('only the owner changes school settings or finishes onboarding; admin keeps availability settings and notification test/retry', async () => {
      for (const key of [`PUT ${API}/tenant/settings`, `POST ${API}/onboarding/complete`]) {
        expect(await reach('owner', key), key).toBe(true);
        for (const role of ['admin', 'staff', 'viewer', 'instructor']) expect(await reach(role, key), `${role} ${key}`).toBe(false);
      }
      for (const key of [`PUT ${API}/availability/settings`, `POST ${API}/notifications/test`, `POST ${API}/notifications/:id/retry`]) {
        expect(await reach('admin', key), key).toBe(true);
      }
    });

    it('staff cannot reach users, settings, earnings, instructor pay/create/delete/service areas, waivers, refunds, write-offs, certificate issue/void, payment edits or treasury', async () => {
      for (const key of [
        `GET ${API}/users/`, `GET ${API}/users/:id`, `POST ${API}/users/`, `POST ${API}/users/invite`, `PATCH ${API}/users/:id`, `DELETE ${API}/users/:id`,
        `POST ${API}/users/:id/reset-password`, `POST ${API}/users/:id/resend-invite`,
        `PUT ${API}/tenant/settings`, `POST ${API}/onboarding/complete`, `PUT ${API}/availability/settings`,
        `GET ${API}/instructors/:id/earnings`, `GET ${API}/instructors/:instructorId/fee-flags`,
        `POST ${API}/instructors`, `DELETE ${API}/instructors/:id`, `PUT ${API}/instructors/:id/service-areas`,
        `POST ${API}/fee-flags/:id/waive`, `POST ${API}/fee-flags/:id/undo-paid-to-instructor`,
        `POST ${API}/payments/:id/refund`, `POST ${API}/payments/:id/adjustments`, `POST ${API}/payments/:id/correct`,
        `POST ${API}/students/:id/refund-credit`, `POST ${API}/students/:id/write-off`, `POST ${API}/write-offs/:id/reverse`,
        // §73: issuing moved to "staff reach the route, the service checks
        // the school's setting" (test below); voiding stays owner/admin.
        `POST ${API}/certificates/void`, `POST ${API}/certificates/:id/void-issued`,
        `POST ${API}/enrollments/:id/reopen`,
        `PUT ${API}/payments/:id`, `DELETE ${API}/payments/:id`,
        `GET ${API}/treasury/balance`, `GET ${API}/treasury/transactions`, `GET ${API}/treasury/statistics`, `GET ${API}/treasury/status`,
      ]) {
        expect(await reach('staff', key), key).toBe(false);
        // Owner/admin keep all of it, except the two owner-only routes.
        const ownerOnly = key === `PUT ${API}/tenant/settings` || key === `POST ${API}/onboarding/complete`;
        expect(await reach('admin', key), `admin ${key}`).toBe(!ownerOnly);
        expect(await reach('owner', key), `owner ${key}`).toBe(true);
      }
    });

    it('staff keep the front desk: students, booking, cancels, payments taken, per-student fees, vehicles, classroom, instructor contact and schedule, certificate reads', async () => {
      for (const key of [
        `POST ${API}/students`, `PUT ${API}/students/:id`, `POST ${API}/students/:id/contacted`, `POST ${API}/lessons`, `POST ${API}/lessons/:id/cancel`,
        `POST ${API}/payments`, `POST ${API}/fee-flags/:id/record-payment`, `POST ${API}/students/:studentId/fee-flags/mark-paid`,
        `GET ${API}/students/:studentId/fee-flags`, `GET ${API}/students/:studentId/fee-flags/history`,
        `POST ${API}/enrollments/:id/complete`, `POST ${API}/enrollments/:id/withdraw`,
        `POST ${API}/vehicles`, `POST ${API}/classroom/cohorts`, `PUT ${API}/instructors/:id`,
        `PUT ${API}/availability/instructor/:instructorId/week`, `GET ${API}/certificates/worklist`,
      ]) {
        expect(await reach('staff', key), key).toBe(true);
      }
    });

    it('approvals (§73): the office reaches every approval route (the service decides who may approve what); instructor and viewer reach none', async () => {
      const approvalRoutes = (await allRoutes()).filter((r) => r.key.includes(`${API}/approvals`)).map((r) => r.key);
      expect(approvalRoutes.sort()).toEqual(
        [
          `GET ${API}/approvals`,
          `GET ${API}/approvals/summary`,
          `GET ${API}/approvals/:id`,
          `POST ${API}/approvals`,
          `POST ${API}/approvals/:id/approve`,
          `POST ${API}/approvals/:id/decline`,
        ].sort()
      );
      for (const key of approvalRoutes) {
        for (const role of ROLES) {
          expect(await reach(role, key), `${role} ${key}`).toBe(['owner', 'admin', 'staff'].includes(role));
        }
      }
    });

    it('certificate issue (§73): staff reach the route (the service lets them issue only when the school allows it); instructor and viewer do not', async () => {
      for (const key of [`POST ${API}/enrollments/:enrollmentId/certificate`, `POST ${API}/enrollments/:enrollmentId/complete-and-issue-de-certificate`]) {
        for (const role of ROLES) {
          expect(await reach(role, key), `${role} ${key}`).toBe(['owner', 'admin', 'staff'].includes(role));
        }
      }
    });

    it('certificate stock (§74): every route and exactly who reaches it', async () => {
      const O = 'owner', A = 'admin', S = 'staff', V = 'viewer', I = 'instructor';
      const expected: Record<string, string[]> = {
        // Reads with no student data: the office and the viewer.
        [`GET ${API}/certificate-stock`]: [O, A, S, V],
        [`GET ${API}/certificate-stock/batches/:id/serials`]: [O, A, S, V],
        [`GET ${API}/certificate-stock/held-too-long`]: [O, A, S, V],
        // Office tools (student data, or a write).
        [`GET ${API}/certificate-stock/next`]: [O, A, S],
        [`GET ${API}/certificate-stock/serials/:serialNumber`]: [O, A, S],
        [`GET ${API}/certificate-stock/instructors/:instructorId/held`]: [O, A, S],
        [`GET ${API}/certificate-stock/students/:studentId/btw`]: [O, A, S],
        [`GET ${API}/certificate-stock/batches/:id/dl803`]: [O, A, S],
        [`POST ${API}/certificate-stock/hand-out`]: [O, A, S],
        [`POST ${API}/certificate-stock/return`]: [O, A, S],
        [`POST ${API}/certificate-stock/worksheet`]: [O, A, S],
        // Receiving stock and the existing-certificate dry run: owner/admin.
        [`POST ${API}/certificate-stock/batches/preview`]: [O, A],
        [`POST ${API}/certificate-stock/batches`]: [O, A],
        [`GET ${API}/certificate-stock/existing-certificates-report`]: [O, A],
        // Lost or stolen is final: the owner alone.
        [`POST ${API}/certificate-stock/lost-stolen`]: [O],
        // The instructor's own forms, and nobody else's view of them.
        [`GET ${API}/certificate-stock/mine`]: [I],
      };
      const stockRoutes = (await allRoutes()).filter((r) => r.key.includes(`${API}/certificate-stock`));
      expect(stockRoutes.map((r) => r.key).sort()).toEqual(Object.keys(expected).sort());
      for (const route of stockRoutes) {
        expect([...(route.rule ?? [])].sort(), route.key).toEqual([...expected[route.key]].sort());
      }
    });

    it('the instructor writes only on their own lessons and their own "Paid to me"; nobody else writes the after-lesson note or "Paid to me"', async () => {
      for (const key of [`PATCH ${API}/lessons/:id/instructor-note`, `POST ${API}/fee-flags/:id/paid-to-me`]) {
        for (const role of ROLES) expect(await reach(role, key), `${role} ${key}`).toBe(role === 'instructor');
      }
      expect(await reach('instructor', `POST ${API}/fee-flags/:id/undo-paid-to-instructor`)).toBe(false);
    });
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
