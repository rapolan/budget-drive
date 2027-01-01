# Budget Drive Protocol (BDP) — CLAUDE.md

Multi-tenant driving school management platform. React + Express + PostgreSQL.
BSV blockchain integration exists but is **currently disabled** behind a feature flag.

## Architecture

- Monorepo layout: `/backend` (Express + TypeScript + pg), `/frontend` (React 18 + Vite + Tailwind), `/docs`
- Layering: routes → controllers → services. **Services own all DB access.** Never write SQL in a controller or route.
- Multi-tenant: **EVERY query that touches tenant data MUST filter by `tenant_id`**, obtained via `getTenantId(req)` from `backend/src/middleware/tenantContext.ts`. A query without a tenant filter is a security bug, not a style issue. Flag it immediately if you see one.
- Naming: `snake_case` in the database, `camelCase` in TypeScript. Conversion helpers live in `backend/src/utils/caseConversion.ts` — use them, don't hand-roll mapping.
- Logging: use `logger` from `backend/src/utils/logger.ts` (Winston). No bare `console.log` in services or controllers.

## Docs: the index first

`docs/INDEX.md` names, for each subject, the § of ARCHITECTURE.md, the part of TESTING.md and the main files. Read it first, then **only** the § you need, never the whole of ARCHITECTURE.md or TESTING.md. A new subject, or a § that takes over a rule, gets its line in the index in the same PR.

## BSV / Ledger rules (IMPORTANT)

- All blockchain writes go through the `LedgerService` interface in `backend/src/services/ledger/`. Business logic must NEVER import `walletService` or `treasuryService` directly.
- **Exemption:** `treasuryService.createTransaction` itself is allowed to import `walletService` — it's the pre-ledger-seam implementation, gated behind `BSV_ENABLED`. While the flag is off it only writes to PostgreSQL (`treasury_transactions` table); when `BSV_ENABLED=true` it also calls `writeToBSVBlockchain` directly, which has not yet been migrated behind the `LedgerService` interface. This is scoped to `createTransaction` only — other code still must not import `walletService`/`treasuryService` directly.
- The active implementation is chosen at startup from `BSV_ENABLED` (see `ledger/index.ts`). It is currently `false` → `NoopLedgerService` runs (logs the action, returns `txid: null`).
- `bsv_transaction_id` columns are nullable by design. Code must tolerate `null` txids everywhere.
- Do not delete or rewrite `walletService.ts` / `treasuryService.ts` — they are the future real implementation. Wrap, don't remove.
- Treasury routes return `501 Not Implemented` while the flag is off. Do not remove them.
- Never write personal data to the chain in any form (including encrypted); only salted fingerprints / Merkle roots. See docs/research/bsv-anchoring-research.md §5.

## Record rules (IMPORTANT)

Decided by Rob, 2026-12-29. In full, with what is locked today: docs/BLOCKCHAIN.md § The record rules. What a school pays: docs/research/bsv-business-model.md.

1. The database keeps the records; BSV later only proves nobody changed them.
2. Add, never change: a correction, refund, void or cancellation is a new line.
3. Every important event writes a line in `audit_log`, in the same transaction. **A PR that adds or changes an important event writes that line, with a test.** `audit_log` can't be deleted, so never put a name, phone, address or note text in it.
4. One chain, over `audit_log`. No other chain or hash system per table; certificates keep their own fingerprint.
5. Names, phones, addresses, notes, open hours and settings stay editable and deletable.
6. The app never says "verified" or "on BSV" until BSV is really on.

## Commands

- Backend dev: `cd backend && npm run dev`
- Frontend dev: `cd frontend && npm run dev`
- Typecheck backend: `cd backend && npx tsc --noEmit` — **run after every change set**
- Typecheck frontend: `cd frontend && npx tsc --noEmit`
- Tests: `cd backend && npm test` (Vitest). Tenant-isolation tests must always pass.
- Lint: `npm run lint` in the relevant package
- Migrations: `cd backend && npm run migrate` (numbered SQL files in `backend/database/migrations`, applied in order, already-applied objects skipped safely).

## Conventions

- New migrations are **append-only**: add a new numbered `.sql` file; never edit an existing migration. `001_baseline` was squashed pre-production on 2026-07-27 (zero production databases existed at the time). From the first production deployment onward, migrations are append-only with NO exceptions — never squash, renumber, or edit an existing migration again.
- API responses follow the existing `{ success, data, message }` envelope — match it.
- Validation happens at the route layer using the hand-rolled middleware in `backend/src/middleware/validate.ts` (`validateRequired`, `validateRequiredOneOf`, `validateDateRangePair`, `validateNumeric`, etc.) — plain closures that throw `AppError(400)`. `express-validator` is a listed dependency but is unused; don't introduce it alongside the existing pattern.
- Route tests must send the **real frontend payload shape**, copied from the component and `frontend/src/api/*` module that calls the route, including explicit `null`s, empty arrays and `0`. A test body that is tidier than what the UI sends hides real 400s. Optional validators treat `undefined` and `null` as "not provided".
- No new dependencies without asking first. The dependency list was recently pruned — keep it lean.
- Frontend data fetching goes through `frontend/src/api/*` modules and TanStack Query. No fetch/axios calls inside components.
- Every screen is made of the shared pieces: docs/ARCHITECTURE.md §134 "The pieces" says which one for what (`Tabs`, `FilterButton`, `FilterSelect`, `WINDOW_FIELD`, `StatusLabel`, ...). Buttons use `common/Button`. Do not hand-roll a look; `onlySharedPieces.test.ts` fails on it.
- Guardian matching and duplicate detection live in the backend service layer only, never in React, so a future public signup form can reuse them. Matching (`findGuardianCandidates`/`findExactGuardianMatch`) never links — it surfaces candidates only; linking is always an explicit, separate call naming both a `studentId` and a `guardianId`.
- `students.email` is nullable — required server-side for adults (18+ by `date_of_birth`), optional for minors. Don't assume it's always present.
- All date and wall-clock interpretation resolves in the tenant's timezone via `backend/src/utils/tenantTime.ts` — never server or browser local time. See docs/ARCHITECTURE.md § Tenant Timezone Authority. The frontend never computes a timezone boundary itself, only ever renders `tenantNow`/`startTimeLocal`/`endTimeLocal` values already resolved server-side and threaded through `GET /tenant/settings` and the ranked-slots endpoint; plain `date-fns` stays frontend-safe only for calendar-day arithmetic on an already-resolved string, never for converting an instant, and `date-fns-tz` must never be added to the frontend.
- Postgres numeric columns serialize as JSON strings. Coerce numeric API fields to numbers at the API boundary before use in arithmetic, comparison, or formatting. Never assume a numeric column arrives as a number.

## Do not touch

- `backend/database/migrations/*` (append-only, see above)
- `deployment-info.json` (LARS/CARS deployment schema)

## Definition of done for any task

1. `npx tsc --noEmit` clean in every package you touched
2. `npm run lint` clean
3. Tests pass (and new logic has tests if it's auth, tenant scoping, scheduling conflicts, or payments)
4. No secrets, keys, or WIFs in code or committed config
5. Any change that adds or alters a schema-referenced column, table, or type includes its migration file in the SAME commit.
6. Any change to the schema, an API surface, or a user-facing feature updates the relevant docs (ARCHITECTURE, BLUEPRINTS, TESTING) in the same session.
