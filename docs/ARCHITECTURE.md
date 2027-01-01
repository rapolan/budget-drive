# Budget Drive Protocol (BDP) - Technical Architecture

**Version:** 2.2  
**Last Updated:** September 2026  
**Status:** Authoritative Technical Reference for the sections below marked as such. **§1-4 are the exception** — they describe a future, optional overlay/anchoring layer that does not exist in this codebase today (see the notice at the top of §1).

---

## 1. System Overview

> **§1-4 describe future, optional work — not current architecture.** Found stale during a codebase health audit: this section previously read as if MongoDB, `@bsv/overlay-express`, Topic Managers, and Lookup Services were already built and running. None of them are — there is no MongoDB dependency, connection, or code anywhere in this repo, and `@bsv/overlay-express` is not installed (confirmed via `package.json` and a full-repo grep). **The app's actual, current database is PostgreSQL end to end** — every table this app reads or writes lives there; nothing is split across a second datastore. What §1-4 describe below is BSV Overlay Services, Project Babbage's reference architecture for a *separate*, optional service that would sit alongside this app and index on-chain lookup data in MongoDB — it is not, and was never meant to be, a replacement for PostgreSQL. This mirrors how `docs/BLOCKCHAIN.md` and `docs/BLUEPRINTS.md` already frame the rest of this app's BSV work honestly (deferred, `BSV_ENABLED=false`, no blockchain code written yet for most of it) — §1-4 is corrected here to match that same honesty rather than reading as a description of what's currently deployed. See `docs/ARCHITECTURE.md` §23 and `docs/BLOCKCHAIN.md` for what BSV-adjacent work is actually built today (all of it dormant scaffolding, `BSV_ENABLED=false`).

BDP is a multi-tenant driving school management platform. **Today**, it runs on a single operational datastore (PostgreSQL) with no blockchain writes active. The **Hybrid Data Layer** described below is the long-term design this app is built to grow into, balancing operational performance and privacy with blockchain-backed immutability and auditability — once that work is actually built and `BSV_ENABLED` is turned on for real.

### Core Tech Stack

**Currently running:**
- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS
- **Backend:** Node.js 24, Express, TypeScript (`engines.node` is `24.x`; production and CI run Node 24, see §80)
- **Database:** PostgreSQL 18 in production and CI — the only datastore this app uses today. No MongoDB, no overlay service, nothing else.
- **Blockchain (dormant scaffolding only):** `@bsv/sdk` is a real dependency, used by the `LedgerService` seam (see §23) — but `BSV_ENABLED=false` in every environment this app runs in, so none of it executes.

**Future, not yet built:**
- **Overlay DB:** MongoDB, for indexing on-chain data once real anchoring exists (Project Babbage's Overlay Services pattern — a separate service, not a replacement for the PostgreSQL database above).
- **Overlay Services runtime:** `@bsv/overlay-express` — not installed, not a dependency of this app.

---

## 2. The Hybrid Data Layer (Future Design — Not Yet Built)

The table below describes the target three-layer architecture this app is designed to grow into. **Today, only the "Operational" row is real** — everything this app currently stores lives in PostgreSQL, including anything that would eventually move to the other two rows.

| Layer | Technology | Purpose | Key Data | Status |
|-------|------------|---------|----------|--------|
| **Operational** | PostgreSQL | Fast queries, PII protection | Student names, addresses, performance notes, real-time schedule state. | **Live today** |
| **Audit/Financial** | BSV Blockchain | Immutable truth, timestamps | Booking hashes, payment proofs, Merkle proofs, certificates, protocol fees. | Not built — `BSV_ENABLED=false`, see §23 |
| **Overlay Index** | MongoDB | Queryable audit trail | Indexed hashes, SPV proofs, aggregated stats for AI agents/DMV. | Not built — no MongoDB dependency exists |

### Data Sovereignty Framework (Design Intent, Once the Other Two Layers Exist)
The eventual "Where Does This Data Go?" decision tree, once the Audit/Financial and Overlay Index layers are actually built:
- **Financial/Payment?** → Blockchain + MongoDB index.
- **Provable/Verifiable?** → Hash on Blockchain, full data in PostgreSQL.
- **Personal Identifiable Info (PII)?** → PostgreSQL only (Private).
- **High-Volume Operational?** → PostgreSQL (Fast).

Today, everything — PII, financial records, everything — lives in PostgreSQL only, since the other two layers don't exist yet.

---

## 3. BSV Standards & Protocols (Target Standards — Reference Only Today)

The BRC standards below are what this app's future BSV integration is designed to interoperate with. None of this is wired up while `BSV_ENABLED=false`; §23's `LedgerService` seam is the actual, current landing spot for BSV-shaped calls, and it reserves protocol action types (`BDP_BOOK`, `BDP_PAY`, etc.) matching the fee schedule below for when real anchoring is built.

Direction and research (Dec 2026): see `docs/research/bsv-anchoring-research.md` (data stays in Postgres; salted fingerprints batched daily into one Merkle root per school; verifiable certificates first).

### Key Standards (Not Yet Implemented)
- **BRC-100:** Unified Wallet-to-Application Interface. Would be used for user auth and transaction signing.
- **BRC-52:** Identity & Verifiable Credentials. Would be used for instructor licenses and course completion certificates — see `docs/BLOCKCHAIN.md` §5 for how this differs from the plain operational certificate-tracking feature that IS built today (`docs/ARCHITECTURE.md` §13).
- **BRC-22 (SHIP):** Synchronizes Hosting for Indexing Peers. Would broadcast transactions to overlay hosts.
- **BRC-24 (SLAP):** Service Lookup Availability Protocol. Would discover available lookup services.
- **BEEF:** Background Evaluation Extended Format. The standard transaction envelope format this would use.

### Protocol Prefixes & Fees
These are real, already reserved as `LedgerActionType` values in `backend/src/services/Ledger/LedgerService.ts` today (see §23) — but only ever fire when `BSV_ENABLED=true`, which no environment currently has set.

| Prefix | Action | Fee (sats) |
|--------|--------|------------|
| `BDP_BOOK` | Lesson Booking | 5 |
| `BDP_PAY` | Payment Record | 3 |
| `BDP_CERT` | Certificate Issuance | 10 |
| `BDP_NOTIFY` | Notification Sent | 1 |
| `BDP_PROGRESS`| Student Milestone | 2 |

---

## 4. Overlay Services Architecture (Future, Optional — Not Built)

None of this exists in the codebase today — no MongoDB, no `@bsv/overlay-express`, no Topic Manager or Lookup Service code anywhere in this repo. This section is kept as a design reference for what a future, separate overlay service could look like, per Project Babbage's Overlay Services reference architecture, should real on-chain anchoring ever be built out beyond the dormant `LedgerService` scaffolding described in §23.

The "Overlay" would consist of **Topic Managers** (admittance) and **Lookup Services** (indexing/querying) — a separate service from this app, communicating with it rather than being part of it.

### Topic Managers (Validation) — Proposed, Not Built
Would decide which transaction outputs enter the overlay.
- **`tm_bdp_lessons`**: Would validate `BDP_BOOK` structure (tenantId, studentHash, fee >= 5 sats).
- **`tm_bdp_payments`**: Would validate `BDP_PAY` structure (amount, currency, fee >= 3 sats).
- **`tm_bdp_certs`**: Would validate BRC-52 certificate signatures and protocol fees.

### Lookup Services (Querying) — Proposed, Not Built
Would answer queries about the admitted data.
- **`ls_bdp_lessons`**: Would query lessons by `studentHash`, `instructorHash`, or `date_range`.
- **`ls_bdp_payments`**: Would query financial history and payment proofs.

---

## 5. Security & Privacy

### Hashing Strategy
To maintain student privacy while providing a public audit trail, we use sha256 hashes for identifiers on-chain:
- **`blockchain_student_hash`**: `sha256(student_id + salt)`
- **`blockchain_lesson_hash`**: `sha256(lesson_id + start_time + parties)`

### Role-Based Access Control (RBAC)
Five roles (§72): **owner**, **admin**, **staff**, **instructor**, **viewer**. Every API route names its own rule and anything unnamed is refused (deny by default, §70); `backend/src/__tests__/fixtures/routeRoleMatrix.txt` pins every route against every role. Every query filters by `tenant_id`.

- **Owner:** everything, including school settings, user management and marking certificate forms lost or stolen (§74).
- **Admin:** the office plus money and certificate decisions (refunds, write-offs, approvals, certificate issue/void, receiving certificate stock); not school settings.
- **Staff:** day-to-day office work; money and certificate changes are requests an owner/admin approves (§73), unless the owner turns on "Staff can issue certificates".
- **Instructor:** their own schedule, the students they teach (§28), own fee flags and earnings, and their own certificate forms (§74), enforced server-side (§28, §69).
- **Viewer:** read-only; no payments and no student personal fields (§70, §71); certificate stock without student data (§74).

---

## 6. Student Progress & Lifecycle

A `student` is a **person** — identity, address, date of birth, guardians, permit details. Program state (required hours, progress, completion, license type) lives on that person's **enrollments**, not on the student row. This split exists because a driving school actually offers two distinct programs a person may take independently: see §11 "Enrollments" for the full model. This section covers the progress-calculation and completion mechanics that now operate on an enrollment.

Progress is derived live, never stored as a running total. `enrollments` has no hours-completed column at all — carrying one forward from the old `students.total_hours_completed` (a dead legacy column that nothing wrote to) would have recreated the exact stale-cache trap this design avoids.

- **Track derivation** (`backend/src/services/studentProgressService.ts`, `computeStudentProgress`; counts only behind-the-wheel lessons since §121): unchanged in algorithm, changed in input — it takes an enrollment's `hoursRequired`/`completed`/`completedAt`/`completionReason`/`trackOverride` plus the person's `dateOfBirth` (passed separately, since identity stays on the student). A student's age is computed live from `date_of_birth` (never persisted). Minors (under 18, or `date_of_birth` null) progress on an **hours track** against the enrollment's `hours_required`, defaulted at creation from the tenant's `tenant_settings.default_hours_required`. Adults (18+) progress on a **lessons track** — booked-lesson count vs. completed-lesson count, since adults have no mandated hour minimum. `enrollments.track_override` (`'hours' | 'lessons' | null`) lets an admin pin a track regardless of age (used at the turning-18 boundary), scoped to the specific enrollment.
- **Lesson-equivalent view** (`tenant_settings.standard_lesson_length_minutes`, integer, default 120): `computeStudentProgress` uses it to say how many lessons are left to do and to book for a student whose hours are counted, always from the hours that are left (§122). They have no `lessonsRequired`. Adults' `lessonsRequired` is simply an alias for their existing `lessonsBooked`. `percentComplete` is hours done of hours required on the hours track (§122), and lessons done of lessons booked on the lessons track.
- **Completion**: `enrollments.completed`/`completed_at`/`completed_by`/`completion_reason` are the sole source of truth for program completion on that enrollment — not an hours-threshold auto-derivation. `POST /api/v1/enrollments/:id/complete` sets these columns and computes `completion_hash` (see §12). The minor-needs-guardian gate (§8) still evaluates against the **person**, resolved from the enrollment's `student_id`.
- **Reopen is a guarded write**, not a plain undo: `POST /api/v1/enrollments/:id/reopen` requires a non-empty `reason` in the body and is restricted to `owner`/`admin` roles (`requireRole`). It records `reopened_at`/`reopened_by`/`reopened_reason` — a new event, not an erasure — and deliberately never clears `completion_hash`, since the historical fact "a completion occurred" must survive a later reopen. Today's rule, also for a withdrawn program: §11 "Reopening a program". It returns `certificateExists: boolean` (of this enrollment's own certificates) so the caller can warn the user; the endpoint itself does not touch the certificate row.
- **Read-path attachment**: every student list/detail read (`getAllStudents`, `getStudentById`, `getStudentsByInstructor`) attaches a `progress` object derived from that student's **active** `driver_training` enrollment, via one batched query (not N+1). A student with no active `driver_training` enrollment (their prior one completed and no new one has started — a legitimate, common state, not an error) gets `progress: undefined`; `StudentProgressBar` renders "No active enrollment" for it, distinct from the zero-progress state.
- **Notifications**: the `notifications` table (fully defined in the baseline schema, previously unused) is now live. `backend/src/services/notificationService.ts` creates a `follow_up_due` notification when a lesson is marked `no_show`, auto-dismissed when that student's next lesson is booked, or when the office marks the student as contacted (§108). `backend/src/services/dashboardService.ts` — the first dedicated backend aggregation service — joins `lessons.status='no_show'` against active notifications to surface a no-show follow-up alert list.
- **New endpoints**: `POST /api/v1/enrollments/:id/complete`, `POST /api/v1/enrollments/:id/reopen`, `GET /api/v1/dashboard/no-show-alerts`, `POST /api/v1/dashboard/alerts/:notificationId/dismiss`.

---

## 7. Tenant Timezone Authority

**Start dates** (fix/school-day-dates): a program's `enrollment_date` and a new instructor's hire date are the school's day (`tenantToday`), given by the service. The column's own default, `CURRENT_DATE`, is the server's day: after 4 or 5 PM in Los Angeles that is tomorrow, and on New Year's Eve next year. The Add instructor window starts with `tenantNow.today`. Rows from before keep the day they have. Test: `startDatesRealDb`.

Every date, "today"/"tomorrow" calculation, wall-clock interpretation, and derived age in this codebase resolves against the **tenant's** configured timezone (`tenant_settings.timezone`) — never the server's own timezone, and never the browser's. This must hold regardless of what physical machine or region the Node process happens to run in, since the product is sold to driving schools nationwide. `timezone` is nullable and, as of migration 011, has no DB-level default — a newly created tenant starts with it genuinely unset (see "Timezone auto-detect" below); `resolveTenantTimezone` is what turns that `null` into a concrete zone for actual date math.

### Wall-clock storage, tenant-relative interpretation

**Storage is unchanged and does not encode a timezone.** The 84 `timestamp without time zone` columns, plus every `date`/`time` column, remain exactly as they are — a 2pm lesson is stored as wall-clock `14:00:00` and stays `14:00:00` across a daylight-saving transition. This is the correct design for scheduling: a lesson booked for "2pm" means 2pm in the tenant's own clock, not a fixed instant that would silently drift an hour twice a year. What changed is **interpretation** — which timezone a stored wall-clock value or a computed "today" is understood to mean when it's read, compared, or converted to/from a real UTC instant.

### The helper module — the single entry point

All tenant-timezone date math lives in **one** module: `backend/src/utils/tenantTime.ts`. No other backend file reimplements offset/DST logic, and none of it is ported into the frontend. Built on `date-fns` + `date-fns-tz`, which read the IANA tzdata bundled with Node's own ICU build — the same source of truth browsers and operating systems use, rather than hand-rolled and inevitably incomplete offset arithmetic.

Primitives exported:
- `resolveTenantTimezone(timezone)` — the configured zone, or the documented default (`DEFAULT_TENANT_TIMEZONE = 'America/Los_Angeles'`) when `null`/`undefined`/empty. This is the only place an unset timezone becomes a concrete zone for real date math.
- `tenantToday(timezone, reference?)` / `tenantTomorrow(timezone, reference?)` — today's/tomorrow's date as `YYYY-MM-DD` in the tenant's zone.
- `addTenantDays(dateStr, days, timezone)` — walks a date string forward/backward within the tenant's zone (used for day-by-day iteration instead of mutating a `Date` with `setDate`).
- `formatInTenantZone(date, timezone, formatStr?)` — formats a real UTC instant (a `Date`) as a string in the tenant's zone. Never `toISOString().split('T')[0]` for this — that reads the UTC calendar date, which differs from the tenant's for roughly half of every day.
- `zonedWallClockToUtc(dateStr, timeStr, timezone)` — the inverse: given a tenant wall-clock date+time, returns the correct UTC instant. This is the primitive that fixes slot serialization and lesson storage; it replaces both `new Date(); date.setHours(...)` (which sets the *process's* local time) and naive `` `${date}T${time}` `` string parsing (ambiguous — parsed as either UTC or process-local depending on the exact string shape).
- `tenantMonthBoundaries(timezone, reference?)` — start/end of a month in the tenant's zone, correct even when the reference instant's UTC month differs from the tenant's.
- `tenantDayOfWeek(dateStr, timezone)` — day-of-week for a date string, resolved in the tenant's zone rather than the process's.
- `parseTenantDateOnly(dateStr)` — parses a `YYYY-MM-DD` string into a `Date` at UTC midnight of that calendar date, for callers (e.g. `calculateAge`) that need to compare year/month/day components, not a real instant.

One exception is explicitly safe and does **not** go through the helper: extracting the calendar date from a plain Postgres `DATE` column value (e.g. `lessons.date`). A `Date` instance `pg` returns for a `DATE`-typed column is always UTC midnight of that calendar date — there's no wall-clock time attached, so `toISOString().split('T')[0]` carries no roll risk there specifically. This is called out inline with a comment everywhere it's used, so it isn't "fixed" by a future reader who doesn't realize the distinction. Contrast this with the same pattern applied to a real timestamp/instant value (e.g. a lesson's resolved start time), which *is* a live bug this module exists to eliminate.

### Where this applies

- **Scheduling** (`schedulingService.ts`): slot generation, date-range interpretation, "today"/"tomorrow" search-window origin, and conflict-detection date/time-string derivation all resolve in the tenant's zone.
- **Lesson storage** (`lessonService.ts`): a lesson's stored `date`/`start_time`/`end_time` are derived from the tenant zone consistently (previously the most severe bug found — the date was read in UTC while the time was read in server-local time, an internal inconsistency that could store a lesson on the wrong calendar day).
- **Lesson invites and calendar feeds** (`lessonInviteService.ts`, `calendarFeedService.ts`): invite date text and `.ics` `DTSTART`/`DTEND` resolve in the tenant zone. Both emit `DTSTART`/`DTEND` as UTC instants (`Z`-suffixed, RFC-5545-legal) rather than hand-rolling a `VTIMEZONE` block with baked-in DST transition rules for one hardcoded zone — every mainstream calendar client renders a UTC-suffixed `DTSTART` correctly in the viewer's own local time, and this approach doesn't require re-deriving IANA's DST rules for 400+ zones.
- **Admin cancellation actually reaches the instructor's subscribed calendar** (`calendarFeedService.generateICSFeed`, `GET /calendar-feed/:token.ics` in `app.ts`): the feed's lessons query previously filtered `WHERE l.status IN ('scheduled', 'completed')` — a cancelled lesson never reached the `STATUS:CANCELLED`-emitting code below it at all, so cancelling a lesson silently dropped its row from the feed's SQL result instead of telling the subscriber to remove it. Some calendar clients leave a stale "ghost" event behind when a previously-seen UID just disappears from a feed rather than being explicitly cancelled, so the query now includes `'cancelled'` (and `'no_show'`) and lets the existing per-event `STATUS:CANCELLED`/`STATUS:CONFIRMED` branch do its job — the same stable UID (`lesson-{id}@budgetdrivingschool.com`) is kept either way, which is what lets a subscribed client match the existing event and remove it rather than never seeing anything change. `no_show` stays `STATUS:CONFIRMED` (visible, not cancelled) — the instructor was actually there and that time was spent/blocked regardless of whether the student showed. Since admin is the schedule's single source of truth (instructors don't cancel in-app), this is the only cancellation path that needed fixing.
  - **Refresh promptness**: a subscription feed is pull-only — the client decides when to re-poll, and with no hint Google in particular may only poll about once a day, so a cancellation could sit stale on an instructor's calendar until the next day. The `VCALENDAR` now emits `X-PUBLISHED-TTL:PT1H` and `REFRESH-INTERVAL;VALUE=DURATION:PT1H` (both say "re-check within an hour"; emitting both maximizes client support across the de facto Apple/iCal convention and the newer RFC 7986 property). `Content-Disposition` changed from `attachment` (forces a download prompt) to `inline` (lets Google/Apple's "add calendar from URL" treat it as a live subscription instead of a one-time file). `Cache-Control` changed from `no-cache, no-store, must-revalidate` (fights caching for no benefit — nothing here is sensitive enough to require disabling it) to `private, max-age=300`, complementing rather than fighting the feed's own hourly refresh hints. **Honest caveat**: these are hints, not guarantees — exact re-poll timing is entirely up to the subscribing client, so "prompt" here means observed within roughly an hour for clients that honor the hints (confirmed live: booking and cancellation both reach a re-fetched feed immediately server-side; the pull-based delay is purely how soon Google/Apple/Outlook's own poller comes back), not instant push.
  - **Live-verified end-to-end**: subscribed to a real instructor's feed token, booked a lesson (appeared as `STATUS:CONFIRMED` with a stable UID), admin-cancelled it via `POST /lessons/:id/cancel`, re-fetched the feed — same UID now `STATUS:CANCELLED`. Confirmed `DTSTART` was tenant-time-correct (13:00 `America/Los_Angeles` on a PDT date → `20260904T200000Z`). Confirmed response headers: `Content-Disposition: inline`, `Cache-Control: private, max-age=300`, both refresh-hint properties present in the body.
- **Student age** (`studentProgressService.ts`'s `calculateAge`): a student's age — which gates the adult-email requirement and the hours/lessons progress track — transitions on the tenant's calendar day, not the server's or UTC's.
- **Review queue** (`dashboardService.ts`'s `getLessonsNeedingReview`): "has this scheduled lesson's end time already passed" resolves in the tenant zone via `zonedWallClockToUtc`, then plain instant comparison against "now" — never a client-side date check.
- **Cancellation fee window** (`lessonService.ts`'s `cancelLesson`): "is this cancellation within N hours of the lesson's start" resolves the lesson's start as a real UTC instant the same way, then compares the millisecond delta against `tenant_settings.cancellation_fee_window_hours`.

### Server timezone is irrelevant by design

The server process runs with `TZ=UTC` (`.env.example`, `.env.test`, and the CI workflow's job-level `env`) — not because UTC is privileged, but to make "the server's own timezone must never matter" an enforced, testable fact rather than an incidental one that happens to hold only on whichever machine a developer's shell defaults to. A structural test (`backend/src/__tests__/noServerLocalDateDerivation.test.ts`) statically scans every file in the list above for `toISOString().split('T'`, `.getFullYear()`/`.getMonth()`/`.getDate()`/`.getDay()`, and bare `new Date()` outside a small, explicitly documented allowlist (DATE-column extraction, RFC 5545 `DTSTAMP`, instant-vs-"now" comparisons, and the helper module's own default-reference parameters). A companion hostile-clock test suite (`tenantTimeHostileClock.test.ts`) exercises the helper primitives, `calculateAge`, and slot generation against `America/New_York` (DST-observing) and `America/Phoenix` (no DST) tenants while the process itself runs UTC, including at instants where the UTC calendar date and the tenant's disagree.

### Timezone auto-detect (Settings UI convenience, not an exception to the rule above)

`frontend/src/pages/Settings.tsx`'s General tab is the one place the frontend is allowed to call `Intl.DateTimeFormat().resolvedOptions().timeZone` — and even there, the result is never used for date math, only to pre-populate a suggestion an admin must explicitly accept and then explicitly save. The suggestion banner renders only while `tenant_settings.timezone` is `null` (never configured — see migration 011, which dropped the column's DB-level default so a new tenant starts unset instead of silently landing on the old Pacific default). Accepting the suggestion sets the ordinary form field; nothing is persisted or treated as authoritative until the existing `PUT /tenant/settings` save path runs, going through the same `Intl.supportedValuesOf('timeZone')` validation as any manually-typed zone. Existing tenants already sitting at the pre-migration default value are not backfilled to `null` and so never see the suggestion — there's no way to tell whether that value was an explicit choice.

### Frontend consumption: `tenantNow`, never the browser's own clock

The frontend never computes a timezone boundary itself — every "today"/"this week"/"this month" surface renders a value the backend already resolved. `GET /api/v1/tenant/settings` returns a `tenantNow` object (`tenantService.getTenantNow`, a thin composition of the primitives above) alongside the existing settings payload:

```ts
interface TenantNow {
  timezone: string;
  today: string;       // YYYY-MM-DD
  tomorrow: string;     // YYYY-MM-DD
  currentTime: string;  // HH:MM, tenant wall-clock
  weekStart: string;    // YYYY-MM-DD, Sunday-start (see note below)
  weekEnd: string;      // YYYY-MM-DD, weekStart + 6
  monthBoundaries: { start: string; end: string };
}
```

`frontend/src/contexts/TenantContext.tsx` exposes this via `useTenant().tenantNow`, refetched every 5 minutes alongside the rest of `TenantSettings` (no separate API call). Sunday week-start is a documented convention inside `getTenantNow`, not a hardcoded law — it may become a tenant setting later, mirroring `cancellation_fee_window_hours` and similar.

Every previously browser-local surface now consumes `tenantNow` (or a value derived from it) instead of `new Date()`:
- **`Dashboard.tsx`**: renders a loading state until `tenantNow` resolves — deliberately no browser-`Date` fallback, since a brief wrong-day flash is worse than a brief spinner. Everything on it keys off `tenantNow`, through `useSchoolClock` (§104).
- **Lessons** (§105): every date is a `YYYY-MM-DD` string from `tenantNow`, worked on by `utils/lessonsCalendar.ts`, which has no `Date` getters. The List's date filter makes its days there too; Coming up and Past are split by the server.
- **`utils/studentStatus.ts`**: `computeStudentStatus`/`studentNeedsFollowup`/`getFollowupReason` all take a **required** `now: Date` parameter — no default — so a caller that forgets to pass tenant time is a compile error, not a silent browser-time fallback. Callers (`Dashboard.tsx`, `Students.tsx`) pass `parseLocalDate(tenantNow.today)`.
- **`SmartBookingForm`**: `findAvailableSlots`'s response gained `startTimeLocal`/`endTimeLocal` (tenant wall-clock `HH:MM`, sibling fields to the existing ISO `startTime`/`endTime`) on `TimeSlot`/`RankedTimeSlot`. The form's request and every time it shows read these directly, eliminating the old `new Date(iso).getHours()` parse that was correct only when the browser's zone happened to match the instant's encoding.
  Its weeks (§117) are `YYYY-MM-DD` strings from `useSchoolClock().today`, worked on by `utils/lessonsCalendar.ts` and `utils/bookingTimes.ts`, which have no `Date` getters.
- **`DateRangeFilter.tsx`**: stays presentational — takes `tenantToday`/`tenantWeekStart`/`tenantWeekEnd`/`tenantMonthStart`/`tenantMonthEnd` as props rather than calling `useTenant()` or `date-fns`'s `new Date()`-based boundary helpers itself.

**Enforcement**: `frontend/src/__tests__/noBrowserLocalDateDerivation.test.ts` mirrors `noServerLocalDateDerivation.test.ts`'s static-scan mechanism against these same files, with an explicit per-file allowlist for the legitimate calendar-grid-math cases described above. Hostile-clock test suites (`*.hostileClock.test.tsx`/`.ts`, one per surface above) reassign `process.env.TZ` at runtime to simulate a disagreeing browser timezone (verified to genuinely affect every `Date.prototype` getter and `Intl.DateTimeFormat`, including across DST transitions) while a separately mocked `tenantNow` simulates the backend-resolved value, asserting each surface renders the *tenant's* boundaries in both directions (tenant Pacific/browser Eastern and the reverse). **`date-fns-tz` must never be added to the frontend** — plain `date-fns` remains fine only for calendar-day arithmetic on an already-resolved string, never for converting an instant.

---

## 8. Guardians

Guardians are tenant-scoped records, independent of students, linked via a many-to-many junction table — the first such junction table in this schema.

**Guardians link to the person, not the program.** `student_guardians.student_id` references `students.id` — the person — and this did not change when program state moved to `enrollments` (§11). A person with two enrollments (e.g. driver training now, driver education completed years ago) still has exactly one set of guardians. The minor-requires-guardian gate at program completion likewise evaluates against the person, resolved from the enrollment being completed.

- **`guardians`** (`backend/database/migrations/005_add_guardians_table.sql`): `id` (uuid), `tenant_id`, `first_name`, `last_name`, `email`, `phone`, audit columns (`created_by`/`updated_by`). A DB `CHECK` constraint requires at least one of `email`/`phone`. **Deliberately no unique constraint** on email or phone — two guardian records may legitimately share contact info (e.g. divorced parents), and enforcing uniqueness would force a merge decision at write time. Visible to all authenticated tenant roles; unlike students, there's no instructor-data-isolation branch, since a guardian isn't owned by one instructor.
- **`student_guardians`** (`backend/database/migrations/006_add_student_guardians.sql`): many-to-many link, `(student_id, guardian_id)` unique, `relationship` (`mother`/`father`/`grandparent`/`legal_guardian`/`other`), `is_primary`. A partial unique index on `(student_id) WHERE is_primary` enforces exactly one primary guardian per student; promoting a new primary demotes the old one inside a real transaction (`backend/src/services/studentGuardianService.ts`'s `setPrimaryGuardian`, built on the `getClient()` seam). Deleting a student cascades its links; deleting a guardian is blocked with a clear, student-naming error while links exist (`guardianService.deleteGuardian`'s proactive pre-check; the DB's `ON DELETE RESTRICT` is a backstop, not the primary UX).
- **Explicit linking only**: `linkGuardianToStudent(studentId, guardianId, ...)` is the function that writes a single new `student_guardians` row outside of student creation, and it requires both IDs from the caller. Guardian *matching* (`findGuardianCandidates`, `findExactGuardianMatch` in `guardianService.ts`) is read-only — it never links, only surfaces candidates with disambiguating context (linked student names) for a human to choose from. This split is deliberate: it's the seam a future public signup form will reuse without risking auto-merged/duplicate guardian records.
- **Changing an existing link**: `PUT /api/v1/students/:id/guardians/:guardianId` (`studentGuardianService.updateGuardianRelationship`) updates only the `relationship` column on an existing `student_guardians` row — relationship is a property of the link, not the guardian, so it's never edited on the guardian record itself. `PUT /api/v1/students/:id/guardians/:guardianId/primary` (`setPrimaryGuardian`) promotes a guardian to primary, demoting the previous primary in the same transaction. `DELETE /api/v1/students/:id/guardians/:guardianId` (`unlinkGuardianFromStudent`) removes a link; it first checks whether the student is a minor (age < 18 or null `date_of_birth`, same convention as `needsGuardian`) with exactly one linked guardian remaining, and rejects with a 400 rather than stripping a minor's last guardian. Every guardian-linked student's second-to-last guardian can still be unlinked freely — only the very last one on a minor is protected.
- **Atomic student+guardian(s) creation**: `POST /students/with-guardian` (`studentService.createStudentWithGuardian`) creates a student and creates-or-links **one or more** guardians inside one `BEGIN`/`COMMIT` transaction on the same `getClient()` connection. The request body is `{ student, guardians: [...] }` — an array of 1..N entries, each either `{ mode: 'existing', guardianId, relationship?, isPrimary? }` or `{ mode: 'new', firstName?, lastName?, email?, phone?, relationship?, isPrimary? }`. The response is `{ student, guardians: [{ guardian, link }, ...] }` (plural, one pair per array entry). All pre-transaction validation — contact-method/DOB/adult-email checks, duplicate guardian references within the request (same `guardianId`, or the same new-guardian email/phone), and a per-`mode: 'new'` exact-match check against existing guardians (409 on a match) — runs before `getClient()`/`BEGIN` is ever called, so an invalid request never opens a transaction. The contact-method check itself (`data.phone` or `data.emergencyContactPhone`) is age-gated: an adult must satisfy it from their own fields, but a minor may also satisfy it via any guardian in the request — a `mode: 'new'` entry's own `email`/`phone`, or a `mode: 'existing'` entry's guardian record (fetched via `getGuardianById` to check) — since a minor's real point of contact is often the guardian being linked alongside them, not a phone/email of their own. Inside the transaction, the student insert happens once, then every guardian in the array is inserted-or-looked-up and linked in a loop on the same client; a failure at **any** point — including partway through the guardian array — rolls back the student insert and every guardian/link processed so far, not just the first. Exactly one guardian ends up primary: the caller's explicit `isPrimary: true` if given (more than one is a 400), otherwise the first entry in the array. This is additive alongside the plain `POST /students` (unchanged, still used for adults and for minors whose guardian setup is deferred) and is the only path the frontend uses whenever a guardian is being linked at creation time — never a `create` call followed by separate link requests.
- **Guardian requirement for minors**: a minor student may still be created with zero guardians (a link needs a `student_id` that doesn't exist until after insert). A computed `needsGuardian` flag (true only for minors with no linked guardian) is attached to every student read, batched alongside `progress`. The only hard gate is at program completion — `markStudentCompleted` rejects while a minor still `needsGuardian`. The frontend surfaces this proactively (a warning banner on existing flagged records, a "Needs Guardian" badge/filter on the Students list) so admins can correct records predating the guardian UI — including students created before the multi-guardian sub-panel shipped, since the guardian picker is no longer gated to create-mode-only (see Frontend below).
- **`students.email` is now nullable**, protected by a partial unique index (`idx_students_email_tenant ... WHERE email IS NOT NULL`) instead of a plain unique index — this unblocks enrolling minor siblings who share a parent contact or have no email of their own. Required server-side for adults (18+ by `date_of_birth`), enforced at both create and update; can't be a DB constraint since age changes daily.
- **Cross-entity search**: `GET /api/v1/search/people?q=` (`backend/src/services/searchService.ts`) searches students and guardians together by name/email/phone in one `UNION ALL` query, returning typed (`'student' | 'guardian'`) results. The frontend wires this into the Students page's shared search bar — typing 2+ characters overlays mixed results regardless of which tab (Students/Guardians) is active.
- **Emergency contact cleanup**: the legacy `students.emergency_contact` combined string column is dropped; `emergency_contact_name`/`emergency_contact_2_name` are split into `_first_name`/`_last_name` pairs for consistency with how names are stored elsewhere (`students.first_name`/`last_name`, `guardians.first_name`/`last_name`). These fields are collapsed behind progressive disclosure in the UI (see BLUEPRINTS.md) but remain structurally unchanged in the schema and API.
- **Frontend**: `frontend/src/pages/Students.tsx` has a Students | Guardians segmented tab sharing one page shell (no new nav item). `frontend/src/components/guardians/` holds `GuardiansList`, `GuardianModal` (detail + "Enroll another student"), `DuplicateGuardianConfirm`, and `UnifiedSearchResults`. `frontend/src/components/students/GuardianSubPanel.tsx` is a reusable, presentation-only linked-guardians list (row per guardian: name, relationship select, contact, primary star, unlink) used by `StudentModal.tsx` in both modes: in edit mode its callbacks call the guardian API immediately (`linkToStudent`/`unlinkFromStudent`/`updateRelationship`/`setPrimary`); in create mode they mutate a local `stagedGuardians` array, with nothing sent to the server until the whole form (student + all staged guardians) is submitted in one `createWithGuardian` call. The type-ahead picker (`guardiansApi.findCandidates`) and its "Create new guardian instead" option are shared by both modes — selecting or creating a guardian never links/stages immediately by itself, only on the sub-panel's explicit "Add Guardian" confirmation (Constraint: matching surfaces candidates, it never auto-links).

---

## 9. Lesson Review, Cancellation Policy, and Fee Flags

- **`lessons.reviewed_by`/`reviewed_at`** (`backend/database/migrations/013_add_lesson_review_audit.sql`): nullable `uuid`/`timestamp`, `reviewed_by` FK to `users(id) ON DELETE SET NULL`, no index — the same audit-column shape as migrations 002/003. Set by `completeLesson`/`noShowLesson`/`cancelLesson` (`lessonService.ts`), each guarded by `assertLessonReviewable`, which rejects (409) transitioning a lesson that's already `completed`/`cancelled`/`no_show`.
- **Tenant settings** (`backend/database/migrations/014_add_lesson_review_settings.sql`, four discrete columns on `tenant_settings`, no settings jsonb):
  - `lesson_completion_mode` (`text`, default `'manual'`) — `'manual' | 'auto'` at the TypeScript layer; only `'manual'` has a job behind it (the review queue). `'auto'` is stored but inert.
  - `cancellation_fee_amount` (`numeric(10,2)`, default `50`).
  - `cancellation_fee_window_hours` (`integer`, default `24`).
  - `cancellation_fee_payee` (`text`, default `'instructor'`) — `'instructor' | 'school'`. No CHECK constraint on either enum-shaped column, matching the existing precedent (e.g. `country`) that tenant-settings enums are TS-union-typed only; `tenantService.updateTenantSettings` validates both against their allowed value sets.
- **`fee_flags`** (`backend/database/migrations/015_add_fee_flags.sql`; `enrollment_id` added by `018_add_enrollments.sql`): `id`, `tenant_id`, `student_id`, `enrollment_id`, `lesson_id`, `amount`, `reason`, `status` (`outstanding | cleared | waived | paid`, CHECK-constrained), plus nullable resolution-detail columns (`waived_by`/`waived_reason`/`waived_at`, `paid_payment_id`/`paid_at`). FKs to `tenants`/`students`/`enrollments`/`lessons` (`ON DELETE CASCADE`), `users` (`waived_by`, `ON DELETE SET NULL`), `payments` (`paid_payment_id`, `ON DELETE SET NULL`). Indexes on `student_id`, `tenant_id`, plus a partial index on `student_id WHERE status = 'outstanding'` (the hot-path "does this student owe anything" lookup). **`student_id` and `enrollment_id` are deliberately both present and mean different things**, unlike the plain duplication that `lessons.student_id`/`payments.student_id` represent (an enrollment already identifies its student on those two tables): `enrollment_id` is *provenance* — which program's lesson generated this fee, relevant to CVC §11108's cost-of-instruction record — while `student_id` is *who owes it*. A fee can clear against a **later** enrollment than the one that generated it (the student's next lesson, however it's booked, resolves the flag), so every student-facing query in `feeFlagService.ts` (`getOutstandingFlagsForStudent`, `clearOutstandingFlagsForStudent`, `recordPaymentForFeeFlag`) is intentionally person-scoped, not enrollment-scoped — this is not dead-column cleanup waiting to happen.
- **Structural isolation from revenue (Constraint A).** `fee_flags` is never joined into, or referenced by, `instructorService.getInstructorEarnings` (sums `lessons.cost` scoped to `status='completed'`) or any query touching `students.total_paid`/`outstanding_balance`. This isn't an application-level exclusion rule — nothing in `feeFlagService.ts` writes to those columns or tables at all, verified by both a runtime test suite (`backend/src/__tests__/feeFlags.test.ts`) and a static source-grep test asserting `instructorService.ts`'s source never contains the string `fee_flags`.
- **Write paths, all internal to `feeFlagService.ts`** (modeled on `studentGuardianService.ts`'s tenant-scoped-everywhere shape): `createFeeFlag` is called only from `lessonService`'s status-transition side effects (no-show; a cancellation inside the fee window), never a public endpoint of its own, and adds nothing when the lesson already has a fee that isn't waived (§107). `waiveFeeFlag(id, tenantId, userId, reason)` mirrors `markStudentCompleted`'s waive-with-attribution shape exactly. `recordPaymentForFeeFlag` re-checks server-side that the flag's own payee is the school (403 otherwise; §72) before calling the existing `paymentService.createPayment` with the method and date the office gave — the school-payee path is the only place a `fee_flags` row and a real `payments` row are ever connected, via `paid_payment_id`. `clearOutstandingFlagsForStudent` runs from `completeLesson` as a non-blocking side effect, clearing every outstanding flag for that student at once.
- **New endpoints**: `POST /lessons/:id/cancel` (replaces `DELETE /lessons/:id`), `GET /dashboard/review-queue`, `POST /dashboard/review-queue/:date/complete-all`, `GET /students/:studentId/fee-flags`, `GET /instructors/:instructorId/fee-flags`, `POST /fee-flags/:id/waive`, `POST /fee-flags/:id/record-payment`.

---

## 10. Instructor Licensing, Service Areas, and Expiry Notifications

- **`instructors.instructor_license_number` / `instructor_license_expiration`** (plain nullable columns, present since `001_baseline.sql`): the instructor's **Driving School Instructor License** (California DMV) — the credential to *teach*, distinct from the Driving School Operator License that licenses whoever manages the school. Renews every 3 years, via exam or an 18-hour DMV-approved continuing-education program. `createInstructor`/`updateInstructor` (`backend/src/services/instructorService.ts`) now read and persist both fields — previously the form collected a license number and the service silently discarded it (same bug class as the earlier `employmentType` fix). `instructors.drivers_license_number`/`drivers_license_expiration` also exist on the row but are intentionally left unwired in the UI — see BLUEPRINTS.md for why.
- **`instructors.is_de_teacher` / `de_credential_number` / `de_credential_expiration`** (Phase 3 of `docs/compliance-records-build-plan.md`, `025_add_driver_education_module.sql`): a classroom driver-education teaching credential — a genuinely different credential from the Driving School Instructor License above, so kept on separate columns rather than overloaded onto it (an instructor who teaches both classroom DE and behind-the-wheel holds two distinct credentials at once). No expiry-notification pipeline for this credential — `instructor_license_notifications` below is scoped to the BTW instructor license only; building an equivalent second pipeline was deferred pending confirmation that DE credentials actually expire on a trackable schedule.
- **`instructor_service_areas`** (`backend/database/migrations/016_add_instructor_service_areas.sql`): `id`, `tenant_id`, `instructor_id`, `zip_code` (`varchar(5)`, CHECK-constrained to exactly 5 digits), `created_at`. `UNIQUE (instructor_id, zip_code)`; FKs to `instructors`/`tenants` (`ON DELETE CASCADE`); indexes on `instructor_id`, `tenant_id`, and `zip_code` (the last for the batched membership lookup `findRankedAvailableSlots` performs — see §"Where this applies" below). **No rows for an instructor means "serves everywhere"** — an empty result from `instructorServiceAreaService.getServiceAreas` is the normal unconfigured state, not an error, enforced entirely in application code rather than a sentinel row. Managed via `GET`/`PUT /instructors/:id/service-areas` (`instructorServiceAreaService.ts`'s `setServiceAreas` bulk-replaces the whole list transactionally, validating every entry's 5-digit format and rejecting duplicates before opening the transaction — no partial save).
- **`instructor_license_notifications`** (`backend/database/migrations/017_add_instructor_license_notifications.sql`): dedup tracking for escalating license-expiry reminders. `id`, `tenant_id`, `instructor_id`, `expiration_date` (`date`), `threshold` (signed `integer` — days relative to expiry: `180`/`90`/`30`/`14`/`7` pre-expiry, `0` on the expiry date, a negative multiple of 7 post-expiry), `notified_at`. `UNIQUE (instructor_id, expiration_date, threshold)` is the actual dedup enforcement — `instructorLicenseNotificationService.ts`'s daily cron always attempts `INSERT ... ON CONFLICT DO NOTHING`, and only creates admin-facing notifications when that insert genuinely records a new row, so even a concurrent or retried run can't double-fire. Including `expiration_date` in the key is what makes editing an instructor's expiration reset the schedule for free: a new date has no matching rows yet, so every threshold fires fresh against it. Rows for a superseded date are left in place (audit trail), never queried again. FKs to `instructors`/`tenants` (`ON DELETE CASCADE`); index on `(instructor_id, expiration_date)`. The same migration widens `notifications.type`'s CHECK constraint to add `'license_expiring'` — the type these reminders create, one row per active owner/admin user in the tenant, via the same `notifications` table the no-show alert already uses (not the separate, unused `notification_queue` email pipeline — see BLUEPRINTS.md for why).
- **`backend/src/jobs/instructorLicenseCron.ts`**: a `node-cron` job, daily (`INSTRUCTOR_LICENSE_CRON_SCHEDULE`, default `0 8 * * *` server time), started from `backend/src/index.ts` at server startup. `calendarDetailsCron.ts` (§93) is made the same way. The schedule string is inherently server-local (cron scheduling always is), but the work inside resolves "today" per-tenant via `tenantToday(timezone)` before ever comparing dates — which server instant the job happens to fire at never affects which tenant-calendar-day a threshold is evaluated against.
- **`GET /api/v1/dashboard/license-expiry-alerts`**: live-computed on every call from `instructors.instructor_license_expiration` + tenant "today" (same pattern as the review queue, not the no-show alert's join-against-persisted-notification-state pattern) — instructors already expired or expiring within 180 days, sorted soonest-first. No dismiss endpoint; the alert clears itself the moment an expiration is edited past the window.

---

## 11. Enrollments

`students` carried `hours_required`, progress, and completion state directly for most of this project's history, which implicitly assumed one program per person. That's false: a driving school sells two distinct programs — **driver education** (30 hours, classroom/online) and **driver training** (6 hours, behind-the-wheel) — and a person may take either, both, or one here and one elsewhere, sometimes years apart. Certificates are issued per program on different DMV form types, and as of migration `021` they attach to the **enrollment**, not the person — see §13.

- **`enrollments`** (`backend/database/migrations/018_add_enrollments.sql`, `status` widened by `021_certificates_and_withdrawal.sql`): `id` (opaque `uuid`), `tenant_id`, `student_id`, `program_type` (`'driver_education' | 'driver_training'`, CHECK-constrained), `status` (`'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn'`), `enrollment_date`, `hours_required`, `track_override`, `assigned_instructor_id`, `license_type` (`'car' | 'motorcycle' | 'commercial'` — moved here from `students`, since it describes the program, not the person), `total_cost` (nullable — see below), completion columns (`completed`/`completed_at`/`completed_by`/`completion_reason`), reopen-audit columns (`reopened_at`/`reopened_by`/`reopened_reason`), withdrawal-audit columns (`withdrawn_at`/`withdrawn_by`/`withdrawn_reason` — see §13), the external-DE-prerequisite columns (below), and the BSV forward-compat columns (§12). FKs to `tenants`/`students` (`ON DELETE CASCADE`), `instructors`/`users` (`ON DELETE SET NULL`).
- **`withdrawn` is a distinct lifecycle outcome from `inactive`/`suspended`** — those two don't mean "the student left the program," `withdrawn` specifically does. `POST /api/v1/enrollments/:id/withdraw` (`enrollmentService.withdrawEnrollment`) is a guarded write: requires a non-empty `reason`, restricted to `owner`/`admin` via `requireRole`, only callable on an `active` enrollment (`409` otherwise — completion and withdrawal are mutually exclusive outcomes for one enrollment). When the program changes at that same moment and nothing is withdrawn, the answer is a 409: "This program changed in the meantime. Look at it again." Exists specifically to support the §13.6 training-received transcript, which states the withdrawal date and reason.
- **Reopening a program** (fix/reopen-withdrawn-program). `POST /api/v1/enrollments/:id/reopen` with a `reason`, owner and admin only (`enrollmentService.reopenEnrollment`), makes a **completed** or a **withdrawn** program active again.
  - *Decided under a lock, in one transaction.* `lockProgram` holds the student and then the program, as for completing. Here it holds the student with `FOR NO KEY UPDATE` instead of `FOR SHARE`, because the student's other programs count too: two of them can't be reopened at once. It isn't `FOR UPDATE`: a new program that is being saved would wait for the student while the reopening waits for that program.
  - *Refused with 409, and nothing changes:*

    | When | Words |
    |---|---|
    | the program is active | This program is already active. |
    | it is inactive or suspended | This program can't be reopened. |
    | it was withdrawn and the student is archived | This student is archived. Restore them first. |
    | the student has another active program of the same kind | This student already has an active program of this kind. |

    Reopening a completed program of an archived student is allowed, as before.
  - *What changes:* the status, the completion's date and person (cleared), and `reopened_at`/`_by`/`_reason`. Cancelled lessons, payments, write-offs, fees, attendance, certificates and `completion_hash` stay as they are.
  - *What stays as history:* `withdrawn_at`/`_by`/`_reason` and `close_out_id`. **So whether a program is withdrawn is read from its `status`, never from those columns.** The badges, the archive list and its seal, the transcript, the balance and the reports do. The delete rule (§66) counts them on purpose: this is no new student. For drop records see §67.
  - *The logbook:* one `enrollment.reopened` line, with the old and the new status, and for a completed program the completion date that was cleared, in the form `enrollment.completed` has it. Never the reason: that is free text.
  - *On the screen:* **Reopen** on the program's card (§135) for a completed or withdrawn program, for owner and admin. The step (`ReopenStep`) has words of its own for each. After a refusal the programs are read again, and the box stays with the message.
- **At most one *active* `driver_training` enrollment per student** — a partial unique index on `(student_id) WHERE program_type = 'driver_training' AND status = 'active'`, not "one ever." A completed, inactive, or suspended enrollment does not block a new active one for the same program type — this is what lets a returning student (e.g. car training in 2026, motorcycle training in 2028) get a second `driver_training` enrollment. Every "resolve the student's driver_training enrollment" call site (lesson/payment/fee-flag creation, progress attachment, completion) resolves the active one specifically; a student with none gets a clean `400` on write, or `progress: undefined` on read (§6), never a silent failure.
- **Scope this session**: `driver_training` is built fully — hours, progress, completion, lessons, fee flags, review queue. `driver_education` exists as a program type and can be created with manually entered completion date and hours (`enrollments.manual_completed_hours`) — no lesson tracking, no scheduling, no curriculum for it yet.
- **External driver education prerequisite**: `driver_training` enrollments carry `external_de_completed`/`external_de_completed_date`/`external_de_provider`, recording whether DE was completed elsewhere (a different school, before this system was in use). Display-only — surfaced on the student record, not enforced or blocked on at booking time.
- **Derived payment totals, not stored**: `total_paid`/`outstanding_balance`/`payment_status` do not exist as columns on `enrollments` (or, as of migration `019`, on `students` either — the old `students.total_paid`/`outstanding_balance`/`payment_status` were confirmed stale, uncached columns, only ever written by a generic PATCH path and never kept in sync with `payments`). They're computed at read time (`enrollmentService.computePaymentSummary`) from `SUM(payments.amount) WHERE enrollment_id = ... AND status = 'confirmed'`, compared against `total_cost` — itself derived from the enrollment's own `lessons.cost` when not explicitly overridden (`tenant_settings.default_lesson_cost` is confirmed to be only a booking-wizard prefill, not an enforced formula, so it cannot substitute for summing actual lesson costs). `outstandingBalance` is `null` — not `0` — when neither an override nor any lessons exist yet, since "not computable" and "zero" are different facts. This mirrors `computeStudentProgress`'s derive-don't-cache precedent exactly.
- **`lessons.student_id` and `payments.student_id` were pure duplication** of `enrollments.student_id` and are now **dropped** (`backend/database/migrations/020_drop_lesson_payment_student_id.sql`), closing the deferral migration `019` left open. Every read site that used to select or filter on the column directly now resolves it via a join/subquery to `enrollments` (`e.student_id AS student_id` on `SELECT`s; a scalar subquery — `RETURNING` cannot join directly — on `UPDATE ... RETURNING`), so `Lesson.studentId`/`Payment.studentId` are unchanged in the returned shape at every call site, backend and frontend alike. `schedulingService.ts`'s ranked-slot search — the one query in this cleanup that runs on every single search, not just once per booking action — was verified via `EXPLAIN ANALYZE` against a synthetic 5,000-student/50,000-lesson dataset before the rewrite shipped: the join/subquery form plans as an index-scan-to-index-scan nested loop (`idx_enrollments_student` → `idx_lessons_enrollment`), no sequential scan, execution time statistically indistinguishable from the old direct-column filter. `fee_flags.student_id` is a different case and was never part of this cleanup — see §9.
  - **A real bug was found and fixed while auditing these read sites**: `updateLesson` let a lesson's student be reassigned via the live edit form but only wrote `student_id`, never `enrollment_id` — so `enrollment_id` silently kept pointing at the *original* student's enrollment after a reassignment, a genuine two-sources-of-truth data-integrity risk, not just column duplication. Fixed to resolve and write both columns together in the same `UPDATE` (rejecting with `400` if the new student has no active `driver_training` enrollment), mirroring how `createLesson` already resolves it. Migration `020` repairs any lessons that drifted under the old behavior before dropping the column that made the drift detectable. Worth remembering if a future column-duplication cleanup elsewhere in the schema turns up a similar write-one-of-two-FKs pattern: it is not automatically safe to drop the "duplicate" column without first confirming every write path that can change one also changes the other.
  - `paymentService.ts`'s `keysToCamel` gap noted here in an earlier revision of this section has since been fixed — see the git history for that commit; every `Payment` return site now applies `keysToCamel` like every other service.
- **New endpoints**: `GET/POST /api/v1/students/:id/enrollments` (list/create, nested — matches the `/students/:id/guardians` pattern), `GET/PATCH /api/v1/enrollments/:id`, `POST /api/v1/enrollments/:id/complete`, `POST /api/v1/enrollments/:id/reopen`, `POST /api/v1/enrollments/:id/withdraw`, `GET /api/v1/enrollments/:id/withdrawal-transcript` (flat — an enrollment id is already tenant-unique, and this matches how lesson actions are routed, e.g. `POST /lessons/:id/cancel`).
- **Frontend**: the student modal gained an Enrollments tab (`EnrollmentSubPanel.tsx`, following `GuardianSubPanel.tsx`'s dumb-component-plus-parent-owns-mutations contract) alongside the existing Details/Progress/History tabs — edit-mode-only, since a new student already gets exactly one `driver_training` enrollment automatically at creation (no create-mode staging needed, unlike guardians). "Add enrollment" is gated independently per program type and is always an explicit two-step action. The same tab now also carries Withdraw (active enrollments), Record certificate and the gold certificate badge, and Generate transcript (§13) — all the same explicit two-step-action contract. The Students list page is unchanged — it reads `student.progress`/`student.activeEnrollment`/`student.paymentSummary`, all still attached in list responses in the same shape as before.
- **"Mark complete" is not `driver_training`-only** — it was originally gated to `isDriverTraining && status === 'active'`, which left `driver_education` with no UI completion path at all (online DE could never reach a certificate worklist). Widened to `enrollment.status === 'active' && !enrollment.completed &&` one of: `driver_training` (unchanged); online DE (manual, no attendance gate — completion is inherently manual for online); or classroom DE gated on `classroomAttendance?.isComplete` (4/4 curriculum days, the same signal §13's combined "Complete & issue" action requires) — an admin cannot mark a 2/4 classroom student complete through this button and bypass the attendance requirement. Classroom DE therefore has two completion paths by design: this plain button (completed the days, certificate issued later) and §13's combined action (complete-and-issue in one step) — both call the same completion logic underneath.

## 12. BSV Forward-Compatibility (Enrollment Completion)

No blockchain code was written for this — this section documents groundwork only. An enrollment's **completion** is a point-in-time attestation, the fact a future certificate would rest on, and is the natural anchor unit per docs/MISSION.md's decision framework (it's a discrete, infrequent, high-value event — not a chokepoint, not a micro-fee action).

- `enrollments.completion_hash` (nullable `text`) is computed and stored by ordinary application code the moment a program is completed, using Node's built-in `crypto` module (`sha256`) over a small canonical JSON object: the enrollment, its program, the completion time and the hours required, taught, from elsewhere and in total (§125, also for hashes from before it) — internal IDs and non-PII scalars only, never a student's name, email, phone, or address. Reopening an enrollment never clears `completion_hash` — it's a historical record that a completion occurred, not something a reopen erases.
- `enrollments.ledger_txid` (nullable `character varying(255)`, matching the existing `bsv_transaction_id` nullable-column convention elsewhere) is written **nowhere** in this codebase and stays permanently `NULL`. A future session will populate it once real anchoring is wired.
- **No blockchain import anywhere in this path**: `enrollmentService.ts` never imports `walletService`, `treasuryService`, or the `Ledger` seam (`backend/src/services/Ledger/`) — enforced by a structural test (`backend/src/__tests__/enrollmentBsvForwardCompat.test.ts`), the same static-source-scan technique `feeFlags.test.ts` uses for revenue isolation.
- **The `LedgerService` interface needs zero changes** to support a future anchor call: `LedgerActionType` already reserves `'BDP_PROGRESS'` ("student progress update", 2 sats) with zero current callers — the natural landing spot. The two real production `anchorAction`/`recordPayment` call sites today (`lessonService.ts`'s booking side effect, `paymentService.ts`'s payment side effect) already demonstrate the "internal IDs only, never PII" calling convention this would follow.
- Enrollment IDs are opaque `uuid`s (`gen_random_uuid()`), and no student PII is denormalized onto the `enrollments` row anywhere — a future anchor payload can reference an enrollment by ID alone.

## 13. Certificate Issuance Tracking

California driving schools issue DMV certificates of completion (DL 400D for behind-the-wheel driver_training; DL 400B/DL 400C for classroom/online driver_education — see the form-type note below) to minors who complete their program. 13 CCR §340.27 requires each certificate recorded in numerical sequence with student name and issue date, a void/lost/stolen accounting (the DL 803 log), and a transcript of training received on request for a minor who withdraws before completing.

**The real workflow, not an idealized one**: instructors hold physical certificates and hand one to a student at their final lesson, writing the serial on the student's paper record sheet. Sheets come back to the admin, who enters the serial against the enrollment afterward. The app is a **reconciliation system of record**, not a live-issuance system — nothing creates a certificate automatically at enrollment completion.

- **The `certificates` table already existed** (`001_baseline.sql`) but was never wired to a real feature — zero rows in every environment, exactly one narrow reader (`enrollmentService.reopenEnrollment`'s `certificateExists` check), and shaped for a person-scoped, ad-hoc-blockchain-column model that didn't fit this feature. Reshaped in place by `021_certificates_and_withdrawal.sql` (altered, not dropped-and-recreated, since zero rows meant no backfill risk) into an **enrollment-scoped** compliance record: `id`, `tenant_id`, `enrollment_id` (nullable — a void has no enrollment, FK to `enrollments.id`, no `ON DELETE CASCADE` — a certificate is a compliance record, so deleting an enrollment must not silently delete proof a certificate was issued), `serial_number`, `form_type` (free-text, no CHECK constraint — see the form-type note below), `status` (`'issued' | 'void'`, plain CHECK — `'assigned'/'pending'` are reserved for a future physical-custody feature, not built this session), `void_reason`, `issue_date`, `completion_hash`/`ledger_txid` (BSV forward-compat, see below), `created_at`/`updated_at`. Unique index on `(tenant_id, serial_number)`; indexes on `enrollment_id` and `(tenant_id, status)`.
- **Form type is resolved explicitly, never defaulted** (`024_fix_certificate_form_type.sql`, Phase 2; extended to `driver_education` by `025_add_driver_education_module.sql`, Phase 3, of `docs/compliance-records-build-plan.md`): `021`'s original `form_type` column defaulted to `'DL_400C'`, so every certificate silently inherited that default regardless of program — wrong for every `driver_training` certificate (the only kind this app recorded at the time), which belongs on DL 400D. `certificateService.recordCertificate` derives `form_type` from the enrollment: `driver_training → 'DL_400D'`; `driver_education` resolves by its `de_delivery_mode` column (Phase 3) — `'classroom' → 'DL_400B'`, `'online' → 'DL_400C'` — and throws a 400 if a `driver_education` enrollment has no delivery mode set (only possible for a row created before Phase 3 existed). `recordVoid` sets an explicit `'NOT_APPLICABLE'` sentinel — a void was never associated with a program, so it has no real form type to derive. The column's `DEFAULT 'DL_400C'` was dropped entirely (not replaced with a different hardcoded default) so `form_type` is always set explicitly by the app; a future insert path that forgets it now fails loudly (`NOT NULL` violation) instead of silently mislabeling a certificate again.
- **Two different people, two different columns — do not collapse them**: `issued_by_instructor_id` (nullable, FK to `instructors.id`) is the instructor who physically handed the certificate to the student — the DMV-relevant party. `recorded_by` (FK to `users.id ON DELETE SET NULL`, matching `enrollments.completed_by`/`fee_flags.waived_by`'s convention) is the admin who later entered the serial in the app from the returned paper sheet — the data-entry audit trail. Often a different person, sometimes a different day. A void certificate has `issued_by_instructor_id = NULL` (never issued to anyone) but always has `recorded_by` set.
- **Sourcing the issuing instructor's default**: when recording a certificate from a completed enrollment, `certificateService.recordCertificate` pre-fills (editable, never authoritative) `issued_by_instructor_id` from that specific enrollment's own most recent **completed** lesson's instructor — enrollment-scoped, not person-scoped, since a person can have multiple enrollments with different instructors — falling back (Phase 3) to the enrollment's home `de_cohorts.teacher_instructor_id` if it has one (classroom `driver_education` has no lessons but does have a cohort), then to `enrollments.assigned_instructor_id` if neither resolves. The admin can always override from the sheet; the field is left empty rather than guessing if no default resolves.
- **Recording is gated by whether a certificate was issued, never by age.** `recordCertificate` has no age check whatsoever and is callable on any completed enrollment — an adult's certificate, or any completed enrollment outside the awaiting-certificate worklist. Age only decides what the worklist *surfaces*, never what recording *permits*.
- **A withdrawn program never gets a certificate** (fix/no-certificate-when-withdrawn). Whoever wants one reopens the program first. Every refusal is a 409 with the same words: "This program was withdrawn, so no certificate can be issued. Reopen the program first." (`refuseIfWithdrawn` in `certificateService.ts`).
  - Neither worklist shows a withdrawn program. An uncompleted classroom program is on the Driver Education list only while its status is `active`.
  - "Complete & issue" also needs an active program. For another status it says: "This program is not active, so no certificate can be issued." It is checked first for a quick answer, and again under the lock (`lockProgram`), before anything is written. A completed program still gets its 400.
  - The last gate is in `insertIssuedCertificateRow`, which every issued certificate goes through. It reads the status itself and refuses a withdrawn program, also one marked completed. A `completed` program is issued and reissued as before.
  - Approvals: §73. The worksheet: §74.
  - On the screens, a refusal loads the list again. The open row stays where it is until it is closed (`useOpenRow` in `Certificates.tsx`), so the message can be read although the program is no longer on the list.
  - Reopening it: §11 "Reopening a program".
- **The awaiting-certificate worklist** (`GET /certificates/worklist`, `certificateService.getAwaitingCertificateWorklist`): completed `driver_training` enrollments with no certificate row yet, **plus** (Phase 3) completed `driver_education` enrollments that have a `de_delivery_mode` set (classroom or online alike — both need a certificate; the form type is resolved separately, see above), filtered to students who were **minors as of the enrollment's own `completed_at`** — not today's date. A student who has since turned 18 still surfaces if they were a minor when they completed; this same minors-only rule applies uniformly to both program types per the documented §340.27 requirement, with no adult carve-out for `driver_education`. This needed `studentProgressService.calculateAge` to accept an optional `reference: Date` parameter (default `new Date()`, zero behavior change for every pre-existing caller) — the same default-reference pattern `tenantTime.ts`'s and `tenantService.ts`'s own primitives already use, so age-as-of-a-past-instant is computed tenant-timezone-aware, server-side, exactly like every other date boundary in this codebase (§7). Sorted oldest-completed-first.
- **Extra lessons never get a certificate** (feat/extra-lessons, §135). The certificate belongs to the finished program, before and after. An extra program is on no worklist, count, paper worksheet, stock step, approval or DMV list, and its lessons are in no hours that a certificate or transcript states. The last gate is again `insertIssuedCertificateRow`: 409, "These are extra lessons. The certificate belongs to the finished program."
- **The same minor-at-completion check is attached to every enrollment read**, not recomputed by the frontend: `enrollmentService`'s `attachProgressAndPayments` (the same function that attaches `progress`/`paymentSummary`) now also attaches `wasMinorAtCompletion: boolean` (false for a non-completed enrollment). This exists specifically so the student record's "awaiting certificate" badge can never disagree with what the worklist itself surfaces — the frontend's own `utils/age.ts` `calculateAge` is browser-local with no reference-date support, and using it for this check would have reintroduced the exact browser-vs-tenant-timezone bug class §7's `tenantTime.ts` module exists to eliminate everywhere else. The frontend never computes this boundary itself, only renders the attached flag.
- **Void** (`POST /certificates/void`, `certificateService.recordVoid`): a spoiled, lost, or stolen certificate that never reached a student — the §340.27/DL 803 accounting. `enrollment_id = NULL`, `issued_by_instructor_id = NULL`, requires a non-empty `void_reason`. Appears in the same `certificates` table and the page's Void count tile, never mixed into the awaiting-certificate worklist.
- **BSV forward-compatibility, matching §12's enrollment-completion pattern exactly**: `completion_hash` (nullable `text`) is computed by ordinary application code at record time, via Node's `crypto` module, over `{certificateId, serialNumber, enrollmentId, issueDate}` — internal IDs and non-PII scalars only, computed the same way for a void row (`enrollmentId` simply absent from the payload). `ledger_txid` exists as a column but is written nowhere and stays permanently `NULL`. No blockchain imports anywhere in `certificateService.ts`/`transcriptService.ts`.
- **Enrollment withdrawal**, added in the same migration since the transcript feature needs it: see §11's `withdrawn` status entry.
- **Withdrawal training-received transcript** (`GET /enrollments/:id/withdrawal-transcript`, `transcriptService.generateWithdrawalTranscript`): a hand-rolled plain-text document (student, program, enrollment date, withdrawal date/reason when withdrawn, every lesson with date/duration/instructor/status, total completed driving hours — an older lesson of another kind is listed but not in the total, §121) — the same hand-rolled-string-building precedent `calendarFeedService.generateICSFeed` already established, since this repo has zero PDF-generation dependencies. **No age check, and not restricted to withdrawn enrollments specifically** — available for any `driver_training` enrollment that isn't `completed` (`active`, `withdrawn`, `inactive`, or `suspended`), since a training-received record is always safe to produce on request. The route is **authenticated** (unlike the public, token-based `.ics` calendar feed) — this document is PII-bearing, so it stays behind normal auth and is mounted the ordinary router way, not `app.ts`'s direct-registration exception.
  - **A real bug was found and fixed via manual smoke testing**: the downloaded file's suggested filename fell back to a generic `transcript.txt` instead of the server-computed one, because `Content-Disposition` wasn't in `app.ts`'s CORS `exposedHeaders` list — the header was genuinely present on the wire but invisible to frontend JS (CORS hides every response header from JS except ones explicitly exposed). Fixed by adding `Content-Disposition` to `exposedHeaders`; covered by a regression test that exercises the real Express app rather than a mocked header check, so a future regression in either the route or the CORS config is caught by the suite.
- **New endpoints**: `GET /certificates/worklist`, `GET /certificates/counts`, `GET /certificates/for-enrollments` (batched lookup for the student record, not N+1 per enrollment), `GET /certificates/:id` (digital certificate view, see below), `POST /enrollments/:id/certificate`, `POST /certificates/void`, `GET /enrollments/:id/withdrawal-transcript`.
- **Frontend**: `frontend/src/pages/Certificates.tsx` — the nav entry, `enableCertificates` feature flag, and `/certificates` route were already wired from an earlier session (scaffolded in anticipation, never built); this swaps a real page into the pre-existing "Coming soon" stub. Issued/Void count tiles (`status-success`/`status-warning` token families, no new color token), a flat worklist mirroring `ReviewQueue.tsx`'s conventions (one `useQuery`, per-row expand-to-record inline form, shared `invalidate()` helper), and a page-header "Record void" action. `EnrollmentSubPanel.tsx` gained the matching student-record actions (§11).
- **Digital certificate view** (Phase 2 of `docs/compliance-records-build-plan.md`): a clean, internal digital reference copy of an issued certificate's content — school identity (name, address, phone, DMV license number, from Phase 1's `tenant_settings.license_number`), student (name, DOB), instructor (name, license number), form type, serial, and issue/completion dates — **not** a compliance-grade reproduction of the physical DL 400D the school prints and hands to the student. `GET /certificates/:id` (`certificateService.getCertificateDetail`) assembles this via the same `certificates → enrollments → students`/`instructors` join pattern `getIssuedLog` already uses, plus a `getTenantSettings` call for school identity; it 404s on an unknown id and 400s on a void certificate (never issued to a student, so there's no document to view). Dates are formatted server-side via a small `formatWallClockDate` helper — **not** `formatInTenantZone`, which is for converting a genuine UTC instant into a target zone; `date_of_birth`/`issue_date` (`date` columns) and `completed_at` (`timestamp without time zone`) are already the tenant's own wall-clock reading by construction (§7's "storage is unchanged" note), so `formatInTenantZone`-ing them would double-convert and shift the date by up to a day — the same UTC-getter-reading approach `studentProgressService.calculateAge` already uses for `date_of_birth`. Frontend: `CertificateDocument.tsx` is the shared document markup, rendered by both `CertificateView.tsx` (a preview in a `GlassWindow`, reachable from an issued log row's "View" action) and `CertificatePrintPage.tsx` (a bare, chrome-free route at `/certificates/:id/print`, opened in a new tab by the modal's Print button) — one source of truth so the on-screen preview and the printed output can't drift. The bare-page-in-a-new-tab approach for printing was chosen after printing the modal in place (via `@media print`) proved unworkable: a fixed-position, scroll-clipped window fights Chromium's print pagination badly enough that content was truncated or split across pages depending on how the CSS was coerced around it; a plain page with no modal ancestor to fight has no such problem.
- **Driver Education certificates on the same page, reusing this machinery — not a parallel system**: BTW's workflow is reconciliation (a physical certificate handed over, its serial entered later); DE is **immediate issuance** — the school issues the certificate the moment a cohort finishes (classroom) or a student finishes the online module. This genuinely different admin mental model gets its own worklist function and its own framing ("Ready for issuance," not "awaiting sheets"), but the underlying certificate row, the issued/void log, the digital view, and the void flow are the exact same ONE dataset and ONE set of endpoints as BTW — `form_type` (already resolved by `recordCertificate`/`resolveFormType`, see above) is the only discriminator, never a second table or a second log.
  - **`GET /certificates/de-worklist`** (`certificateService.getDeReadyForIssuanceWorklist`): two ways a DE enrollment becomes ready, discriminated by `readyReason`. `'completed'` mirrors the BTW worklist's own shape exactly — a completed DE enrollment (either delivery mode) with no certificate yet. `'attendance_complete'` is classroom-only: an **active** enrollment not yet marked complete, but whose `classroomAttendanceService.getClassroomAttendanceSummary` reports `isComplete` (4/4 curriculum days, cross-cohort make-ups included) — the same Phase 3 attendance signal `getCohortRoster` and the Students page's `classifyDeCard` already read, never a second completion calculation. Same minors-as-of-readiness surfacing rule as the BTW worklist (§13 above); `readyAt` defaults the issue-date field to `completed_at` for the `'completed'` case or the most recently attended session's date for `'attendance_complete'` (no `completed_at` exists yet in that branch).
  - **`completeAndIssueDeCertificate`** (`enrollmentService.ts`, `POST /enrollments/:id/complete-and-issue-de-certificate`): classroom DE's combined action for the `'attendance_complete'` case — attendance completion is a system-detectable trigger, so completing the enrollment and recording the certificate happen atomically in one transaction (both or neither), following `enrollInBtw`'s established client-injection-free pattern: pre-checks run outside the transaction via the pool, then the enrollment `UPDATE` and certificate `INSERT` are inlined against the transaction's own client rather than composing `markEnrollmentCompleted`/`recordCertificate` (no such composition convention exists in this codebase — see `enrollInBtw`). It re-runs every check those two functions individually enforce (4/4 attendance, not already completed, still active, minor-needs-guardian, serial uniqueness) so it never bypasses a rule either one would apply alone. `recordCertificate`/`markEnrollmentCompleted` themselves stay completely untouched and DE-agnostic — no DE special-casing was added inside either.
  - **Online DE has no combined action** — no system-detectable completion trigger to combine against. It keeps the ordinary, already-existing manual `markEnrollmentCompleted` path, now reachable through `EnrollmentSubPanel`'s "Mark complete" button (see §11) once it flows out of `driver_training`-only, and then surfaces via the `'completed'` branch above into the plain `recordCertificate` worklist row — the identical BTW pattern, no DE-specific recording logic.
  - **Frontend**: `Certificates.tsx` gained a program `Tabs` bar (filter pills since §134) switching between the BTW worklist and the DE "Ready for issuance" one; a DE worklist row offers either the combined "Complete & issue certificate" action (`readyReason === 'attendance_complete'`) or the plain "Record certificate" form (`readyReason === 'completed'`), reusing the exact expandable-row shell `WorklistRow` already established. The issued/void log gained a program filter (`formType` against `DL_400D` vs. `DL_400B`/`DL_400C`) alongside its existing instructor filter — a view-level `.filter()`, same as the instructor filter, never a second query or a split dataset. The digital certificate view and void flow needed zero code changes: `CertificateDocument.tsx`'s `FORM_TYPE_TITLES` already carried correct DL 400B/400C titles, and `recordVoid`/the void log already treat `form_type` as an opaque field.

## 14. Driver Education Tracking Module (Phase 3, in progress)

An administrative tracking tool for driver education the school teaches itself — not a course-delivery platform (no content/quizzes/exams). Off by default per tenant. Builds out the **classroom** delivery (DL 400B) properly; **online** (DL 400C) stays exactly as minimal as `driver_education` already was — `manual_completed_hours`, untouched by this phase.

- **Schema** (`025_add_driver_education_module.sql`): `de_cohorts` (a class: 4 sessions + a teacher + a capacity; `status` is a light, cosmetic bookkeeping field only — `'scheduled' | 'completed' | 'cancelled'` — never load-bearing for completion logic), `de_cohort_sessions` (the 4 specific class dates, each tagged `curriculum_day` 1-4 via `UNIQUE (cohort_id, curriculum_day)` — the four days cover distinct material and are not interchangeable), `de_cohort_enrollments` (a student's ONE home cohort — `UNIQUE (enrollment_id)` — for the roster view and make-up bookkeeping), `de_attendance` (the completion source of truth — see below). Also: `enrollments.de_delivery_mode` (`'classroom' | 'online' | null`, feeds the form-type mapper, §13), `instructors.is_de_teacher`/`de_credential_number`/`de_credential_expiration` (a classroom teaching credential, deliberately **separate** from `instructorLicenseNumber`/`instructorLicenseExpiration` — the Driving School Instructor License is a different credential tied to its own expiry-notification system, §10; no expiry-notification pipeline built for the DE credential this phase — recorded field only), `tenant_settings.enable_driver_education`/`de_discount_amount` (feature flag + editable BTW discount amount), `lessons.de_discount_applied` (auditability for the discount, see below once built).
- **Completion is never a per-cohort flag** — this is the core design constraint. `de_attendance` rows are a fact about `(enrollment_id, session_id)`: which specific session (any cohort's) a student attended. A student's completion is `COUNT(DISTINCT curriculum_day) = 4` across every `present = true` row for their `enrollment_id`, regardless of which cohort each session belongs to. This is what makes a cross-cohort make-up (attend Day 2 at a cohort other than your home one) correctly count: the student's home cohort (`de_cohort_enrollments`) only decides which roster they show up on by default and where make-up guests are visually distinguished from home students — it never gates or computes completion. The "a student can only be present at one curriculum_day once, ever, across all cohorts" rule spans sessions via `curriculum_day` and so is a service-layer invariant (checked before every attendance insert), not a single-table SQL constraint; `de_attendance`'s own `UNIQUE (enrollment_id, session_id)` only prevents a duplicate write for the exact same session.
- **Cohort cancellation** doesn't touch `de_attendance` (days already attended stay attended) or `de_cohort_enrollments` (home-cohort membership is kept as history). It surfaces an actionable list of that cohort's students who still have unattended curriculum days, generated from the same attendance-gap computation the ordinary make-up flow needs — re-slotting those students uses the identical cross-cohort day-assignment flow as any other make-up, not a separate mechanism.
- **`enableDriverEducation`** (`tenant_settings`, off by default): the first non-baseline boolean feature flag in this codebase. Gates the `Classroom` nav item (`components/layout/nav.ts`, same `featureFlag` pattern as `enableCertificates`) and, unlike every existing flag, the **route itself** — `App.tsx`'s `FeatureFlagRoute` wrapper redirects `/classroom` to the dashboard when the flag is off, rather than only hiding the nav link and leaving the page reachable-but-broken by direct URL (the gap the existing `enableCertificates`/`/certificates` pairing has). Edited via a normal checkbox in `Settings.tsx`'s `GeneralSettings` form (typed against `TenantSettings`, saved through the existing PUT), not a special-cased raw-`fetch` toggle like the pre-existing "Power Mode" button.
- **Instructor DE-teacher form** (`InstructorModal.tsx`): a checkbox ("Qualified to teach driver education classes") that conditionally reveals the credential number/expiration fields, in their own section distinct from the Driving School Instructor License section above it. `instructorService.ts`'s `createInstructor`/`updateInstructor` persist all three fields the same way they already persist `instructorLicenseNumber`/`instructorLicenseExpiration`.
- **Cohort/session CRUD** (`backend/src/services/classroomService.ts`, `POST`/`GET`/`PATCH /api/v1/classroom/cohorts[/:id]`, `GET /api/v1/classroom/cohorts/:id/gaps`): `createCohort` validates its 4 sessions cover curriculum days 1-4 exactly once each (400 otherwise — the same structural invariant `de_cohort_sessions`'s own `UNIQUE (cohort_id, curriculum_day)` enforces at the DB layer, checked earlier so a malformed request never reaches it) and, if a teacher is given, that the instructor is actually `is_de_teacher = true` (an instructor not so flagged can't be assigned, at creation or via `updateCohort`). `getCohorts`/`getCohortById` return each cohort with its 4 sessions (sorted by curriculum day) and a live `enrolledCount` (a `COUNT` subquery against `de_cohort_enrollments`, not a stored counter). `getCohortAttendanceGaps` is the query behind cancellation re-slotting (above): for one cohort's enrolled students, which curriculum days each is still missing across ALL their attendance (not just this cohort's sessions) — students with zero gaps are excluded, so the result is directly the actionable make-up list.
  - The class and its four days are saved in one transaction (fix/class-all-or-nothing). Before, a day the database refused gave an error and left a class with fewer days behind. A date that does not exist is a 400 that names the day. Test: `classCreateRealDb`.
- **Attendance and completion** (`backend/src/services/classroomAttendanceService.ts`): `recordAttendance(sessionId, ...)` is the single write path for a checkbox on any session's roster — callable for a session belonging to the student's home cohort OR a different one entirely (a make-up), since it only needs a session id and an enrollment id, never a cohort-membership check. Before writing `present = true` it checks for an existing `present = true` row at the **same `curriculum_day`** on *any other session* for that enrollment (409 if found) — this is the cross-cohort double-booking guard, and it's necessarily a service-layer check (spans sessions via `curriculum_day`) rather than the DB-level `UNIQUE (enrollment_id, session_id)` constraint, which only stops a duplicate write for the exact same session. The write itself is an upsert (`INSERT ... ON CONFLICT (enrollment_id, session_id) DO UPDATE`), so toggling a checkbox off-then-on again doesn't error. `getClassroomAttendanceSummary`/`getClassroomAttendanceSummaries` (batched) compute `attendedCurriculumDays` and `isComplete` (`= 4` distinct days) by joining `de_attendance → de_cohort_sessions` on `enrollment_id` alone — no cohort filter anywhere in this query, which is what makes a Day-3 make-up at a different cohort count identically to attending Day 3 at the student's own cohort. `getSessionRoster` unions two sets for one session: the cohort's own enrolled students (`de_cohort_enrollments`, `isHomeCohort: true`) plus anyone already marked present/absent at that specific session despite having a *different* home cohort (`isHomeCohort: false`) — the make-up-guest tag a roster UI needs to distinguish the two without a second lookup.
- **Wired into the existing progress-attachment path**: `enrollmentService.attachProgressAndPayments` now also batches `getClassroomAttendanceSummaries` for every `driver_education` enrollment in the set whose `de_delivery_mode = 'classroom'` (one query for the whole batch, skipped entirely — zero extra queries — when none qualify) and attaches the result as `Enrollment.classroomAttendance`. `EnrollmentSubPanel.tsx` reads it to show "N/4 days attended" for a classroom enrollment, replacing the plain-text `manualCompletedHours` line that field still shows for **online** driver_education (which has no attendance concept — `manualCompletedHours` remains its only completion signal, untouched by this feature).
- **`joinCohort`** (`classroomService.ts`, `POST /api/v1/classroom/cohorts/:id/join`): what the student modal's enrollment flow calls when a student picks a cohort — writes exactly one `de_cohort_enrollments` row (a student has at most one home cohort, DB-`UNIQUE`-enforced on `enrollment_id`). Rejects a cancelled cohort, a cohort at capacity (`enrolledCount >= capacity`, live-computed), a non-`driver_education` enrollment, or an enrollment that already has a home cohort (409) — joining is a one-time, explicit action, never implicit or automatic.
- **Live-verified cross-cohort make-up end-to-end**: a test enrollment joined Cohort A, attended Cohort A's Day 1/2/4, then attended **Cohort B's** Day 3 session as a make-up — `classroomAttendance` correctly reported `isComplete: true` with `attendedCurriculumDays: [1,2,3,4]` sourced from two different cohorts; re-attempting Day 1 at Cohort B correctly 409'd; Cohort A's own Day 3 roster showed the student `present: false` while Cohort B's Day 3 roster showed them `isHomeCohort: false, present: true`.
- **`getCohortRoster`** (`classroomAttendanceService.ts`, `GET /api/v1/classroom/cohorts/:id/roster`): everything the roster grid needs in ONE call — the cohort's 4 sessions plus every student who should appear (home-enrolled via `de_cohort_enrollments`, UNIONed with anyone already marked present/absent at one of this cohort's sessions despite having a different or no home cohort), each with per-session attendance keyed by session id AND a cohort-agnostic `attendedCurriculumDayCount`/`missingCurriculumDays` (the same completion computation as `getClassroomAttendanceSummary`, just batched per-student instead of per-enrollment). Chosen over N separate per-session roster fetches — the shape the UI actually needs is "this cohort's full grid," matching this codebase's established batched-payload convention (`getCertificatesForEnrollments`, the students-list progress/fee/guardian attachment) over client-side per-item stitching; it also sidesteps calling `useQuery` in a loop, which would violate React's hooks rules the moment the "always exactly 4 sessions" assumption changed.
- **A real bug found via live verification, not the mock-based tests**: the per-session attendance query's `(dce.cohort_id = $1) AS is_home_cohort` evaluated to SQL `NULL` (not `false`) for a student with no home cohort *at all* (not just a different one) — Postgres's `NULL = anything` is `NULL`, and the pg driver deserializes that as JS `null`. The frontend's `entry?.isHomeCohort ?? true` treated `null` the same as "no entry" and defaulted to `true`, silently hiding the "(make-up)" tag for exactly the ad-hoc-attendee case where it matters most. Fixed with `COALESCE(dce.cohort_id = $1, false)` in the query itself, plus a regression test that pins the service must not "helpfully" reinterpret a `false` the query already resolved.
- **`searchMakeUpCandidates`** (`GET /api/v1/classroom/make-up-candidates?q=...&excludeEnrollmentIds=...`): any `driver_education` enrollment, name-filtered, excluding ids already on the current session's roster — deliberately not scoped to "has no home cohort yet"; a student can be added as a make-up guest at another session regardless of their own home cohort. `Add make-up` on the frontend (`MakeUpStudentPicker.tsx`) calls this then `recordAttendance` directly — it never touches `de_cohort_enrollments`, so adding someone as a make-up guest never changes their home cohort.
- **Classroom page UI** (`frontend/src/pages/Classroom.tsx`, `frontend/src/components/classroom/`): the two-pane layout from the plan — a cohort list (name, date range, teacher-independent scheduling, `enrolledCount/capacity`) on the left, `CohortRoster.tsx` (the students × 4-curriculum-day checkbox grid, a "Missing N days" badge per student, an inline "Add make-up" picker per day column) on the right. `frontend/src/api/classroom.ts` is the new API module (`classroomApi`), added to `frontend/src/api/index.ts` alongside the others.
- **`enrollmentService.createEnrollment` requires `deDeliveryMode`** for any new `driver_education` enrollment (400 otherwise) — service-layer validation, not a DB `NOT NULL`, since existing `driver_education` rows predate this column and must stay valid without a backfill guess (§13's form-type mapper note). `driver_training` enrollments never send it; the column stays `NULL` for them.
- **The student modal's enrollment-flow picker** (`EnrollmentSubPanel.tsx`): adding a `driver_education` enrollment now shows a Classroom/Online toggle (`role="group"`, matching `Settings.tsx`'s button-group pattern) before anything else. **Online** reveals the existing manually-entered-hours field, unchanged. **Classroom** reveals a read-only list of upcoming, non-cancelled cohorts with remaining capacity (`enrolledCount < capacity`) — picking one is required before "Add enrollment" enables. This picker only ever *joins* an existing cohort; it cannot create one — cohort creation is exclusively a Classroom-page action, per the explicit no-BTW-conflict-checking / no-scope-creep boundary the plan drew between the two surfaces.
- **Two explicit, sequential writes, never one merged endpoint**: `StudentModal.tsx`'s `createEnrollmentMutation` first calls `enrollmentsApi.create` (creating the `driver_education` enrollment itself), then — only if a cohort was picked — `classroomApi.joinCohort` against the just-returned enrollment id. Joining stays a deliberately separate, second call (mirroring `docs/ARCHITECTURE.md`'s established pattern elsewhere of never bundling two distinct writes into one request) rather than accepting a `joinCohortId` on the enrollment-creation endpoint itself.
- **Live-verified end-to-end**: created a cohort on the Classroom page, then from a student's Enrollments tab added a classroom `driver_education` enrollment and joined that same cohort — the enrollment persisted with `program_type: driver_education`, `de_delivery_mode: classroom`, correctly linked via `de_cohort_enrollments`, and the tab immediately showed "0/4 days attended" (the commit-4 display, now driven by a real cohort join instead of test-seeded data).
- **The BTW discount** (`lessonService.createLesson`, `enrollmentService.hasCompletedInternalDriverEducation`): checked once, right before the `INSERT INTO lessons` — deliberately placed after every other validation (student/instructor/vehicle existence, the scheduling-conflict check) rather than alongside them, so none of those early-exit paths gain an extra query. Authoritative, not advisory: the backend recomputes and can override whatever `cost` the client sent, the same way `defaultLessonCost` has always been a booking-wizard prefill only, never enforced (§"Derived payment totals, not stored" in §11). `hasCompletedInternalDriverEducation` is a plain `program_type = 'driver_education' AND completed = true` check — "internal" needs no separate flag: an externally-completed DE (`external_de_completed` on the `driver_training` row) never creates a `driver_education` enrollment row at all, so it's structurally excluded. The discount amount comes from `tenant_settings.de_discount_amount` (editable, `Settings.tsx`, defaults $5) and is floored so `cost` can never go negative (`Math.min(discountAmount, requestedCost)`). `lessons.de_discount_applied` (nullable numeric, same migration as the rest of Phase 3's schema) records exactly what was subtracted, for auditability — never a silent price change; `LessonModal.tsx` shows it as a small read-only note under the Cost field when set.
- **Live-verified end-to-end**: gave a student a completed `driver_education` enrollment, set `de_discount_amount = $5`, booked a $70 lesson via the API — the lesson persisted at `cost: 65.00`, `de_discount_applied: 5.00`; the edit-lesson modal correctly showed "$5.00 driver education discount applied at booking" beneath the Cost field.
- **Status as of this commit — Phase 3 complete**: schema, the form-type mapper (§13), worklist extension (§13), the feature flag end-to-end, the instructor DE-teacher flag/credential, cohort/session CRUD, attendance/completion (including cross-cohort make-ups), the full Classroom page UI, the enrollment-flow classroom/online picker, and the BTW discount are all live and verified end-to-end against the running app. See `docs/compliance-records-build-plan.md` for the phase's full 7-commit history.
- **`joinCohort` made race-safe** (`classroomService.ts`): the original implementation read `enrolledCount` via `getCohortById` (a plain, unlocked `SELECT`) and only then inserted — two concurrent joins arriving at exactly-at-capacity could both read "1 spot left" and both insert, overfilling the cohort. Rewritten to run the capacity check and the insert inside one transaction: `SELECT capacity FROM de_cohorts ... FOR UPDATE` row-locks the cohort first, then `COUNT(*)` against `de_cohort_enrollments` is re-checked against that locked row before the insert, so a second concurrent caller blocks on the lock and sees the first caller's insert reflected in its own count. Cheap pre-checks (cohort exists/not cancelled, enrollment exists/right program type) still run outside the transaction for a fast, clean error on the common failure paths; only the capacity-count-then-insert pair needs the lock. Modeled on `studentGuardianService.setPrimaryGuardian`, the only prior real `BEGIN`/`COMMIT` transaction in this codebase. `joinCohort` remains the single function every entry point calls — the student modal's enrollment flow, the roster's own "Add student" panel below, and its "New student" shortcut — so this fix and the capacity check both apply everywhere at once, not per-caller.
- **Roster-side "Add student" entry point** (`backend/src/services/classroomService.ts`'s `searchStudentsForRosterAdd`, `GET /api/v1/classroom/cohorts/:id/roster-candidates?q=...`; `frontend/src/components/classroom/AddStudentPanel.tsx`): until now a student could only join a cohort via the student modal's own enrollment flow. This adds a second entry point directly on `CohortRoster.tsx` — an "Add student" button opens a `ModalShell` with two tabs, defaulting to "Existing student."
  - **Existing student tab**: searches ALL tenant students (by name or email), unlike `searchMakeUpCandidates` (§ above), which only searches students who already have a `driver_education` enrollment — a student with none yet is a normal, common result here, since the panel's job is to enroll, not just record attendance for an enrollment that already exists. Each result reports `age`/`isMinor` (via `studentProgressService.calculateAge`, tenant-timezone-resolved, same helper `attachProgress` uses) and a `status` computed by left-joining the student's `driver_education` enrollment and its `de_cohort_enrollments` membership against the cohort being viewed: `'none'` (no DE enrollment at all — addable only via the New-student shortcut below), `'joinable'` (has the enrollment, no home cohort yet — "Add to class" calls `joinCohort` directly), `'this_cohort'` (already a member of THIS cohort — shown disabled, "Enrolled"), or `'other_cohort'` (home cohort is a *different* one — blocked, with that cohort's name surfaced as `otherCohortName` so the UI can say "Already enrolled in [name]" rather than just erroring on the DB's `UNIQUE (enrollment_id)` constraint). The distinction between `'this_cohort'` and `'other_cohort'` has to be computed here, in the search, because `de_cohort_enrollments.UNIQUE(enrollment_id)` means both cases produce the identical 409 from `joinCohort` itself — the backend error alone can't tell you which cohort a student is already in.
  - **New student tab**: not a second create-student form. It opens the existing `StudentModal` in create mode with a new `initialEnrollmentPreset={{ cohortId, cohortName }}` prop, which pre-sets the creation-time program toggle described below (Driver Education / Classroom / this cohort) — the submit button itself reads "Create & enroll in [cohortName]," one action rather than a separate post-creation step. This superseded an earlier `enrollInCohort` prop (a two-step "create, then click a separate Enroll button" flow) once the creation-time toggle existed to do the same job in one step; the old prop had exactly one caller (this tab) and was deleted outright rather than kept alongside the new path, since two ways to "enroll a new student in a cohort" would drift out of sync with each other.
  - **Capacity**: `AddStudentPanel` shows remaining spots (`capacity - enrolledCount`) and disables both tabs' add actions once full — the "New student" tab shows a plain blocked message instead of opening `StudentModal` at all, since creating a student only to immediately fail the enroll step would be worse than not offering it. This is a UI-level courtesy; the authoritative guard is still `joinCohort`'s own `FOR UPDATE`-locked check above, so a race between two admins can't overfill the cohort regardless of what either browser's stale capacity number shows.
  - **Roster refresh**: both tabs' success paths invalidate the same `['classroom', 'cohort-roster', cohortId]` query `CohortRoster.tsx` already owns (via its `invalidateRoster`/`onAdded` callback) — no parallel fetch, no new query key.
  - **Live-verified**: search results showing age/minor status and all three enrollment states (screenshots in both themes); the "Already enrolled in Spring Weekday" block message for a student with a different home cohort; a `'joinable'` add that live-updated the capacity count and refreshed the roster with the new student's row (all 4 days unmarked); the "New student" tab creating a real student via the unmodified `StudentModal` form, then enrolling them via the new success-block button, ending with both students visible on the roster.
- **Program toggle at student creation** (`StudentModal.tsx`, create mode only): intake now chooses the program at creation instead of always defaulting to `driver_training` and requiring a separate follow-up enrollment. An "Enrolling in" toggle (Behind-the-Wheel / Driver Education) sits above Basic Info. Behind-the-Wheel (default) is byte-for-byte the pre-existing behavior — no new fields, no behavior change for any caller that doesn't touch the toggle. Driver Education reveals a Classroom/Online delivery toggle; Classroom additionally reveals an inline cohort picker (upcoming, non-cancelled cohorts, each showing its date range, `enrolledCount/capacity`, and the same green/amber/red remaining-capacity convention `LessonsCalendarView.tsx` already uses — `0 remaining` red-and-disabled, `≤2` amber, otherwise green) — picking a cohort is optional ("assign later" stays a valid, common outcome, matching Phase 3's original cohort-join picker). The DE-before-BTW prerequisite is deliberately NOT enforced anywhere in this flow — it's operational knowledge the admin applies on the intake call, not a system gate.
  - **Backend**: `studentService.createStudent`/`createStudentWithGuardian` each gained an optional `initialEnrollment` parameter (default omitted = `{ programType: 'driver_training' }`, preserving every existing caller's behavior exactly) that, when set to `driver_education`, creates that enrollment instead of the automatic `driver_training` one — never both. **Closed a pre-existing gap while here**: neither function previously wrapped its student INSERT and its enrollment INSERT in a transaction (`createStudent` used the plain, non-transactional `query()` pool for both; `createStudentWithGuardian` already used a transaction for guardians but the enrollment insert rode along in the same one only because guardians needed it) — a mid-sequence failure could leave a student with zero enrollments, the exact broken state `needsGuardian`-style invariants exist to prevent. Both now open a `BEGIN`/`COMMIT` transaction (modeled on `studentGuardianService.setPrimaryGuardian`'s existing shape) around the student insert and whichever enrollment insert applies, with the duplicate-email check running inside the same transaction for TOCTOU-safety. `createStudent` no longer calls `enrollmentService.createEnrollment` (which runs on the plain pool, not the transactional client) — both branches now inline their own `INSERT INTO enrollments`, mirroring what `createStudentWithGuardian` already did for its `driver_training` case.
  - **Frontend**: on submit, `CreateStudentInput.initialEnrollment` is built from the toggle state and sent with the create request. If Classroom delivery AND a cohort were both selected, a second explicit step follows creation — `joinCohortAfterCreateMutation` looks up the new student's `driver_education` enrollment id (via `enrollmentsApi.getForStudent`, since `createStudentWithGuardian`'s response shape doesn't carry it the way `createStudent`'s `getStudentById`-backed response does) and calls the identical race-safe `joinCohort` every other entry point uses. Never bundled into the creation request itself — matches this codebase's standing rule that joining a cohort is always its own explicit call.
  - **Live-verified**: the toggle defaults to Behind-the-Wheel with no extra fields; switching to Driver Education reveals Classroom/Online; Classroom shows the inline cohort picker with live capacity figures (e.g. "1/20", "2/20") in the correct color; picking a cohort changes the submit button to "Create & enroll in [name]"; screenshots captured in both themes.
- **Program-appropriate fields on the create form** (`StudentModal.tsx`, gated by a new `isDriverEducationCreate` derived flag — `!isEditing && initialProgramType === 'driver_education'`): the learner's-permit block (number/issue date/expiration) and the Training Hours input are Behind-the-Wheel-only concepts — a Driver Education student has no permit yet (they earn one BY completing DE; the permit is then the *prerequisite* for enrolling in BTW), and DE's hours figure is a fixed program requirement, never a per-student input the way BTW's can be. Both are hidden entirely (not disabled/grayed) while `isDriverEducationCreate` is true; the age badge that used to sit next to the hours input stays visible either way, since it's just context, not a BTW-specific input. `learner_permit_*` columns stay `NULL` for a DE-created student — correct (no permit yet), not a missing value; nothing writes a placeholder. Editing an existing student always shows the full field set regardless of program, since edit mode isn't tied to a single "which program am I creating" choice. The Notes field stays visible for both programs — only the permit sub-block within "Section 4: Permit & Notes" is gated. The enrollment sub-panel's "add a BTW enrollment later" flow (for a DE-completed student) does **not** currently prompt for the permit — that capture is deliberately out of this change's scope (it would need a second, atomic student+enrollment write, its own concern); the permit remains editable on the student record generally via the existing edit form.
- **DE enrollment `hours_required` no longer inherits the BTW default** (`studentService.ts`, `enrollmentService.createEnrollment`): every `driver_education` enrollment — at initial student creation and via the "add enrollment later" path alike — had been getting `hours_required` set from `tenant_settings.default_hours_required` (the BTW 6-hour figure), a bug that was invisible because nothing reads a DE enrollment's `hours_required` (classroom completion is attendance-driven via `de_attendance`; online completion is `manual_completed_hours`-driven) — confirmed via `computeStudentProgress`/`EnrollmentSubPanel.tsx`, which only reads `progress.hoursRequired` for `driver_training`. A new tenant setting, `tenant_settings.default_de_hours_required numeric(5,2) NOT NULL DEFAULT 30` (migration `026_add_de_hours_required_default.sql`, mirroring `de_discount_amount`'s existing pattern from migration 025; California classroom DE is 30 hours), replaces the BTW fallback for DE enrollments in both write paths. The migration also backfills existing `driver_education` enrollment rows to their tenant's configured (or default 30) value. Editable via a new "Default Hours Required per Driver Education Enrollment" field in Settings.tsx's Training Defaults section, mirroring the existing BTW field. Data-honesty fix, not a behavior change — still nothing reads this value for DE.
- **Guardian progressive reveal** (`StudentModal.tsx`'s structured "New Guardian" block, `Section 3`): previously showed name AND email AND phone fields all at once the instant the block opened. Now starts with just the name fields; phone and email (grouped under a "Guardian's contact info" label once shown) reveal only after the admin types into either the first- or last-name field — `(newGuardianFields.firstName.trim() || newGuardianFields.lastName.trim())`. This is display-only: `newGuardianFields` is the same state object the submit path already sends to `createWithGuardian`/`linkGuardian`, so once phone/email are captured they flow through the existing pipeline unchanged — into the real linked `guardians` table, and from there into `student.primaryGuardian`, which `frontend/src/utils/studentContact.ts`'s `getStudentContactDisplay` already reads for the "(Guardian)" contact-fallback label on the Students list. No parallel data path was created. This is distinct from — and does not touch — the separate free-text "Emergency Contact" section (`Section 3b`), which was already progressively disclosed behind its own checkbox and is explicitly not a linked guardian record. The red-asterisk-for-minors requirement on the Guardian heading is unchanged.
- **Home address optional for Driver Education** (`StudentModal.tsx`): address fields have never had a `required` attribute or backend validation for either program — genuinely optional today for both. Rather than inventing new BTW enforcement to manufacture a contrast, Driver Education now shows an explicit `(optional)` hint next to the "Home Address" heading so the UI communicates what was already true, while Behind-the-Wheel's heading is unchanged (no hint, since BTW is the program that actually uses this address for pickup/proximity). The address fields themselves are never removed or hidden for DE — still present and fillable, just explicitly non-blocking.
- **Bug fixed: online/adult DE completions never surfaced on the certificate worklist.** `certificateService.getDeReadyForIssuanceWorklist` wrongly inherited `getAwaitingCertificateWorklist`'s minors-as-of-completion filter, almost certainly by pattern-matching its shape when built in Phase 3. §340.27's minor-consent surfacing rule is specific to BTW's own worklist purpose — DE certificates (DL 400B/400C) have no such restriction, and `recordCertificate` itself has never been age-gated for any program. An adult who completed DE became permanently invisible on this worklist with no error, even though `markEnrollmentCompleted` persisted the completion correctly — live-reproduced by marking a real adult online DE enrollment complete via the API and confirming it appeared on neither certificate worklist. Fixed by removing the filter entirely; the DE worklist now surfaces every completed/attendance-complete DE enrollment regardless of age, matching `recordCertificate`'s actual eligibility.
- **Guided completion → certificate hand-off is inline, not a redirect** — confirmed by tracing the whole chain: `EnrollmentSubPanel.tsx`'s `awaitingCertificate` badge (`enrollment.completed && !certificate && wasMinorAtCompletion`) plus its "Record certificate" button appear on the same enrollment row, in the same still-open `StudentModal`, the moment `completeEnrollmentMutation` succeeds — no `useNavigate`/redirect exists anywhere in this path. Once the bug above was fixed, this exact mechanism already works correctly for DE, since the badge's gate is program-agnostic (widened off `isDriverTraining` in the same arc that built the certificates page's DE tab) — DE needed the worklist fix, not a new completion UI.
- **Online DE's completion home: the Classroom page's "Online" tab.** Online DE has no cohort of its own, so an in-progress online student was only ever visible one at a time, as a read-only "N hours logged so far" line on their own record — no aggregate "complete them here" surface, and no edit control for `manual_completed_hours` after creation. `Classroom.tsx` gained a `Tabs` bar (Cohorts / Online, the same component the Students/Certificates/Archive pages already use) — Online lists every not-yet-completed online `driver_education` enrollment tenant-wide via `classroomService.getOnlineDeInProgress` (`GET /classroom/online-in-progress`, structurally parallel to `getAwaitingCertificateWorklist`'s shape), with an inline hours-logged input (`enrollmentsApi.update`, already accepted `manualCompletedHours` but had no UI to set it after creation) and a "Mark complete" action that calls `enrollmentsApi.complete` — the exact same endpoint `EnrollmentSubPanel`'s own button calls, no parallel completion logic. Live-verified end-to-end: marking complete from this tab removed the student from the Online list and correctly surfaced them on the DE certificate worklist with `readyReason: 'completed'` — the same convergence point classroom completion already uses.
- **"Remove from class"** (`classroomService.removeCohortEnrollment`, `DELETE /classroom/cohorts/:cohortId/enrollments/:enrollmentId`): ends a `de_cohort_enrollments` row only — schema-confirmed safe, since `de_attendance` has no foreign key to `de_cohort_enrollments` at all, direct or indirect (`de_attendance.enrollment_id` FKs straight to `enrollments`, `de_attendance.session_id` FKs to `de_cohort_sessions` → `de_cohorts`, neither touches `de_cohort_enrollments`). A plain single-statement `DELETE`, no transaction needed. Live-verified: removed a student with 2/4 days attended, confirmed all 4 attendance rows survived with their exact `present` values unchanged, then rejoined them to a different cohort via the ordinary `joinCohort` path and confirmed `classroomAttendance` still correctly reported `[1, 2]`/`isComplete: false` — the cross-cohort, cohort-agnostic completion math was completely unaffected by the remove-then-rejoin. `CohortRoster.tsx` surfaces this as a per-row confirm-guarded "Remove" action (same expand-to-confirm-with-explanation shell `EnrollmentSubPanel`'s reopen/withdraw actions already use), naming the cohort and stating that attendance is kept.
- **"Close class"** (`classroomService.closeCohort`, `POST /classroom/cohorts/:id/close`): reuses `getCohortAttendanceGaps` as-is — the exact primitive already built for the cancellation flow's own make-up list (§ above), previously wired to no UI at all — to report `{completedCount, gaps}` before flipping `de_cohorts.status` to its existing `'completed'` enum value (no schema change). **Zero completion side effects by design**: closing never writes `enrollments.completed` for anyone; live-verified against a mixed cohort (2 completed, 1 with all 4 days missing) — the close call correctly returned `completedCount: 2` and named the one gapped student, and a direct database check confirmed all three enrollments' `completed` flag was unchanged afterward. `CohortRoster.tsx` shows a confirm-summary before committing (separating completed from gapped students by name, explicitly stating closing won't mark anyone complete), reachable only while the cohort isn't already `'completed'`/`'cancelled'`.
- **Capacity-race recovery for create-in-cohort** (`StudentModal.tsx`, `CohortRoster.tsx`): live-reproduced the underlying gap — creating a student targeting a cohort that fills up between when the picker opened and when the join actually runs leaves a real student + `driver_education` enrollment with no cohort membership (`joinCohort`'s own `FOR UPDATE` lock correctly rejects the join, but the admin had no in-modal recovery path). The post-create error block gains "Try a different class," reopening the already-fetched cohort picker scoped to the just-created student and retrying `joinCohortAfterCreateMutation` against whichever cohort is picked; `CohortRoster.tsx`'s "Add student" button also refetches the cohorts query right before opening the picker, narrowing (never eliminating — an inherent TOCTOU gap in any capacity-checked UI) the staleness window. This also surfaced and fixed a latent unhandled-promise-rejection: `handleSubmit`'s `await joinCohortAfterCreateMutation.mutateAsync(...)` was unguarded — now wrapped in a no-op `try`/`catch` since `isError` already drives the recovery UI.

## 15. Program-Aware Students Page (DE + BTW)

> **The page itself changed in §108.** The program tabs, stat cards, status chips, `StudentStatusBadge`, `computeDeStatus`, `getDisplayStatus`, `classifyDeCard` and the `students-*` status and tab keys described below no longer exist: the server decides the next step for every student of the school, and program is a filter. Still true: the batched reads (`deEnrollment`, `awaitingCertificate`), "Enroll in BTW", `isReadyToMarkDeComplete`, and everything about the Classroom page.

The Students list, its status computation, and its "add a BTW enrollment" flow were all built assuming every student is a BTW student — a `driver_education`-only student always fell into `computeStudentStatus`'s `!activeEnrollment` branch, showing "No Active Enrollment" and implying they were overdue to book a lesson, when they'd never touched BTW at all. Fixed by making status computation, the list's filter, and the enrollment-add flow all program-aware, reusing the Phase 3 (§14) attendance/completion data throughout rather than duplicating it.

- **DE enrollment batch-attach for the list** (`enrollmentService.getDeEnrollmentsBatch`, wired into `studentService.attachProgress`): a new batched query, structurally parallel to the existing `getDisplayDriverTrainingEnrollmentsBatch` but simpler — a student has **at most one** `driver_education` enrollment ever (`EnrollmentSubPanel`'s `canAddDriverEducation` gate), so no `DISTINCT ON` tie-break is needed. One query joins `enrollments → de_cohort_enrollments → de_cohorts` (for `cohortName`), then attaches `classroomAttendance` for the classroom-mode subset by calling `classroomAttendanceService.getClassroomAttendanceSummaries` — the exact same batched function `attachProgressAndPayments` (§14) already calls for the Enrollments tab, so this is the identical attendance/completion source, never a second calculation. Result is attached to every list-response `Student` as `deEnrollment: DeEnrollmentSummary | null` — one more batched call alongside the existing BTW one, zero N+1.
- **`hasCompletedInternalDe` on the detail read** (`studentService.getStudentById`): `true` when the student has a completed `driver_education` enrollment, derived **in-memory** from the `enrollments` array `getEnrollmentsForStudent` already fetches for the Enrollments tab — no extra query. (Deliberately not sourced from `hasCompletedInternalDriverEducation`, §14's single-purpose DB round trip for the BTW-discount check — that primitive exists for call sites that don't already have the enrollments list in memory; this one does.) List-response `Student` objects do not carry this field — only the single-student detail response does, since it's an eligibility signal for one specific student-record action (below), not a list-wide concern.
- **Parallel DE status track, not a case folded into `ComputedStatus`** (`frontend/src/utils/studentStatus.ts`): `ComputedStatus`/`computeStudentStatus` is built entirely around BTW's lesson-booking workflow (scheduled/ready-to-book/needs-attention/completed/inactive) — concepts with no meaning for DE's linear track (unassigned → enrolled → attending → complete). Cramming DE into that union would force every switch over it to grow dead branches. Instead: `DeComputedStatus`/`DeStatusInfo`/`computeDeStatus(deEnrollment)` is a new, separate pure function whose display text is a direct port of `EnrollmentSubPanel.tsx`'s existing DE progress-line wording (`"X/4 days attended"`, `"Completed - N/4 days attended"`, `"N hours logged"`, `"Completed - N hours"`) — reused strings, not a new calculation. A single dispatcher, `getDisplayStatus(student, programTab, btwStatus, deStatus)`, returns a `{ kind: 'btw' | 'de'; info }` discriminated union: the `de`/`btw` program tabs force their own track; `'all'` resolves to the **furthest-along program** — BTW status if `student.activeEnrollment` is present (the sequential DE-then-BTW model means a BTW enrollment implies DE is already behind the student), else DE status. (`ProgramTab` is a straight rename of the original `ProgramFilter` — same three values, same function body — once the page reframed program as a Notion-style tab rather than a filter chip, see below.)
- **A second, independent classification of the same `DeEnrollmentSummary`** — `classifyDeCard(deEnrollment): DeCardFilter`, `DeCardFilter = 'in_class' | 'unassigned' | 'completed' | 'awaiting_cert' | 'online_in_progress' | 'no_enrollment'` — buckets a DE enrollment for the Students page's DE-tab stat cards and status-filter chips (below), a different question from `computeDeStatus`'s "what text to show." Both read the same input, so they can never disagree about the underlying data, only about which independent question is being answered. `awaitingCertificate` (next bullet) takes priority over the plain `completed` bucket, since a completed-but-uncertified minor is actionable admin work that would otherwise be invisible inside a generic "Completed" count. `online_in_progress` is a real, counted bucket (reachable via the DE tab's "All" status chip) with no dedicated stat card — the page fixes exactly 4 DE cards, and neither "in a class" nor "unassigned" describes an online student.
- **DE awaiting-certificate flag, batch-attached alongside `deEnrollment`** (`enrollmentService.getDeEnrollmentsBatch`, extended): the same query gained one more `LEFT JOIN certificates` — mirroring `certificateService.getAwaitingCertificateWorklist`'s own eligibility check exactly (`completed = true AND certificates.id IS NULL`) — plus `e.completed_at` in its SELECT list, zero new queries. `studentService.attachProgress` computes `DeEnrollmentSummary.awaitingCertificate: boolean` in-memory per student, using the identical age-as-of-`completedAt` pattern `enrollmentService.attachProgressAndPayments`'s `wasMinorAtCompletion` already established (§13) — a student is only "awaiting" if they were a minor *as of completion*, not as of today. This is the batched source the DE tab's "Awaiting Cert" card/chip reads; the Students list never makes a second worklist call.
- **Program tabs, not a filter chip** (`Students.tsx`, `frontend/src/components/common/Tabs.tsx`): the three-value program selector (Behind-the-Wheel / Driver Education / All) was restructured from a row of `FilterButton` chips into `Tabs` (underlined then; the black switch of §134 since). The reframing matters beyond the visual: switching tabs now swaps the stat-cards row, the status-filter chip set, AND the table/card columns together as one coherent presentation of that program's vocabulary, rather than a filter narrowing an always-BTW-shaped page (the prior design's gap — picking the DE chip left BTW's cards on screen and silently skipped status-filtering entirely, since none of BTW's 6 status values applied to a DE row). `hasBtw`/`hasDe` predicates are unchanged, still reading only the already-batch-attached `activeEnrollment`/`deEnrollment` fields — zero additional queries, and a student satisfying both still yields exactly one row per tab it matches. **"All" is the default tab, not "Behind-the-Wheel"**: the landing view must never hide a student behind an unchosen program — a DE-only or not-yet-enrolled student would otherwise vanish on first load. Dashboard's BTW-only deep-links (Needs Attention/Turning 18/etc.) explicitly force the Behind-the-Wheel tab active when they fire, since every value they carry is a BTW-only concept and the default is no longer BTW. On the All tab specifically, a student resolved to the DE track with genuinely no enrollment in either program is relabeled "Not Enrolled" (not "No DE Enrollment," which reads as though DE was expected and is missing) — a presentation-only override in `Students.tsx`, `computeDeStatus`'s own output is untouched. Each tab persists its own status-filter selection independently via its own `useSessionState` hook (`students-status-filter-btw` / `students-status-filter-de`, matching this codebase's existing one-hook-per-persisted-value convention — no JSON-blob-in-sessionStorage pattern was introduced for this).
- **Program column** (`Students.tsx` table + card views, present on every tab): a small badge showing `"DE"`, `"BTW"`, or `"DE·BTW"`, computed from the same `hasBtw`/`hasDe` predicates.
- **`StudentStatusBadge`/`StudentProgressBar` both extended to accept the DE track** alongside the existing BTW one, rather than a second badge/bar component: `StudentStatusBadge` now accepts either a plain BTW `StatusInfo` (every pre-existing caller, untouched) or the `getDisplayStatus` discriminated union, and renders DE with its own two-state palette (green once complete, neutral blue/info while in progress — DE has no "needs attention" urgency concept). `StudentProgressBar` accepts an optional `deStatus` prop; when present it renders the DE status text as a plain label instead of BTW's percent bar — DE's 4-day linear track doesn't fit a percent-complete bar the way BTW's hours/lessons do.
- **"Enroll in BTW"** (directional DE → BTW only, closing the gap §14 explicitly deferred: *"does not currently prompt for the permit... would need a second, atomic student+enrollment write, its own concern"*): a new atomic transactional endpoint, `POST /students/:id/enroll-in-btw` (`enrollmentService.enrollInBtw`), can touch up to **three writes** in ONE transaction — (a) the new `driver_training` enrollment, (b) an optional permit update on the student record, (c) an optional external-DE-completion stamp on the new enrollment (the transfer-student escape hatch — `externalDeCompleted`/`Date`/`Provider` only exist on a `driver_training` row, and none exists yet for a DE-only student at the moment this is called). Modeled on `createStudent`'s and `joinCohort`'s (§14) exact `BEGIN`/`COMMIT` shape: pre-checks (student exists, no existing active `driver_training` enrollment) run outside the transaction for a clean 404/400; a failure at any of the three writes rolls back all of them — verified by dedicated tests that fail the transaction mid-way (after the permit UPDATE, or after the enrollment INSERT) and assert no `COMMIT` ever appears in the client's call sequence. Eligibility (internal OR external DE completion) is **soft guidance only** — this function has no hard gate beyond the pre-existing driver_training-uniqueness rule; an admin can submit regardless.
  - **Frontend** (`EnrollmentSubPanel.tsx`): the old generic "Add driver training enrollment" text link is **replaced** (not supplemented) by a distinct "Behind-the-Wheel: Not enrolled" row, same visual weight as the enrollment cards above it, shown whenever the student has no active `driver_training` enrollment. Its "Enroll in BTW" button is enabled/prominent when `hasCompletedInternalDe` or the student's most recent `driver_training` enrollment's `externalDeCompleted` is true; otherwise shown with a "Requires DE completion" note and an inline "Record DE completed elsewhere" checkbox that reveals date/provider fields — checking it enables the button for *that* submission (the completion record travels with the same `enrollInBtw` call, not a separate action first). Permit fields are collected in the same confirm form, optional but prompted, prefilled from the student's current permit if any; they remain independently editable on the student record afterward either way. Directional only — no reverse "Enroll in DE" affordance exists anywhere. `hasCompletedInternalDe` is fetched via a new lazy `studentsApi.getById` query scoped to the Enrollments tab, since the list-response `student` prop `StudentModal` receives from `Students.tsx` doesn't carry it (list vs. detail attachment, per the `hasCompletedInternalDe` note above).
- **Bug fixed: no "Mark complete" action existed on the Students DE tab.** The list's row-action "Mark complete" button was (and still is, for BTW) gated on `isReadyToMarkComplete(student, lessons)` — purely a BTW lesson/hours-progress check, with no concept of DE completion at all. A DE student who finished all 4 curriculum days (classroom) or was ready per the Classroom Online tab's own judgment had no completion action anywhere on the Students page. Fixed by adding `isReadyToMarkDeComplete(deEnrollment)` (`studentActionEligibility.ts`) alongside the existing BTW-only function — it reads `deEnrollment.classroomAttendance?.isComplete` for classroom (the identical attendance-derived source the cohort roster and certificate worklist already use) and "active and not yet completed" for online (matching the Classroom Online tab's own ungated behavior), never a third calculation of DE completion. Wired into both card and table row-action blocks in `Students.tsx`, gated on `displayStatus.kind` so the BTW button can never appear on the DE tab or vice versa; the shared confirm step targets `student.deEnrollment.id` or `student.activeEnrollment.id` depending on which button triggered it, but still calls the exact same `completeEnrollmentMutation`/`enrollmentsApi.complete` path every other completion in the app uses — a convenience duplicate of an existing action, not a new completion mechanism. Live-verified: a classroom DE student at 4/4 attendance had zero actions before the fix, and after the fix the button appears, confirms, marks complete, and the student then correctly appears on the DE certificate worklist.
- **Bug fixed: "Mark contacted" silently 500'd on every call.** `students.last_contacted_at` was declared on the `Student` type and fully wired through `studentService.updateStudent`'s dynamic UPDATE builder and the Students page's `markContactedMutation` (`studentsApi.update(id, { lastContactedAt: new Date() })`), but no migration had ever actually created the column — every call hit a hard Postgres `42703` (`undefined_column`) error. Neither of the two plausible-looking causes held up on inspection: axios's default `JSON.stringify` + `Date.prototype.toJSON()` already correctly serializes the JS `Date` to an ISO string before the request leaves the browser, and `updateStudent`'s builder already correctly enumerated `last_contacted_at`. A stale, gitignored, locally-compiled script (`backend/dist/scripts/runMigration017.js`, no corresponding source) referencing a migration that no longer exists in the repo (`017_rollback_tags_add_last_contacted.sql`) was the smoking gun — the column-adding migration had been written at some point and lost during a later renumbering, with no replacement ever created. Fixed by a single new migration, `028_add_student_last_contacted_at.sql` — zero application-code changes, since every other layer was already correctly wired. Live-verified before (genuine 500/`42703`) and after (the value persists, confirmed via both the API response and a direct DB query) the fix.
- **"Completed classes" browse section** (`Classroom.tsx`, Cohorts tab): mirrors the Certificates page's worklist-then-issued-log structure — active cohorts (`status != 'completed'`) keep their existing two-pane picker/roster layout unchanged; a new "Completed classes" section below it lists closed cohorts (`status === 'completed'`, set only by the existing "Close class" action), newest-first by `updatedAt`, with its own picker/roster pane reusing the identical `CohortRoster` component. No new backend query — `getCohorts` already returns every cohort regardless of status, so the split is a client-side filter. `CohortRoster` itself gained an `isReadOnly` derived state (`cohort.status === 'completed'`) that replaces "Close class"/"Add student" with a plain "Completed" badge and hides every mutating affordance — attendance checkboxes (disabled), "Add make-up," and per-student "Remove" — so a closed cohort selected from either section is genuinely browse-only, never editable. Live-verified: a completed cohort's final roster displays all attendance as disabled read-only checkboxes with zero action buttons anywhere on the page.
- **"Completed" browse section on the Online tab** (`Classroom.tsx`): the read-only counterpart to the existing in-progress online list. A new backend function, `classroomService.getOnlineDeCompleted` (`GET /classroom/online-completed`), is structurally parallel to `getOnlineDeInProgress` but filters `completed = true` and orders by `completed_at DESC` — every online `driver_education` enrollment already marked complete, newest-first. Rendered below the in-progress list as a plain list of name/hours-logged/completion-date rows with a "Completed" badge and no actions of any kind — certificate issuance is handled entirely by the certificate worklist, not this page. Live-verified: marking a student complete from the in-progress list removes them from that list and adds them to "Completed" with the correct completion date, and they simultaneously appear on the DE certificate worklist via the same `enrollmentsApi.complete` path every other completion uses.

---

## 16. Archive (Phase 4 of the Compliance Records Arc)

Completed students recede from the daily working views (the Students list, its tab counts, its filter chips) while staying fully retained, searchable, and retrievable — filing away, never deletion. §11108 requires 3-year retention, and years of completed students would otherwise balloon the active list with records nobody is actively managing.

California DMV record-keeping requirements (with primary-source citations) are researched in `docs/research/ca-dmv-recordkeeping.md`, and fact-checked in `docs/research/ca-dmv-recordkeeping-verification.md`.

- **Grain is the student, not the enrollment.** `archived_at`/`archived_by`/`archive_hash`/`archive_ledger_txid`/`archive_held`/`archive_hold_reason`/`archive_held_at`/`archive_held_by` all live on **`students`** (`027_add_student_archive.sql`) — the same grain the Students list itself renders. A person can hold a completed BTW enrollment and a completed DE enrollment at once (sequential DE→BTW is the normal path, §11/§14), so one seal per person, computed over **every** enrollment they have, is simpler than juggling independent per-enrollment seals for enrollments that both belong to one finished person. The **trigger**, however, evaluates per-enrollment (below) — a student is archive-eligible only when every enrollment they have independently clears its own program's at-rest rule; one active or incomplete-but-not-stalled enrollment blocks the whole student regardless of what their other enrollment looks like.
- **Eligibility is live-computed on every read, never a background sweep.** `studentService.getArchiveReadyWorklist` follows the exact pattern `dashboardService.getInstructorsWithExpiringLicenses` already established: fetch tenant settings/timezone, compute `todayStr` via `tenantToday`, compare fresh on every call, zero persisted "pending" state. Given this app's own history with silent automatic behavior (the DE completion display bug), sealing itself is always an explicit admin action from a worklist row — the same record-then-confirm shape the certificate worklist uses (§13) — never a cron write. There is no scheduled job anywhere in this feature.
- **BTW (`driver_training`) archives on permit expiration, falling back to inactivity.** `completed = true` is required first (an incomplete BTW enrollment past permit expiration is "stalled, may renew and return" — it stays in the active/needs-attention view, never surfaced here). If `students.learner_permit_expiration` (person-level, per §11/§14 — permit is never per-enrollment) is on file and has passed (`daysBetweenTenantDates(expiration, today) > 0`, the same primitive the license-expiry alert uses, just past-due instead of upcoming), the student is eligible. With no permit on file (e.g. an adult), the fallback is `tenant_settings.archive_inactivity_grace_days` (new column, `NOT NULL DEFAULT 90`, same `de_discount_amount`/`default_de_hours_required` tenant-configurable precedent, editable in `Settings.tsx`'s Training Defaults) days of no lesson activity since the enrollment's most recent lesson (a batched `MAX(date)` query across every completed candidate BTW enrollment at once, not N+1), or since `completed_at` if no lesson exists at all. New activity resets this automatically — the live query re-derives "most recent lesson" fresh every call, nothing to invalidate.
- **DE (`driver_education`, either delivery mode) archives on pure calendar-year rollover**, not a rolling 365-day clock: eligible once `tenantToday`'s year is later than `completed_at`'s year. Chosen because the sealed archive itself is grouped year → month (below) — calendar-year eligibility means a whole year's completed DE cohort seals and lands in that year's section together, one predictable rule, rather than two same-year completers (January vs. December) becoming eligible a full year apart under an anniversary rule. No permit logic — DE students may have no permit yet, correctly.
- **Extra lessons** (§135): a student with running ones is on no archive list and can't be archived (409, in a plain sentence). Once they are over, the finished program decides as above, and "no lesson activity" counts from the last lesson, extra ones too. Driver education still goes by its own calendar year.
- **Manual overrides, all three explicit `students` UPDATEs**: "Archive early" (`POST /students/:id/archive`, `studentService.archiveStudent`) seals a completed record before the trigger fires — the same underlying function the worklist's per-row action and the bulk "Archive all eligible" action both call; it requires at least one completed enrollment (400 otherwise) but does **not** re-check the eligibility trigger itself (early archiving is allowed to precede the trigger by design). "Hold active" (`POST /students/:id/archive-hold`, requiring a `reason`) is a **permanent flag with no auto-expiry** — silently overriding deliberate admin knowledge on a timer is the same silent-automatic-behavior class this app has avoided elsewhere — kept visible via a dedicated `GET /students/archive-held` review list (the Archive page's "Held" tab) rather than a timed sweep. Clearing a hold (`POST /students/:id/archive-hold/clear`) only makes the student re-evaluable; it does not itself archive them. "Restore" (`POST /students/:id/restore`) flips `archived_at` back to `NULL`, confirm-guarded on the frontend, and deliberately leaves `archive_hash`/`archive_ledger_txid` in place — "this record was sealed once" is a historical fact that survives a restore, exactly mirroring `reopenEnrollment`'s own "never clears `completion_hash`" precedent (§6). Archiving again makes a new seal; the row holds only the latest one, and the old hash stays in the audit log. A student who is already archived is refused with 409 (§124).
- **The seal hash** (`archive_hash`) is a SHA-256 over the student's facts: ids, dates, numbers and codes, nothing personal. **What is in it, how to check one, and what older hashes are: §124.** Made with Node's `crypto`: no `@bsv/sdk`, no wallet, no network call. `archive_ledger_txid` is written nowhere beyond `NULL`; the Archive page shows "Hash recorded - not yet anchored" for each sealed record.
- **Working-view exclusion is exactly one new predicate.** `studentService.getAllStudents` (`GET /students`) gained `AND archived_at IS NULL` on both its count and row queries — every downstream consumer (`attachProgress`, the Students page's `filteredAndSortedStudents`, its stat-card counts, its status-filter chips) already operates on whatever this function returns, so nothing else needed to change. `getStudentById`, `searchService.searchPeople`, `certificateService.getCertificateDetail`, and `transcriptService.generateWithdrawalTranscript` were confirmed (by direct inspection, not just intent) to already have **no** status filter of any kind on `students` — so an archived student's full record, certificate view/print, and transcript generation all continue to work completely unmodified. `searchPeople`'s result shape gained one additive field, `archivedAt`, purely so `UnifiedSearchResults.tsx` can render an "Archived" tag — the underlying query needed zero changes to keep finding them.
- **The Archive page** (`frontend/src/pages/Archive.tsx`, `/archive`, a plain nav entry with no feature flag — retention is core compliance, not optional, unlike Certificates/Classroom): three views under one `Tabs` bar (`common/Tabs`, §134). "Ready to Archive" mirrors `Certificates.tsx`'s `WorklistRow` shell — each row states its reason concretely (permit expiry date / days inactive / DE completion year) with per-row Archive and Hold-active actions, plus a header "Archive all N eligible" bulk-confirm action (still one explicit click, never automatic). "Held" lists every currently-held student with its reason, so a permanent hold can be periodically reviewed and cleared rather than silently accumulating. "Sealed Archive" groups records year → month, newest year expanded by default (a plain toggle-per-year disclosure, no new dependency), each row showing its seal state and a confirm-guarded "Restore to active" action that reuses the exact expand-to-confirm-with-reason shell `StudentModal.tsx`'s own enrollment-reopen flow established.
- **Manual overrides also reachable from the student record itself**: `StudentModal.tsx`'s Progress tab gained an Archive section, visible once the student has at least one completed enrollment and hidden entirely once already archived — "Archive early" (confirm-guarded) and "Hold active" (required-reason prompt) when not held; "Clear hold" in place of both when already held. Both invalidate the `students` and `archive` query caches so the Archive page and Students list stay in sync with whatever was just done here.
- **New endpoints**: `GET /students/archive-worklist`, `GET /students/archive-held`, `GET /students/archive`, `POST /students/:id/archive`, `POST /students/:id/archive-hold`, `POST /students/:id/archive-hold/clear`, `POST /students/:id/restore`.

---

## 17. Payments: Add Payment Modal Redesign

This is manual/ledger tracking only — a real payment-processor integration (Stripe/Square) is an explicit FUTURE phase, out of scope here. Every method chip below records what an admin observed happened (cash handed over, a Venmo transfer received), never a live charge.

- **Bug fixed: every payment creation/update 500'd, unconditionally.** `paymentService.createPayment`'s INSERT and `updatePayment`'s UPDATE both referenced `payments.created_by`/`updated_by` — matching the `created_by`/`updated_by` audit-column pattern every other audited table (`students`, `lessons`) already has — but no migration had ever added these two columns to `payments`. Every `POST /payments` (and any `PUT` that set `updated_by`) hit a hard Postgres `42703` (`undefined_column`) error, regardless of `payment_method` value. The 27 payment rows present in dev/seed data were inserted directly by `database/seeds/001_budget_driving_school.sql`, bypassing this codepath entirely — which is how the bug went unnoticed; the API path had never actually worked. Fixed by `029_add_payment_audit_columns.sql`, adding both columns (`uuid`, FK to `users(id)` `ON DELETE SET NULL`, exactly matching the existing pattern) — zero backfill needed, since no row had ever been created through the buggy path to begin with. A full pass over both functions' column lists against the live schema confirmed these were the only two columns missing.
- **`payment_method`'s real values, and the frontend's prior mismatch.** The live CHECK constraint (`001_baseline.sql`) allows `bsv, mnee, stripe_card, paypal, cash, check, debit, credit` — but the old `PaymentModal.tsx` sent values like `credit_card`/`debit_card`/`bank_transfer`/`e_transfer`/`other`, none of which are valid; every payment submission would have failed the CHECK constraint on top of the missing-column bug above. The frontend `Payment`/`CreatePaymentInput` types (`frontend/src/types/index.ts`) previously declared an even-more-fictional set (`cash | card | stripe | paypal | bsv | mnee`) that matched neither the backend type nor the schema. Both frontend types are now a `PaymentMethod` union matching the real constraint exactly.
- **`venmo`/`zelle` added to the CHECK constraint — additive only.** `030_widen_payment_method_check.sql` drops and re-adds `payments_payment_method_check` with the same 8 existing values plus two new ones. Every existing value keeps its exact prior meaning; this only widens what's allowed, so no existing row or code path is affected. Chosen over reusing `paypal` for both, since a real payment record should say what actually happened — a Venmo transfer and a PayPal transfer are different apps, and collapsing them would misdescribe the ledger.
- **Method chip → `payment_method` mapping** (`PaymentModal.tsx`'s `METHOD_CHIPS`/`BLOCKCHAIN_METHOD_CHIPS`): Card → `credit`, Cash → `cash`, Venmo → `venmo`, Zelle → `zelle`, PayPal → `paypal`, Check → `check`, plus BSV → `bsv` / MNEE → `mnee` gated behind `enableBlockchainPayments`. **Card maps to `credit`, deliberately not `stripe_card`** — `stripe_card` means an actually-processed Stripe charge (the future phase this task explicitly excludes), while `credit`/`debit` exist specifically for a manually-recorded card tender; `credit` was picked over `debit` as the more common default for a hand-entered driving-school payment, with no separate debit/credit chip added since that distinction isn't asked for in the redesign brief.
- **BSV/MNEE gating (since fix/only-what-is-true also behind the server's own switch, §23).** Both chips read `useTenant().settings?.enableBlockchainPayments === true` — the exact flag the Treasury nav item (`components/layout/nav.ts`) already gates on, not a "Power Mode" toggle. Locked chips render muted with a dashed border and a small `Lock` icon (`lucide-react`), are `disabled` (unclickable, not just visually dimmed), and carry a `title` explaining why; unlocking them requires the tenant setting, not a special-case dev-only bypass.
- **`reference_number`** (`031_add_payment_reference_number.sql`, nullable `text`, no backfill): a free-text field for a manually-recorded payment's paper trail — a Square receipt number, a check number, the last 4 digits of a card. Never validated or parsed, purely an admin-facing lookup aid. Threaded through `createPayment`'s INSERT and `updatePayment`'s UPDATE (both `undefined`-guarded like every other optional field in those functions) and rendered as its own column in `PaymentHistoryModal.tsx`.
- **Smart amount pre-fill** (`PaymentModal.tsx`): the amount field defaults to the selected student's `paymentSummary.outstandingBalance` — a value the modal already fetched but had never used for the default — the moment a student is selected (pre-selected via the Payments list, or picked from the modal's own dropdown), fully editable, and re-applied whenever the student selection changes. An `amountTouched` flag (reset on every modal open and every student change) ensures the auto-fill never clobbers a value the admin has started editing themselves — it fires only up to the first manual edit.
- **Live running-balance preview**: `outstandingBalance - amount`, recomputed on every keystroke, rendered in a muted `bg-surface2` box directly above the confirm button. **Allowed to go negative, shown as a credit** (e.g. "$20.00 credit" in the success-green token), not floored at $0.00 — an overpayment is a real credit the student now holds toward a future charge, and silently flooring it would hide from the admin that they just recorded more than was owed. This is display-only arithmetic on an already-fetched value, not a second computation of the balance itself.
- **Double-submission guard** (item 5): the confirm button is `disabled` while `createMutation.isPending`, and `handleSubmit` itself early-returns if a mutation is already in flight — live-verified with a rapid double-click that only one `POST /payments` request ever fires and exactly one payment row is created.
- **Visual redesign**: rebuilt on `ModalShell` (this page's modals had drifted onto a hand-rolled backdrop+card, unlike `StudentModal`'s shared chrome) with the amount as a large centered display, Method/Date as two compact fields in one row, method as a `role="group"`/`aria-pressed` chip row (the same pattern `EnrollmentSubPanel.tsx`'s Classroom/Online delivery toggle already established) instead of a `<select>`, and one full-width primary `Button` with a "tap Confirm, or edit any field first" caption underneath — replacing the prior stack of equally-weighted labeled inputs.
- **Live-verified end-to-end**: a $70-outstanding-balance student pre-fills to $70.00; switching chips and typing a reference number both persist correctly (confirmed via direct API + DB read, and via the payment showing in `PaymentHistoryModal`); BSV/MNEE are disabled+locked with `enableBlockchainPayments` off and fully selectable with it on (both themes); an amount exceeding the balance shows the "credit" framing instead of a floored zero; a scripted rapid double-click produced exactly one `POST /payments` call and one payment row.

---

## 18. Driver Education Pricing

Driver Education had NO pricing concept at all before this: no cost field ever populated on a DE enrollment, no tenant default, and — since `paymentService.createPayment` hard-required an active `driver_training` enrollment — a DE-only student could not have a payment recorded against them under any circumstance. This adds a real course-fee balance for DE, billed as one flat fee at enrollment (never per-lesson, unlike BTW).

- **Two new tenant defaults** (`032_add_de_course_fee_defaults.sql`): `default_de_classroom_cost`/`default_de_online_cost`, both `numeric(10,2) NOT NULL DEFAULT 150.00` — the same shape and placeholder-default posture as `default_lesson_cost`/`default_de_hours_required`. Classroom and online get independent defaults since they're different real-world offerings; $150 is a placeholder, editable per tenant in Settings' Training Defaults section (mirroring `default_lesson_cost`'s exact input pattern) immediately.
- **`enrollments.total_cost` is reused as-is for DE — no new column.** This column already existed (nullable, shared by every program on the one `enrollments` table) and was already BTW's own cost-override field; `enrollmentService.createEnrollment` now defaults it for a `driver_education` enrollment to the matching tenant setting (classroom vs. online) when not explicitly provided, exactly mirroring how `hoursRequired` is already defaulted differently per program in the same function. A negative `totalCost` 400s (`createEnrollment` and `updateEnrollment` both validate this) — the only new validation added. BTW's own `totalCost` handling is completely unaffected: still `null` unless explicitly set, never defaulted from a DE price.
- **Confirm-and-edit at every DE enrollment entry point**: `StudentModal.tsx`'s creation-time "Driver Education details" panel and `EnrollmentSubPanel.tsx`'s "add DE enrollment to an existing student" flow both gained a "Course fee" input, prefilled the moment a delivery mode is picked (`initialDeCost`/`draftDeCost` state, a `costTouched`-style guard so a manual edit is never clobbered by re-picking delivery mode — the identical pattern `SmartBookingForm`'s `defaultLessonCost` prefill already established) and fully editable before the enrollment is created. The backend still authoritatively defaults/validates the value server-side — the frontend prefill is never trusted as the final figure, matching BTW's own "prefill only" relationship to `lessons.cost`.
- **Bug found and fixed while wiring this up: payments could not attach to a DE-only student at all.** `paymentService.createPayment` unconditionally 400'd with "Student has no active driver_training enrollment" for anyone without one — a DE-only student's new course-fee balance would have been genuinely unpayable. Widened: when no active `driver_training` enrollment exists (and no `lessonId` is given — a lesson-linked payment still requires one, since a lesson only ever belongs to a `driver_training` enrollment), `createPayment` now falls back to the student's `driver_education` enrollment, preferring one with a genuine outstanding balance over just the most recent one. A student with neither program still 400s — this widens *what* a payment can attach to, not *whether* one is required.
- **List-level `Student.paymentSummary` now combines BOTH programs' balances.** Previously computed only from the active `driver_training` enrollment (`studentService.attachProgress`) — a DE-only student always got `paymentSummary: undefined` regardless of a real DE balance, which would have made the new DE cost invisible on the Payments page and in the Add Payment modal's pre-fill (§17). Fixed via a new `combinePaymentSummaries` helper: each program's own total is computed by the identical `computePaymentSummary` the Enrollments tab already uses per-enrollment (`enrollmentService.attachProgressAndPayments`) — never a second/different balance calculation — then summed. `'unknown'`/`null` only when *neither* program has a computable total; a computable DE balance alongside an "unknown" BTW one (or vice versa) still yields a real combined total, since "not computable yet" contributes nothing to the sum rather than blocking it. The batched payments query in `attachProgress` was widened to look up amounts for both the BTW and DE enrollment ids in one query (not two), since a payment can now attach to either.
- **The BTW discount is completely unaffected.** `hasCompletedInternalDriverEducation` and `lessonService.ts`'s discount-application logic (§11) were not touched in any way (confirmed via a zero-diff check on both) — the discount still applies only to a BTW lesson's cost for a student with a completed internal DE enrollment, and never discounts the DE course fee itself.
- **Live-verified end-to-end**: a newly-created DE-only classroom student got `total_cost: 150` on their DE enrollment and `paymentSummary.outstandingBalance: 150` at the list level; the Add Payment modal for that student pre-filled $150.00; recording a $150 payment attached it to the DE enrollment (not a nonexistent BTW one) and dropped their balance to $0.00 with `paymentStatus: 'paid'`, all confirmed via the real running UI (not just the API) with the Payments page's own "Outstanding" summary card reflecting the change; a student with both a BTW and a DE balance showed both correctly summed into one `paymentSummary`.

---

## 19. Payments Page Parity (Students/Lessons UX)

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

The Payments page had none of the interaction patterns already established on Students/Lessons: no row-click, no hover-reveal actions, no sorting, and its summary cards predated DE pricing (§18) entirely. This applies those existing patterns to Payments.tsx - no new component or CSS approach was invented.

- **Row is the entry point.** The table `<tr>` now has `onClick` opening `PaymentHistoryModal` for that student - the same modal "View History" already opened, reused as-is rather than building a second detail surface. Every action button inside the row calls `e.stopPropagation()` before its own handler, matching Students.tsx/Lessons.tsx's exact convention, so clicking Add Payment or the history icon never also fires the row's own click.
- **Hover-reveal row actions, byte-for-byte the same CSS as Students.tsx/Lessons.tsx.** The row's always-visible "Add Payment | View History" text-link column is gone; two icon buttons (`Plus`, `History`) now live under the student's name inside `className="min-h-[28px] flex items-center gap-1 mt-1 opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100"` - hidden until hover/focus on devices with real hover, always visible on touch (no matching media query there), `min-h-[28px]` reserved unconditionally so a hovered row never reflows its neighbors. The card view (mobile-oriented, no hover concept) is unchanged - it already used always-visible explicit buttons, matching Students.tsx's own card view convention.
- **Sorting**: a new `SortOption = 'name' | 'balance'`, plain `useState` (not session-persisted, matching Students.tsx's own `sortBy`), rendered as the identical `ArrowUpDown` icon + native `<select>` pattern. `'balance'` sorts highest-`outstandingBalance`-first - a genuinely new "who owes the most" view this page couldn't answer before.
- **Summary cards, rebuilt on Students.tsx's stat-card tokens** (`bg-surface rounded-xl shadow-sm border border-edge p-4`, icon chip + `mt-3` value block) in place of the previous hand-rolled `rounded-lg`/`shadow` cards. Exactly the three the task named: **Total Outstanding** (sum of every student's `paymentSummary.outstandingBalance`), **Collected This Month** (not a lifetime total - filtered from a new `paymentsApi.getAll(1, 1000)` fetch by `tenantNow.monthBoundaries.start`/`status === 'confirmed'`, the identical tenant-timezone pattern `Dashboard.tsx`'s own `monthlyRevenue` card already uses), and **Students with a Balance** (count of `outstandingBalance > 0`).
- **Already DE-cost-aware with zero extra logic on this page.** `Student.paymentSummary` (read via the page's existing `getPaymentInfo` helper, untouched) already combines BTW lesson-cost balances and DE course-fee balances via `combinePaymentSummaries` (§18) - the summary cards, the status filter, and the new balance-sort all operate on that one combined field, so a DE-only student's balance correctly contributes to every total and appears/sorts/filters correctly without this page knowing or caring which program(s) it came from.
- **Status filter needed no changes.** `filterStatus` already read `payment.status` off `getPaymentInfo(student)`, which was already sourced from the combined `paymentSummary.paymentStatus` - confirmed live with a DE-only student whose combined summary says `'unpaid'` correctly appearing under that filter.
- **Live-verified end-to-end**: clicking a row (not a button) opens that student's existing `PaymentHistoryModal`; clicking an action button inside the row opens the correct modal (Add Payment vs. history) without also triggering the row click; hovering a row reveals the two icon actions in both themes; sorting by balance re-orders two real test balances ($500, $200) correctly, highest first; the three summary cards showed $700 outstanding / $100 collected / 2 students-with-balance before a $200 Venmo payment, and correctly updated to $500 outstanding / $300 collected after it; that payment's reference number ("PAYMENTS-PAGE-TEST") appeared in the Reference # column of the same `PaymentHistoryModal` opened via row-click.

---

## 20. Guardian-Staged DE Creation: Three Bugs From One Real Walkthrough

A real create-a-DE-student walkthrough (student "Sami Corona") surfaced three bugs in one session, the first two turning out to be one root cause plus its direct symptom.

- **Bug found and fixed: `initialEnrollment` was read from the wrong location on the guardian-staging create path.** `studentService.createStudentWithGuardian`'s `CreateStudentWithGuardianInput` type declared `initialEnrollment` as a **sibling** field of `student` (`{ student, guardians, initialEnrollment? }`), and the function read it via `input.initialEnrollment`. But `StudentModal.tsx`'s `submitWithStagedGuardians` builds one `CreateStudentInput` object (which already carries `initialEnrollment` as one of its own fields, matching the plain-create path's shape) and sends it whole as `student: submitData` — so `initialEnrollment` actually arrives **nested inside `student`**, never at the top level `input.initialEnrollment` was reading from. Every guardian-staged (minor) Driver Education creation silently fell through to the `driver_training` default, producing a real Behind-the-Wheel enrollment for a student who selected Driver Education. Confirmed via `git log -S`: this was never a regression from working code — the plain `createStudent`/`createStudentWithGuardian` pair were added together in one commit with genuinely different parameter shapes (`createStudent` takes `initialEnrollment` as a true separate 3rd function argument; `createStudentWithGuardian` folded it into one `input` object, but at the wrong nesting level relative to where the frontend actually puts it) — a real contract mismatch between frontend and backend, not a later break. Fixed by moving the type declaration and the read (`data.initialEnrollment`, where `data = input.student`) to match the frontend's actual shape.
- **Bug 2 confirmed as a pure downstream symptom of bug 1, not independent.** With bug 1 live, a guardian-staged DE student ends up with a `driver_training` enrollment and no `driver_education` enrollment at all. `StudentModal.tsx`'s `joinCohortAfterCreateMutation` looks up the new student's enrollments and searches for `programType === 'driver_education'` — finding none, it throws a plain `Error('driver_education enrollment not found for the newly created student')`, a non-axios error with no `.response.data.error`, so the UI's fallback text renders: "The student was created, but could not be enrolled in the cohort - assign them from the Classroom page instead." Live-reproduced twice: (1) via the real API, `classroomService.joinCohort` correctly 400s `"Only a driver_education enrollment can join a cohort"` when given Sami's actual (wrong) `driver_training` enrollment id — an existing, already-tested guard (`classroomService.test.ts`'s `'rejects joining for a driver_training enrollment'`), proven correct, not buggy; (2) after bug 1's fix, creating a fresh DE-classroom student via the exact same guardian-staging path and joining a cohort with her real `driver_education` enrollment id succeeded cleanly. No separate cohort-join fix was needed or made.
- **Bug found and fixed: the create-success block was never actually program-aware — this was a gap, not a regression.** `StudentModal.tsx`'s post-creation success block gated its one action button purely on `{onBookLesson && (...)}`, showing "Book Lesson" unconditionally regardless of which program was created. `git log -S "Go to Classroom"` (and `"Student Added!"`) across all history found zero prior commits ever adding or removing that text anywhere in the repo — the success block dates back to a pre-DE-program commit and was never revisited when the DE creation toggle was added later, so this was a pre-existing gap the task's plan had specified but that had never actually landed in this code path, not a working feature that broke. Fixed by branching on `initialProgramType`/`initialCohortId` (the same state the creation-time program toggle already tracks): `driver_training` → "Book Lesson" (unchanged); `driver_education` with no cohort picked at creation → "Go to Classroom" (a new `useNavigate()` call to `/classroom`, added to `StudentModal.tsx` — the file gained its first Router dependency here, so both its own test file and `CohortRoster.test.tsx` (which also renders `StudentModal`) needed a `MemoryRouter` wrapper added to keep rendering); `driver_education` **with** a cohort already picked → no lesson/classroom button at all, just "Close" — creation + enrollment + cohort join already fully completed in one step. The confirmation message text was also generic-but-BTW-flavored ("is ready for their first lesson" regardless of program) and is now branched the same way.
- **Cleanup**: the real "Sami Corona" record created during the walkthrough was corrected through the app's own real machinery, not a raw DB edit — her incorrect `driver_training` enrollment was withdrawn via the existing guarded withdraw endpoint with an explicit, honest reason explaining the bug and the correction (preserving an audit trail rather than silently erasing the mistake), and a correct `driver_education`/classroom enrollment was created via the existing "add enrollment" endpoint (the same one `EnrollmentSubPanel.tsx`'s "add another enrollment" flow uses), correctly defaulting to the tenant's $150 classroom course fee. Confirmed zero lessons/payments referenced the wrong enrollment before touching it, so nothing else needed reconciling.
- **Live-verified end-to-end**: a guardian-staged minor with `initialEnrollment: driver_education` now produces a real `driver_education` enrollment (confirmed via the real API, both the enrollment record and its `totalCost` auto-default); joining a cohort with that real DE enrollment succeeds; the create-success block shows "Book Lesson" for a BTW creation, "Go to Classroom" (navigating correctly) for a DE creation with no cohort picked, and a clean "Close"-only state for a DE creation with a cohort already picked — all three confirmed in both themes via the real running app, not just the test suite.

---

## 21. Payments Sort-by-Date + Month-over-Month Trend (and a Tenant-Time Bug Fix on Students.tsx)

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

Two additions to the Payments page, plus a pre-existing tenant-timezone bug found and fixed on Students.tsx along the way.

- **New `getMonthBoundaries(dateStr, monthOffset)` helper** (`frontend/src/utils/timeFormat.ts`), alongside `addCalendarDays`. Pure calendar-month arithmetic on an already-resolved date string - given `dateStr` and an offset in months (0 = the month `dateStr` falls in, -1 = previous month, -12 = same month a year earlier), returns `{ start, end }` as `YYYY-MM-DD`. Same "safe client-side because the input is already tenant-resolved" reasoning as `addCalendarDays` - always call it with `tenantNow.today`, never a browser-derived date.
- **Sort by payment date** (Payments.tsx): `SortOption` gained `'date_newest'`/`'date_oldest'`, added to the existing sort `<select>` alongside name/balance. The table renders one row per **student**, not per payment, so "sort by payment date" is defined as: sort students by their most recent payment's `createdAt` (via a new `getLastPaymentCreatedAt` helper) - the same "derive one comparable date per student from a related records array, unmatched students go to the end" shape as this file's own pre-existing `'last_lesson'` sort on Students.tsx.
- **Month-over-month trend on "Collected This Month"**: the card now shows a small comparison line below the main figure - `TrendingUp` icon (rotated 180° when the diff is negative) plus `±$diff vs last month ($lastMonthTotal)`, in success/danger token colors depending on sign. This is the exact visual pattern Students.tsx's "New This Month" card already used (see below) - reused as-is, not reinvented. Last month's collected total is computed via `getMonthBoundaries(tenantNow.today, -1)`, filtered the same way the existing this-month figure already was (`status === 'confirmed'`, date string in range).
- **Pre-existing bug found and fixed: Students.tsx's own "New This Month" trend computed its month boundaries via browser-local `new Date()`.** The `stats` `useMemo` built `monthStart`/`lastMonthStart`/`lastMonthEnd`/`lastYearSameMonthStart`/`lastYearSameMonthEnd` via `new Date(now.getFullYear(), now.getMonth(), ...)` - the same browser-vs-tenant-timezone bug class this app has fixed multiple times elsewhere (§7). A browser sitting in a timezone far ahead of the tenant's, near a month boundary, could count or exclude a student on the wrong side of "this month" relative to the tenant's own clock. Fixed in the same pass as the Payments additions (not shipped separately) by resolving all three boundaries from `tenantNow.today` via `getMonthBoundaries`, and comparing against `student.createdAt`/`updatedAt` as date-prefix strings (`String(x).split('T')[0]`) rather than live `Date` objects - matching the string-comparison convention `tenantNow.monthBoundaries` usage already follows elsewhere in this file. `stats` returns all-zero when `tenantNow` is not yet hydrated, rather than falling back to a browser-derived guess.
- **Live-verified against the real dev database** (tenant `America/Los_Angeles`, `tenantNow.today` = 2026-09-09 at verification time): Payments' Collected This Month showed $250.00 with a correctly-computed `-$1365.00 vs last month ($1615.00)` (September's $250 vs August's real $1615 in confirmed payments), down-arrow rendering in both themes; sort-by-date-newest/oldest both correctly reordered the table by most-recent-payment. Students' own trend card, after the fix, showed `6 / vs last month (10) / -4`, cross-checked directly against `GET /students` (6 real students created in September 2026, 10 in August 2026) - confirming no regression, just now tenant-time-correct.
- **Hostile-clock regression coverage**: `Payments.test.tsx` and a new `Students.hostileClock.test.tsx` both set `process.env.TZ = 'Pacific/Kiritimati'` (UTC+14, far ahead of the mocked tenant's `America/Los_Angeles`) near a real month boundary and assert the rendered trend numbers match the tenant-resolved boundary, not what a browser in that hostile zone would compute.

---

## 22. Health-Audit Fix-Up, Pass 1: Three Live Bugs

Three independently-confirmed, live bugs from a full codebase health audit, fixed in this pass. Unrelated to each other - shipped as three separate commits.

### `notification_queue` had no migration anywhere in the repo

`lessonService.ts` INSERTs into `notification_queue` on every lesson booking (confirmation + 24h/1h reminders, student and instructor) and on cancellation (2 more inserts plus an UPDATE) - wrapped in try/catch, logged as a non-blocking warn, so booking itself never failed, but **every** booking confirmation/reminder had silently never been queued in this app's entire history. Separately, `GET /notifications/history` and `GET /notifications/queue` (backing the live, nav-reachable `/notification-history` page for owner/admin/staff) hard-500'd on every call.

- **`033_add_notification_queue.sql`**: column set derived from reading every actual INSERT/SELECT/UPDATE across `lessonService.ts`, the old `routes/notifications.ts`, and `notificationProcessor.ts` - not a guessed minimal schema. `id`, `tenant_id`, `lesson_id`, `notification_type` (CHECK: `booking_confirmation`/`reminder_24h`/`reminder_1h`/`cancellation`), `recipient_email`, `recipient_type` (CHECK: `student`/`instructor`), `scheduled_send_time`, `status` (CHECK: `pending`/`sent`/`failed`/`cancelled`, default `pending`), `sent_at`, `attempt_count` (default 0), `last_attempt_at`, `error_message`, `created_at`/`updated_at`. FKs to `tenants`/`lessons` (`ON DELETE CASCADE`), modeled on `fee_flags`' shape.
- **A second, previously-hidden bug surfaced once the table existed**: the history/queue SQL referenced `lessons.lesson_date`, a column that has never existed (the real column is `lessons.date`) - this went uncaught for as long as `notification_queue` itself didn't exist, since the query never got far enough to hit it. Fixed inline (`l.date AS lesson_date`) as part of restoring the same query, not a separate bug.
- **Moved the raw SQL out of `routes/notifications.ts`** into a new `notificationQueueService.ts` (service-layer DB access, matching every other domain) plus a new `notificationQueueController.ts` (routes → controller → service, matching `dashboardController.ts`'s shape) - the route file is now pure routing. Replaced `console.error`/`console.log` with `createLogger('NotificationQueueController')`. Kept as a **separate** service from the existing `notificationService.ts`, which already correctly documents itself as being about the `notifications` table (in-app alert dismissal), not `notification_queue` (the outbound email pipeline) - conflating the two would have blurred a distinction the codebase already draws carefully.
- **A necessary companion fix to actually complete this bug's own live-verification**: `frontend/src/api/notifications.ts` used its own bare `axios.create()` instance with a hardcoded fallback tenant ID (`'test-tenant-123'`) and **no auth-token interceptor at all** - every request from `/notification-history` went out with no `Authorization` header, so the page 401'd for any real logged-in user regardless of the table existing. Switched to the shared `apiClient` (matching every other `frontend/src/api/*` module), which is what CLAUDE.md's "frontend data fetching goes through `frontend/src/api/*` modules" convention already specifies. This wasn't one of the three originally-scoped bugs, but without it the task's own required live-reproduction step (visit `/notification-history`, confirm it loads with real data) could not be completed.
- **Does NOT restore automatic sending** - `notificationCron.ts`'s `startNotificationCron` remains confirmed dead (never called from `index.ts`), and `notificationProcessor.ts`'s own `getPendingNotifications` query filters on `scheduled_for`/`retry_count`, column names that don't match what's actually written (`scheduled_send_time`/`attempt_count`) - a second, independent mismatch inside the automatic-sending path specifically. Both are left alone: restoring automatic sending was explicitly out of scope for this pass. The manual `POST /notifications/process` trigger works end-to-end (confirmed live) but currently processes zero rows because of this second mismatch - flagged, not fixed, pending a decision on whether to invest in wiring the cron up for real.
- **Live-verified**: booked a real lesson via the API against a real future Wednesday slot - confirmed exactly 5 `notification_queue` rows written (booking confirmation + 24h reminder for both student and instructor, plus a student-only 1h reminder; `lessonService.ts` has no instructor 1h-reminder branch at all, a pre-existing asymmetry, not part of this bug). `/notification-history` loaded with a 200 and the real pending rows, in both the raw API response and the actual rendered page (Playwright), before returning a 401 with the old API client and a 500 with the old missing table.

### Two silent field drops in update paths

- **`studentService.updateStudent`** never included `date_of_birth` in its dynamic UPDATE column list - 30 other `Student` fields were enumerated, this one wasn't, despite being read (via `data.dateOfBirth`) for the adult-email-required pre-check a few lines below in the same function, and rendered as a plain, non-disabled input in `StudentModal.tsx`'s edit mode. Editing a student's date of birth silently no-op'd - saved with no error, column never changed. Fixed by adding the missing `fields.push('date_of_birth = $...')` branch (wrapped in the same `emptyToNull` helper the other nullable date fields already use), placed alongside the other identity fields.
- **`lessonService.updateLesson`** never included `pickup_address` in its dynamic UPDATE column list, despite being written at create time and rendered/submitted as an editable field in `LessonModal.tsx`'s edit flow. Editing an existing lesson's pickup address silently no-op'd. Fixed by adding the missing branch immediately before the existing `notes` branch.
- **Live-verified**: `PUT`ed a real student's `dateOfBirth` via the API, confirmed the new value persisted on re-fetch, then reverted it; `PUT`ed a real lesson's `pickupAddress`, confirmed persistence, then reverted to `null`.

### `tenantService.ts`'s camelCase gap (recurrence of a bug already fixed once in `paymentService.ts`)

`getTenantById`, `getTenantBySlug`, and `getAllTenants` all returned the raw snake_case DB row cast directly (`as TenantFullInfo`/`as Tenant[]`), while the same file's `getTenantSettings` correctly wraps its result in `keysToCamel` a few lines away. Fixed by wrapping all three in `keysToCamel`, matching `getTenantSettings`'s existing pattern.

- **Live and more consequential than it first looked**: `getTenantById` also backs `GET /tenant/current` (`tenantController.getCurrentTenant`), which is what `frontend/src/contexts/TenantContext.tsx` actually calls on every app load. `TenantContext.tsx` reads `tenant?.businessName` and `tenant?.tenantType` **directly off the raw response** with no snake_case fallback - meaning `businessName` (and every other camelCase field on this path) was silently `undefined` on every load, invisibly papered over by `TenantContext.tsx`'s own `?? 'Driving School'`/`localStorage.getItem('tenant_name')` fallback chains. Confirmed fixed live: `GET /tenant/current` now returns `businessName`, `planTier`, `trialEndsAt`, etc. all correctly camelCase.
- **`tenantType` specifically is still `undefined` after this fix - a separate, distinct, out-of-scope gap.** `tenant_full_info` (the view all three functions read from) has **no `tenant_type` column at all** - confirmed via the view's `CREATE VIEW` definition in `001_baseline.sql` and via grepping every migration for `tenant_type`, finding zero hits anywhere in the schema. `Tenant.tenantType` (the TypeScript field) has never had a backing column; this is not a case-conversion bug and this pass does not touch it. Reported here rather than silently patched, since adding the column is a schema decision outside this task's three named bugs.
- **`getTenantBySlug` has the identical bug but zero remaining callers** (its former public route was deliberately removed, per this file's own comment) - fixed anyway for consistency, not because it's reachable.
- **No frontend workaround existed for this bug** - `tenantsApi` has no `getById`/`getAll` wrapper at all (only `getCurrentTenant`/`getSettings`/`updateSettings`), and `TenantContext.tsx` never fell back to a snake_case field name; it simply silently accepted `undefined` and used its own unrelated fallback chain. So this fix is purely corrective - nothing on the frontend needed updating as a result.
- **Regression tests assert on actual response shape**, not just success - both the service functions directly and real HTTP calls to `GET /tenants/:id`/`GET /tenants` (`tenantSettingsCasing.test.ts`), per the standing note that this bug class recurred once already specifically because no prior test checked shape rather than status code.

---

## 23. Health-Audit Fix-Up, Pass 2: Dormant BSV Scaffolding Safety

Two structural/safety fixes to the dormant BSV scaffolding. `BSV_ENABLED` stays `false` throughout this pass - nothing here enables or wires up real BSV behavior, it corrects how the existing inert scaffolding is structured and fails.

### `lessonService.ts` now routes its treasury split through the ledger seam

`lessonService.ts` directly imported and called `treasuryService.createTransaction(...)`, bypassing the ledger seam entirely - sitting right next to a correct `ledger.anchorAction(...)` call two lines later. `LedgerService.ts`'s own header states "Never import walletService or treasuryService directly outside this folder"; `paymentService.ts` was checked and correctly never touches `treasuryService` at all (it only calls `ledger.recordPayment`), confirming this was a one-file outlier.

- **`createTransaction` is not the same operation as `anchorAction`, and this shaped the fix.** `treasuryService.createTransaction` unconditionally writes a `treasury_transactions` PostgreSQL row (Phase 1 revenue-split bookkeeping - `gross_amount`/`treasury_split`/`provider_amount`), then *additionally* attempts a real BSV broadcast only when `BSV_ENABLED && BSV_PROTOCOL_WALLET_WIF`. `anchorAction`, by contrast, does nothing at all in Postgres when BSV is disabled (`NoopLedgerService.anchorAction` only logs). Routing `lessonService.ts`'s call through `anchorAction` instead of a dedicated method would have been a real functional regression (silently dropping the Postgres write), not a structural no-op fix.
- **New `LedgerService.recordTreasurySplit(params)` method**, implemented identically by both `NoopLedgerService` and `BsvLedgerService`: both delegate straight to `treasuryService.createTransaction`, since that function already contains its own `BSV_ENABLED` branch internally - neither ledger implementation re-derives that logic. `treasuryService.createTransaction` remains the one call site exempted to import `walletService` directly (per CLAUDE.md/this file's header rule); `NoopLedgerService.ts` and `BsvLedgerService.ts` are the only two files outside `treasuryService.ts` itself now allowed to import it, and both are inside the `Ledger/` folder.
- **A genuinely dormant table, confirmed while designing the fix**: `treasury_transactions` has no migration anywhere in this repo and does not exist in the dev database (confirmed via `to_regclass`) - `createTransaction`'s `INSERT` has always silently failed (caught by `lessonService.ts`'s own non-blocking try/catch) on every lesson booking with `cost > 0`, in this app's entire history. This is a separate, pre-existing gap from the same "referenced but never migrated" bug class as Pass 1's `notification_queue` finding - reported here for visibility, but fixing it was outside this pass's stated scope (a structural seam fix, not a data-completeness fix), and the fix's "byte-for-byte unchanged behavior" requirement is satisfied by preserving this exact same silent-failure outcome, not by accidentally making the write start working.
- **Structural regression test** (`lessonServiceLedgerSeam.test.ts`), same static-source-scan technique as `enrollmentBsvForwardCompat.test.ts`: asserts `lessonService.ts`'s source never matches an import of `treasuryService`/`walletService`, and does match an import of the Ledger seam plus a call to `recordTreasurySplit`. Behavioral tests confirm a real (mocked) booking calls `ledger.recordTreasurySplit` with exactly the same argument shape `treasuryService.createTransaction` previously received directly, and that a failure there still doesn't block lesson creation (unchanged non-blocking behavior). `ledger.test.ts` gained direct unit coverage proving both `NoopLedgerService.recordTreasurySplit` and `BsvLedgerService.recordTreasurySplit` delegate to the identical `treasuryService.createTransaction` call with the identical mapped arguments - the `true` and `false` paths produce the same downstream call, differing only in whether `createTransaction`'s own internal BSV branch actually fires.
- **Live-verified with `BSV_ENABLED=false` (the current/default state)**: booked a real lesson with `cost > 0` before and after the fix - both produced an identical successful booking response, `treasury_transactions` remained absent (the pre-existing silent-failure state, unchanged), and `notification_queue` (Pass 1's fix) continued populating normally, confirming no cross-fix interference.

### While BSV is off, no screen, email or file says it is on (fix/only-what-is-true)

Emails to families said they were "sent using the BSV blockchain micropayment system" and that a booking "generated a 5 satoshi fee". Settings said transactions are "always recorded on-chain", Treasury said "LIVE". None of it was true.

- **What decides:** `BSV_ENABLED` on the server, nothing else. `GET /tenant/settings` answers `bsvEnabled: ledger.enabled` (the ledger that really runs, chosen at startup), written over whatever is stored. `PUT /tenant/settings` doesn't take it.
- **On the screen:** `utils/bsv.ts` `isBsvOn(settings)`. Not loaded, or an older server that doesn't send it, is off. The school's own `enable_blockchain_payments` can hide more once BSV is on; alone it shows nothing.
- **Off means gone, no "coming soon":** the BSV part of Settings and its switch, the Treasury link and page (`BsvRoute` sends its address to Home), the BSV and MNEE chips of Record Payment, the fee tile of Notification History and of Revenue from lessons, "Anchored on-chain" in the Archive. The code stays.
- **Removed for good,** because they weren't true with BSV on either: the notices in the emails, the box under Payments, the fee explanation under Revenue from lessons, and the box under Notification History (it also said emails go out every 5 minutes; they go out with "Process Queue").
- **Unchanged:** every amount, and the label of an old payment saved as BSV or MNEE (list, history, receipt, summary by method, and the refund choice of that payment).

`onlyWhatIsTrue.test.ts` renders every email and the calendar file, `onlyWhatIsTrue.test.tsx` every page for each role with the school's old switches on, and looks for the words. A new page that is about BSV goes behind `isBsvOn` and into the test's list of allowed files.

### Wallet key: never logged, and a loud startup failure instead of silent generation

`walletService.ts`'s `WalletService` constructor used to fall back to `PrivateKey.fromRandom()` and `console.log` the resulting WIF ("⚠️ SAVE THIS PRIVATE KEY") whenever no key was configured. Most hosting platforms - including Railway, this app's deployment target - capture and retain stdout indefinitely, so a real private key logged this way could persist in log history forever, and a never-shown auto-generated key is its own risk (funds sent to it are unrecoverable the moment the process restarts and generates a different one).

- **Two defensive boundaries, not one.** `backend/src/config/env.ts` now throws at module-evaluation time (the same fail-fast pattern already used for missing `DB_PASSWORD`/`JWT_SECRET`) when `BSV_ENABLED=true` and `BSV_PROTOCOL_WALLET_WIF` is unset - `"BSV_ENABLED is true but BSV_PROTOCOL_WALLET_WIF is not configured. Set this environment variable before enabling BSV."` This is the earliest point in the app's startup where the check is possible, before any route binds. `WalletService`'s own constructor now also throws (`"WalletService requires a private key (WIF)..."`) when constructed without one, as a second, defensive boundary directly on the class - in the ordinary case `config/env.ts`'s check means this branch is unreachable in practice, but it means the class itself is safe even if something ever constructs a `WalletService` outside that startup check.
- **No silent generation anywhere.** The `PrivateKey.fromRandom()` fallback is removed entirely, not just its logging - a private key is now always required, never invented.
- **`createWallet()` (already dead code, zero callers per the Pass-0 audit) now always throws**, since it never supplies a private key. Documented in place as a reminder that a real future implementation of "generate a new wallet" would need to hand the key back through a genuine secret-management path (returned to an admin once, over TLS, never logged) - not resurrect the auto-generate-and-log pattern this fix removed.
- **`BSV_ENABLED=false` (the current/default state) is completely unaffected** - `config/env.ts`'s new branch is skipped entirely when the flag is off, and nothing calls `getProtocolWallet()`/constructs a `WalletService` in that state at all.
- **Live-verified**: constructing `config/env.ts` with `BSV_ENABLED=true` and no wallet key throws the exact instructive message above, with zero console output; the real dev environment (`BSV_ENABLED=false`) still loads successfully, unchanged. Tests (`walletKeyStartupSafety.test.ts`) cover both the `config/env.ts` startup check and the `WalletService` constructor's own boundary, plus asserting no console output ever contains "PRIVATE KEY" or "wallet generated" text across the throwing and non-throwing paths.

---

## 24. Health-Audit Fix-Up, Pass 3: Dead Code, Dependencies, a Tautological Test, and Stale Docs

Cleanup pass following Passes 1-2's live-bug and BSV-safety fixes. Every item below was re-verified fresh on current main (not trusted from the prior audit's snapshot) immediately before acting on it, since Passes 1-2 had already touched several of the same files.

- **Dead code removed** (backend): `config/constants.ts` (entire file, zero importers), `notificationService.getActiveNoShowNotification`, `certificateService.getCertificateForEnrollment` (singular - the batched `getCertificatesForEnrollments` was always the live one), `logger.logQuery`/`logServiceOperation`, `auth.optionalAuth`, `tenantContext.validateTenantOwnership`, `loggingMiddleware.notFoundLoggingMiddleware`, and `jobs/notificationCron.ts` (entire file - `startNotificationCron`/`stopNotificationCron` were its only content, both dead, never called from `index.ts`). Confirmed this doesn't touch `notification_queue` itself or `notificationProcessor.processQueue()`'s live manual-trigger path (`POST /notifications/process`, fixed in Pass 1) - the cron only ever called that function on a timer that was never wired up in the first place. Also removed `treasuryService.ts`'s commented-out `usdToSatoshis` (4-line block).
- **Dead code removed** (frontend): `hooks/useApiError.ts` (entire file, all 4 exports, zero importers), `utils/timeFormat.ts`'s `formatDateTime`, `hooks/useDebounce.ts`'s `useDebouncedValue`.
- **One item skipped**: `walletService.createWallet` was on the original removal list, but re-verification found it's no longer zero-reference - Pass 2 added `walletKeyStartupSafety.test.ts`, which deliberately calls `createWallet()` to prove it now throws (a real, intentional test of dead-but-safe behavior, not a stray reference). Left in place, per the standing instruction that anything with a new reference gets reported and skipped, not removed.
- **Lower-confidence items, decided, not removed**: `backend/src/types/index.ts`'s 29 unused interfaces and `types/treasury.ts`'s `TreasurySpending` remain unremoved (type-only scaffolding for unbuilt features - zero runtime cost, left for a future, deliberate decision on whether those features are ever built). `frontend/src/utils/zipCode.ts`'s `getEffectiveZipCode`/`sortByProximity` were investigated further than the prior audit went: they're the assembly layer over `calculateProximityScore`/`getZipRegion`/`CA_ZIP_REGIONS`, an entire client-side proximity-scoring subsystem that turns out to be **not wired into any production code path at all** - the one place it's referenced outside its own test file is a comment in `SmartBookingForm/index.tsx` explicitly noting that the real ranking is computed server-side. Decided to leave all of it in place rather than remove just the two named functions: partially deleting a coherent (if currently unwired) utility module would leave it in a worse, half-dead state than either keeping it whole or removing the whole subsystem - and removing the whole subsystem wasn't what was asked. Flagged here for a future, explicit decision on the module as a whole.
- **Unused dependencies removed**: backend - `bsv` (the plain package; `@bsv/sdk`, the one actually used, is kept), `uuid`, `winston`, `axios`, `body-parser`, `express-validator` (plus the now-orphaned `@types/body-parser`/`@types/uuid` dev dependencies). Frontend - `recharts`. `npm install` run for both packages in the same commit to update lockfiles; 83 and 35 packages respectively came out of the dependency trees.
- **Tautological test fixed**: `dashboardLicenseAlerts.test.ts`'s "approaching (warning) expiry" test asserted `severity` against a condition computed from the same test's own output (`daysUntilExpiry <= 30 ? 'danger' : 'warning'`) rather than a concrete expected value - and its hardcoded absolute expiration date had, by the time this pass ran, quietly gone 252 days stale (the scenario the test claimed to cover, "60 days ahead," no longer existed - `daysUntilExpiry` was actually deeply negative). Fixed using the same relative-date pattern (`tenantToday`/`addTenantDays`) every sibling test in the file already uses, plus concrete literals (`daysUntilExpiry: 60`, `severity: 'warning'`) - can't silently rot the same way again, and now genuinely exercises the 30-day danger/warning boundary rather than just checking internal consistency.
- **Stale docs corrected**: §1-4 above were rewritten to stop describing MongoDB/`@bsv/overlay-express`/Topic Managers/Lookup Services as current architecture - neither MongoDB nor `@bsv/overlay-express` exists anywhere in this codebase (confirmed via `package.json` and a full-repo grep) - and now clearly frame that content as future, optional work (BSV Overlay Services, Project Babbage's reference architecture for a separate indexing service, not a replacement for this app's actual database), stating plainly that **PostgreSQL is the only datastore this app uses today**. `CHANGELOG.md`'s `[Added - Instructor Service Areas]` entry was corrected from describing the old filter-with-fallback design (superseded before it shipped) to describing the current rank-only/never-exclude design, re-confirmed live in `schedulingService.ts` (`outsideServiceArea` is purely a sort key at the comparator, never a filter). `frontend/e2e-screenshots/playwright.config.ts`'s header comment, which claimed the directory was "scoped strictly to the booking-workflow screenshots," was updated to describe what it actually is now - 28+ ad-hoc verification specs accumulated over this app's development, not a general E2E suite. `frontend/src/pages/NotificationSettings.tsx`'s comment implying a real `settingsApi.updateNotifications` integration (which was never built - `settingsApi` doesn't exist anywhere in this codebase) was replaced with an explicit `STUB:` notice - the page only writes to `localStorage` today; wiring up real persistence is separate, future work, not attempted in this pass.

---

## 25. Second Migration Squash (2026-09-10): 001-033 Collapsed to a Single Baseline

Per `docs/safe-updates-and-deployment.md`'s one-time squash allowance (no real production data existed yet), migrations `001_baseline.sql` through `033_add_notification_queue.sql` were collapsed into a single new `001_baseline.sql`. This is the second such squash in this project's history (the first, 2026-07-27, is what produced the `001_baseline.sql` this pass then squashed further).

- **Method**: fresh database + old 33-file chain → `pg_dump --schema-only` (ground truth); fresh database + new single file → `pg_dump --schema-only`; diffed. Repeated across several independent fresh-database pairs, most recently immediately before this commit. Final result: byte-identical (matching MD5 across full schema dumps) - same tables, columns, types, defaults, constraints (including every widened CHECK, e.g. `payment_method`, `enrollments.status`), foreign keys/`ON DELETE` behavior, and all 134 indexes including the 9 partial (`WHERE`-scoped) ones.
- **One deliberate deviation from a literal `pg_dump` copy**: `certificates_status_check` is written as `CHECK (status IN ('issued', 'void'))` rather than the `((ARRAY[...])::text[])` form `pg_dump` itself emits for that constraint. Postgres does not stably re-canonicalize that specific cast pattern (an `IN (...)`-authored CHECK on a `character varying` column) when it's fed back in as fresh SQL - confirmed empirically across every CHECK constraint in the schema (58 checked, exactly 1 unstable, this one). Re-running the literal `pg_dump` text as a migration would have silently drifted that one constraint's stored form on every fresh database, despite enforcing an identical rule either way.
- **Pre-squash drift found and resolved before proceeding**: the real dev database (`driving_school`) still had 5 columns on `students` (`track_override`, `completed`, `completed_at`, `completed_by`, `completion_reason`) that migration `019_drop_student_program_columns.sql` had already dropped in the clean chain - a partial application of `019` at some point in this database's history, not a new decision. Confirmed zero data loss (0/16 students used any of the 5), dropped them directly to bring dev in line with the clean chain, then re-verified. A full, unscoped schema-diff sweep (dev DB live schema vs. fresh ground truth, not limited to those 5 columns) turned up nothing else - this was an isolated incident, not a recurring pattern.
- **Runner atomicity, for the record**: `run-all-migrations.js` runs each file's full contents as one `client.query()` call. Empirically confirmed `node-pg`'s simple query protocol treats a multi-statement string as one implicit transaction (all-or-nothing) - a normal automated run of `019`'s 15 `DROP COLUMN` statements could not have produced the partial 10/5 split found above; the exact historical mechanism (most likely a manual `psql -f` run at some point, whose default per-statement autocommit differs from this) is not fully reconstructed and, given this was a one-off, not worth further archaeology. Going forward this is moot for a different reason: the new single-file baseline means the entire schema is now one `client.query()` call, so a partial application of it is structurally impossible through the normal runner from this point on. Future migrations remain append-only (see CLAUDE.md) and each is still its own atomic file under the same runner behavior.

---

## 26. Migration Tracking Added (2026-09-12) - Following a Real Production Gap

`run-all-migrations.js` had no record of which migrations had already run against a given database - every invocation re-read every migration file and re-attempted its full SQL, relying entirely on Postgres rejecting a duplicate `CREATE TABLE`/`CREATE FUNCTION` (`42P07`/`42710`) to recognize "already applied." Migration `002_nullable_invite_user_fields.sql` (an `ALTER COLUMN ... DROP NOT NULL`, which raises neither of those codes) sat unapplied against production for a while as a result: the runner's output looked identical - "ran everything, one file had a harmless warning" - whether 002 had actually applied or not, so there was no honest signal that it hadn't.

- **Fix**: a `schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMP)` table, created idempotently (`CREATE TABLE IF NOT EXISTS`) at the start of every run, outside and before the migration-file loop - it is runner infrastructure, never itself a tracked migration (that would be circular). Each migration file is checked against this table before being attempted at all; a match means it's skipped entirely, not re-run "harmlessly." A successful run records the filename immediately after. The final report states counts and names explicitly - "N newly applied, M already up to date" - rather than the old ambiguous "all processed."
- **Backfill for existing databases** (this project's real dev database, and production, both had 001 and/or 002 applied with no tracking table): when `schema_migrations` is found empty on a run, the runner checks two explicit, hardcoded, one-time structural markers - `to_regclass('public.users')` existing (nothing but 001 creates that table) for `001_baseline.sql`, and `information_schema.columns` reporting `users.full_name` as nullable (001 creates it `NOT NULL`; 002 is the only migration that ever drops that constraint) for `002_nullable_invite_user_fields.sql`. Either marker being true backfills that filename into `schema_migrations` before the normal apply-or-skip pass runs, so a database that's already caught up is never re-attempted and a database that's only partly caught up (production's actual state - 001 applied, 002 not) gets exactly 002 applied fresh, with zero duplicate-object warnings.
- **This marker list is deliberately closed and will never grow.** It only ever needs to cover migrations that could predate `schema_migrations` existing at all - today, that's 001 and 002, the only two ever shipped. Every migration from 003 onward is tracked from the moment it first runs (the table exists by then), so no future migration ever needs a bootstrap marker like this - the ongoing mechanism is just "check the table," full stop.
- **Verified live** across three scenarios, each against a fresh throwaway database: (1) two consecutive runs on an empty database - first applies and records both migrations, second reports both as already-applied and touches nothing; (2) a database with `001` applied via raw `psql -f` (bypassing the runner entirely, so no tracking row exists) and `002` deliberately not applied, mirroring production's exact real state - the runner correctly backfilled `001` via its structural marker and applied `002` fresh, with the resulting schema confirmed byte-identical (`pg_dump --schema-only`, zero diff) to a database migrated from scratch; (3) a third run against that same now-backfilled database confirmed fully stable (0 newly applied, 2 already up to date). The real dev database (`driving_school`) was also brought current through this same path and now carries its own `schema_migrations` record of both migrations.
- **No change to append-only migrations or their file format.** This is purely runner behavior - migration files are still plain numbered `.sql` files, still never edited after merging, still each one atomic (see §25's runner-atomicity note, unchanged). `schema_migrations` records which files ran; it has no bearing on what they contain or how they're authored.

---

## 27. Team Management "More Actions" Menu

`TeamSettings.tsx`'s per-row "More actions" button was previously a dead stub (no `onClick`, no menu) alongside a separate standalone Reset Password icon button. Both are now one menu (`MoreActionsMenu`, modeled on `StatusMenu.tsx`'s open/close/outside-click mechanics - there is still no shared dropdown primitive in this codebase), containing Reset Password (moved here as-is, standalone button removed), Change Role, Remove From Team, and Resend Invite. Each item's visibility is computed per-row from the same `canResetPasswords`-style check already used elsewhere (`currentUser?.role === 'owner' || currentUser?.role === 'admin'`), plus per-item state rules: Resend Invite only for `membershipStatus === 'invited'`; Change Role and Remove never for the caller's own row or a row with `role === 'owner'`.

**Change role — the policy decision.** `userService.updateUserMembership` already drew this line correctly before this task and is unchanged: an admin CAN change another admin's role (promote/demote freely between `staff` and `admin`), because the boundary that matters is the **owner** role, not an admin-vs-admin hierarchy - mirrors the existing "admin cannot create an owner" rule. Assigning OR revoking the `owner` role always requires the caller to already be an owner (`(updates.role === 'owner' || currentRole === 'owner') && callerRole !== 'owner'` → 403), and a user can never change their own role through this endpoint (including an owner - there is no path for an owner to change their own role at all, self or otherwise). Demoting the last active owner is blocked regardless of caller role (`countActiveOwners` check). See `userServiceOwnerRules.test.ts`.

**Remove from team — the policy decision.** Removal is *more* consequential than a role change (it revokes all access outright, a role change only adjusts privilege), so `removeUserFromTenant` was tightened to never carry a weaker guard than role-change already has: removing **any** owner - not just the last one - now requires the caller to also be an owner (previously an admin could remove a non-last owner outright, which was backwards relative to the role-change rule). The last remaining active owner can never be removed by anyone, including another owner. Removal deletes only the `user_tenant_memberships` row for that `(user_id, tenant_id)` pair - the `users` row is never touched, since the same user may hold memberships in other tenants and the row should persist regardless for audit purposes. Self-removal is blocked at the controller layer (`removeTeamMember`, before the service call). See `userServiceOwnerRules.test.ts`'s owner-removal tests.

**A real pre-existing bug found via live reproduction, not covered by the mocked test suite**: `countActiveOwners`'s query compares `user_id != COALESCE($2, '<uuid literal>')`. Every test for this function mocks `query()` directly, so none of them ever sent this SQL to a real Postgres - live-reproducing the last-owner path (superseding an owner via another owner, or attempting a last-owner removal) against the dev database threw `operator does not exist: uuid <> text` on every call, 500ing instead of enforcing the guard. Root cause: `pg` sends string parameters untyped, and Postgres infers `$2`'s type from the surrounding expression - here, `COALESCE($2, '00000000-...')` infers `text` from the untyped string literal, not `uuid` from the column it's compared against. Fixed with explicit casts: `COALESCE($2::uuid, '00000000-...'::uuid)`. Verified directly against Postgres via the raw `pg` client (reproduced the failure without the cast, confirmed success with it) before and after the fix, in addition to re-running the full mocked suite (which the bug was invisible to and remained green throughout - a reminder that a fully-mocked-DB test suite cannot catch real SQL type errors; this class of bug needs at least one live call against a real database to surface).

**Access revocation timing.** A removed (or role-changed) user loses access on their **very next request that hits a `requireRole`-gated route** - `requireRole.ts` queries `user_tenant_memberships` fresh from the database on every single request, never from the JWT. All of this menu's mutating routes (`PATCH /users/:id`, `DELETE /users/:id`, `POST /users/:id/reset-password`, `POST /users/:id/resend-invite`) are `requireRole('owner','admin')`-gated, so those are revoked immediately. `GET /users` and `GET /users/:id` (the team-list reads) are now also `requireRole('owner','admin','staff')`-gated (§28) - previously they had no role gate at all, so any authenticated tenant member (instructor included) could read the team roster.

**Resend invite - fixes the re-invite 500.** `inviteUserToTenant`'s INSERT into `user_tenant_memberships` was unconditional and violated the `user_tenant_memberships_user_id_tenant_id_key` UNIQUE `(user_id, tenant_id)` constraint whenever the target email already had any membership row (active or invited) for that tenant. It now checks for an existing membership first: none → INSERT as before; `status = 'invited'` → UPDATE the existing row in place (new token, new expiry, no duplicate row); any other status (active/suspended/declined) → a clean 409 rather than a 500. A dedicated `resendInvite` service function (`POST /users/:id/resend-invite`, same `requireRole('owner','admin')` gating as every other mutating route here) does the same UPDATE-in-place for the menu's explicit "Resend invite" action, and refuses with a 400 for an already-active user (nothing to resend) - matched by the menu never even showing the option for a non-`invited` row. See `userResendInvite.test.ts`.

---

## 28. Dedicated Instructor-Role Experience and the Access-Control Audit Behind It

Previously an `instructor`-role user logged into the exact same owner/admin `Dashboard` and full sidebar nav as everyone else, with only a few pieces conditionally hidden via `isInstructor` checks in `Dashboard.tsx` - full access to Payments, Certificates, Team Settings, other instructors' data, and the whole-school Students list, none of it purpose-built for what an instructor actually needs day to day. This replaces that with a minimal, purpose-built shell - three nav items only (My Schedule / My Students / My Profile) - and, because building it required auditing every endpoint it would touch, closes a set of real access-control gaps found along the way, several of them pre-existing and unrelated to the new UI.

### The audit, and what it found

The proven instructor-scoping pattern already existed before this work: the JWT carries `role` and `instructorId` (the latter from `user_tenant_memberships.instructor_id`, baked in at login), and several controllers already branched on `req.user.role === 'instructor'` to scope results or 403 on mismatch (`studentController.getAllStudents`/`getStudent`, `lessonController.getAllLessons`/`getLesson`, `dashboardController.getReviewQueue`). This work reused that exact pattern everywhere a new check was needed - no new scoping mechanism was invented.

What the audit found was **not fully applied everywhere it should have been**:

- **`POST /lessons/:id/complete`, `/no-show`, `/cancel` had no ownership check at all** - any authenticated tenant user, including an instructor, could transition any lesson in the tenant, not just their own assigned ones. Fixed with a shared `loadLessonForOwnerCheck` helper in `lessonController.ts`, mirroring the same check `getLesson` already had.
- **`GET /lessons/instructor/:instructorId`, `GET /students/instructor/:instructorId`, `GET /instructors/:id/earnings`, `GET /instructors/:id/service-areas`** all took the target id as a path param with no check that an instructor-role caller was asking about themselves - any tenant user could pass any id. All four now 403 an instructor-role caller whose own `instructorId` doesn't match the requested one.
- **`GET /feed/status/:instructorId` and `POST /feed/setup/:instructorId` (calendar feed) had no ownership check whatsoever** - the most severe finding: any authenticated tenant user could view, or worse, *regenerate*, any other instructor's calendar feed token, silently breaking their real subscribed calendar as a side effect. Fixed the same way, inline in `calendarFeedRoutes.ts` (this router defines its handlers directly on the router, not via a separate controller file).
- **`paymentRoutes.ts`, `certificateRoutes.ts`, and `treasuryRoutes.ts` had no `requireRole` gate at all** - only `authenticate` + `requireTenantContext`. Any authenticated tenant member, instructor or otherwise, could read and write payments, certificates, and treasury data via a direct API call regardless of what the frontend nav showed. All three now require `owner`/`admin`/`staff`.
- **`PUT /tenant/settings` was similarly wide open** - any tenant member could overwrite the school's tenant-wide settings. Now `requireRole('owner','admin')`. `GET /tenant/settings` was left open (business/branding info, not sensitive enough to warrant locking the read).
- **`GET /users` and `GET /users/:id` (team roster) had no role gate** - any authenticated tenant member could read it. Now `requireRole('owner','admin','staff')`, excluding instructor.

**A real bug was found and fixed while building the fix for `paymentRoutes.ts`/`certificateRoutes.ts`**: both routers are mounted at the generic `API_PREFIX` (`/api/v1`), not a scoped sub-path like `treasuryRoutes.ts`'s `/api/v1/treasury`. A first attempt gated them with `router.use(requireRole(...))` at the top of each file - which, because Express router-level middleware with no path argument runs for *every* request that reaches that router regardless of whether one of its own routes matches, incorrectly intercepted every other route mounted afterward at the same generic prefix (dashboard, classroom, calendar-feed) too. A regression test (`GET /lessons` with an instructor token, asserting 200) caught this before it shipped; the fix is per-route `requireRole` application instead of a router-wide `.use()`.

**Genuinely admin-only and unaffected by this work**: `userRoutes.ts`'s mutating routes (already `requireRole('owner','admin')`), `enrollmentRoutes.ts`'s withdraw/reopen (already `requireRole('owner','admin')`).

New endpoint: **`GET /instructors/me`** - resolves the caller's own instructor record server-side from `req.user.instructorId` (403 if none linked), reusing `instructorService.getInstructorById` unchanged. Registered before `GET /instructors/:id` (same route-ordering convention `studentRoutes.ts` already documents for its own `/instructor/:instructorId` vs `/:id`).

`GET /students/instructor/:instructorId` gained a role-aware stripping branch (not a second route) - when the caller is `role === 'instructor'`, `paymentSummary`/`hasOutstandingFee`/`outstandingFeeAmount` are omitted from each returned student via destructuring, since payment/balance data stays admin-only. It also gained an `includeHistory` query flag, which drops the service's hardcoded `e.status = 'active'` filter (and the query gained `DISTINCT`, since a student can have more than one `driver_training` enrollment ever assigned to the same instructor once history is included) - powers the instructor's Students page (Your students and Past students; Active and History until feat/instructor-students).

No migrations. No new columns or tables - every field this needed (`instructor_id`, `assigned_instructor_id`, `role`) already existed.

### The frontend: RequireRole and the instructor shell

No route-level role gating existed on the frontend before this - `ProtectedRoute` only checked `isAuthenticated`, and `Sidebar.tsx`'s own per-item `roles` filter (which already existed) only ever hid a nav link, never blocked the route itself. A new `RequireRole` component (`frontend/src/components/routing/RequireRole.tsx`) mirrors the backend's `requireRole` middleware pattern: every existing admin/staff route is now wrapped in it with an allow list matching `Sidebar.tsx`'s own `roles` arrays, so the route gates and the nav visibility stay in sync by construction. A denied user is redirected to their own role's landing page (`landingPathForRole` in `frontend/src/utils/roleRouting.ts`) rather than a blank or error screen - `'instructor' → '/my/today'`, everyone else `→ '/'`.

Root (`/`) branches by role via a small `RoleLandingRedirect` rather than being gated by `RequireRole` itself, since both an admin and an instructor are allowed to land somewhere from `/`, just different pages - this keeps instructor-landing logic out of `DashboardPage`. The new `/my/today`, `/my/students`, `/my/profile` routes are gated to `instructor` only, excluding `owner`/`admin`/`staff` too, so the instructor shell stays exclusively instructor-facing even for a saved URL. The catch-all still resolves to `/`, which chains through `RoleLandingRedirect` - an unknown URL for an instructor always ends on their own landing page.

New shared `UserRole` type (`frontend/src/types/roles.ts`), matching the backend's `UserRole` exactly - previously inlined as a bare string literal on `UserTenantMembership.role` and left as plain `string` on `CurrentUser.role`.

**Component reuse**: `TodaysScheduleWidget` and `CalendarFeedSettings` are used completely unchanged - both were already generic enough (a flat `lessons` prop plus callback handlers; a plain `instructorId` prop) to drop straight into the instructor pages. `common/Tabs` powers My Students' Active/History switch, matching the Students page's own BTW/DE/All convention. Genuinely new: `InstructorLayout` (a minimal three-item nav shell, not a filtered `AppLayout` - the admin sidebar carries ~15 grouped items, mobile-drawer logic, and an account switcher, all unnecessary here; `Header` is reused as-is since it's already generic), `WeekStrip` (a compact 7-day lesson-count strip, the same day-bucketing `Dashboard.tsx`'s own `weeklyLessons` memo already did), and the three pages themselves.

**`useLessonStatusActions`** (`frontend/src/hooks/useLessonStatusActions.ts`): the Complete/No-show/Cancel mutation + confirm-dialog wiring was previously copy-pasted three times (`Dashboard.tsx`, `Lessons.tsx`, `ReviewQueue.tsx`). Building a fourth copy for the instructor My Schedule page was the trigger to finally extract it. `Dashboard.tsx` was retrofitted to use it (byte-identical behavior, confirmed before switching). Since §104 Home calls the hook's `markLesson`, with its own dialog in place of the browser popup. `Lessons.tsx` and `ReviewQueue.tsx` were deliberately left as their own copies - `Lessons.tsx`'s handlers additionally fire a success toast and reset the status filter after completing/no-showing, and `ReviewQueue.tsx` has no confirm dialog at all (its row actions call the mutations directly) plus its own `completeAllInDay` mutation the shared hook doesn't cover - both real behavioral differences, not incidental duplication, so folding them in would have silently changed their behavior.

### Live-verified

Against real seeded dev data (a real `instructors` row plus a hand-signed JWT matching a real `user_tenant_memberships` row with `role='instructor'`, `status='active'`): `GET /instructors/me` returned the real instructor record; `GET /lessons/instructor/:id` and calendar feed status returned this instructor's real data; requesting a *different* instructor's lessons via `GET /lessons/instructor/:id` returned 403; `GET /payments`, `PUT /tenant/settings`, and `GET /users` all returned 403 for the same real instructor token, each via `requireRole`'s fresh (not JWT-cached) membership lookup.

### One profile, and certificates (feat/instructor-profile)

An instructor had two profiles: `/my/profile` (their record, calendars) and `/profile` (name, password, look). They have one now, `/my/profile` (`pages/instructor/MyProfile.tsx`, parts in `components/instructors/profile/`). No migration, no new dependency, no change to the server. My certificates is in §74.

| Part | What it is |
|---|---|
| Top | The school's record from `GET /instructors/me`: initials, name, phone, email, address if there is one. Only the office changes it |
| License, credential | Number and expiry date. Amber within 30 days, red when it has expired or is missing (`utils/licenseWords.ts`). The credential only for an instructor who teaches driver education |
| Google Calendar | `GoogleCalendar.tsx`: everything of §29's screen, in a window |
| Other calendar apps | `CalendarLink.tsx`: the calendar feed. The private link is only in that window, never on the page or in the address |
| Look | `MyLookCard` (§100) in a window |
| Name and password | `DetailsForm` and `PasswordForm` (`components/profile/AccountForms.tsx`), the same two that `/profile` shows |
| Sign out | `logout()`, as in the account menu |

- **`/profile` is for every other role, unchanged.** For an instructor `ProfileRoute` leads to `/my/profile` and keeps the query and the `#` part. `profilePathForRole` (`utils/roleRouting.ts`) gives the links of the account menu and of the name banner.
- **`#my-look` and `#name-and-password` open that window.** The `#` part then leaves the address, so a reload doesn't open it again and the same link works twice.
- **Two names.** The sign-in's name (`users`) and the record's name (`instructors`) are separate, and the window says so.
- **The server's day decides** what is expired. Without it the page says "Expiry date", and nothing about valid or not.
- **"Last sync 5 minutes ago"** is a length of time, so no timezone is needed (`utils/howLongAgo.ts`). `last_sync_at` is also set by a sync that failed; then the page says that it failed.
- **Back from Google** lands on `/my/profile?googleCalendar=...`. The page says how it went and cleans the address. "Connected" is only said when the server says so too.
- **A sign-in without an instructor record** sees that, and can still change its look and password and sign out.

### The Today page and who an instructor can call (feat/instructor-today)

`/my/today` was the office's `TodaysScheduleWidget` under a strip of days. It is now a page of its own (`pages/instructor/MyToday.tsx`, parts in `components/instructors/today/`), for a phone between two lessons. No migration, no new dependency, no new route.

**What is on it**, worked out in `utils/instructorDay.ts` from school wall-clock strings only (§7):

- **The week, Sunday to Saturday**, with the lessons of each day (scheduled and completed; cancelled and no-show ones don't count). "Next week" shows the seven days after it: with a calendar week, tomorrow can be in the next one.
- **One big card**: the lesson that is on ("Now, until 9:00 PM"), otherwise the first one still to come today. Two only when two lessons overlap. Its ring is the one of the lesson panel (`lessonPanelRing`), of the program this lesson is in. "Lesson 2 of 3": for a minor the 3 is the lessons done plus those to go (§122), for an adult the lessons booked. Ring and "Last time" come from the instructor's own roster (`GET /students/instructor/:id`), and for a student they only cover for from the lesson itself ("What they know of the student" below).
- **Unpaid fees** (§72, "What to collect for a colleague"), on the lesson and in its details: "Owes you $50" on the student's next lesson, then "Please collect $50 for Maria Lopez", each with "No-show, Dec 21" under it.
- **To mark**, amber: every lesson that ended and is still `scheduled`, the oldest first, also of earlier days. **Later today**, **Done today** and **Recently completed** (earlier days, while the note can be edited).
- An older lesson that ends after midnight stays "Now" until it ends, on the day after it began.
- Until a lesson begins it can't be finished, marked or cancelled here, as before.

What is sent is unchanged: complete with the note or `null`, no-show, cancel with its required reason (§71), and `allowCorrection: true` only from a lesson completed today. "Correct → Completed" is gone: it sent an empty note over the one that was there. "Didn't show up" asks in the app's own window in place of the browser's.

**Who they can call.** `GET /lessons/instructor/:instructorId` gives an instructor, for their own lessons, a `contact` with each: `{ studentPhone, guardian: { firstName, lastName, phone } | null }`. It goes with teaching the lesson, also when covering for a colleague.

- A whitelist (`lessonContactForInstructor` in `utils/instructorStudentView.ts`): a new column can't slip through.
- The main guardian only for a student under 18, in the school's time zone. No date of birth counts as under 18, as everywhere else. An adult's guardian is never sent.
- Only while the lesson is `scheduled`, or `completed` while the instructor's last lesson with that student is at most 90 days ago (`lessonHasContact`, "Whose students they are" below). Otherwise `contact` is `null`: cancelled, no-show, or longer ago. The pickup address and the office's booking note go with it: without `contact` they are `null` too, also in the answer to marking a lesson.
- `getStudentsOfOwnLessons` asks for `instructor_id = the caller`, after the controller's 403 for anybody else's list. A lesson given to somebody else takes the number with it.
- The office's answer from the same route has no `contact`; every other route is as it was.

**What they know of the student (feat/note-history, agreed by Rob).** While a lesson is `scheduled`, or `completed` and its note can still be edited (`instructorNoteWindowOpenSql`), it also comes with `training: { progress, lastLessonNote: { date, note } | null }`, so an instructor who covers a lesson sees what the student's own instructor sees on Today: the ring, "Lesson 2 of 3" and "Last time".

- A whitelist too (`lessonTrainingForInstructor`): of the progress only what a ring is drawn from. Still never: money, email, date of birth, permit number, the office's notes, or an older version of a note (§72).
- The numbers are the ones of My Students (`getTrainingProgress` uses the same `attachProgress`). A lesson outside the student's current program has no ring.
- `GET /lessons/student/:studentId/last-completed-note` ("Last time" in the lesson's window) answers a covering instructor too, when `excludeLessonId` is their own lesson of that student within the same limits (`openLessonStatus`). Otherwise 403, as before.
- After a completed lesson with somebody who isn't their student now, `lastLessonNote` is only the instructor's own, as in Past students.
- Where the student is on the instructor's roster, the page uses the roster.

The page never works out by itself who may be called: it offers the numbers it got. One number is a button with the name on it, two open a small menu, a missing one isn't offered. Directions is a link to Google Maps with the pickup address, which a phone opens in its maps app; no key.

### Whose students they are (fix/instructor-students-by-lessons)

By the lessons they teach. One place decides it, for every answer to an instructor: `backend/src/services/instructorStudents.ts`. Until then it went by `enrollments.assigned_instructor_id`, which no screen sets, so both lists were empty. That column stays for what else uses it (the instructor suggested on a certificate, §13, and the office's own list of an instructor's students), and decides nothing about what an instructor sees.

"Last lesson" is this instructor's latest `completed` driving lesson with the student (`countsAsDrivingSql`), in this school. Days are the school's own (§7), both ends included.

| | Who | Phone, guardian, pickup address, permit |
|---|---|---|
| **Students** | An active behind-the-wheel program, and a lesson booked with them (also one that is over and not marked) or a last lesson at most 90 days ago | Yes |
| **Past students** | Not in Students, and a last lesson at most 12 months (365 days) ago | While the last lesson is at most 90 days ago |
| **Older** | On no list. The page, guardians, enrollments, badges and last note are refused as for a stranger. The office keeps everything | No |

- **Once is enough,** also as a substitute. Cancelled lessons and no-shows don't count. A corrected lesson, or one given to somebody else, takes the student with it, because nothing is stored: it is worked out from the lessons on every request.
- **Extra lessons** (§135) count as an active program for this, so the student is in Students while they run. Where progress would stand, the instructor reads "Extra lesson", and the ring has its check mark.
- **Two instructors** can both have the same student, each by their own lessons.
- `GET /students/instructor/:id` answers an instructor with Students, and with `includeHistory=true` with Past students, newest last lesson first. `GET /students` is of Students, `/students/:id`, `/enrollments`, `/badges` of both, `/overview` of Students only. The office's answers are as they were.
- Each student has `lastLessonWithYou` (a day, or `null`) and `contactOpen`. When that is `false` the four are `null`, and `/students/:id/guardians` is 403.
- **The last note** is the newest one of any instructor for Students, and only the instructor's own for Past students.
- One query finds everyone (`getStandings`), whatever their number; `idx_lessons_instructor` serves it.
- An unpaid fee owed to the instructor keeps its phone number while it is unpaid (§72), on a list or not.
- **Calendars.** In the calendar link ("Other calendar apps", §7) a cancelled lesson and a no-show have no phone, guardian, pickup or notes. Google Calendar events (§29) are unchanged.

### Students, and one student (feat/instructor-students)

`/my/students` was a list of cards that opened in place, with Active and History. It is now a list and a page for each student (`pages/instructor/MyStudents.tsx`, parts in `components/instructors/students/`, words in `utils/instructorStudents.ts`). No migration, no new dependency, no change to the server.

| Address | Shows |
|---|---|
| `/my/students` | Fees owed to them (§72), "Your students", a link to Past students |
| `/my/students/past` | Those they taught in the last 12 months who aren't in Students, each with "Last lesson with you Dec 12" |
| `/my/students/:id` | One student |

- **Badges** (§122) are a card under the progress, on every width.
- **Lessons with you** (`LessonsWithYou.tsx`) comes after it: day, time and hours of this instructor's completed driving lessons, newest first, the latest five and then "All lessons". They come from the lessons that are loaded anyway.
- **More than 90 days ago** the contact card is one line, "Ask the office for contact details."; the student isn't said to be under 18 either. A past student's note is headed "Your last note", and nothing is "to go" with this instructor.
- **From 1024px** a list has the student beside it (`side-by-side`, §115). At `/my/students` that is the first one, without changing the address.
- **A student is found in what the lists have, and never asked for by id.** Not among today's students: the page asks for the past ones, as Past students does. Not there either: "This student isn't on your list". So the id of a colleague's student shows nothing, and the server isn't asked about it. If a list failed to load, the page says that instead.
- **The requests are those of before,** plus `GET /lessons/instructor/:id`, the same one as Today and with the same query key.
- **The next lesson** is the first of the instructor's own `scheduled` lessons that hasn't ended. The server doesn't tell them about a colleague's lesson, so without one it says "No lesson with you booked". If the lessons didn't load, nothing is said. A past student has the last lesson with them in its place.
- **An adult's number of lessons is no goal** (§122): every driving lesson that wasn't cancelled counts, a no-show too. So it says "2 of 3 lessons done", never "1 to go".
- **Call** follows the rule of Today above. If only the guardian has a number, the button says "Call guardian".
- **A program** has a line only when it is something other than a current behind-the-wheel one: "Driver education", "Behind the wheel, completed".
- **Coming back** puts the list where it was, with the focus on the student that was opened (`useSamePlace`). A student opened on a phone starts at the top with the focus on the name.

---

## 29. Real-Time Google Calendar Sync for Instructors

Each instructor can connect their own Google account; this app then creates a dedicated "Driving Lessons" calendar in their Google account and keeps it updated the moment a lesson is booked, changed, completed, marked no-show, or cancelled. Purely additive: the existing ICS feed (`calendarFeedService.ts`, §subscription via `instructors.calendar_feed_token`) is completely unchanged and stays the zero-setup fallback for any instructor who never connects Google. One-directional - this app is always the source of truth; any lesson change overwrites the corresponding Google event unconditionally, and a manual edit made directly in Google Calendar is silently lost on the next sync. The connect UI on My Profile states this explicitly.

### Google Cloud setup (operator, one-time)

The OAuth client must be published to **"In production"** status in Google Cloud Console before any instructor connects - an app left in **"Testing"** status issues refresh tokens that silently expire after 7 days, which would present as "it worked, then stopped syncing a week later" with no obvious cause. `calendar.app.created` is a sensitive (not restricted) scope, so an unverified production app still functions but shows Google's "unverified app" warning and has a user cap; full verification requires an owned domain and a published privacy policy - tracked as a roadmap item, not a blocker for this build. Required env vars: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` (must exactly match the redirect URI registered in Cloud Console; deliberately never derived from request headers, unlike `calendarFeedRoutes.ts`'s own `getBaseUrl`), `GOOGLE_OAUTH_STATE_SECRET`, `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY` (32 bytes, hex-encoded - `openssl rand -hex 32`).

### Dormant pre-existing tables, deliberately not reused

`001_baseline.sql` already contains `instructor_calendar_auth` and `lesson_calendar_events` tables with zero code referencing either (confirmed via grep before building this). Both are disqualified, not stylistically skipped: they store `access_token`/`refresh_token` as plaintext `text` columns, and neither has a `tenant_id` column at all. Left untouched as pre-existing dead scaffolding for a future cleanup decision; this feature instead adds its own tenant-scoped tables in `005_add_google_calendar_sync.sql`: `google_calendar_connections` (one row per instructor, `UNIQUE(instructor_id)`, encrypted token columns, `last_sync_at`/`last_sync_error`) and `google_calendar_events` (`UNIQUE(lesson_id, instructor_id)`, a convenience mapping only - see below).

### OAuth connection flow

`GET /google-calendar/connect/:instructorId` builds the Google consent URL (`buildConsentUrl`, scope `https://www.googleapis.com/auth/calendar.app.created` - the narrowest scope available, structurally unable to touch the instructor's primary calendar) and signs a short-lived `state` JWT carrying `instructorId`/`tenantId`. **Connect is instructor-self only** - deliberately not the `isOwnFeedOrElevated` pattern the ICS feed's own status/setup routes use, which does allow elevated roles. The reason is a correctness problem, not an access-control one: the Google consent screen authenticates whichever Google account is logged into the browser that opens it, so an admin "connecting on an instructor's behalf" would really bind their *own* Google account to that instructor's record, permanently. Status and disconnect routes do allow elevated roles (read/revoke actions on existing data, not an action that creates a new human-identity binding).

`GET /google-calendar/oauth-callback` is Google's redirect target - registered directly on `app.ts` with no `authenticate` middleware (the browser arrives with no Authorization header), the same exception already made for the public `.ics` download route and the signup routes. It verifies `state`, exchanges the code for tokens, creates the dedicated calendar on a genuinely first connection (reusing the existing one on a reconnect), stores the encrypted tokens, then fires a non-blocking backfill (`syncAllUpcomingLessonsForInstructor`) before redirecting back to My Profile (`/my/profile`, the instructor's actual profile route - see below) with `?googleCalendar=connected|denied|error`.

**Registration order matters, and this route was briefly broken in production because of it.** This route must be registered in `app.ts` *above* every `app.use(API_PREFIX, ...)` router mount. Several of those routers (`studentRoutes`, `vehicleRoutes`, `lessonRoutes`, `instructorRoutes`, and most others) call `router.use(authenticate)` as a blanket with no path argument - that middleware runs for *every* request under `/api/v1` that reaches it, rejecting with 401 before Express ever checks whether the path matches one of that router's own routes. A request simply never "falls through" past a blanket `router.use(authenticate)` to try the next router; the middleware sends the 401 response itself and never calls `next()`. This route previously sat below several such routers and was rejected with 401 before its own handler ever ran - reproduced live in production (instructor approves on Google's consent screen, lands on a raw `{"success":false,"error":"Authentication required. No token provided."}` JSON response instead of being redirected back to the app). Fixed by moving the registration up next to the ICS feed and signup routes; `googleCalendarRoutes` (the authenticated connect/status/disconnect/resync router) stays in its original, later position - only the one public callback route needed to move. A regression test (`googleOAuthCallbackRouteOrdering.test.ts`) asserts against the real mounted Express app (supertest, no Authorization header) that this route never returns 401, specifically to catch this class of bug if the ordering ever regresses.

The redirect target was also wrong independently of the ordering bug: all three redirect branches (`denied`, `error`, `connected`) pointed at `/profile`, which is not a route this app has ever had - the instructor's profile page is `/my/profile` (see `App.tsx`). The part that reads `?googleCalendar=...` is on `/my/profile`, so even with the 401 fixed, a real user would have landed on this app's 404 page and never seen the connection result. Fixed by changing all three `res.redirect(...)` calls to target `/my/profile`.

### Token storage and refresh

Tokens are encrypted at rest with AES-256-GCM (`utils/encryption.ts`, Node's built-in `crypto`), version-prefixed as `v1.<iv>.<authTag>.<ciphertext>` (all base64). Mirrors §23's wallet-key safety pattern exactly: two defensive boundaries, never a silent fallback. `config/env.ts` throws at module-evaluation time, before any route binds, if `GOOGLE_OAUTH_CLIENT_ID` is set but any of the other four required vars are missing, or if `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY` doesn't decode to exactly 32 bytes; `encryption.ts`'s own `getEncryptionKey()` independently re-checks the same thing as the second boundary, directly on the consuming function. A credential is never logged anywhere, including in error messages. `GOOGLE_OAUTH_STATE_SECRET` is a distinct env var from `JWT_SECRET` on purpose, with its own ~10-minute expiry, so a leaked or replayed OAuth `state` value can never be mistaken for, or abused as, a real login JWT.

Refresh is on-demand, not a background job: `getAuthenticatedClient` calls `google-auth-library`'s `OAuth2Client.getAccessToken()` (which refreshes internally when the current token is expired or about to expire) immediately before every Google API call, and persists a rotated token back to the database only when the client actually returned a different one. An `invalid_grant` failure (the instructor revoked access, or Google invalidated the token) is caught specifically and recorded as the sentinel string `reconnect_required` on `last_sync_error` - never the raw Google error - which the frontend checks to show a "Reconnect" action instead of "Resync now".

### Write path: fire-and-forget, deterministic event ids

`googleCalendarSyncService.ts`'s `syncLessonToGoogle` is hooked into all five lesson-mutating functions in `lessonService.ts` (`createLesson`, `updateLesson`, `completeLesson`, `noShowLesson`, `cancelLesson` - confirmed by grep to be the complete set of lesson-mutating statements in the codebase) - called *after* each function's own database write has already succeeded, and never awaited on the request path. Every Google API call additionally carries a 10-second timeout (`GOOGLE_API_TIMEOUT_MS`), so a hanging connection fails fast into the same caught-and-logged path a normal error would, rather than tying up the event loop. A booking, update, or status change can never be delayed or failed by Google being slow or unreachable.

Event content (title, description, location, start/end instants) comes from `buildLessonEventContent`, extracted out of `calendarFeedService.ts`'s `generateICSFeed` into a shared builder - the Google sync and the ICS feed build byte-identical content for the same lesson from one source, each applying its own format-specific encoding on top (ICS text-escaping vs. Google API JSON string fields).

The Google event id is derived deterministically from the lesson's own UUID with dashes stripped (`deriveGoogleEventId`) - UUID hex digits are a strict subset of Google's accepted event-id charset, so no transformation is needed. This means "the Google event for lesson X" is always derivable from `lesson.id` alone, with no database lookup required; `google_calendar_events` is never needed for it; it names the events that still have the student's details in them (§93). A 409 on `events.insert` - either a retried sync, or reviving a previously-deleted ("tombstoned," since Google's own `events.delete` is itself a soft delete for roughly 30 days) event id - is treated as "already exists" and falls through to `events.update`, which explicitly sets `status: 'confirmed'` to undo the tombstone rather than relying on a content-only update (which a cancelled/tombstoned event would otherwise silently ignore).

A lesson reassigned from instructor A to instructor B removes the event from A's calendar (`removeLessonEventFromInstructorCalendar`, a real `events.delete` - A no longer teaches this lesson) while B's calendar picks it up through the normal sync call. Reassigning the same lesson back to A later (A→B→A) lands on the same deterministic id, now tombstoned on A's calendar from the earlier removal, and is revived through the identical 409-as-exists-update path described above.

### Backfill and resync

`syncAllUpcomingLessonsForInstructor(instructorId, tenantId)` syncs every `scheduled` lesson from today forward. It fires non-blocking right after a successful OAuth connect (so lessons booked before connecting aren't invisible in the new calendar) and is exposed on demand via `POST /google-calendar/resync/:instructorId`, backing My Profile's "Resync now" button. A failed sync for a given lesson is **only** retried automatically when that same lesson changes again, or when resync is explicitly triggered - never on a background schedule - and the UI copy says so plainly rather than overclaiming automatic retry.

### Frontend

`components/instructors/profile/GoogleCalendar.tsx` is a row of the instructor's Profile, with a window (§28; until feat/instructor-profile it was the card `GoogleCalendarSync.tsx`). States: not-connected (a Connect button that explains the dedicated-calendar and overwrite-on-sync behavior up front, before the instructor clicks through to Google), connected (Resync now / Disconnect, plus a failure notice if `last_sync_error` is set), and reconnect-required (a Reconnect action in place of Resync now). The OAuth callback's `?googleCalendar=connected|denied|error` redirect param is read once into local state (so the banner survives the same effect that strips it from the URL) and shown as a one-time banner.

### Pending: live verification against a real Google account

Everything above is covered by unit/integration tests against mocked Google API clients (`googleCalendarService.test.ts`, `googleCalendarSyncService.test.ts`, `googleCalendarController.test.ts`, `pages/instructor/MyProfile.test.tsx`) and the full existing test suite stays green throughout. **Live verification against a real, published-to-production Google OAuth app has not yet been performed** - this requires the one-time operator setup described above (Google Cloud project, OAuth consent screen, publishing to production) before it can happen. Once available: connect, backfill-on-connect, a new lesson syncing, an update/move syncing, an A→B→A reassignment, a cancel syncing, a manual Google-side edit being overwritten on the next sync, revoke-access producing the reconnect-required state while lesson changes still succeed, reconnect + resync-now, a hanging Google call not delaying a booking, and disconnect actually removing the real calendar should all be walked through end-to-end and this section updated with the result.

---

## 30. Lesson Edit Path: Nonexistent Column Write and a Silently-Dropped Date/Time Change

Two independently-confirmed bugs making every edit of an existing lesson via `LessonModal.tsx`'s pencil-icon path fail or misbehave, reproduced live in production (HTTP 500 on any edit) and fixed together since both sit in the same `updateLesson` call.

### Bug 1: `UPDATE lessons SET student_id = ...` against a column that has never existed

`lessons` (`001_baseline.sql`) has no `student_id` column - a lesson's student resolves only through `enrollment_id -> enrollments.student_id`. `lessonService.updateLesson` unconditionally pushed `student_id = $n` onto its dynamic `UPDATE` whenever `data.studentId` was present, regardless of whether it was actually changing. `LessonModal.tsx` always sends `studentId` on every edit (even a notes-only change), so **every single edit through the modal failed** with `column "student_id" of relation "lessons" does not exist`. `createLesson` never had this bug - it correctly only ever writes `enrollment_id`.

- **Fixed**: `updateLesson` now only acts when `data.studentId !== existing.studentId` (a genuine reassignment) - and even then it never writes `student_id`. It validates the new student exists, resolves their active `driver_training` enrollment (rejecting with 400 if they have none), and writes `enrollment_id` to that enrollment's id. The same `!== existing.studentId` comparison also gates `touchesSchedule` (below), so a pure notes/cost edit that happens to also carry an unchanged `studentId` never pays for a wasted conflict re-check either.
- **Regression-proved**: reverting this fix and rerunning the new real-Postgres test suite (below) reproduces the exact production error string for the two cases that send `studentId` on an update - confirming the fix addresses the actual root cause, not a coincidentally-similar symptom.
- **Audited**: every dynamic `fields.push(...)` call in `lessonService.ts` (17 total) and every `UPDATE`/`INSERT INTO lessons` statement, plus a sweep of `studentService.ts` and the other services' dynamic `SET` builders, cross-referenced against live `information_schema.columns` - no other write targets a nonexistent column. The `RETURNING *, (SELECT e.student_id FROM enrollments e WHERE e.id = lessons.enrollment_id) AS student_id` pattern used in several places is a read-only computed alias, not a write, and is unaffected.

### Bug 2: `updateLesson` has no `scheduledStart`/`scheduledEnd` conversion path at all

`createLesson` accepts either `date`/`startTime`/`endTime` directly or `scheduledStart`/`scheduledEnd` (converted via `formatInTenantZone`). `updateLesson` only ever reads `data.date`/`data.startTime`/`data.endTime`/`data.duration` - it has no equivalent `scheduledStart`/`scheduledEnd` branch. `LessonModal.tsx` sent `scheduledStart`/`scheduledEnd` on every edit, so **every date/time change made through the modal was silently ignored** - the request succeeded (once Bug 1 was also fixed) but the lesson's schedule never actually moved.

- **Fixed in the frontend**: `LessonModal.tsx`'s edit-mode submit now sends `date`/`startTime`/`endTime`/`duration` (the fields `updateLesson` actually reads) instead of `scheduledStart`/`scheduledEnd`; the create-mode path is unchanged. A useful side-finding: `CreateLessonInput` (the frontend type) has no `scheduledStart`/`scheduledEnd` fields at all, which is why `tsc` never caught this - both mutation calls previously relied on an `as any` cast. The edit-mode payload now genuinely satisfies `Partial<CreateLessonInput>` with no cast needed; the create-mode branch still casts, since `scheduledStart`/`scheduledEnd` remain outside the declared type (a separate, pre-existing, out-of-scope gap).

### Scheduling-conflict re-check on edit already worked correctly

Investigating this bug confirmed `updateLesson` already re-runs the full 6D scheduling-conflict check (`validateLessonBooking`, with `excludeLessonId` correctly excluding the lesson's own current slot) whenever an edit touches a schedule-relevant field - this was not part of either bug and needed no fix. `docs/TESTING.md` §2.14 previously described this path as having no conflict validation at all; that note was stale (true at some earlier point, not true by the time this bug was investigated) and has been corrected.

### Tests

`backend/src/__tests__/lessonServiceUpdateRealDb.integration.test.ts` (new) exercises the real `updateLesson`/`createLesson` against an actual Postgres instance, gated behind `TEST_DATABASE_URL` - a mocked test can't see a nonexistent column, since a mock simply returns whatever row shape the test author already assumed. Covers: notes-only edit, date/time edit (asserts the real DB row changed), `studentId`-unchanged edit (the literal production bug), reassignment to an actively-enrolled student (`enrollment_id` repointed), reassignment to a student with no enrollment (400), reschedule into a conflict (409, nothing changed), and edit-does-not-conflict-with-itself. `lessonServiceUpdateConflicts.test.ts`'s mocked reassignment test was also corrected - it previously asserted the `UPDATE` wrote a `student_id` column, which was itself wrong and would have masked this exact bug if ever treated as proof the write was safe.

---

## 31. Lesson-Edit Redesign, Group A: Edit-Path Performance and Scrolling-Blur Cost

First of a multi-group redesign (see the lesson-edit-redesign plan) addressing a real performance complaint: opening `LessonModal.tsx` to edit a lesson was slow and scrolling it was laggy on a tenant with a non-trivial amount of data. Two independent causes, both fixed here; the rest of the redesign (reschedule-via-`SmartBookingForm`, a dedicated details panel) lands in later groups.

### Oversized/unscoped queries on every edit-modal open

`LessonModal.tsx` fired 5 queries unconditionally on open: `studentsApi.getAll(1, 1000)` (every student, tenant-wide), `instructorsApi.getAll()`, `vehiclesApi.getAll()`, `lessonsApi.getAll(1, 10000)` (**every lesson in the tenant**, used only to client-side-compute one student's lesson count for an auto-suggested lesson number), and `lessonsApi.getByInstructor(instructorId)` (that instructor's **entire lesson history**, filtered client-side to one day). Two of these (the 10,000-lesson and per-instructor-history fetches) are effectively full-table scans shipped to the browser on every single edit, regardless of tenant size.

- **Fixed**: `studentsApi.getAll`/`instructorsApi.getAll` are now gated `enabled: !isEditing` - edit mode already knows its student/instructor from the `lesson` prop and never rendered a picker for either, so these were always wasted work on edit. `lessonsApi.getAll(1, 10000)` and `lessonsApi.getByInstructor` are removed entirely, along with their only consumers: the client-side `suggestedLessonNumber`/`studentLessons` computation (now a plain default rather than a real count - this UI path is create-only and, per a separate finding below, currently unreachable from the app anyway) and the unmemoized `hasTimeConflict`/`findNextAvailableSlot` functions, which were re-run inline on every render over the fetched instructor-history array.
- **The client-side conflict pre-check was always advisory-only duplication**, never a substitute for real validation: `lessonService.ts`'s `updateLesson` already re-runs the full scheduling-conflict check on save (§30), correctly excluding the lesson's own current slot. Removing the client pre-check loses nothing - the server's `submitError` banner (via `getConflictMessage`) was already the real signal.
- **Side finding: `LessonModal.tsx`'s create path is currently unreachable from the UI.** `Lessons.tsx`'s "Add Lesson" button (`handleAddNew`) opens `SmartBookingForm`, not `LessonModal` - confirmed by reading every caller of `LessonModal` in the repo; it is only ever opened via `handleEdit`, always with a non-null `lesson`. This is flagged here, not acted on yet - a later redesign group removes `LessonModal.tsx` outright once its edit responsibilities move to a dedicated details panel.

### Backdrop-blur on scrolling/sticky elements

`backdrop-blur-3xl` on a scrollable panel, or `backdrop-blur-xl` on a sticky header pinned over scrolling content, forces the browser to recomposite the blur every scroll frame - confirmed live via `getComputedStyle(el).backdropFilter`, which read literally `blur(64px)` on the pre-fix panel in both themes. The fixed, non-scrolling overlay behind the modal (`backdrop-blur-[2px]`) is cheap and unaffected by this - nothing scrolls beneath it, so it blurs once per modal-open, not per frame.

- **Fixed in `frontend/src/components/common/ModalShell.tsx`** (the shared modal-chrome component, also used by `StudentModal` and `SmartBookingForm`'s wrapper): the scrollable content panel dropped `backdrop-blur-3xl` in favor of a higher-opacity solid background (`bg-surface/95` instead of `/80` + blur) - a similar "glassy but readable" look with no compositing cost. Fixing it here benefits every caller of `ModalShell`, not just lessons.
- **`LessonModal.tsx` now routes through `ModalShell`** instead of maintaining its own inline copy of equivalent markup (it previously had its own `fixed inset-0`/`overflow-y-auto rounded-3xl`/sticky-header declarations, duplicating `ModalShell`'s chrome) - one less place to keep blur cost in sync, and its sticky header switched to the same `bg-surface/95` treatment.
- **`SmartBookingForm/index.tsx`'s own internal panel** (nested inside its caller's `ModalShell` wrapper) had a second, separate `backdrop-blur-3xl`/`backdrop-blur-xl` declaration - the same literal defect in a sibling flow. Fixed the same way (`bg-surface/95`, no blur).
- **Not touched in this pass**: `CertificateView.tsx`, `GuardianModal.tsx`, `StudentModal.tsx`'s own inline sticky header, and `DayDetailModal.tsx` have the identical `sticky ... backdrop-blur-xl` pattern - out of scope for a lesson-edit-focused task, flagged here as a candidate for a future consistency pass rather than fixed piecemeal.

### Verification

Live Playwright screenshots (`frontend/e2e-screenshots/lesson-edit-performance-blur.spec.ts`), both themes, confirm the fixed panel/header's computed `backdropFilter` is `none` (asserted, not just eyeballed); a matching "before" pair was captured by temporarily checking out the pre-fix versions of the three files from `main` and re-running the same page interaction, confirming the pre-fix value was genuinely `blur(64px)` in both themes. A new frontend regression test (`LessonModal.test.tsx`, "edit-mode request scope") asserts `studentsApi.getAll`/`instructorsApi.getAll`/`lessonsApi.getAll`/`lessonsApi.getByInstructor` are never called when editing - confirmed to fail against the pre-fix code (reverted, reran, restored) before being accepted as a real regression guard.

---

## 32. Lesson-Edit-Redesign Follow-Up: Measuring the REAL Cause of Remaining Scroll Jank (the Fixed Overlay's Blur)

§31's fix removed `backdrop-blur-3xl`/`backdrop-blur-xl` from the lesson-edit modal's scrolling panel and sticky header. After merge, a user report said scrolling was **still** slow. Per explicit instruction, this was investigated by measurement - a real Chrome DevTools Protocol performance trace against a large seeded tenant - not by re-reading the code and guessing.

### Method

A throwaway seed added 300 students (each with an active `driver_training` enrollment) and 2,000 lessons, spread across ~300 distinct dates and the two existing instructors/three vehicles, to the primary dev tenant (tagged `notes = 'PERFSEED'` for identification; removed after the investigation - see Cleanup below). A new Playwright spec (`frontend/e2e-screenshots/lesson-edit-scroll-trace.spec.ts`, not committed as a permanent CI test - a one-off measurement tool) opened a real Chromium page, started a `Tracing.start`/`Tracing.end` CDP session per scenario, drove a scripted mouse-wheel scroll (20 steps) inside the element under test, and recorded both the raw trace events (for a Recalculate Style/Layout/Paint/Composite/Scripting breakdown) and client-side `requestAnimationFrame` deltas (for a frame-drop count independent of trace-event category-matching accuracy). Four scenarios were measured for comparison: the lesson-edit modal, the Lessons page behind it (modal closed, to isolate the page's own fetch/render cost), the Lessons page behind the **open** modal (to check for background polling), `StudentModal`, and `SmartBookingForm` - the last two specifically to answer "is this lesson-edit-specific, or shared across every modal using the same chrome."

A fourth check used a minimal injected `window.__REACT_DEVTOOLS_GLOBAL_HOOK__` (counting `onCommitFiberRoot` calls) to rule out React re-renders during scroll as a contributor - result: **0 commits during a 20-step scroll**, so React re-rendering was never part of the problem.

### Finding: the fixed overlay's `backdrop-blur-[2px]` - the one piece §31 assumed was cheap - is the actual cause, shared by every modal

§31's own reasoning (now corrected) was: *"nothing scrolls behind a fixed, full-viewport overlay, so the browser blurs it once per modal-open, not per frame."* That assumption is wrong. A `backdrop-filter` element keeps a **live composited blur surface** for as long as it exists in the DOM - independent of whether the pixels behind it are visibly changing, the browser pays to re-raster and re-composite that surface on every frame it redraws, including a frame driven only by scrolling the modal's own content sitting on top of it. The trace data for the lesson-edit modal showed `Layerize` running 56 times and `RasterTask` 144 times across only ~9 actually-drawn frames in a 20-step scroll - a highly disproportionate amount of layer/raster work for a scroll whose own Style/Layout/Paint cost (combined) was under 7ms. 18 `DroppedFrame` events were recorded directly in the trace for that same scroll.

Measured with `requestAnimationFrame` deltas, before vs. after removing `backdrop-blur-[2px]` from `ModalShell.tsx`'s fixed overlay (the only change in this pass - the §31 blur removals on the panel/header stayed as they were):

| Flow | Before (avg / max / dropped of 20) | After |
|---|---|---|
| Lesson edit modal | 28.01ms / 68.60ms / 9 | **16.10ms / 18.70ms / 0** |
| StudentModal | 26.44ms / 51.60ms / 11 | **16.55ms / 18.10ms / 0** |
| SmartBookingForm | 22.18ms / 64.00ms / 4 | **16.05ms / 18.80ms / 0** |
| Lessons page alone (no modal, for reference) | 16.55ms / 19.70ms / 0 | unchanged |

Every modal measured converged to a clean ~16.1-16.5ms average frame time (the 60fps budget) and **zero dropped frames** with the single change. This confirms the jank was never lesson-edit-specific - it was the shared `ModalShell` overlay, and it got measurably worse as the seeded tenant's data (and therefore the page content sitting behind the blurred overlay) grew larger, which is exactly why it wasn't obvious on the small pre-seed dataset `main` ships with.

The "Lessons page behind the OPEN modal" check found no evidence of background polling or re-render activity keeping the page busy while the modal sits open - ruling that out as a contributing factor.

### Fix

- **`frontend/src/components/common/ModalShell.tsx`**: removed `backdrop-blur-[2px]` from the fixed overlay entirely. The dim backdrop (`bg-black/40`) alone is kept for the same visual separation between the modal and the page behind it - confirmed by eye in both themes (screenshots below) that the modal still reads clearly as a distinct, elevated surface without the blur.
- **`frontend/src/components/students/StudentModal.tsx`**: its own sticky header still carried `backdrop-blur-xl` (not fixed in §31, which only touched the lesson-edit/SmartBookingForm/ModalShell files) - fixed the same way as §31's other sticky headers (`bg-surface/95` instead of blur), since StudentModal was directly in the comparison set measured above and showed the identical defect pattern.
- **Not touched in this pass** (same reasoning as §31): `CertificateView.tsx`, `GuardianModal.tsx`, and `DayDetailModal.tsx` still have their own inline `fixed inset-0 ... backdrop-blur-[2px]` overlay and/or sticky-header blur, outside this lesson-edit-focused task's scope. Given this pass's finding that the overlay blur specifically (not just sticky-header blur) is a real, measurable cost, these are flagged again here as stronger candidates for a future consistency pass than §31 realized at the time.

### Verification

`frontend/e2e-screenshots/lesson-edit-performance-blur.spec.ts` was extended to also assert the fixed overlay's computed `backdropFilter` is `none` (previously only checked the panel/sticky header) - confirmed to fail with the exact error `Modal overlay still has a backdrop-filter: blur(2px)` when the fix was temporarily reverted, confirming the test is a real regression guard. `ModalShell.test.tsx`'s assertion that the overlay carries `backdrop-blur-[2px]` was replaced with an assertion that it does **not**. Updated "after" screenshots (`lesson-edit-after-{light,dark}.png`) show the Lessons table behind the modal rendering sharp/legible instead of blurred, confirmed by eye in both themes.

### Cleanup

The 300-student/2,000-lesson `PERFSEED`-tagged dataset used for measurement was deleted from the primary dev tenant after the investigation - this section documents the method and findings, not a dataset left behind for future use. A future performance investigation on this app should re-seed similarly rather than assume this data still exists.

---

## 33. Lesson-Edit-Redesign, Group B: A Real In-Place Reschedule, and Correcting a Misread "Bug"

Adds `existingLesson` reschedule mode to `SmartBookingForm` (student locked, instructor/duration/type/pickup-address seeded but freely changeable, a fresh availability search always runs, Confirm calls `lessonsApi.update` instead of `create`) and wires it to a genuinely new "Reschedule" affordance on scheduled, future lessons in `Lessons.tsx`. Along the way, an earlier planning pass's framing of the pre-existing cancelled-lesson "Reschedule" button as a "duplicate-booking bug" was found to be a misread, corrected before any code changed its behavior - see below.

### The pre-existing "Reschedule" button was never a bug

Both existing call sites of `Lessons.tsx`'s old `handleReschedule` render **only** when `lesson.status === 'cancelled'` - there was never a Reschedule affordance for a scheduled lesson at all. On a cancelled lesson, that button opens `SmartBookingForm` with the student preselected and calls `lessonsApi.create(...)` on submit, producing a brand-new lesson while the cancelled one stays a closed, cancelled record. A cancelled lesson already carries `reviewed_at`/`reviewed_by` (set by `cancelLesson`) and possibly a fee flag created against it - flipping its `status` back to `'scheduled'` via a plain field update (which `updateLesson`'s dynamic field builder technically allows, since it has no state-machine guard on `status`) would silently bypass all of that: no fee-flag reversal, no re-fired notification, no cleared review fields. Creating a fresh lesson instead - exactly what "Book Again" already does elsewhere in this app - is the correct, safe behavior, not a bug to fix.

**Renamed, behavior unchanged**: both buttons (and `handleReschedule`, renamed to `handleBookAgainFromCancelled`) now read "Book Again," matching what they actually do, since a real Reschedule now exists elsewhere and the shared name was confusing. Terminal lesson statuses (`completed`, `cancelled`, `no_show`) stay immutable records; any correction to one is a new record, consistent with this app's append-only direction for completion/certificate records (`completion_hash`, `archive_hash` - single-column snapshots of a terminal state, not a change-history table - see below).

### The new Reschedule: `existingLesson` mode

`SmartBookingForm`'s new `existingLesson?: Lesson` prop - its presence IS reschedule mode:
- **Student locked** via the existing `preselectedStudent` prop, resolved by the caller from `existingLesson.studentId` - confirmed by reading `SetupStep.tsx` directly that `preselectedStudent` alone already renders a locked, non-editable card with no "Change" button, independent of whether an instructor is also locked. No `SetupStep.tsx` change was needed.
- **Instructor/duration/pickupAddress seeded, never locked** (the kind is neither, §119) - via the same `prefilledInstructorId`/`prefilledDuration`/`prefilledPickupAddress` mechanism "Book again" already uses, passed by the caller from `existingLesson`'s own fields. The whole point of rescheduling is a fresh search that might land on a different instructor or time.
- **Never skips to Confirm** - `canSkipToConfirm` stays false; a real `findRankedAvailableSlots` search always runs. `excludeLessonId` IS threaded through this search (see the follow-up section below for why the original decision not to was wrong).
- **Confirm calls `lessonsApi.update(existingLesson.id, ...)`, never `create`** - `PUT /lessons/:id` already excludes the lesson being updated from its own conflict check server-side (`lessonService.ts`'s `updateLesson` passes `id` as `excludeLessonId` to `validateLessonBooking` unconditionally), so no client-side exclusion param is needed. The update payload uses the same plain `date`/`startTime`/`endTime`/`duration` field shape `updateLesson` already reads directly - never `scheduledStart`/`scheduledEnd` (the create path's shape), which is the exact payload-shape bug already fixed once in `LessonModal.tsx`'s edit path (§30). `studentId` is never sent on the update payload at all, since the student is fixed and `updateLesson` treats its mere presence as a potential reassignment.
- **Success routes like the existing locked-slot-click flow** - `onBookingComplete` fires immediately (no "Book Another" offered), since `SuccessStep` is simply never reached when `isReschedule` is true - confirmed by reading the routing logic directly; no `SuccessStep.tsx` change was needed either.
- **A real, pre-existing waste fixed along the way**: `SmartBookingForm`'s `studentsApi.getAll(1, 100)` query had no `enabled` gate at all, firing on every mount even when `preselectedStudent` already made its result unused (the search/dropdown UI it feeds never renders in that case). Fixed with `enabled: !preselectedStudent`, benefiting every `preselectedStudent` caller (Dashboard.tsx, Students.tsx's "Book again," and this new Reschedule flow), not just this one. A second latent bug surfaced by that fix: `selectedStudent` was derived only from the (now-sometimes-empty) `students` list, with no fallback to `preselectedStudent` - fixed to fall back directly, since `ConfirmStep`/`SuccessStep` both read `selectedStudent`.

### `isRescheduleEligible`: scheduled AND still in the future, by tenant time

`Lessons.tsx`'s `isRescheduleEligible(lesson)` gates the new Reschedule button: `lesson.status === 'scheduled'` AND the lesson's start is still after `tenantNow`'s current wall-clock time - never the browser's own clock (`docs/ARCHITECTURE.md` §7's rule). A scheduled lesson whose time has already passed (missed without being marked completed/no-show yet) is excluded - there's nothing meaningful to reschedule it *to* until its status is resolved one way or the other. Live-verified against the real dev database: every pre-existing seeded lesson in this tenant was dated September 2026, genuinely in the past relative to the real system date (November 2026) despite still carrying `status: 'scheduled'` - `isRescheduleEligible` correctly hid the Reschedule button for all of them, which was the correct behavior, not a bug, once traced back to the actual current date.

### Live verification (real app, real Postgres)

A throwaway future-dated lesson was inserted directly, then rescheduled end-to-end through the real running app (`frontend/e2e-screenshots/lesson-reschedule-live.spec.ts`, kept as a manual verification tool, not a CI test - mutates a real row, requires a genuinely future scheduled lesson to exist). Confirmed: the student stayed locked throughout, a real `findRankedAvailableSlots` search returned real results (grouped by instructor, expandable), picking a slot and confirming showed the toast "Lesson rescheduled - the lesson has been moved to its new time" (not the generic booking-success message), and the lesson's row in the Lessons table reflected the new date/time immediately. Confirmed directly against Postgres: the total lesson count was unchanged before and after (no duplicate row created) and the same `lessons.id` now carried the new `date`/`start_time`/`end_time` - a genuine in-place update. The throwaway lesson was deleted after verification.

### Tests

`SmartBookingForm.test.tsx`'s new `existingLesson reschedule mode` suite: confirms the student lock, the changeable instructor/duration prefill, that no search fires until the user clicks "Find," and - the single highest-risk assertion - that confirm calls `lessonsApi.update` with the plain-fields payload shape and never `scheduledStart`/`scheduledEnd` or `studentId`. Confirmed to fail with the exact expected symptom (falls through to `create`, never reaches `update`) when temporarily reverted. `Lessons.hostileClock.test.tsx`'s new eligibility suite exercises all four `isRescheduleEligible` branches (future day, later today, earlier today, cancelled, completed) under the suite's existing browser-vs-tenant timezone mismatch setup - confirmed to fail on the two time-sensitive cases when the function was temporarily swapped for a browser-clock-based check, proving the test actually exercises tenant-time correctness and not just the status check.

### Follow-up, not built now: append-only lesson-reschedule history

Per explicit instruction, this is documented as a future item, not implemented in this pass. Checked first how this app's existing hash/ledger columns work, since a reschedule-history table would be a related but DIFFERENT pattern: `enrollments.completion_hash` (and the identical pattern on `students`/certificates) is a single `sha256` digest over a JSON snapshot of key fields, computed once at a terminal event and stored as one mutable column on the row itself - there is no existing append-only "change history" table anywhere in this schema today. A genuine reschedule history (who, when, old and new schedule values, on every reschedule) would need a new table and a new write path inside `updateLesson`'s schedule-touching branch, intentionally out of scope here - flagged for a future task, not designed in this pass.

---

## 34. Group B Review Fixes: `excludeLessonId` Was Never Actually Sent to the Search, and a Pagination-Limited Student Lookup

Two issues found during review of §33's implementation, both confirmed by measurement/reproduction before fixing, not assumed from the code alone.

### Fix 1: `excludeLessonId` was documented, never implemented - a real, severe bug

§33's `SmartBookingForm` code comments claimed `excludeLessonId` was "threaded into the confirm-time validation" and deliberately not sent to the search. Reviewing the actual code found **no call site anywhere passed it to the search at all** - the comment described an intention, not the shipped behavior. Verified live, step by step, before touching any code:

1. Created a real lesson (09:30-10:30, Saturday-only instructor availability 09:30-14:00, one lesson already on the books) and called the real `findRankedAvailableSlots` directly with the lesson's own `studentId` - **0 slots returned** for the entire day, despite ~3 hours of genuine remaining capacity.
2. Same instructor/day/duration, a **different** student - 2 real slots returned, confirming the day had real capacity and the zero result above wasn't a scheduling-window artifact.
3. Root cause: `findAvailableSlots`'s student-lessons query (`WHERE enrollment_id IN (... student_id = $1 ...) AND status NOT IN ('cancelled', 'no_show')`) has no exclusion for the lesson being rescheduled, so it still counts as "the student's lesson that day." At the tenant default `maxLessonsPerStudentPerDay = 1`, the day-skip check (`studentLessonsToday.length >= maxLessonsPerStudentPerDay`) then **hides the student's entire day**, not just the lesson's own overlapping window - a more severe failure mode than a simple self-overlap would have been. **Rescheduling a lesson to a different time on the SAME DAY was effectively impossible** for any tenant at the default daily-limit setting.

**Fixed**: `excludeLessonId` added to `AvailabilityRequest`/`RankedAvailabilityRequest` (backend types) and `FindRankedSlotsRequest` (frontend type), threaded through `findAvailableSlots`'s two lesson queries (instructor-overlap and student-lessons-for-the-day) and `findRankedAvailableSlots`'s "coming from" lessons query (lower severity - only affects proximity-score labeling, but the lesson being rescheduled shouldn't inform where the instructor is "coming from" for its own replacement slot either) and its per-instructor `findAvailableSlots` call, through `availabilityController.ts`'s two handlers, to `SmartBookingForm`'s actual search mutation call (`excludeLessonId: existingLesson?.id`). Re-ran the exact same live reproduction after the fix: the lesson's own student now gets **3 slots**, including the lesson's own exact current slot (09:30-10:30) as a valid option. Confirmed from a real browser (not just the API) via network-request capture that the live app actually sends `excludeLessonId` in the search payload.

### Fix 2: the reschedule student lookup was capped at the first 1,000 students

`Lessons.tsx` resolved the locked reschedule student via `studentsData?.data?.find(s => s.id === reschedulingLesson.studentId)`, where `studentsData` comes from the SAME `studentsApi.getAll(1, 1000)` the page uses for its own table - page 1 of 1000 rows only. On a tenant with more than 1,000 students, a student outside that page would resolve to `undefined`, silently opening `SmartBookingForm` with **no student locked at all** (a free-text search picker) instead of the intended `existingLesson` reschedule mode - a correctness bug that would only surface on a large tenant, exactly the kind of thing worth catching before it ships. Fixed with a dedicated `studentsApi.getById(reschedulingLesson.studentId)` query, scoped to the lesson being rescheduled (`enabled: !!reschedulingLesson`), used in place of the `.find()` lookup - correct regardless of tenant size, and costs exactly one extra request only when Reschedule is actually opened.

### Tests

`schedulingServiceExcludeLessonIdRealDb.integration.test.ts` (new, real-Postgres, same convention as `lessonServiceUpdateRealDb.integration.test.ts`): reproduces the exact live scenario (narrow Saturday-only availability window, one existing lesson, a second control student) as 4 assertions - without `excludeLessonId` the lesson's own student gets zero slots; a different student on the identical instructor/day gets real slots (control, proving the day has real capacity); with `excludeLessonId` the lesson's own student gets real slots including the lesson's own current slot; and `findAvailableSlots` (the function `findRankedAvailableSlots` calls per-instructor) honors `excludeLessonId` directly too. Confirmed to fail on exactly the 2 `excludeLessonId`-present cases when the fix was temporarily reverted (via `git stash`) - the 2 "without" cases still passed, correctly distinguishing "the bug is real" from "the test is just broken." `SmartBookingForm.test.tsx` gained a frontend-side pair: confirms `excludeLessonId` is sent during reschedule, and confirms it's `undefined` (never a stray always-on value) for a plain "Book again" search. `Lessons.hostileClock.test.tsx` gained a test confirming the reschedule flow locks and displays the correct student even though its `studentsApi.getAll` mock always returns an empty list (simulating "not on the loaded page") - confirmed to fail with the student-lookup fix temporarily reverted.

---

## 35. Lesson-Edit-Redesign, Group C: `LessonDetailsPanel` Replaces `LessonModal`

Final group of the lesson-edit-redesign. `LessonModal.tsx` and its test file are **removed entirely**, replaced by a new `LessonDetailsPanel.tsx` - not kept alongside it. §31 had already flagged `LessonModal`'s create path as unreachable from the UI (`Lessons.tsx`'s "Add Lesson" opens `SmartBookingForm`, not `LessonModal`) and confirmed every call site of `handleEdit`/`handleViewLessonFromWeekly` (the only two places that ever open it) always passes a real, non-null `lesson` - there was no live caller left that needed the create branch, so there was nothing worth preserving by keeping the file around.

### What `LessonDetailsPanel` does

Edit entry point for an **existing** lesson's non-schedule fields only (never the kind of lesson, §119): `cost`, `pickupAddress`, `vehicleId`, `notes`, `lessonNumber`, plus the read-only `deDiscountApplied` auditability line ported verbatim from the old `LessonModal.tsx`. Student, instructor, date, and time are **read-only display**, never editable here - moving a lesson to a new time/instructor goes through the Reschedule button (added by Group B), which hands off to `SmartBookingForm`'s `existingLesson` mode entirely. `vehicleId` is the one editable field here that's still schedule-relevant per `lessonService.ts`'s `touchesSchedule` gate (changing it re-runs the full conflict check server-side) - the panel has no client-side pre-check for that, it just surfaces the server's rejection via the same `submitError`/`getConflictMessage` pattern every other field here already uses, same as how the Group A-era `LessonModal.tsx` handled its own server-side conflicts.

Status transitions reuse `StatusMenu` unchanged (confirmed in §33's planning to be pure/presentational, no API calls of its own) as the trigger wrapping a small status badge; the panel wires it straight to `Lessons.tsx`'s already-existing `handleComplete`/`handleNoShow`/`handleCancel` handlers (passed down as props) rather than duplicating their `window.confirm`/toast/`invalidateAllLessonQueries` logic.

### Student/instructor resolved by id, not the capped page-level list

Following the exact same reasoning as §34's reschedule-student fix: `Lessons.tsx`'s own `studentsData`/`instructorsData` (used for its table) are capped (`getAll(1, 1000)`/`getAll()`), so a `.find()` lookup against them could silently resolve to nothing for a student/instructor outside that page on a large tenant. `LessonDetailsPanel` instead calls `studentsApi.getById(lesson.studentId)`/`instructorsApi.getById(lesson.instructorId)` directly, scoped to the one lesson being viewed - correct regardless of tenant size, and still cheaper than the capped lists it replaces (one row each, not up to 1000).

### Data needs (confirms §33's planned sizing)

Per edit-panel open: **1 student-by-id + 1 instructor-by-id + 1 vehicles-list request** - no students list, no instructors list, no lessons list of any kind. The lesson itself is already held by the caller (`Lessons.tsx`'s own table query), no separate fetch. A dedicated frontend test (`LessonDetailsPanel.test.tsx`) asserts exactly these three calls happen and nothing else.

### Where this lives in the UI

`Lessons.tsx`'s existing `handleEdit`/`isModalOpen`/`selectedLesson` wiring now renders `LessonDetailsPanel` instead of `LessonModal` - `isModalOpen && selectedLesson` (the `selectedLesson` guard matters now that there's no create branch to fall back to). The panel's Reschedule button calls `onReschedule`, which closes the details panel and opens the existing Group B reschedule flow (`handleReschedule`) - `canReschedule` is `isRescheduleEligible(selectedLesson)`, the same tenant-time eligibility check the table-row Reschedule buttons already use, so the details panel and the table rows can never disagree about whether a given lesson is reschedulable.

### Tests and live verification

`LessonDetailsPanel.test.tsx` (new): confirms the exact request scope above; confirms no `studentId`/`instructorId`/`date`/`startTime`/`endTime`/`duration` select or input renders anywhere, while `vehicleId`/`cost`/`pickupAddress`/`notes` do; confirms the submit payload contains only the details-only fields (confirmed to fail with the exact expected symptom - a stray `studentId` in the payload - when temporarily reverted); confirms the Reschedule button's presence is driven by the `canReschedule` prop and calls `onReschedule` with the full lesson object; confirms `StatusMenu` wiring calls `onComplete`/`onNoShow`/`onCancel` with the lesson id, and that the status trigger is disabled for a non-`scheduled` lesson. Live-verified against the real running app in both themes (`frontend/e2e-screenshots/lesson-details-panel.spec.ts`) - screenshots confirm the student/instructor resolve to real names, the read-only schedule summary and status badge render correctly, and no `studentId` `<select>` exists anywhere (the structural check this spec asserts). Separately confirmed live with a genuinely future lesson that the Reschedule button appears, and that clicking it correctly opens `SmartBookingForm` with the student locked and the instructor/pickup/duration pre-filled from the lesson being rescheduled - the full Group B + Group C integration working together, not just each piece in isolation.

---

## 36. `LessonDetailsPanel` v2: Summary-First Redesign

> How the window looks and what stands where is §133, part 3, now: "Balance" and "More details" are its words. What is loaded, saved and allowed is still as here and in §37 and §38.

Full redesign of §35's `LessonDetailsPanel`, not an incremental change - "a quick-reference summary first and an edit form second. The owner opens a lesson to answer 'who, where, which car, what happened last time,' not to edit fields." The old field-first layout (status badge as a hidden `StatusMenu` dropdown trigger, edit fields immediately below a thin schedule summary) is replaced top-to-bottom.

### New layout

1. **Header** - student's full name + status badge (now display-only, not a `StatusMenu` trigger), subtitle = date, time range, and duration. Close (X) at the right.
2. **Read-only summary grid** (2 columns) - Phone (`tel:` link), Instructor, Pickup (with a Google Maps search link), Vehicle, Progress, Payment.
3. **"Last lesson" note** - the student's most recent previous *completed* lesson's notes and date, hidden entirely when there is none.
4. **Action row** (scheduled lessons only) - Reschedule on the left (`canReschedule`), Complete/No-show/Cancel on the right as plain visible buttons - not a hidden dropdown.
5. **Editable section** - Notes first, then Pickup Address and Vehicle side by side.
6. **Collapsed-by-default "Admin details"** - Lesson Number, Cost (with the `deDiscountApplied` line and a note that editing cost does not update treasury/payments).
7. **Footer** - Close and Save changes.
8. **Terminal lessons** (completed, cancelled, no_show) - no action row; everything read-only except Notes. Cancelled shows "Book Again" (never un-cancels in place, same reasoning as §33/§34).
9. Student name renders from a `Skeleton` placeholder while loading, not a "Loading..." text flicker.

### Progress and Payment were NOT skipped

The spec that commissioned this redesign anticipated these might need to be omitted "if not cheaply available." Investigation found both ARE cheaply available with zero new network requests: `enrollmentService.ts`'s `attachProgressAndPayments` (called from `getEnrollmentsForStudent`) already attaches a `progress` (`StudentProgress`) and `paymentSummary` (`EnrollmentPaymentSummary`) object onto **every entry** in the `enrollments` array that `studentsApi.getById` returns - the same call this panel already made in §35 for the student's name. The one correctness pitfall: `Student.progress` (top-level) is derived by `studentService.ts`'s `getStudentById` from the student's "display" `driver_training` enrollment (active, else most-recently-completed, else most-recently-updated) - **not necessarily the specific enrollment a given lesson belongs to**. Using it directly would show the wrong enrollment's progress for a lesson tied to an old or different enrollment. The panel instead resolves `lesson.enrollmentId` against `student.enrollments` and reads that one entry's own `.progress`/`.paymentSummary` - correctly scoped to the lesson being viewed, regardless of which enrollment the student happens to be actively displaying elsewhere. This required adding `enrollmentId` to the frontend `Lesson` type (`frontend/src/types/index.ts`) - already present on the backend type and already selected via `l.*` in every lesson query, just missing from the frontend's mirror of the shape.

Both fields are omitted from the grid individually (not the whole panel) when the lesson's own enrollment has no `progress`/`paymentSummary` data - e.g. a non-`driver_training` program type, or an enrollment predating payment tracking.

### "Last lesson" note: a new, deliberately narrow backend lookup

`lessonService.getLastCompletedLessonNoteForStudent(tenantId, studentId, excludeLessonId)` (new) - a single-purpose query (`status = 'completed' AND id != excludeLessonId`, `ORDER BY date DESC, start_time DESC LIMIT 1`, selecting only `date`/`notes`) backing a new route, `GET /lessons/student/:studentId/last-completed-note?excludeLessonId=<id>` (placed before the general `/lessons/student/:studentId` route, same ordering requirement as the existing `most-recent` route), and a new frontend client method, `lessonsApi.getLastCompletedNoteByStudent`.

Deliberately **not** a reuse of the existing `getMostRecentLessonForStudent`/`lessonsApi.getMostRecentByStudent` (which powers "Book again" prefill): that lookup has no status filter and no exclusion, so reusing it here would have surfaced the lesson currently being viewed, or a future scheduled one, instead of a genuinely past completed lesson's notes. Live-verified against the real dev database (temporarily inserting, then removing, a second completed lesson for an existing student) before writing any frontend code: confirmed the endpoint returns `{ date, notes }` for the student's prior completed lesson, returns `null` when excluding the only completed lesson a student has, and returns `null` for a student with no lessons at all.

### Per-open query count

Still **4 requests per panel open**, same request shapes as §35 plus the one new "last lesson" lookup: `studentsApi.getById` (also supplies `enrollments[].progress`/`.paymentSummary` for free), `instructorsApi.getById`, `vehiclesApi.getAll()`, `lessonsApi.getLastCompletedNoteByStudent`. Still zero tenant-wide lists. `LessonDetailsPanel.test.tsx`'s request-scope test asserts exactly these 4 calls and nothing else.

### Status actions are no longer a hidden `StatusMenu` dropdown

§35's status badge wrapped `StatusMenu` as a click-to-open dropdown trigger. The v2 action row renders Complete/No-show/Cancel as plain, always-visible buttons (scheduled lessons only), reusing the same `onComplete`/`onNoShow`/`onCancel` handler props `Lessons.tsx` already passes down (each handler already owns its own `window.confirm` dialog and `invalidateAllLessonQueries` call, unchanged) - `StatusMenu.tsx` itself is no longer used by this panel, though it remains in place for its other existing callers.

### Discoverability fix: completed/no_show lessons had no visible row action at all

Found while live-testing this redesign, not part of the original spec: `Lessons.tsx`'s row/card action rendering only ever showed an Edit button for `status === 'scheduled'`, and "Book Again" for `status === 'cancelled'` - a `completed` or `no_show` row's hover actions rendered nothing, and the card view's action row literally printed "No actions available." The row/card's own `onClick={() => handleEdit(lesson)}` already opened `LessonDetailsPanel` regardless of status (confirmed by reading both render paths directly), so this was a pure discoverability gap, not a missing code path - a completed lesson was already one click away on the row itself, just with no visible affordance saying so. Fixed by adding a small "View" button (eye icon) alongside the row/card's existing actions for `completed`/`no_show`, opening the same panel the row click already did. `cancelled` keeps "Book Again" only; `scheduled` is unchanged.

### Tests and live verification

`LessonDetailsPanel.test.tsx` rewritten for the new layout: summary-grid content (phone `tel:` link, instructor, pickup maps link, vehicle, Progress/Payment from the lesson's own enrollment), the "Last lesson" note's presence/absence, Admin details collapsed by default, the action row rendering only for scheduled lessons (Reschedule gated by `canReschedule` independently of Complete/No-show/Cancel), terminal lessons read-only except Notes (asserted for both `completed` and `no_show`, and that the submit payload for a terminal lesson is `{ notes }` only), Book Again on cancelled lessons, and the per-open request-scope count above. A new `Lessons.test.tsx` covers the discoverability fix: a completed/no_show row renders a "View lesson" button that opens the panel, "No actions available" no longer renders anywhere, and a cancelled row still shows "Book Again" rather than "View." Live-verified against the real running app and real dev database in both themes for a scheduled (future, reschedule-eligible), a completed (with a prior completed lesson for the same student, to exercise the "Last lesson" note), and a cancelled lesson - `frontend/e2e-screenshots/lesson-details-panel-v2.spec.ts` (replaces §35's single-state screenshot spec, which only ever covered the scheduled/edit case).

---

## 37. `LessonDetailsPanel` Follow-Ups: "Last Lesson" Ordering, Validation, Polish

Two rounds of fixes on top of §36's redesign, before it reached `main`.

### "Last lesson" could show a note from the FUTURE relative to the lesson being viewed

§36's `getLastCompletedLessonNoteForStudent` excluded only the viewed lesson's own id - it had no constraint that the result be chronologically *before* the lesson being viewed, so opening an older completed lesson could show a later completed lesson's note, which reads as "what happened last time" but is actually describing something that hadn't happened yet relative to the lesson on screen. Fixed by looking up the viewed lesson's own `date`/`start_time` server-side first (by `excludeLessonId`, tenant-scoped - never trusted from the caller), then requiring the candidate row to satisfy `(l.date, l.start_time) < ($viewedDate, $viewedStartTime)` - a row-value comparison that correctly breaks same-day ties on `start_time` too. Proven via a new real-Postgres integration test (`lessonServiceLastCompletedNoteRealDb.integration.test.ts`): opening an older completed lesson never surfaces a later one's note (even when a later one exists), a same-day tie resolves to the earlier `start_time`, and a lesson with nothing before it shows nothing. Reverting the fix and re-running confirmed 3 of 4 cases fail with exactly the expected symptom first.

### `excludeLessonId` was never shape-checked

The existing `validateUUID` middleware only ever reads `req.params` - it has no way to validate `excludeLessonId`, which arrives as a query string value (`?excludeLessonId=<id>`), so a malformed value previously reached `lessonService` as a raw string and would have surfaced as an unhandled 500 from Postgres rejecting the parameter, not a clean 400. Added `validateUUIDQuery` (same `isValidUUID` check, reading `req.query` instead) and wired it onto the route alongside the existing `validateUUID('studentId')`.

### Polish pass (post-screenshot-review)

Four small fixes found by reviewing the §36 screenshots themselves:

1. **Duration formatting** - the subtitle showed the raw Postgres numeric string unconverted (`"120.00 min"`). A new `formatDuration` helper coerces to a number and renders whole-hour durations as `"2 hours"`/`"1 hour"`, anything else as whole minutes (`"90 min"`) - never a decimal.
2. **Progress wording was actively misleading** - `progress.lessonsCompleted` was being labeled `"Lesson N of M"`, which reads as "this lesson is #N in the sequence." It isn't - `lessonsCompleted` is just the completed-count-so-far, so an upcoming or cancelled lesson always showed `"Lesson 0 of 3"` regardless of where it actually falls. Fixed to use the lesson's own `lessonNumber` field (already on the lesson row, zero new requests) for the `"Lesson N of M"` phrasing ONLY when it's actually set - `lessonNumber` is a plain optional field, not auto-assigned at booking time, so it's frequently null. Otherwise falls back to the honest `"N of M completed"` wording, which is correct regardless of this lesson's position. *Since §122 only an adult's panel says "of M"; where hours are counted it says "Lesson 3" and "4 of 6 hours done".*
3. **Payment relabeled "Enrollment balance"** - the cell showed the enrollment's running totals (`totalPaid`/`outstandingBalance`), not anything about this specific lesson's own cost, and "Payment" invited reading it as the latter.
4. **Payment cell hidden entirely when `paymentStatus === 'unknown'`** - previously rendered a bare "Unknown" label with no other information, which is not useful enough to take up grid space for.

All four verified via the re-captured `lesson-details-panel-v2-*` screenshots (scheduled shows "2 hours" and "Lesson 1 of 3" - this fixture has a real `lessonNumber`; completed shows "1 hour" and "2 of 2 completed" - no `lessonNumber` on that fixture; cancelled shows "0 of 3 completed" and no Payment/Enrollment-balance cell at all, since that fixture's `paymentStatus` is `unknown`).

---

## 38. "Lesson #4 of 3": Reschedule Inflating `lessonNumber`, and Every "N of M" Site Auditing That Assumption

### The bug

Rescheduling a lesson could silently inflate its stored `lessonNumber` past the student's actual `hoursRequired`-derived estimate, which then showed as a nonsensical `"Lesson #4 of 3"` everywhere that number got displayed - the Google Calendar event description, the ICS feed description (both built from the same shared `calendarFeedService.buildLessonEventContent`), the lesson invite email, and `LessonDetailsPanel`'s Progress cell.

### Root cause: `SmartBookingForm`'s auto-suggest ran in reschedule mode too, and overwrote the stored number

`SmartBookingForm/index.tsx`'s lesson-number auto-suggest effect computed `completedOrScheduled.length + 1` from `studentLessons` with no gate for reschedule mode. The lesson being rescheduled is itself still `status: 'scheduled'` at the moment this effect runs (status only changes via Complete/No-show, never during a reschedule), so it counted *itself* in that total - always suggesting one number higher than it should. Separately, `scheduleFields` (the object sent to the server) included `lessonNumber: lessonNumber || null` unconditionally, and reschedule mode sent that exact object as the update payload - overwriting the lesson's already-correct stored number with the inflated suggestion on every single reschedule, not just occasionally.

Fixed both halves: the auto-suggest effect now returns immediately when `isReschedule` is true (nothing to suggest - the stored number stays whatever it already was), and `lessonNumber` is now only added to the payload on the create branch, never the reschedule branch. Reschedule's `updateLesson` call omits the key entirely, so the server-side value is simply never touched.

### Every other "N of M" site built from `lessonNumber`, audited

Grepped the whole repo for `lessonNumber`/`lesson_number` and checked each result for an "N of M"-style string construction (as opposed to a plain field read, a column selection, or an unrelated pagination count like `Lessons.tsx`'s `"{filteredLessons.length} of {data.pagination.total} lessons"`, which is not `lessonNumber`-derived at all):

- **`calendarFeedService.ts` (~line 199, `buildLessonEventContent`)** - the ONE shared description-builder behind both `generateICSFeed` (the ICS subscription feed) and `googleCalendarSyncService.ts`'s real Google Calendar sync (`googleCalendarSyncService.ts` imports `buildLessonEventContent` directly - it has no separate description-building code of its own). Printed `Lesson #N of estimatedTotal` (`estimatedTotal = Math.max(3, Math.ceil(hoursRequired / 2))`, a rough estimate, not a hard cap) unconditionally. Fixed: prints `"of M"` only when `N <= M`, otherwise just `"Lesson #N"`.
- **`lessonInviteService.ts` (~line 82, the invite email's ICS description)** - the exact same bug, independently: `Lesson: N of estimatedTotalLessons` (`Math.ceil(hoursRequired / 2)`, no floor this time) with no `N <= M` guard. The function already had an `else if (data.lessonNumber)` fallback to the bare `"Lesson: #N"` form for the no-`hoursRequired` case - extended that same fallback to the N-exceeds-M case too, rather than inventing new wording. *Since §122 the total uses the school's standard lesson length instead of 2 hours.*
- **`LessonDetailsPanel.tsx`'s Progress cell (§36/§37)** - already uses `lesson.lessonNumber` for `"Lesson N of M"` (added in §37's polish pass, which predates this fix). Same missing guard: `lesson.lessonNumber <= progress.lessonsRequired` now gates whether `"of M"` prints, falling back to the bare `"Lesson N"` form otherwise.
- **`ConfirmStep.tsx`'s lesson-number `<select>`** - a plain numeric input field, no "N of M" string built anywhere in it. Not a site of this bug.
- Everywhere else `lessonNumber`/`lesson_number` appears in the codebase (`types/index.ts`, `lessonService.ts`'s column list, various test fixtures) is either a type declaration, a column selection, or test data - not a description-building site.

### Existing stored numbers are not rewritten

This fix only prevents the number from being inflated or displayed nonsensically going forward - it does not backfill or correct any `lessonNumber` value already inflated by the bug before this fix landed. If a tenant has a lesson whose stored `lessonNumber` is already wrong, it can be corrected by hand via `LessonDetailsPanel`'s Admin details section (the plain numeric field, unaffected by this fix).

### Tests

`SmartBookingForm.test.tsx` gained a regression test asserting the reschedule-mode `updateLesson` payload has no `lessonNumber` key at all (confirmed to fail with the key present when the fix was temporarily reverted). `calendarFeedService.test.ts` and `lessonInviteService.test.ts` each gained a pair of tests - `N <= M` prints the full `"of M"` form, `N > M` prints the bare `"#N"`/`N` form with no `"of"` - both confirmed to fail against the reverted code with the exact `"N of M"` string still present. `LessonDetailsPanel.test.tsx` gained the matching `N > M` case alongside its existing `N <= M` test from §37.

---

## 39. Payments Phase 1: Period Reporting, Credit Balances, Receipts, CSV Export

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

Additive-only reporting layer on top of the existing payments system. No migration, no change to how payments are created, refunded, or deleted. All new read logic lives in a new file, `backend/src/services/paymentReportingService.ts`, which imports no write function from `paymentService.ts` - nothing in this phase can accidentally touch a write path.

### Overpayment was silently hidden - `creditBalance` added alongside, not instead of, `outstandingBalance`

`computePaymentSummary` (`enrollmentService.ts`) already clamped `outstandingBalance` at `Math.max(0, totalCost - totalPaid)`, which is correct for the "do they owe money" question but silently discarded the overpayment case entirely - a family that pays for two lessons and books exactly two looked identical to a family that simply owes nothing. Added a second field, `creditBalance = Math.max(0, totalPaid - totalCost)`, computed in the same place from the same `totalCost`/`totalPaid` values, `null` under the exact same "cost not computable" condition `outstandingBalance` already uses. **`outstandingBalance`'s and `paymentStatus`'s existing values and conditions are completely unchanged** - this is a pure addition. `combinePaymentSummaries` (`studentService.ts`), which sums a student's BTW+DE enrollment summaries, sums `creditBalance` the same null-propagates-only-when-neither-computable way it already summed `outstandingBalance`.

`totalCost` itself is still derived exactly as before: `enrollment.totalCost` override if set, else the sum of non-cancelled lesson costs, else `null` (zero lessons). An override always wins over the lesson sum - this means a family on a fixed package price will show `creditBalance: 0` immediately on full payment even before any lesson exists, while a family with no override sees credit fall lesson-by-lesson as they get booked. Both are correct for their respective billing model; which one a given enrollment uses is simply whether `total_cost` is set.

### `backend/src/services/paymentReportingService.ts` - period summary, who-owes-you, receipt data, CSV rows

Four read-only functions, each tenant-scoped by a required `tenantId` parameter passed straight into every query's `WHERE tenant_id = $1`:

- **`getPaymentPeriodSummary(tenantId, start, end)`** - `collected`/`refunded` (sum + count of `confirmed`/`refunded` payments by `date` in range), `collectedByMethod` (same range, grouped by `payment_method`), and `outstanding`/`credit` computed **tenant-wide, not period-scoped** (a balance is a point-in-time fact, not something that resets at a period boundary) via a CTE joining per-enrollment lesson-cost sums and payment sums, applying the identical `GREATEST(0, total_cost - total_paid)` / `GREATEST(0, total_paid - total_cost)` logic as `computePaymentSummary`, aggregated directly in SQL across every enrollment in one query rather than looping `computePaymentSummary` per enrollment in application code.
- **`getWhoOwesYou(tenantId)`** - enrollments with positive outstanding AND at least one `completed` lesson, joined with the oldest unpaid completed lesson's date and the most recent confirmed payment (`DISTINCT ON (enrollment_id)`, by date, then `created_at`, then id). See "age bucket derivation" below.
- **`getPaymentReceiptData(tenantId, paymentId)`** - everything the receipt page and history-modal receipt icon need, computed fresh at read time (not frozen at payment-creation time): payment fields, receipt number, enrollment program type, and the enrollment's current running totals. Returns `null` on no match (controller maps to 404) - never throws for a merely-missing id.
- **`getPaymentsForExport(tenantId, start, end)`** - every payment (all statuses, not just confirmed) in range, for the CSV endpoint.

All money fields are rounded via a local `round2` matching the existing convention; all numeric Postgres columns are coerced with `Number()` before arithmetic, per the project-wide numeric-string rule.

### "Who owes you" age-bucket derivation

Age is measured from the **oldest unpaid completed lesson's date** to today (tenant-resolved `tenantToday`, never server/browser local time), bucketed `0-30` / `31-60` / `61+` days. Rationale: a family paying in installments across many future lessons is not "aging" just because they have a balance - what matters is how long a lesson that has already happened has gone unpaid. An enrollment with zero completed lessons never appears in this list at all, regardless of outstanding balance, since there is nothing yet to call overdue. Each row also carries the date and amount of the family's last confirmed payment, so an installment payer who is current on their plan doesn't read as delinquent next to someone who has truly stopped paying.

### Receipt numbers: UUID-derived, not sequential (interim format)

`backend/src/services/receiptService.ts`:

```ts
computeReceiptNumber(tenantId, paymentId) =
  "BDP-" + sha256(`${tenantId}:${paymentId}`).slice(0, 10).toUpperCase()
```

Deliberately **not** a per-school sequential counter derived from row order or count, because hard delete still exists on payments - sequential numbering from existing rows could shift or reuse a number after a delete. This derivation is pure (same payment id + tenant id always yields the same number), requires no new column and no migration, and is always looked up by `(tenantId, paymentId)` together - never by the short number alone across tenants, since the hash is not guaranteed collision-free across different tenants in isolation. Tested for stability (same input twice) and distinctness (different payment ids, and the same payment id under different tenant ids, both yield different numbers).

**This is explicitly an interim format.** Phase 2 may add a true per-school sequential receipt number as a stored column via a migration; any such change must keep every UUID-derived legacy number permanently valid (receipts already handed to customers cannot be renumbered), not replace this scheme outright.

### "Applied to": enrollment only, never a specific-lesson guess

The payment history modal and the printable receipt show `Applied to: <program type>` plus the enrollment's running totals (total paid, and whichever of outstanding/credit is currently nonzero) - never a claim about which specific lesson(s) a payment covered. Building a FIFO or date-proximity heuristic to guess lesson-level allocation was deliberately rejected: a guess would render as fact on a receipt and in the permanent payment history, and these records are headed toward the ledger, where "which lesson this paid for" would need to be either true or absent, not inferred.

**Finding, recorded here per instruction:** `payments.related_lesson_ids` (uuid[]) and `payments.invoice_id` (uuid) already exist as columns but are read and written nowhere in the application - confirmed by a full-codebase grep before this phase began. Neither is touched in this phase. **Phase 2 design question:** record real payment-to-lesson links at the moment a payment is entered (not inferred after the fact), to be designed together with the append-only/BSV ledger work rather than bolted onto the existing mutable columns.

### BSV-readiness note

Per `docs/BLOCKCHAIN.md`'s established groundwork-only pattern (a deterministic hash of lifecycle facts computed now, paired with a permanently-`NULL` txid column, no wallet/network call), the fixed, documented field list a future payment-record hash would cover is:

- `amount`
- `date`
- `payment_method`
- `enrollment_id`
- receipt number (the `computeReceiptNumber` output, since it is itself already a deterministic function of `tenant_id` + `payment_id`)

**Explicitly excluded, permanently:** student/guardian names, free-text notes, or any other personal data - matching `docs/BLOCKCHAIN.md`'s existing `completion_hash` convention of hashing only internal ids, lifecycle enums, numbers, and dates.

Nothing in this phase's receipt or CSV design assumes a payment can be edited after creation - the receipt and export both read the payment's current row state at request time and contain no cached/frozen snapshot that a later edit would desynchronize from. `LedgerService`/`BSV_ENABLED` are untouched; this phase added no new ledger action and does not call `walletService`/`treasuryService`.

The BSV agent docs at `docs.bsvblockchain.org` (the "Set up your AI" section asked for by the task) were checked and found to contain no AI-agent-specific setup content at the time of this review - only generic SPV and data-model reference pages. No action item resulted from that site; `docs/BLOCKCHAIN.md`'s own existing groundwork pattern remains the only applicable guidance, and this phase follows it as described above.

### `tenantWeekBoundaries` extraction

`tenantService.getTenantNow`'s week-start/week-end calculation was inlined directly in that function. Extracted to `backend/src/utils/tenantTime.ts` as `tenantWeekBoundaries(timezone, reference)` so the new period-summary "This week" chip (via the existing `DateRangeFilter` component, reused as-is) and `getTenantNow` share one implementation instead of two. Behavior unchanged - verified via a cross-check test asserting `tenantWeekBoundaries`'s output matches `getTenantNow`'s own `weekStart`/`weekEnd` for the same inputs.

### Endpoints

All four are `GET`, role-gated to owner/admin/staff (`requireRole('owner', 'admin', 'staff')`, applied per-route like the rest of `paymentRoutes.ts`), tenant-scoped via `getTenantId(req)`:

- `GET /payments/period-summary?start=YYYY-MM-DD&end=YYYY-MM-DD`
- `GET /payments/who-owes-you`
- `GET /payments/:id/receipt`
- `GET /payments/export?start=YYYY-MM-DD&end=YYYY-MM-DD` - returns `text/csv` with `Content-Disposition: attachment`, columns: date, student, amount, method, status, reference, receipt number, and last `For` ("No-show fee" or "Late-cancellation fee" on a fee's payment, its refund and its void; empty for lessons or a course, §67). Not wrapped in the `{success, data, message}` envelope, since the response body is the file itself.

`start`/`end` are validated by a new `validateDateRangeQuery` middleware (`backend/src/middleware/validate.ts`) - unlike the existing `validateDateRangePair`, both parameters are **required** here (there is no "all time" mode for these endpoints at the route layer; the frontend substitutes a tenant-resolved "this month" range when the user's own filter preset is unset). **Superseded by §98:** both endpoints now also accept an explicit `all=true`, and the frontend no longer substitutes this month.

### Frontend

- `PaymentPeriodSummaryPanel` reuses the existing `DateRangeFilter` component directly (already tenant-timezone-aware with Today/This Week/This Month/Custom/All Time presets) rather than building new chips.
- `WhoOwesYouList` takes an `onSelectStudent` callback rather than navigating to a student-detail route, because no such route exists in this app (`/students` is list-only) - the callback opens the existing `PaymentHistoryModal` instead.
- The printable receipt page (`PaymentReceiptPrintPage` / `PaymentReceiptDocument`) follows the existing `CertificatePrintPage` / `CertificateDocument` pattern exactly: a bare page outside `AppLayout`, auto-fires `window.print()` once data loads, opened via `window.open(url, '_blank', 'noopener')` from a receipt icon button in `PaymentHistoryModal`.
- Per-student "Paid, not yet scheduled" (`creditBalance`) is shown in both the student table and card views only when positive.
- CSV export is a plain `Blob` + `URL.createObjectURL` + anchor-click download, matching `StudentModal.tsx`'s existing transcript-download precedent - no new dependency.

### Review fixes: Outstanding figure disagreement, CSV formula injection, thousands separators, default period

Four fixes found on a fresh-clone review, after the build above was functionally complete.

**Why the two "Outstanding" cards disagreed.** The page had always summed `student.paymentSummary.outstandingBalance` across `getAllStudents`' own result (`studentService.ts`), which excludes archived students (`archived_at IS NULL`). The new period panel's `getPaymentPeriodSummary` (`paymentReportingService.ts`) instead summed `GREATEST(0, total_cost - total_paid)` directly across every `enrollments` row tenant-wide, with no join to `students` at all - archived or not. A seeded archived student (Jack Sullivan) with a $150 unpaid enrollment was counted by the new panel ($2,490.00) but not by the page's own total ($2,340.00), confirmed against the real dev database as the exact source of the $150 gap. Fixed by joining `students` and filtering `archived_at IS NULL` in both `getPaymentPeriodSummary`'s balances CTE and `getWhoOwesYou` (which had the identical gap - an archived student's enrollment could otherwise appear in a live "who owes you" worklist). One scope, one number, going forward.

Given the two cards could now never disagree, the older "Total Outstanding" card was removed rather than kept as a second computation of the same figure - a future change to either computation would otherwise risk re-introducing silent drift. "Collected This Month" was kept (it is genuinely different information - always this fixed calendar month, with its own month-over-month trend the period panel doesn't have, independent of whatever period chip is currently selected) and relabeled "Collected This Calendar Month (fixed, not the period chip above)" to make that independence explicit rather than implicit.

Deliberately NOT changed: `getPaymentsForExport` (CSV) and `getPaymentReceiptData` (a single receipt) stayed unfiltered by archived status - a CSV export of historical payments and a lookup of one specific payment are both legitimately about records that already happened, regardless of whether the student is archived today.

**CSV formula injection.** A student name or reference number is free text a user controls; a value starting with `=`, `+`, `-`, `@`, a tab, or a carriage return executes as a formula when the exported CSV is opened in Excel/Sheets/LibreOffice. Fixed by a new pure helper, `backend/src/utils/csvFormatting.ts` (`neutralizeFormulaInjection`/`csvCell`), prefixing a single quote whenever the first character is dangerous, applied before the existing RFC 4180 comma/quote/newline escaping (the two must compose, not substitute for each other). Extracted out of `paymentController.ts`'s previously-inline `csvEscape` into its own file specifically so it is directly unit-testable without standing up the full route/DB-mock path.

**Thousands separators.** A new shared `frontend/src/utils/moneyFormat.ts` (`formatMoney`, via `Intl.NumberFormat`) replaced every hand-rolled `` `$${n.toFixed(2)}` `` across the Payments page and its payment-related components (`Payments.tsx`, `PaymentModal.tsx`, `PaymentHistoryModal.tsx`, `PaymentPeriodSummaryPanel.tsx`, `WhoOwesYouList.tsx`, `PaymentReceiptDocument.tsx`). The CSV export's own numeric cells are deliberately NOT run through this formatter - they stay plain decimal numbers, since a spreadsheet import needs `2490.00`, not a display string containing a comma.

**Default period.** `periodRange` now promotes itself from the initial `'all'` preset to `'this_month'` (tenant-resolved month boundaries) the moment `tenantNow` loads - a one-time default (tracked by a `defaultPeriodApplied` flag) rather than a value that keeps reasserting itself once the user picks a different chip. "All Time" remains a selectable preset, unchanged.

---

## 40. Payments Actions: Record Payment From History, Summary Strip, Row-Level Actions, "Who Owes You" Fetch-by-id Fix

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

Before this task, clicking a "Who owes you" row or a student's history icon opened `PaymentHistoryModal` - read-only, with only a Close button. The owner could see a balance but not act on it. This task adds the missing actions, without touching `PaymentModal`'s own create-payment logic at all (every pre-fill/validation/submit behavior there is reused exactly as it already existed).

### `PaymentHistoryModal`: "Record payment" button, summary strip, contact links, student record link

- **Header "Take a payment" button** (`onRecordPayment?: () => void`, optional - omitted entirely in a context with no payment-recording ability, rather than every caller passing a no-op). `Payments.tsx`'s own `handleRecordPaymentFromHistory` closes the history modal and opens the existing `PaymentModal` for the *same* `selectedStudent` - `PaymentModal`'s own pre-existing pre-fill effect (amount defaults to `outstandingBalance`, editable) needed no changes at all, since it already keys off whatever `student` prop it's given.
- **Summary strip** (Total Due, Total Paid, Outstanding, and "Paid, Not Yet Scheduled" when `creditBalance > 0`) reads directly from `student.paymentSummary` - the exact same combined (BTW + DE) figure the rest of the Payments page already sums (`studentService.combinePaymentSummaries`). No second calculation was written for this modal.
- **Contact info**: `student.email`/`student.phone` rendered as `mailto:`/`tel:` links - the same direct-field approach `Payments.tsx`'s own table/card views already use (not `Students.tsx`'s `getStudentContactDisplay` guardian-fallback helper, to stay consistent with how this specific page already shows contact info everywhere else on it).
- **"View student record"** (since §111 it opens `/students/:id`; the rest of this point is how it was) calls `onViewStudentRecord(studentId)`, wired in `Payments.tsx` to `navigate('/students', { state: { openStudentId: studentId } })`. `Students.tsx` has no route of its own per-student to link to (its "record" is `StudentModal`, opened via local component state) - this mirrors the existing Dashboard-to-Students `location.state.filter` deep-link convention exactly, just a different state key, rather than inventing a second cross-page navigation mechanism. `Students.tsx` gained one new effect reading `location.state.openStudentId` and calling its own pre-existing `handleSelectSearchedStudent(id)` - the same cached-list-or-fetch-by-id helper the unified search box already used, reused rather than reimplemented.
- **Reserved layout slot for phase 2 refund/void actions**: an empty table column header + cell per payment row, explicitly commented as reserved and not built. No refund or void action, and no delete action, exist anywhere in this change.

### `WhoOwesYouList`: row-level "Record payment" button

Each row changed from a single `<button>` to a `<div role="button" tabIndex={0} aria-label="View payment history for <name>">` (a real `<button>` cannot contain a nested interactive `<button>` - invalid HTML) with its own keyboard handling (Enter/Space) preserved. The nested "Take a payment" `<button>` calls `e.stopPropagation()` before firing `onRecordPayment(row)`, so clicking it never also triggers the row's own `onSelectStudent`. The explicit `aria-label` on the row (rather than relying on computed text-content accessible name) also resolves what would otherwise be an accessible-name collision between the row and its own nested button - both would otherwise match a text/name query containing "Take a payment".

### `handleSelectOwingStudent` silently failing - found and fixed

Previously: `students.find((s) => s.id === row.studentId)` with no fallback - if the "who owes you" row's student wasn't in the already-loaded student list (a real possibility: the two come from independent queries, `getWhoOwesYou` and `getAllStudents`, with no guaranteed overlap), the click did nothing at all, with no error shown.

Fixed via a new `resolveOwingStudent(row)` helper, used by both `handleSelectOwingStudent` (open history) and the new `handleRecordPaymentForOwingStudent` (open payment modal directly): checks the loaded list first (no request), falls back to `studentsApi.getById(row.studentId)` when not cached - the identical "cached-or-fetch" pattern `Students.tsx`'s own `handleSelectSearchedStudent` already used for its unified search box, reused rather than reinvented. On fetch failure, an error toast surfaces the problem (`useToast`/`ToastContainer`, newly wired into `Payments.tsx` - `Lessons.tsx`'s own existing usage was the precedent followed) instead of failing silently a second time.

**Backend gap found and fixed alongside this**: `studentService.getStudentById` never attached a top-level `paymentSummary` at all - only the batched list endpoint (`getAllStudents` -> `attachProgress`) computed one, via `combinePaymentSummaries`. A single-student fetch (exactly what `resolveOwingStudent`'s fallback path calls) came back with `paymentSummary: undefined`, which would have silently broken `PaymentModal`'s amount pre-fill and `PaymentHistoryModal`'s summary strip for any student resolved this way. Fixed by computing the same combined (BTW + DE) `paymentSummary` `getStudentById` already has the ingredients for in memory - from the `enrollments` array it already fetches (each enrollment already carries its own `paymentSummary`, attached by `getEnrollmentsForStudent` -> `attachProgressAndPayments`) - no new query. DE enrollment resolution mirrors `activeDriverTraining`'s own preference order (active, then most-recently-completed, then most-recently-updated) for consistency.

---

## 41. Payments Adjustments: Append-Only Refunds and Voids, Payment Arrangements

Replaces the in-place refund (`payments.status = 'refunded'`, mutating the original row) and the hard `DELETE` on payments with append-only corrections - a refund or void is now always a NEW row in a separate table, and the original payment is never edited or deleted again. This is the first step toward an eventual append-only, BSV-anchored ledger for payments: a blockchain entry can't be edited or deleted after the fact, so the off-chain bookkeeping shouldn't be able to either, even before any chain code exists.

### Schema: `payment_adjustments` (migration `007_payment_adjustments.sql`)

`id, tenant_id, payment_id (FK to payments), adjustment_type ('refund' | 'void'), amount numeric(10,2) > 0, reason_code (closed CHECK-constrained set), note (required only when reason_code = 'other', enforced by a CHECK referencing both columns), created_by, created_at, ledger_hash, ledger_txid`. Indexed on `(tenant_id, payment_id)`.

A database trigger (`reject_payment_adjustments_mutation`, fired `BEFORE UPDATE` and `BEFORE DELETE`) rejects any mutation outright with a clear error - append-only is enforced at the database level, not merely by application-layer discipline, so a future bug or a direct psql session can't silently violate it. Proven against a real Postgres instance, not just asserted: `adjustmentServiceRealDb.integration.test.ts` executes a real `UPDATE`/`DELETE` and asserts both are rejected. Test teardown for this one table necessarily has to `ALTER TABLE ... DISABLE/ENABLE TRIGGER ALL` around its own cleanup `DELETE` - this is test-infrastructure-only; no application code ever does this.

`enrollments` also gained three nullable columns for the "payment arrangement" marker: `payment_arrangement_set_at`, `payment_arrangement_set_by`, `payment_arrangement_note` - a single current-state marker (no append-only requirement given for this one), overwritten on each new `setPaymentArrangement` call rather than keeping a history of prior settings.

**Rollback note** (this repo has no down-migration tooling): the migration file's own trailing comment documents the manual `DROP TRIGGER`/`DROP FUNCTION`/`DROP TABLE`/column-drop sequence, explicitly flagged as an emergency-only path safe only before any real adjustment has ever been recorded - once a refund/void exists, dropping the table destroys a financial correction record that may already be relied on (a receipt shown to a customer, a reconciliation already performed).

### Legacy `status = 'refunded'` rows are never backfilled

A payment the OLD flow already flipped to `status = 'refunded'` before this migration stays exactly as it is - no matching `payment_adjustments` row is ever created for it, and it is never rewritten. Every net-paid calculation (below) already treats it correctly because each one filters to `status = 'confirmed'` - a `status = 'refunded'` row simply contributes `0` to every sum, the same effective result as if it had a full-amount refund adjustment, without ever touching the row. Two places needed an explicit legacy-status check anyway, since they work from a payment's own adjustments list rather than from a tenant-wide SQL filter: `adjustmentService.derivePaymentAdjustmentStatus` and `computeNetPaid` both accept an optional `legacyStatus` parameter, checked first, so a legacy row with zero adjustment rows still derives as `'refunded'`/`netPaid: 0` rather than incorrectly `'paid'`/the full amount.

### Service rules (`adjustmentService.ts`)

`createAdjustment` runs inside a transaction that row-locks the target payment (`SELECT ... FOR UPDATE`) for its duration - the same race-safe pattern `classroomService.joinCohort` already uses for a different "concurrent writers must not exceed a cap" problem. Without this lock, two simultaneous refund requests against the same payment could each read "amount still available: $50" and both insert a $50 refund, adjusting $100 off a $50 payment; the lock makes the second request wait until the first's transaction commits, so its own remaining-amount check sees the first refund's effect. Proven against a real database (not just asserted) in `adjustmentServiceRealDb.integration.test.ts`: two concurrent `createAdjustment` calls requesting more than the payment's remaining amount together are shown to result in exactly one success and one rejection, with the total adjusted never exceeding the payment. The regression-proof discipline was applied here too: temporarily removing `FOR UPDATE` and widening the race window with an artificial delay reproduced the actual double-booking bug (both requests succeeding, $140 adjusted off a $100 payment) before the fix was restored.

Rules enforced inside that same transaction:

- Only a `confirmed` payment can be adjusted - `pending`/`failed`/legacy-`refunded` payments are rejected (400).
- The sum of a payment's adjustments can never exceed its amount.
- A void always adjusts the FULL remaining (unadjusted) amount, computed server-side - any `amount` the caller sends for a void is ignored entirely.
- A refund's amount must be `> 0` and `<=` the remaining amount.
- `reasonCode = 'other'` requires a non-empty `note` (checked both here and by the database's own CHECK constraint - belt and suspenders).

`derivePaymentAdjustmentStatus(paymentAmount, adjustments, legacyStatus?)` computes the DISPLAY status - `'paid' | 'partly_refunded' | 'refunded' | 'voided'` - fresh every time, never stored. `payments.status` itself is left untouched by every function in this file; the old column keeps meaning exactly what it always meant (pending/confirmed/failed, plus the frozen legacy `refunded` value), and the new derived status is a read-time computation layered on top.

### "Net paid" replaces raw confirmed-payment sums everywhere

Before this phase, every balance/credit/reporting query summed `payments.amount WHERE status = 'confirmed'` directly. Now that a confirmed payment can carry adjustments that reduce how much of it actually counts, every one of those call sites instead sums `GREATEST(0, payment.amount - that payment's own total adjusted)` per payment, floored at 0 (a defensive floor - a payment's adjustments can never exceed its own amount, enforced at write time, so this is never expected to bind in practice). Each call site repeats this same small SQL shape inline rather than factoring it into one shared string - this repo's own established convention for a well-documented SQL shape used at a few call sites (see `paymentReportingService.ts`'s own `lesson_totals`/`payment_totals` CTEs, already duplicated across its functions before this phase). Updated call sites: `enrollmentService.attachProgressAndPayments`, `studentService.attachProgress`'s payment-totals query, `paymentService.createPayment`'s DE-enrollment-routing subquery (so a payment whose only prior payment was fully refunded/voided correctly re-opens that enrollment as outstanding again, rather than silently attaching a new payment to a different, already-settled DE enrollment), and all four `paymentReportingService.ts` functions (balances CTE, who-owes-you CTE, receipt data, and the CSV export's per-row net figure).

### Period summary: "refunded" counted by the adjustment's own date

`getPaymentPeriodSummary`'s "Collected" figure stays the gross amount of confirmed payments DATED in the period - a payment refunded later still correctly shows as collected in the period it was actually collected in. "Refunded" now counts by the ADJUSTMENT's own `created_at` date instead, covering both `adjustment_type` values (refund AND void - both return/cancel money the same way for this figure) plus any legacy `status = 'refunded'` row (counted by that payment's own `date` column, since no adjustment row exists for it to carry a separate date). A refund issued today against a payment collected last month is a THIS-period event for reporting purposes - this was an explicit instruction, not an inference.

### CSV export: adjustment lines, formula-injection guard carried through

`getPaymentsForExport` now returns a `rowType: 'payment' | 'adjustment'` discriminated row shape - a refund/void dated within the export's range (by the adjustment's own date, matching the period summary's own rule) appears as its OWN row, never merged into the original payment's row (an adjustment has its own date, reason, and amount that don't fit the payment-row shape without losing information). An adjustment row carries the ORIGINAL payment's receipt number (an adjustment has no receipt number of its own - it corrects a specific payment, identified by that payment's number) and the same student name. The CSV controller's existing formula-injection guard (`csvCell`, from the payments-phase1 fix pass) is applied to every free-text field on both row kinds unchanged - `reasonCode` itself is a closed enum, not free text, so it needs no injection guard.

### "Applied to" receipt, now with adjustment lines and "Net paid"

`getPaymentReceiptData` gained `adjustments: ReceiptAdjustmentLine[]` (this payment's own refund/void lines) and `netPaid` (this payment's own amount minus its own adjustments). The enrollment-level running totals (`enrollmentTotalPaid`/`enrollmentOutstandingBalance`/`enrollmentCreditBalance`) now reflect NET paid across the whole enrollment, same as every other balance figure. `PaymentReceiptDocument.tsx` renders the adjustment lines in red with reason and a bold "Net paid" line ONLY when `adjustments.length > 0` - an unadjusted payment (the common case) renders exactly as it did before this phase, with no empty section and no redundant "Net paid" line equal to the amount already shown. The receipt number itself is never recomputed or changed by an adjustment - it is derived from the payment's own immutable id (see payments-phase1's `receiptService.ts`), unaffected by anything that happens to the payment later.

### Endpoints

- `POST /payments/:id/adjustments` (`{ adjustmentType, amount?, reasonCode, note? }`) - the real endpoint. owner/admin only.
- `POST /payments/:id/refund` - legacy route, kept for backward compatibility, now creates an append-only adjustment via the same `adjustmentService.createAdjustment` instead of flipping status. Requires the same body shape (`amount`, `reasonCode`, `note`) - there is no longer an id-only refund, since an amount and a reason are both required by the new model. owner/admin only (tightened from the prior owner/admin/staff gate).
- `DELETE /payments/:id` - permanently 409s ("Use Void instead - it keeps a permanent record of the correction"), pointing the caller at the real replacement rather than disappearing as a 404. Kept as a route (not removed outright) so an existing client hitting this URL gets a clear, actionable error.
- `POST /enrollments/:id/payment-arrangement` / `DELETE /enrollments/:id/payment-arrangement` - set/clear the arrangement marker. owner/admin only. No booking-rule behavior reads this flag anywhere in this phase - it is purely informational (an amber badge), by explicit scope; that is a separate, future task.
- `GET /payments/student/:studentId` (payment history) now attaches each payment's own `adjustments`, `netPaid`, and `displayStatus` via a batched `adjustmentService.getAdjustmentsForPayments` call - one extra query for the whole list, not N+1.

All adjustment/arrangement write endpoints are gated `requireRole('owner', 'admin')` - a stricter gate than the rest of the payments router's `owner, admin, staff`, per the task's own explicit design decision. Checked server-side from the DB on every request (`requireRole`'s own fresh membership lookup, never the JWT claim), confirmed by `paymentAdjustmentRoutes.test.ts`'s own staff-gets-403 cases.

### Gap found and fixed after initial review: `PUT /payments/:id` could bypass the whole append-only model

A post-merge review of this phase found that `PUT /payments/:id` still let owner/admin/**staff** edit `amount`, `date`, `paymentMethod`, `status`, and `bsvTransactionId` directly on any payment, confirmed or not - including setting `status` straight to `'refunded'` with no adjustment row at all, or lowering `amount` with zero correction trail. This was a real hole in the model this phase otherwise built carefully: everything above assumes a confirmed payment's own row never changes once money has actually moved, and this route was the one place that assumption wasn't yet enforced.

Fixed in `paymentService.updatePayment` by locking exactly those 5 fields (`IMMUTABLE_ONCE_CONFIRMED_FIELDS`) once a payment's status is `confirmed`: any request touching one of them reads the payment first, with its row locked (since feat/payments-locked; the database refuses it too, §73), and 409s with a message pointing at Void/Refund (or, specifically for `amount`, at recording a new payment instead - a wrong amount has no "correct" replacement value to put in its place, only a new payment or a correction). `notes` and `referenceNumber` stay editable regardless of status - they're annotations, not facts about what happened or how much. The check applies **regardless of role** - staff and admin both get 409 identically, since this isn't a permission gap, it's that the field is no longer editable in place by anyone once confirmed. `pending`/`failed` payments are explicitly exempt from the lock: nothing in this codebase has ever used this route to transition them (`markPaymentAsReceived` is the dedicated pending-to-confirmed route), so their prior free-edit behavior is unchanged.

No frontend change was needed beyond deleting the now-dead `paymentsApi.update` method - confirmed via a full search that no component ever called it (the UI has never exposed an edit-in-place form for a payment; `PaymentModal` only creates). Real-database tests (`paymentUpdateImmutabilityRealDb.integration.test.ts`) and mocked route tests (`paymentUpdateImmutability.test.ts`) both prove: staff and admin get 409 on amount/date/paymentMethod/status/bsvTransactionId on a confirmed payment; notes/referenceNumber still update; a pending payment's amount and a failed payment's status can still be corrected; tenant isolation (a payment id from another tenant 404s rather than 409ing, so the existence check never leaks across tenants).

### Frontend

- **`PaymentRowMenu`** - a per-payment row menu (Print receipt, Refund, Void), modeled directly on `StatusMenu.tsx`'s own click-to-open/outside-click mechanics (no shared dropdown primitive exists in this codebase yet). Refund/Void are omitted ENTIRELY (not disabled-but-visible) when the current user lacks `owner`/`admin` or the payment has nothing left to adjust - `useAuth().user.role` is read only to decide what to show; the backend's own `requireRole` check is the real, independently-enforced boundary.
- **`RefundDialog`** - amount defaults to and is capped at the full remaining amount, shows what's already been refunded, a closed reason list, a note required only for "Other", and a plain explanation that the original payment stays on record and this is a new entry showing how the money was returned.
- **`VoidDialog`** - no amount field at all (a void always covers the full remaining amount, stated right on the submit button); explains a void is for a record that shouldn't have been entered this way, with a one-click link to open `RefundDialog` instead when money is actually going back to the family; its own (smaller) closed reason list - Entered by mistake / Duplicate payment / Wrong student / Other.
- **`PaymentArrangementDialog`** - a toggle plus a note, showing who set it and when (`paymentArrangementSetByName`, resolved server-side - see below).
- **`PaymentHistoryModal`** - status chips now read the DERIVED `displayStatus` (Paid/Partly refunded/Refunded/Voided) for a confirmed payment, not the raw `payments.status` column; adjustment lines render as indented sub-rows under their payment (red, with reason and who, via `React.Fragment` grouping); a voided payment's own amount and status chip render struck-through; the header shows an "On a payment arrangement" badge (clickable to edit, for owner/admin) when the student's active enrollment has one set, or a "Set arrangement" button when it doesn't.
- **`WhoOwesYouList`** - a row with an arrangement set shows the amber "Payment arrangement" badge INSTEAD OF the red age-bucket badge (the whole point of the marker is to stop that family from reading as delinquent just because time has passed on an agreed plan); the underlying age-bucket data is still computed and returned by the backend regardless, just not rendered when an arrangement exists.
- `paymentsApi.refund` and `paymentsApi.delete` (the old id-only refund call and the now-permanently-409ing delete call) were removed from the frontend API surface entirely - neither was ever called from any component (both were already dead, reserved-for-later methods), and leaving either in place would invite exactly the wrong call shape being wired up later.

**Backend gap found and fixed alongside the arrangement badge**: `PaymentHistoryModal`'s arrangement dialog needs to show who set the marker, but `student.activeEnrollment` only carried the setter's raw user id, not a resolved name - the dialog originally had to hardcode `setByName: null`. Fixed by resolving the name server-side: `studentService.attachProgress` now does one batched `users` lookup for every enrollment with a marker set in the current page of students (not N+1), and `getStudentById` does a single lookup for its own one enrollment. `getWhoOwesYou` already did this exact same resolve-the-setter's-name join independently (it needed it for its own badge first) - the two are intentionally not factored into one shared helper, since one is a batch-across-many-students query and the other is a batch-across-many-enrollments query with a different join shape.

### BSV-readiness: adjustment hash field list

Matches the existing `enrollments.completion_hash` / `certificates.completion_hash` groundwork-only pattern exactly (see docs/BLOCKCHAIN.md): `receiptService.computeAdjustmentLedgerHash` computes a SHA-256 hash via Node's built-in `crypto` module - no `@bsv/sdk`, no wallet, no network call - stored in `payment_adjustments.ledger_hash` at the same time the row is inserted (computed and written in ONE transaction-scoped INSERT, since the append-only trigger rejects even a same-transaction, same-row UPDATE immediately after inserting it - a naive insert-then-backfill-the-hash approach was tried and rejected during implementation for exactly this reason). `ledger_txid` stays permanently `NULL` until a future session actually anchors it on-chain.

The hashed payload is fixed and documented: **the adjustment id, the payment's own receipt number (itself already a deterministic, non-PII-derived value), the adjustment type, amount, reason code, and created_at.** It explicitly and permanently excludes the free-text note and any name - the same "internal IDs and non-PII scalars only" rule every other hash in this codebase follows.

The BSV AI toolkit README (`github.com/bsv-blockchain/bsv-ai-toolkit`, the task's own pointer) was reviewed before finishing this phase. It documents wiring an AI coding agent to actually broadcast BSV transactions (an MCP server, a `bsv-dev` Claude Code skill/plugin, testnet-first) - it has no content at all on computing or storing hashes of application data ahead of a future broadcast, no database/schema guidance, and nothing about a phased/deferred on-chain-write pattern. Nothing in it contradicts, validates, or otherwise bears on this phase's groundwork-only approach; the existing `docs/BLOCKCHAIN.md` pattern remains the only applicable guidance, and this phase follows it exactly as described above.

---

## 42. Payment History modal layout: sticky Actions column, merged columns, phone-width cards

> There is no table any more. The window is called "Payments" and has a line for each payment on every screen: §133, part 3.

Layout-only fix (no behavior or data change) to `PaymentHistoryModal.tsx`. Its table had grown to 9 columns (Date/Type/Method/Applied To/Amount/Status/Reference #/Notes/Actions) across the three payments-phase1/payments-actions/payments-adjustments phases above, each adding one column independently without re-examining the total - by this point the Actions column (the row menu: Print receipt, Refund, Void) was pushed off the right edge of the modal, requiring horizontal scroll to reach it.

### Column merges

- **Type + Applied To → one "Type" column.** The payment-type label ("Lesson Payment") as the main line, with the enrollment's program type ("Driver Training") as a smaller line underneath when `payment.programType` is present - nothing rendered when it's absent, rather than the old column's own `-` placeholder (the column no longer exists standalone, so there's nothing to placeholder). Still program-level only, never a specific lesson - unchanged from §41's "Applied To" design rationale (no reliable cheap link from a payment to the lesson(s) it covers exists).
- **Reference # + Notes → one "Details" column.** `[referenceNumber, notes].filter(Boolean).join(' - ')`, truncated to a single line via `truncate` + a fixed `max-w-[12rem]`. The full, untruncated text is exposed two ways on the same element: the native `title` attribute (mouse hover) AND `tabIndex={0}` (keyboard focus) - a `title` alone is unreachable without a mouse, which the task's own requirement ("full text on hover/title and keyboard focus") called out explicitly. Shows `-` when both fields are empty, matching the old columns' own per-field `-` fallback.

### Sticky Actions column

`sticky right-0` on the header `<th>` and on every body `<td>` - including the adjustment sub-rows' own placeholder cell, so the column's background stays visually continuous down the whole table rather than showing a gap under indented refund/void lines. Needs an opaque background on every sticky cell, not just `sticky` alone, or scrolled table content shows through underneath it: the header carries `bg-surface2` (matching `thead`'s own background), payment-row cells carry `bg-surface` with `group-hover:bg-surface2` (matching the row's own hover tint, via a `group` class added to the `<tr>`), and adjustment sub-row cells carry `bg-surface2/50` (matching that row's own tint). Verified under genuine horizontal scroll, not just "it happens to fit" - a disposable Playwright check at a deliberately narrow 700px viewport confirmed the column stays pinned and opaque in both row types after scrolling the table fully right.

### Modal width

`max-w-4xl` → `max-w-4xl lg:max-w-6xl`. At `lg` and up this gives enough room for the now-7-column table to fit without horizontal scrolling at both 1280px and 1440px (the two widths the task named) - confirmed live via Playwright screenshots at both sizes, not just by reasoning about the Tailwind scale.

### Phone-width stacked cards

Below `sm`, the table (`hidden sm:block`) is replaced by a parallel stacked-card list (`sm:hidden`) - both render unconditionally and the breakpoint classes alone decide which is visible, rather than a JS viewport check deciding which one to mount. Each card shows the date, type+program, method, amount, status chip, and the row menu together (the row menu is always visible, not hidden behind a tap-to-reveal gesture, since the task required the actions control to always be reachable), with the merged Details line and any adjustment lines indented underneath - the same information the table row shows, not a reduced mobile subset.

Because both renderings exist in the DOM simultaneously (CSS visibility, not conditional rendering), every test and screenshot script touching this component needs to disambiguate which copy it means: tests scope row-menu/dialog interactions to `within(screen.getByRole('table'))` (jsdom doesn't evaluate media-query classes, so both copies are literally present at once regardless of viewport), and the Playwright screenshot spec learned the same lesson with an extra wrinkle - `.first()` alone isn't enough to pick the visible copy, since DOM order (table markup precedes the card list) decides `.first()`'s result independent of which one CSS is actually showing; `.locator('visible=true').first()` is what actually filters to the rendered copy.

### Frontend

- `PaymentHistoryModal.tsx` - see above; `PaymentHistoryModal.test.tsx` gained a dedicated describe block for the sticky column and merged Details column, and every pre-existing assertion that used to target one unambiguous element was re-scoped for the dual-rendering reason explained above.
- `Payments.test.tsx`'s reference-number-visible-in-history test now asserts the reference number appears in the merged Details column rather than a now-removed dedicated "Reference #" header.
- No backend change, no new migration, no API change - this phase touches rendering only.

### Gaps found and fixed after initial review: header overflow at phone width, sticky-cell seam on adjustment rows, PaymentRowMenu clipped by the table's own overflow/sticky context

A review of this phase's first pass found three regressions - two cosmetic, both checked at the exact widths the review named (360px, 390px for the header; both themes for the sticky cell) - and one functional:

- **Header overflow at phone width.** The header was one `flex items-center justify-between` row - the title block on the left, "Set arrangement"/"Take a payment"/close on the right, with no wrap. At 360-390px the two action buttons together are wider than the remaining space next to the title, so they overflowed past the modal's right edge and got clipped instead of wrapping. Fixed by splitting the header into two flex children that stack (`flex-col`) below `sm` and go side-by-side (`sm:flex-row sm:justify-between`) at `sm` and up: the title block (with its own close button, `sm:hidden`) stays on its own row at every width, and the actions block (`flex-col` below `sm`, `sm:flex-row` at `sm`+) gets its own row below the title at narrow widths. "Set arrangement" and "Take a payment" switch from `justify-start` (their original fixed-width look) to `justify-center` below `sm` so they read as proper full-width stacked buttons rather than left-aligned labels stranded in a full-width row, flipping back to `justify-start` at `sm`. The close button is intentionally duplicated (one copy `sm:hidden` in the title row, one copy `hidden sm:block` in the actions row) rather than reused across both layouts - keeping two simple, independently-positioned copies avoids a shared-element layout trick that would need its own position logic, and a user never sees both at once since exactly one is ever visible at a given width.
- **Sticky-cell seam on adjustment sub-rows.** The sticky Actions `<td>` on an adjustment (refund/void) sub-row carried its own `bg-surface2/50`, same as the parent `<tr>`'s own `bg-surface2/50` - but `position: sticky` needs its own opaque-enough backdrop to stay legible over scrolled content, so that cell was painting a SECOND copy of the same translucent tint directly on top of the row's first copy. Two stacked 50%-opacity layers composite to something visibly darker than one layer alone, which is exactly the patch the review caught under the Actions column. Fixed by moving the tint off the `<tr>` entirely and onto every `<td>` in that row individually (including the sticky one) - every cell, sticky or not, now paints exactly the same single `bg-surface2/50` layer, so there's nothing left to visibly differ. Confirmed by screenshotting the adjustment row directly (not just reasoning about the class list) in both light and dark before counting this fixed.
- **`PaymentRowMenu` clipped by the table's own overflow/sticky context (functional, not cosmetic).** `PaymentRowMenu`'s dropdown (Print receipt/Refund/Void) was `position: absolute` inside the trigger's own `relative inline-block` wrapper, itself inside the table's `overflow-x-auto` scroll container and the sticky `right-0` Actions cell - two independent reasons the menu's real painted area got clipped to a thin grey sliver or buried under later rows' own backgrounds, regardless of viewport size. Fixed by rendering the menu via `createPortal` into `document.body`, positioned `fixed` from the trigger's own `getBoundingClientRect()` - the exact same pattern already used by `TeamSettings.tsx`'s `MoreActionsMenu` for an identical class of problem (see `PaymentRowMenu.tsx`'s own doc comment). On top of that existing pattern, this fix adds: flipping above the trigger when there's no room below it in the viewport (estimated against a fixed menu-height constant, since this menu is always at most 3 short rows); returning focus to the trigger button on Escape (not just closing the menu, which would otherwise strand a keyboard user's focus on nothing); and `z-[60]` rather than `z-50`, since `PaymentHistoryModal`'s own backdrop+panel are already `z-50` and the menu needs to sit one layer above its own modal, not merely above the table.

All three fixes are covered by new tests. `PaymentHistoryModal.test.tsx` asserts the adjustment row's `<tr>` no longer carries the tint directly and that every one of its `<td>`s (sticky included) carries the identical `bg-surface2/50` class, and separately asserts the header action buttons carry the `justify-center`/`sm:justify-start` and `flex-col`/`sm:flex-row` classes that make the wrap-on-narrow-viewports behavior possible; its existing row-menu tests were also updated so that an already-OPEN menu's items are queried via plain `screen` rather than `within(table)`, since a portaled menu is no longer a DOM descendant of the table. `PaymentRowMenu.test.tsx` gained 4 new tests: the open menu renders as a direct child of `document.body` (provably not nested inside a `<table>` even when wrapped in the exact `overflow-hidden`/`overflow-x-auto` shape the real table uses), Escape closes the menu and returns focus to the trigger, an outside click closes it, and - with a mocked `getBoundingClientRect` and a fixed `window.innerHeight` - the menu anchors below the trigger when there's room and flips to anchor above it when there isn't. All three were additionally verified live via Playwright screenshots (360px/390px for the header; both themes for the sticky cell; first row, last row flipped, and single-payment for the portal fix, all in both themes) before being counted as fixed, not just via assertions on classes or inline styles.

---

## 43. Payment status reminder: informational-only credit check on lesson booking (payment-reminder-only)

**Booking a lesson is never blocked by payment.** An earlier version of this feature (a per-tenant setting, `tenant_settings.require_payment_before_booking`) actually blocked lesson creation with a `409 PAYMENT_REQUIRED` when a student's credit didn't cover the lesson. The owner replaced that with a reminder-only design: the form shows what is owed and can take the payment (§127), but a lesson can always be booked without one, for any booking, including a student's very first lesson. There is no setting and no preview list any more.

`tenant_settings.require_payment_before_booking` (migration 008, `NOT NULL DEFAULT false`) **still exists in the schema and is now permanently unused** - append-only migrations mean it is never dropped or renamed. No code reads or writes it: `tenantService.ts`'s `updateTenantSettings` no longer accepts `requirePaymentBeforeBooking`, and the frontend `TenantSettings` type no longer has the field. A row's stored value (true or false, from before this change) has zero effect on anything.

### The math (unchanged)

```
credit = net paid on the enrollment
         minus the cost of its existing STUDENT-COST-COUNTED lessons
           (excludes 'cancelled' AND 'no_show' - see utils/lessonCostFilter.ts)
covered = credit >= the lesson's own cost
```

Since §127 "the lesson's own cost" is the price after the driver education discount.

Implemented in `backend/src/services/paymentStatusService.ts` (renamed from `bookingEligibilityService.ts`) as `evaluatePaymentStatus` - a pure function (no I/O), unit-testable against constructed fixtures without a database. It does NOT reinvent "net paid" or "total cost" - it calls `enrollmentService.ts`'s existing exported `computePaymentSummary` (the exact function every other paid/outstanding/credit figure in this app already goes through). This reuse is unchanged from the original feature - only the consequence of `covered: false` changed (a reminder, not a block).

### What this check NEVER reads: fee_flags

Cancellation/no-show fees (`feeFlagService.ts`) are a notice only, collected by the instructor in cash, never a payment or a school-side credit. `paymentStatusService.ts` never imports or queries `fee_flags` at all. A `'no_show'` lesson's own `cost` is EXCLUDED from the enrollment's cost sum, exactly like `'cancelled'` (see "No-show lessons excluded from student cost" below).

### No row lock, no transaction - removed along with blocking

The original feature wrapped `lessonService.ts`'s `createLesson` INSERT in an explicit transaction (`getClient()`, `BEGIN`/`COMMIT`/`ROLLBACK`) with the enrollment row locked (`SELECT ... FOR UPDATE`) for the duration, solely to prevent two concurrent bookings from both passing on the same credit before either one's INSERT landed. Since a booking can never be refused for missing payment any more, there is nothing left to serialize against - `createLesson` is back to a single plain module-level `query()` INSERT, the same shape it had before the original feature existed. The concurrency integration test that proved the lock (`bookingEligibilityConcurrency.integration.test.ts`) was removed; its replacement (`paymentReminderOnlyRealDb.integration.test.ts`) proves the opposite property instead - two concurrent bookings against a zero-credit enrollment both succeed.

### Package-priced enrollments: conservative fallback, unchanged

`driver_training` enrollments always have `enrollments.total_cost IS NULL` in this codebase's current schema, seed data, and every creation path - no package-priced driver_training enrollment exists today. `evaluatePaymentStatus`'s `creditBalance === null` fallback (`covered: netPaid > 0`) is kept anyway, defensive and cheap, in case a future change introduces one. This is purely informational now, like everything else in this file - it no longer gates a booking decision, only the reminder banner's visibility.

### Endpoints

- `GET /enrollments/:id/payment-status?lessonCost=...` (renamed from `/enrollments/:id/booking-eligibility`) - read-only, owner, admin, staff and viewer (§71). Returns `{ covered, hasPaymentArrangement }` and, since §127, the numbers of the payment part. Purely informational - never blocks a booking. Calls `checkPaymentStatus` (renamed from `checkBookingEligibility`).
- `GET /tenant/booking-eligibility-preview` - **removed**. The Settings-page safety report it powered no longer exists; there is nothing to "preview" since nothing is ever blocked.
- `PUT /tenant/settings` - no longer accepts `requirePaymentBeforeBooking` at all (the column stays in the DB row, untouched and unread).
- The `409 PAYMENT_REQUIRED` response, and the `code` field on `AppError` that carried it, are gone - `createLesson` can no longer refuse a booking for payment reasons.

### Frontend

- **`SmartBookingForm`** shows the payment part (§127) for every new lesson, first ones too, and nothing about payment while a lesson is moved. It took the place of `PaymentNeededBanner`, the reminder that opened Record Payment as a second window.
- The blue "Payment arrangement on file. No payment is needed to book." note is unchanged - still checked first, before credit, matching `evaluatePaymentStatus`'s own precedence.
- **Settings page** - the "Payments and Booking" tab, its toggle, and its safety-report preview table are all removed entirely (`PaymentsBookingSettings` deleted from `Settings.tsx`).

### No-show lessons excluded from student cost (owner decision, follow-up fix)

Shortly after this feature first shipped, the owner made an explicit call: a `'no_show'` lesson must stop counting toward a STUDENT's cost/balance/credit sum, treated exactly like `'cancelled'`. The student already paid for the no-show lesson - the no-show fee (`fee_flags`, driven by `tenant_settings.cancellationFeeAmount`) is a separate cash matter between student and instructor, and must stay completely untouched by this change.

**New shared definition**: `backend/src/utils/lessonCostFilter.ts` - exports `STUDENT_COST_EXCLUDED_STATUSES = ['cancelled', 'no_show']`, `isStudentCostCountedStatus(status)` for JS-side filtering, and `STUDENT_COST_SQL_CONDITION = "status NOT IN ('cancelled', 'no_show')"` for raw-SQL interpolation. Before this fix, no single shared definition existed: the JS side had one shared function (`computePaymentSummary`) but the SQL side independently inlined `status != 'cancelled'` three separate times. All four call sites now route through this one module instead of each carrying its own copy:

- `enrollmentService.ts`'s `computePaymentSummary` - the `nonCancelled` filter (renamed `costCounted`) now calls `isStudentCostCountedStatus`. This is the ONE shared JS function; `bookingEligibilityService.ts` and `studentService.ts` both already call it and needed zero changes themselves.
- `paymentReportingService.ts`'s `getPaymentPeriodSummary` (tenant-wide outstanding/credit totals), `getWhoOwesYou` (per-student owed amounts), and `getPaymentReceiptData` (a receipt's enrollment balance figures) - all three raw-SQL sites now interpolate `${STUDENT_COST_SQL_CONDITION}` instead of inlining the filter.

**Confirmed unaffected, investigated by reading the code directly before making any change** (not assumed):

- **Instructor earnings** (`instructorService.ts`'s `getInstructorEarnings`): filters `l.status = 'completed'` exactly, in its own raw SQL. A no-show lesson was never `'completed'`, so it was never included in instructor earnings before this change either - no code change needed here, and the query was deliberately left alone rather than widened to also reference the new shared filter, since doing so would have been pointless (it already excludes no-show lessons via a stricter, unrelated condition).
- **Treasury/BDP fee splits**: `recordTreasurySplit` fires once, inside `createLesson`, before a lesson's status can ever become `'no_show'`. `noShowLesson` only runs an `UPDATE lessons` for status/review columns plus the fee-flag/notification side effects below - it never touches `treasury_transactions`, so there is nothing to reverse or adjust.
- **Progress/hours-completed** (`studentProgressService.ts`): filters lessons by status for an entirely different purpose (how much training happened, in hours and lesson counts) and never reads `cost` at all. A no-show lesson was already excluded from "hours completed" (not `'completed'`) and already counted as "booked" (not `'cancelled'`) before this change - unaffected either way, confirmed by reading the file rather than assumed from its name.
- **`fee_flags`**: `noShowLesson` (`lessonService.ts`) creates the fee flag with `amount` read from `tenant_settings.cancellationFeeAmount`, never from `lesson.cost` - confirmed directly in the code. Excluding a no-show lesson's cost from the student-cost sum cannot be confused with reading or reducing a fee flag's own amount, since the two numbers were never the same number to begin with.
- **Frontend**: no component independently re-filters lesson cost by status client-side - every student-facing balance display (Payments page, Students page, receipt view) renders a server-computed number only. No frontend change was needed.

---

## 44. Record Payment form redesign: quick-amount chips, no default method, duplicate/overpay notes, confirmation step (payment-form-v2)

`PaymentModal.tsx` rewritten for speed and clarity, reached from the same four places as before (Payments page toolbar/card/row, payment history modal, Who Owes You row, and, until §127, the booking form's reminder) - its prop interface (`isOpen`/`onClose`/`student`) is unchanged, so none of those callers needed any code change.

### Payment method: no default

`formData.paymentMethod` is initialized `undefined`, not any particular method - the owner's explicit instruction was that a wrong default (e.g. always defaulting to Card) is worse than forcing a deliberate choice. `validate()` requires it be set before submit, with an inline "Please choose a payment method" error. The BSV/MNEE chips are omitted from the DOM entirely (not rendered disabled) unless `useTenant()`'s `settings.enableBlockchainPayments` is `true` - consistent with BDP/BSV being feature-flagged off by default across this app (see CLAUDE.md's BSV/Ledger rules).

The chip's underlying `payment_method` values are exactly the ones the `payments_payment_method_check` CHECK constraint allows (`backend/database/migrations/001_baseline.sql`, widened by `030_widen_payment_method_check.sql`): `cash`, `check`, `credit` (manual-entry "Card"), `zelle`, `venmo`, `paypal`, plus `bsv`/`mnee` when blockchain payments are enabled. The chip originally labeled `paypal` as "Other" - a mislabeling caught and fixed shortly after this feature first shipped, since every OTHER surface that reads the same `payment_method` column (`PaymentHistoryModal.tsx`, `PaymentPeriodSummaryPanel.tsx`, `PaymentReceiptDocument.tsx`) already correctly displayed `paypal` as "PayPal" - a payment recorded via the "Other" chip in the form would then show as "PayPal" everywhere else, with no actual "Other" value existing in the schema to back up the chip's own label. Relabeled to "PayPal" for an honest match; no new CHECK-constraint value was introduced, and no backend change was needed, since the stored value was already correct.

### An unpaid fee: said, never cleared

A student with an unpaid no-show or late-cancellation fee gets a notice under their name: this payment doesn't clear it. "See fee" opens the fee over the form, so nothing typed is lost. The words, who sees it and what is read again after it: §72.

### Quick-amount chips: `getPaymentQuickAmounts` (new, `paymentService.ts`)

A new `GET /payments/student/:studentId/quick-amounts` endpoint (staff/admin/owner only, same `paymentsOnly` gate as every other payments-reporting route) resolves the enrollment via a newly-extracted `resolveTargetEnrollmentForPayment(tenantId, studentId, hasLessonId, amount?, dbQuery)` - the exact same resolution logic `createPayment` itself already used inline (preferring an active `driver_training` enrollment, falling back to the `driver_education` enrollment with the largest genuine outstanding balance). Extracting this into its own function means the quick-amount chips can never silently target a *different* enrollment than the one a submitted payment will actually attach to.

A FIFO credit-allocation walk computes four independent figures:

- **`nextLesson`** - the cost of the single soonest scheduled lesson, net of any running credit.
- **`scheduledLessons`** - the sum still owed across all scheduled lessons not yet covered (soonest-first).
- **`completedUnpaidLessons`** - the sum still owed across completed lessons not yet covered (oldest-first, since a completed lesson is more overdue than a future one).
- **`remainingCourse`** - the enrollment's own `outstandingBalance` from `computePaymentSummary`, independent of the lesson-bucket walk, so a package-priced (`totalCost` override) enrollment reports correctly even though its lesson costs don't sum to the real total.

All four route through `isStudentCostCountedStatus` (`utils/lessonCostFilter.ts`) - a `cancelled`/`no_show` lesson never appears in any bucket, matching §43's existing no-show exclusion rule exactly, with no second definition invented for this feature. The frontend renders a chip only when its amount is `> 0` and not already shown by an earlier chip with the identical amount (de-duplicated client-side, since two buckets legitimately coinciding at the same dollar figure - e.g. "2 booked lessons" and "1 completed, unpaid" both totaling $100 - would otherwise show two redundant buttons for the same number).

### Duplicate-payment warning: `checkDuplicatePayment` (new, `paymentService.ts`)

A new `GET /payments/student/:studentId/duplicate-check?amount=&paymentMethod=` endpoint, deliberately server-side: `... AND p.created_at >= now() - interval '24 hours'`, using Postgres's own `now()` rather than any JS-computed boundary. This was a direct, deliberate consequence of the hostile-clock timezone bug fixed earlier this session (see the hostile-clock test-fix writeup) - that bug class only affects a *calendar-day* boundary comparison (a JS `Date` parsed against a Postgres `::date` cast can disagree by a full day depending on the Node process's `TZ`), and does NOT affect a rolling duration window like "last 24 hours," which is timezone-invariant by construction. The frontend shows a dismissible, non-blocking inline warning ("A $X payment was already recorded today. Record it again?") - the user can always proceed; dismissing just suppresses the note until the amount or method changes again.

### Overpay note

Computed client-side from the same `outstandingBalance - formData.amount` figure the live running-balance preview already used - no second definition. Allowed, never blocked: "This will leave $X credit on account."

### Confirmation step

A `'form' | 'confirmation'` step state inside `PaymentModal` itself (not a separate component) - on a successful `paymentsApi.create`, the modal shows "Payment recorded" with the amount/method and three actions: **Print receipt** (opens `/payments/:id/receipt`, same pattern `PaymentHistoryModal.tsx` already uses), **Record another** (resets the form to `'form'` for the same student, without closing the modal or calling `onClose`), and **Done** (calls `onClose`). This kept the contract of the booking form's reminder of that time (`PaymentNeededBanner`, gone since §127) exactly: its own `onClose` unconditionally re-runs the booking-eligibility check, and that must keep firing once per dismissal whether the user actually recorded a payment or just cancelled - `onClose` is now called only from "Done" (or the header's close button), never automatically right after save, so a user who clicks "Record another" doesn't trigger a redundant early recheck mid-flow. On save, query invalidation covers `students`, `payments`, `who-owes-you`, `booking-eligibility`, `booking-eligibility-preview`, `payment-quick-amounts`, and `payment-duplicate-check` - broader than before this rewrite, since the new quick-amount/duplicate-check queries also need to reflect the just-recorded payment if the user records another one back-to-back.

### Default date: tenant-local "today," never the browser/UTC clock

`EMPTY_FORM`'s original default date was `new Date().toISOString().split('T')[0]` - `toISOString()` always renders the UTC date, which is already tomorrow across every US timezone for several hours each evening (e.g. 9pm Pacific = 5am UTC the next day). This is the exact class of bug this app's own Tenant Timezone Authority rule exists to prevent (see CLAUDE.md and `docs/ARCHITECTURE.md`'s Tenant Timezone Authority section) - the frontend must never compute a date/timezone boundary itself. Fixed by threading `tenantNow.today` (the same server-resolved, school-local "today" `Payments.tsx` already uses for its month-boundary defaults, read via the same `useTenant()` hook `PaymentModal` already calls for `settings.enableBlockchainPayments`) through `EMPTY_FORM` as a parameter, used both for the form's initial state and for "Record another"'s reset. No client-side date math of any kind - `today` is passed through as the exact string the server already resolved.

---

## 45. Payment and adjustment dates: the UTC-session fix, the SQL-only date-resolution rule, and the "Collected This Calendar Month" card rewrite (payments-dates-and-cards)

Two independent, previously-undiscovered bug classes were found in how this app stores and reads any payment- or adjustment-related timestamp, both rooted in `pg`'s own JS↔Postgres type conversion for `timestamp without time zone` columns - confirmed by direct probes against a real Postgres instance before writing any fix.

### Bug class 1 (write path): the stored wall-clock value depended on an uncontrolled, host-specific Postgres session setting

`payment_adjustments.created_at DEFAULT now()` (and every other `timestamp without time zone DEFAULT now()` column) stores whatever wall-clock string Postgres's own session `timezone` setting produces for `now()` - confirmed this local dev Postgres install's session timezone (`SHOW timezone`) was `America/Los_Angeles`, sourced purely from that machine's own `postgresql.conf`, not from any migration or app code. Production (Railway) was separately confirmed (by the owner) to report `Etc/UTC` - so this was a silent, environment-dependent assumption that happened to agree between dev and prod by coincidence, not by any enforced guarantee.

**Fix**: `backend/src/config/database.ts`'s connection pool now passes `options: '-c timezone=UTC'`, forcing every pooled connection's session timezone to UTC explicitly, in every environment. This makes "every `timestamp without time zone` column is UTC wall-clock" an actual invariant instead of an unverified assumption. No migration needed - this changes connection behavior, not schema.

A second, compounding problem specific to `payment_adjustments.created_at`: `adjustmentService.createAdjustment` built this value via `new Date()` in application code, bound as a JS `Date` parameter into the INSERT. Confirmed by direct probe: `pg`'s own write-serializer for a `timestamp without time zone` column uses the Node **process's** local `TZ` to produce the wall-clock string it sends to Postgres - under a hostile `process.env.TZ`, this silently writes a value shifted by that zone's full UTC offset, independent of the session-timezone fix above (which only controls what Postgres itself does with a value it receives, not how `pg` serializes a JS Date before sending it). Fixed by never passing a JS `Date` into this column at all: `createAdjustment` now reads Postgres's own `now()` back as a plain **string** (`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` - same exact shape `Date.prototype.toISOString()` always produces), uses that string for the ledger hash input (preserving the existing hash format byte-for-byte - see `receiptService.ts`'s `computeAdjustmentLedgerHash` doc comment), and inserts that same string back (cast to `::timestamp`), never a `Date` object.

### Bug class 2 (read path): even a correctly-stored value is unsafe to parse into a JS Date

Confirmed by direct probe, independent of bug class 1: `pg`'s own read-path parser for a `timestamp without time zone` value interprets the stored wall-clock string using the Node **process's** local `TZ` (since the column itself carries no zone label for `pg` to go on). A value correctly stored as UTC wall-clock, read back the normal way (letting `pg` parse it into a JS `Date`) under a hostile process TZ, produces a `Date` representing the **wrong instant** entirely - shifted by the hostile zone's offset. The same applies to a plain `date` column (e.g. `payments.date`, `lessons.date`) - `pg` parses it as midnight in the process's local time, not UTC midnight.

**The only safe pattern**: resolve any date/timestamp value's calendar-day meaning **entirely in SQL**, read the result back as `::text`, and never let `pg` parse it into a JS `Date` for this purpose. New shared helpers in `backend/src/utils/tenantTime.ts`:

- `tenantLocalDateSql(columnExpr, timezoneParamIndex)` → `((${columnExpr} AT TIME ZONE 'UTC') AT TIME ZONE $N)::date::text` - resolves a `timestamp without time zone` column (a real UTC instant, per bug class 1's fix) to the **tenant's own** school-local calendar date, as text.
- `tenantLocalTimestampSql(columnExpr, timezoneParamIndex)` - same, but the full date+time, for the one caller (`getWhoOwesYou`'s `payment_arrangement_set_at`) that needs more than just the date.

A plain `date` column (`payments.date`, `lessons.date`) needs no `AT TIME ZONE` conversion at all - it's already a calendar date with no instant to convert (set directly from a tenant-local date string, e.g. `PaymentModal`'s own `tenantNow.today` default). It only needs a bare `::text` cast, never a bare (uncast) read that `pg` would parse into a JS `Date`.

### Every call site fixed, by function

- **`adjustmentService.createAdjustment`**: write path (above) plus a new `createdAtDateLocal` field on the returned `PaymentAdjustment`, resolved via `tenantLocalDateSql` in the same `RETURNING` clause.
- **`adjustmentService.getAdjustmentsForPayment`/`getAdjustmentsForPayments`**: now resolve and return `createdAtDateLocal` per row (tenant timezone fetched once via `getTenantSettings`/`resolveTenantTimezone`, same pattern every other tenant-timezone-aware service already uses, e.g. `calendarFeedService.ts`).
- **`paymentReportingService.getPaymentPeriodSummary`**: the refund-date range filter (`payment_adjustments.created_at` vs. `start`/`end`) now uses `tenantLocalDateSql` instead of a bare `created_at::date` - a bare cast answers "what date in UTC," not "what date for this school," which disagree for any tenant whose timezone isn't UTC. One subtlety found while fixing this: the refund query is a `UNION ALL` between this tenant-local-resolved adjustment branch and a plain-`date`-column payments branch (for legacy `status='refunded'` rows) - Postgres infers a shared type for `$2`/`$3` across both branches of a `UNION`, and without an explicit `::date` cast on the second branch it infers `text` (from the first branch's own `::text` cast) and then fails with `operator does not exist: date >= text` - confirmed by direct probe, fixed with an explicit `$2::date`/`$3::date` cast in the second branch.
- **`paymentReportingService.getWhoOwesYou`**: `oldest_date`/`last_payment_date` (plain `date` columns) now cast to `::text` in SQL rather than read normally and reformatted with `new Date(...).toISOString()`; `payment_arrangement_set_at` (a real instant) resolved via `tenantLocalTimestampSql`; "today" for age-bucket math is now `tenantToday(timezone)` (tenant-local), not `new Date().toISOString().slice(0,10)` (UTC).
- **`paymentReportingService.getPaymentReceiptData`**: `payments.date` cast to `::text`; each adjustment's `created_at` resolved via `tenantLocalDateSql` instead of `new Date(a.created_at).toISOString()`. `ReceiptAdjustmentLine.createdAt` changed meaning - it's now a plain `YYYY-MM-DD` tenant-local date string, not a full ISO instant (documented on the interface itself; the frontend's `PaymentReceiptDocument.tsx` render site simplified accordingly, dropping a now-redundant `.slice(0, 10)`).
- **`paymentReportingService.getPaymentsForExport`**: same `tenantLocalDateSql` treatment for both the date column and the adjustment range filter/date column, with the same `UNION`-free structure (two separate queries, not a single `UNION ALL`, so no type-inference issue here).
- **`paymentService.createPayment`**: a related, separately-discovered bug - its `date` default was `data.date || new Date()`, which (same bug class 2 as above, but on the WRITE side for a plain `date` column written via a JS `Date` parameter) stores the UTC calendar date, not the tenant's. Fixed to fall back to `tenantToday(resolveTenantTimezone(...))` when no explicit date is given (the vast majority of real callers, including every frontend entry point via `PaymentModal`'s own `tenantNow.today` default, already pass one explicitly - this fallback only matters for callers that omit it, e.g. `feeFlagService.recordPaymentForFeeFlag`).
- **Frontend, `PaymentHistoryModal.tsx`**: both `payment.date` and `adjustment.createdAtDateLocal` were being rendered via `new Date(value).toLocaleDateString()` - parsing a plain `YYYY-MM-DD` string with `new Date()` treats it as UTC midnight, then `.toLocaleDateString()` renders in the **browser's own** local timezone, which can show the wrong calendar day (confirmed: `new Date('2026-08-05').toLocaleDateString()` → `8/4/2026` on a UTC-behind machine). Fixed using the existing `parseLocalDate` helper (`utils/timeFormat.ts`), which constructs the `Date` from the string's own year/month/day via the local-time constructor (not UTC-midnight parsing), so `.toLocaleDateString()` afterward renders the same calendar date the string encoded.

### Known, deliberately out-of-scope finding

`PaymentModal.tsx`'s quick-amount "Next lesson" chip label (`new Date(quickAmounts.nextLesson.date).toLocaleDateString(...)`) has the identical browser-timezone bug just described for `PaymentHistoryModal.tsx` - confirmed, not fixed, because this task's own instructions explicitly protect the Record Payment form (payment-form-v2) from changes. Flagged here for a future task.

### "Collected This Calendar Month" card: server-computed net, not a client-side sum

`Payments.tsx`'s card used to sum raw `payments` rows client-side (`sumConfirmedInRange`) - gross collected only, silently ignoring every refund/void, and a second, independent definition of "collected" from the one `getPaymentPeriodSummary` (the period panel above it) already computes server-side. Rewritten to call `paymentsApi.getPeriodSummary` twice (this month, last month - both via `tenantNow.monthBoundaries`/`getMonthBoundaries`, never browser-clock-derived), reusing the exact same server function, and shows **net** (collected minus refunded) as the big figure with a small "$X collected, $Y refunded" line underneath. The month-over-month comparison is also net-to-net, not gross-to-gross - two months with identical gross collections but different refund activity are not meaningfully "the same," which a gross-only comparison would have shown. A refund counts in the month it was **refunded**, matching `getPaymentPeriodSummary`'s own existing, unchanged rule (a refund issued this month against a payment collected last month lowers only this month's net).

**The same bug, found in a second place**: `Dashboard.tsx`'s "Revenue This Month" row had the identical shape - a client-side sum of raw `payments` rows (gross only, every refund ignored), with an additional, separate defect: it checked only `paymentDateStr >= monthBoundaries.start`, never `<= monthBoundaries.end`, so a payment dated in a future month would have been counted into "this month" too. Fixed identically - a single `getPaymentPeriodSummary` query for the tenant's own current month, rendering its `net` field. (Gone from the Dashboard since §104: the figure is on Payments only.)

---

## 46. Timezone audit: the 24-hour cancellation window, scheduling conflicts, and ICS/Google Calendar events (timezone-audit)

A full read-only audit (three parallel research passes across lessons/scheduling/dashboard, fee-flags/notifications/ICS/Google, and payments-adjacent reports/onboarding/treasury/frontend) for the exact bug class §45 fixed in the payments area, applied to the rest of the codebase: any place deriving a calendar-day decision from `new Date(...)`, `.toISOString().split('T')[0]`, a bare `column::date` cast compared across a timezone boundary, or `.toLocaleDateString()` without an explicit tenant timezone.

### What was found

One repeated bug class, the identical root cause as §45: `row.date instanceof Date ? row.date.toISOString().split('T')[0] : ...`, justified by a comment claiming "a Date instance from pg is always UTC midnight of that calendar date" - disproven by direct probe during payments-dates-and-cards (pg actually parses a plain `date` column at midnight in the **Node process's** own local time, not UTC). This pattern appeared at 9 backend sites plus roughly a dozen frontend display-only sites.

### What was fixed this round (money, the 24-hour cancellation window, and booking/which-day decisions, per explicit scope)

- **`lessonService.cancelLesson`'s 24-HOUR CANCELLATION-FEE WINDOW**: the date feeding `zonedWallClockToUtc`/`hoursUntilStart` now comes from a dedicated `SELECT date::text AS date FROM lessons WHERE id = $1 AND tenant_id = $2` query, never a JS Date parsed from the function's own `UPDATE ... RETURNING *` row.
- **`lessonService.updateLesson`'s date-merge** (feeds the scheduling-conflict re-check on every schedule-touching edit): the existing lesson's own `SELECT` now also reads `l.date::text AS existing_date_text`, used directly instead of re-deriving via `existing.date.toISOString().split('T')[0]`.
- **`schedulingService.ts`'s three lesson-conflict queries** (`findAvailableSlots`'s instructor-lessons map, its student-lessons map, and `findRankedAvailableSlots`'s own "coming from" lessons map): all three now cast `date::text` directly in the SQL, removing the JS-side Date-to-string derivation entirely.
- **`calendarFeedService.buildLessonEventContent`** (shared by both the ICS feed and `googleCalendarSyncService.ts`'s Google Calendar sync - confirmed via `googleCalendarSyncService.ts` importing this exact function, so one fix covers both): `CalendarLessonRow.date` is now typed as a plain string, and both source queries (`getLessonForCalendarEvent`, `generateICSFeed`'s own batch query) cast `date::text` directly. Google events were already confirmed correct on the "never a floating local time" requirement - `{ dateTime: content.startInstant.toISOString() }`, always a real UTC instant with an explicit `Z` suffix, never an all-day/`VALUE=DATE` event - as were the ICS feed's own `DTSTART`/`DTEND` (also already UTC `Z`-suffixed instants, fixed in an earlier session). This fix only corrects which calendar day feeds into computing those instants, not the instant-encoding format itself.
- **`enrollmentService.ts`'s two `completed_at` write sites** (`completeAndIssueDeCertificate`, `markEnrollmentCompleted`): same write-path fix as `adjustmentService.createAdjustment` (§45) - `completed_at` is now read from Postgres's own `now()` as plain text (`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`), never a JS `new Date()` bound as a parameter into the `timestamp without time zone` column, with the exact same ISO-8601 shape preserved so `completion_hash` stays byte-identical in format for existing rows.

### Structural regression guard updated, not disabled

`noServerLocalDateDerivation.test.ts` (a pre-existing structural test enforcing "no server-local date derivation," Constraint B) had explicitly allowlisted the now-removed `.toISOString().split('T')[0]` snippets in `schedulingService.ts`, `lessonService.ts` (two of its three sites), and `calendarFeedService.ts`, on the same disproven "UTC-midnight-safe" premise. Updated the allowlist to match the new, correct code rather than disabling the test - one call site in `lessonService.ts` (`updateLesson`'s `rawMergedDate` branch) keeps its allowlist entry, since that one is a genuinely different case (a JS `Date` object arriving from **application code**, not a database read - `Lesson.date`'s own field type is `Date` even though every real caller sends a plain string in practice).

### Known timezone follow-ups (found, not fixed this round)

Everything below shares the identical root cause and fix pattern as the sites above (`date::text` in SQL, or `formatInTenantZone`/an explicit `timeZone` option on the frontend) but falls outside this round's explicit scope (money, the 24-hour cancellation window, or a booking/which-day-it-appears-on decision) - listed here so none is silently lost:

- **`dashboardService.ts`'s review-queue "overdue" check** (`getLessonsNeedingReview`, `row.date.toISOString().split('T')[0]`) - a day-shifted date could make a lesson needing review appear or disappear from the dashboard a day early/late. Not money, not the cancellation window, not a booking decision - a dashboard display/triage list.
- **`studentService.ts`'s archive-eligibility checks** (3-4 sites: `lessons.date`, `learner_permit_expiration`, `completed_at`, compared against tenant-local "today"/"this year") - could skew which students are flagged archive-eligible by a day near a tenant-local day/year boundary.
- **`notificationProcessor.ts`'s reminder-email date/weekday** (`new Date(row.lesson_date).toLocaleDateString('en-US', {...})`, no `timeZone` option) - shows the wrong date/weekday in a lesson-reminder email whenever the server's process timezone differs from the tenant's, independent of any hostile-clock edge case (this one is live today on any zone mismatch, not just under an adversarial TZ). **DONE - see §51.**
- **`lessonInviteService.ts`'s invite email date** (`lesson.lesson_date.toISOString().split('T')[0]`) - same bug class, email display only. **DONE - see §51.**
- **Frontend display-only sites** (browser-timezone `.toLocaleDateString()`/`.toISOString()` parsing of a plain date string, same shape as the `PaymentHistoryModal.tsx` bug §45 already fixed): `StudentModal.tsx` (date of birth, learner permit dates, fee-flag dates, DE completion date - 6 sites), `Certificates.tsx` (new certificate defaults to UTC "today" instead of tenant "today"), `Instructors.tsx` (the "lessons this month" stat card uses the browser's own `new Date()` for month boundaries, plus hire-date display), `InstructorModal.tsx` (4 sites: DOB, hire date, license/DE-credential expirations), `VehicleModal.tsx` (2 sites: registration/insurance expiration), `Treasury.tsx` (transaction date display), `TimeOffManager.tsx` (time-off start/end date display), and `PaymentModal.tsx`'s quick-amount "Next lesson" chip label (flagged in §45, still unfixed - protected from changes by that task's own scope).
  - **Re-audited in §60** (`fix/time-off-date-display`, every `new Date(<arg>)` and `toLocaleDateString`/`toLocaleString` in `frontend/src`, each claim checked under `TZ=America/Los_Angeles`). `TimeOffManager.tsx` is **FIXED** there. Correction to the list above: the `InstructorModal.tsx` (4) and `VehicleModal.tsx` (2) sites, and `StudentModal.tsx`'s DOB/permit/DE-completion **form prefills**, are `new Date(x).toISOString().split('T')[0]`/`.slice(0, 10)` round trips - UTC in, UTC out - so they return the same day and are **not** affected. The still-open sites, by effect:
    - **Wrong day shown (one day early west of UTC) - ALL FIXED in §62** (`fix/date-display`): `PaymentModal.tsx:282` (Next lesson chip); `StudentModal.tsx:2847` (external DE completion "on [date]"); `Instructors.tsx:558` and `:668` ("Hired [date]", table and card).
    - **Wrong day used in a decision - ALL FIXED in §61** (`fix/date-decisions`): `Instructors.tsx:125` (a lesson on the 1st counts in the previous month for "lessons this month"); `utils/studentStatus.ts:264` and `:332` (a learner permit reads as expired on its last valid day); `utils/age.ts:12` (`calculateAge`, used by `StudentModal` and `turning18.ts`: age goes up the day before the birthday); `utils/studentStatus.ts:183, 293, 308, 341, 360, 375` (days-since counts from a lesson/enrollment date are off by the UTC offset in hours, which moves the 7-day, 14-day and 60-day thresholds by a day on their boundary - correction: there is no 30-day threshold in `studentStatus.ts`; an earlier version of this note said "14-day/30-day").
    - **Same parse, harmless (order only):** sorts comparing `new Date(dateOnly).getTime()` - `LessonHistoryTimeline.tsx:22`, `StudentModal.tsx:3201`, `Lessons.tsx:595-596`, `Students.tsx:646-647`, and `utils/studentStatus.ts:180, 305, 356, 371` (the `studentStatus.ts` ones now compare `YYYY-MM-DD` strings, §61). Every value shifts by the same offset, so the order is unchanged.
    - **Related, different class (not a date-only string):** `Archive.tsx:293` month headings (**FIXED in §61**) used `new Date(Date.UTC(year, month, 1)).toLocaleString(..., { month: 'long' })`, so every US browser showed the **previous** month's name ("August" over September's records); `Payments.tsx:1022`/`:1107` "Last payment" showed the UTC calendar day of the payment's `createdAt` instant, not the school's day (**FIXED in §62**); `Certificates.tsx:846` - the **Record void** form (not a new certificate, as an earlier version of this note said) - defaulted its date to the UTC "today" (`new Date().toISOString()`) (**FIXED in §62**); still open - timestamps formatted in the browser's zone rather than the school's: `PaymentArrangementDialog.tsx:133`, `StudentModal.tsx:2932` (fee-flag date), `StudentModal.tsx:3189` (certificate issue-date prefill from `completedAt`), `NotificationHistory.tsx:254`, `Treasury.tsx:251`. (Correction: `AuditColumn.tsx` was wrongly listed here - its absolute times already use the school's zone via `Intl.DateTimeFormat({ timeZone })`, and its inline text is relative, so it is not affected; it is the pattern §62 reuses.)
    - **Checked and safe:** `WeekStrip.tsx`, `DayDetailModal.tsx`, `LessonsCalendarView.tsx`, `Dashboard.tsx:276`, `InstructorWeeklySchedule.tsx` (all calendar math on dates built by `parseLocalDate`), `studentStatus.ts:223`, `LessonDetailsPanel.tsx`, `Lessons.tsx:577`, `PaymentHistoryModal.tsx`, `LessonHistoryTimeline.tsx:109` (`formatShortDate`), `utils/timeFormat.ts`.
- **`enrollmentService.ts`/`studentService.ts`'s own "age at a past instant" helpers and `treasuryService.ts`'s date fields** were reviewed and found SAFE or UNCLEAR (treasury is low-stakes while BSV stays disabled by default) - not re-flagged here, see the original audit's own findings for detail.

---

## 47. Lesson Student Names: Server-Joined `studentName`, Not a Roster Lookup (lesson-student-names)

### The bug

"Unknown Student" appeared on the instructor's My Schedule page (`MyToday.tsx`), the staff weekly schedule (`InstructorWeeklySchedule.tsx`), the Dashboard, and the Lessons page whenever a lesson's student wasn't present in whatever separate roster/students list that page happened to fetch for name lookups:

- `MyToday.tsx` fetched `studentsApi.getByInstructor(instructorId)` - that instructor's students with an ACTIVE `driver_training` enrollment **currently assigned to that instructor**. A covering instructor, a student reassigned to a different instructor after the lesson was booked, or a student whose enrollment later completed, all fell outside this set even though the lesson itself was real and correctly scoped.
- `InstructorWeeklySchedule.tsx` fetched only `studentsApi.getAll(1, 100)` - the first page. Any student past row 100 in a tenant with more students than that was invisible to its lookup regardless of roster/instructor assignment.
- `Dashboard.tsx` and `Lessons.tsx` fetched `studentsApi.getAll(1, 1000)` - safer at small scale, but the same class of bug (a lesson's student simply not present in whatever list was fetched) and the same fragile "look the id up in a separate list" pattern.

All four pages shared the same shape: fetch a lesson list, separately fetch *some* student list, and `.find()` the lesson's `studentId` in it - "Unknown Student" whenever that `.find()` misses, which several ordinary, non-error situations could trigger.

### The fix

The lesson itself now carries its student's name, so no separate lookup can ever be out of sync with which lessons exist.

**Backend** - `backend/src/services/lessonService.ts`'s `getAllLessons`, `getLessonsByInstructor`, `getLessonsByStatus`, and `getLessonsByDateRange` (the endpoints behind every screen named above, including `GET /lessons`' own instructor-role branch, which internally calls `getLessonsByInstructor`) now add a tenant-scoped `JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id` and select `s.full_name AS student_name`. `Lesson.studentName` (both `backend/src/types/index.ts` and `frontend/src/types/index.ts`) is `string | undefined` - the student's full name **only**. No other student field (phone, email, address, balance) was added to these queries, since several of them are reachable by an instructor-role caller and CLAUDE.md's existing data-minimization rule for that role (see `MyToday.tsx`'s own comment about `studentsApi.getByInstructor` already being "payment/balance-stripped server-side") applies equally to this new field.

`getLessonById` was deliberately left unchanged - it isn't one of the list endpoints the bug was reported against, and its one display caller (`LessonDetailsPanel.tsx`) already fetches the student directly by id (`studentsApi.getById(lesson.studentId)`), which has no roster/pagination limitation to begin with.

**Frontend** - each page now prefers `lesson.studentName` over its roster lookup, falling back only if it's absent (defensive, not expected to trigger once every caller hits a fixed endpoint):

- `MyToday.tsx`: `getStudentName` now looks the id up in the `lessons` array itself (`lessons.find((l) => l.studentId === studentId)?.studentName`) instead of a separately-fetched roster. The now-fully-unused `instructor-students` query (`studentsApi.getByInstructor`) was removed entirely - it had no other caller in this file.
- `Dashboard.tsx`: `getStudentName` checks the same lessons-derived lookup first, falling back to the existing `students.find(...)` roster lookup.
- `InstructorWeeklySchedule.tsx` and `Lessons.tsx`: both already had the full `Lesson` object in scope at every call site (`slot.lesson`, `lesson` respectively), so their `getStudentName`/`getStudentInitials` helpers check `lesson.studentName` directly, falling back to the existing roster-map/list lookup.

`TodaysScheduleWidget.tsx` (the shared widget both `MyToday.tsx` and, until §104, `Dashboard.tsx` render into) was **not** changed - its `getStudentName: (id: string) => string` prop signature only ever receives a bare `studentId` at its own internal call sites, so the fix lives entirely in the per-page closure passed into it, not in the widget itself.

### Other call sites checked

`InstructorLessonDetail.tsx` and `DayDetailModal.tsx` both receive an already-computed name (a `studentName` prop, or the same `getStudentName` callback their caller passes down) rather than performing their own roster lookup - both inherit the fix automatically with no changes of their own. `LessonDetailsPanel.tsx` (the component that replaced `LessonModal.tsx` for editing, §35-36) was confirmed out of scope - it already fetches the student directly by id (see above), never via a roster list, and is a staff-only surface (not reachable by the instructor-role flow this bug was reported against).

### Tests

A real-Postgres integration test (`lessonServiceStudentNameRealDb.integration.test.ts`) proves all four list functions return `studentName` for a lesson whose student's enrollment is assigned to a **different** instructor than the lesson itself (the covering/reassigned case), that a lesson's `studentName` never leaks across tenants, and that no other student field (`phone`/`email`/`address`/`studentPhone`/`studentEmail`/`studentAddress`/`studentBalance`) is present on the returned row. Confirmed to actually prove the fix (not just pass by coincidence) by temporarily reverting the `JOIN students` additions and rerunning - all 6 cases failed with `studentName: undefined` before the fix was restored. Frontend tests cover the same "name resolves even when the student is outside the roster/page" case for `MyToday.tsx` (a lesson whose `studentId` is absent from any roster fetch) and `InstructorWeeklySchedule.tsx` (an empty `studentsApi.getAll` page, name sourced from the lesson alone). See `docs/TESTING.md` §2.76 for exact commands and a live Playwright screenshot.

---

## 48. Payments List and History UX: Click-to-Sort, Filter Chips, Phone Search, Running Balance, Recorded By (payments-list-and-history-ux)

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

### Goal

Make the Payments page student table and the payment history window faster to read and act on, with restraint: quiet bordered rows, no new cards, one primary button per view. No money rule changed - this is a pure read/navigation/labeling redesign on top of the existing server-computed numbers.

### Student table (`Payments.tsx`)

- **Renames, same numbers**: "Paid, Not Yet Scheduled" → "Credit on account" (table column, card label, and the Payment History summary strip); "Collected This Calendar Month (fixed, not the period chip above)" → "Net collected this month". Neither rename touched `creditBalance`/`netCollectedThisMonth`'s own computation.
- **"Last payment" column**: amount + school-local date (`parseLocalDate`), derived from the same `payments` list this page already fetches for its own sort-by-last-payment-date feature (`getLastPayment`, extended from the prior `getLastPaymentCreatedAt` to also keep the amount, not just the date).
- **Click-to-sort replaces the sort dropdown**: `SortColumn = 'name' | 'balance' | 'credit' | 'lastPayment'` with a separate `SortDirection`, both persisted via `useSessionState` (the same mechanism `viewMode` already used - sessionStorage, not the URL). Clicking the active column flips direction; clicking a different column switches to it at that column's own natural default (name: ascending; everything else: descending/most-recent-first). Each sortable `<th>` carries `aria-sort` and a `SortIcon` (`ArrowUp`/`ArrowDown`/neutral `ArrowUpDown`) reflecting state. Default sort is **Balance descending** ("who owes the most first") - a behavior change from the prior default (Name A-Z), made deliberately per the task's own instruction.
- **Filter chips** (`BalanceFilter = 'all' | 'owes' | 'credit'`, also `useSessionState`-persisted): "Owes money" (`balance > 0`), "Has credit" (`credit > 0`). Combine (AND) with the existing search box and status dropdown in the same `.filter()` pass - no new query, no second definition of balance/credit (both still read from `student.paymentSummary`, the one combined BTW+DE figure every other part of this page already uses).
- **Phone search**: `digitsOnly()` (a local `value.replace(/\D/g, '')`, not a new shared util - used in exactly one place) compares the search term's digits against the student's phone's digits, so `"619-555-0100"`, `"(619) 555-0100"`, and `"6195550100"` all match each other regardless of which form was typed into which field. Guarded so an empty search term (zero digits) can't accidentally match every row via an empty-string `.includes()`.
- **Full keyboard access**: every row is `tabIndex={0}` + `role="button"` with a visible `focus:ring` and an `onKeyDown` Enter handler opening the same Payment History modal the click handler does; every icon-only button (`Add payment`, `View payment history`, the view-mode toggle, the phone-width `Actions for <name>` trigger) has an explicit `aria-label` naming the student/action, not just a `title` tooltip.
- **Phone-width stacked cards + bottom sheet**: below `sm`, the desktop `<table>` (rendered `hidden sm:block`) is accompanied by a `sm:hidden` stacked card list showing the same figures (Balance, Credit on account, Last payment, Status) in a compact two-column layout, matching `PaymentHistoryModal.tsx`'s own established phone-card convention exactly. Each card's lone action opens `PaymentRowActionsSheet.tsx` (new, `frontend/src/components/payments/PaymentRowActionsSheet.tsx`) - a full-width bottom sheet with large tap targets ("Add payment"/"View history"), replacing what would otherwise be a small popover awkward to hit precisely on a touch target at this width.
- **Both representations exist in the DOM at once** (CSS media queries, not conditional rendering, decide which one a real browser shows) - this was already true of `PaymentHistoryModal.tsx`'s own table/card split and is now also true here, by deliberate consistency rather than coincidence. jsdom has no real viewport, so both the hidden-by-CSS desktop row and the hidden-by-CSS phone card exist simultaneously in every test's render tree; every test query that would otherwise match a student's name/figures in both places is scoped through `within(screen.getByRole('table'))` (there is exactly one real `<table>` element), matching the idiom `PaymentHistoryModal.test.tsx` already established for its own identical situation.

### Payment History window (`PaymentHistoryModal.tsx`)

Its look is §133, part 3. What the figures mean is still this:

- **Running balance column**: the student's combined outstanding balance (same null-tolerant per-enrollment-summed formula `studentService.combinePaymentSummaries` already computes: `max(0, totalCost - netPaid)` per enrollment, summed, treating a non-computable enrollment as contributing 0 unless ALL enrollments are non-computable) immediately **after** each payment/refund/void event, computed server-side in one chronological walk - `paymentReportingService.getPaymentHistoryRunningBalance(tenantId, studentId)` (new). **One order everywhere** (since fix/small-things-2, `utils/paymentOrder.ts`): by date, then `created_at` to the microsecond, then id. Every list of payments, the history, the export, receipts (their refund lines), "who owes you" and this walk use it, so the balance beside a payment is always the one after the payments listed below it. Before, this walk went by `created_at` alone and the lists by date alone, so two payments of one day could swap places, and one written down later with an earlier date showed the balance of another day. A refund, void or write-off is on the school's day it was made; a refund never comes before its own payment (one dated ahead), so the last figure doesn't depend on the order. No total changes. `getAllLessons`-style per-enrollment `totalCost` is read once (a live snapshot of today's lessons/override) and held constant through the walk - this is a running total of what was PAID over time, not a historical reconstruction of what was owed at each past moment (this codebase has no record of a lesson's cost changing after booking, so the two coincide in every real scenario; stated explicitly as the one place this "running balance" differs from a literal bank-statement running balance).
- **"Recorded by" column**: the staff user who recorded the payment, from the existing `payments.created_by` column - `paymentService.getPaymentsByStudent`'s own query gained a `LEFT JOIN users u ON u.id = p.created_by` (nullable, since `created_by` can be null or point at a since-deleted user), the same join shape `adjustmentService.getAdjustmentsForPayment(s)` already used for an adjustment's own `created_by_name`.
- **`Payment.balanceAfter`/`PaymentAdjustment.balanceAfter`** (both `number | null`, backend and frontend types): populated only by `getPaymentsByStudent` (the payment history endpoint), same "optional, attached only by the one view that needs it" convention `adjustments`/`netPaid`/`displayStatus` already established on `Payment`.
- **"Copy reminder"**: shown only when `outstandingBalance > 0`. Copies `Hi {firstName}, your balance with {schoolName} is {formatMoney(outstandingBalance)}. Let us know if you have any questions - thank you!` via `navigator.clipboard.writeText`, with a 2-second "Copied" confirmation (`justCopied` state, auto-clearing via `setTimeout`). `firstName` falls back to `fullName.split(' ')[0]` when `student.firstName` isn't on file (not every seeded/legacy student has it split out); `schoolName` from `tenant.businessName` via `useTenant()` - already in context, no new fetch. Deliberately **no other personal data** in the copied text (never email, phone, or id) - the one-sentence reminder is meant to be safely pasteable into an SMS/email without carrying anything beyond what the recipient already knows about themselves.
- **"Copy phone" and "Text"**: next to the student's phone number (shown only when present), a copy button (same `justCopied` state, keyed `'phone'` vs `'reminder'` so only the clicked button's own confirmation shows) and a plain `sms:{phone}` link - both use the exact stored phone string verbatim, no reformatting.

### Tests

Backend: `paymentHistoryRunningBalanceRealDb.integration.test.ts` (real Postgres, 5 cases) proves sequential-payment balance drops, refund/void raising the balance back up, same-calendar-day ordering (payment + refund + void; the full order is in `paymentOrderRealDb.integration.test.ts`), tenant isolation, and agreement with the independently-recomputed `totalCost - netPaid` figure. Regression-proven by temporarily removing the new function and confirming all 5 fail with `TypeError: ... is not a function` before restoring it. Frontend: `Payments.test.tsx` (49 tests, `within(table())`-scoped against the dual table/card render) and `PaymentHistoryModal.test.tsx` (38 tests, extending its own existing `within(table)` convention) cover every item above, including the Copy reminder/Copy phone exact-text and "Copied"-state assertions via `@testing-library/user-event` driving jsdom's own built-in `navigator.clipboard` (same pattern `TeamSettings.test.tsx`'s invite-link-copy test already used). Playwright: `payments-list-and-history-ux.spec.ts`, a self-contained fixture (one demo student, two payments, one refund) created via direct API calls against the already-authenticated admin session (`tokenFromStorageState()`, the same pattern `payment-dates-and-cards.spec.ts` established - never a fresh login, so this never touches the backend's `authLimiter`), screenshotting the desktop table (light/dark), a filtered view, the history window's running balance/Recorded by columns, the phone-width card list, and the phone-width bottom sheet.

### Explicitly out of scope, confirmed unchanged

Refund/void rules, payment immutability, the Record Payment form, the payment-before-booking credit gate (since renamed to `paymentStatusService.ts` - see §43/§49), lesson cost logic, fee flags, and adjustment hashing - none of `paymentService.ts`'s write paths, `adjustmentService.createAdjustment`'s locking/validation, or the eligibility/status service were touched by this section's own work. The only backend changes described in this section are additive reads: a new `JOIN users` on an existing query, and one new, read-only reporting function.

---

## 49. Payment reminder only: removing the booking block, and a Payments-page status/balance disagreement (payment-reminder-only)

The payment-before-booking feature (§43's original version) is replaced entirely by an always-informational reminder - see the rewritten §43 above for the full current design (`paymentStatusService.ts`, the renamed `/payment-status` endpoint, the reworded reminder (since §127 the payment part), and the removal of the create-path transaction/row-lock and the Settings "Payments and Booking" tab). This section covers the one additional bug found and fixed while doing that work.

### Payments page: Balance $0.00 but Status "Unpaid"

A student could show `Balance: $0.00` (correctly "nothing outstanding") while `Status` showed "Unpaid" on the same row, same request - reported against a demo student who had, in fact, already paid in full. The two figures are NOT independently sourced (both come from the same combined `Student.paymentSummary`, already merged across a student's BTW and DE enrollments by `studentService.ts`'s `combinePaymentSummaries`) - the bug was entirely inside `Payments.tsx`'s own display mapping, `getPaymentInfo` (around line 227 before the fix).

**Root cause**: `computePaymentSummary` (`enrollmentService.ts`) returns `paymentStatus: 'unknown'` (not `'paid'`/`'partial'`/`'unpaid'`) whenever `totalCost` isn't computable yet - no `totalCost` override and no non-cancelled/non-no_show lesson booked yet - regardless of whether the student has already prepaid. `outstandingBalance` is `null` in that same case (also "not computable," not "zero," though it renders the same via `?? 0`). `Payments.tsx`'s old code collapsed `'unknown'` straight to `'unpaid'` unconditionally: `status: summary.paymentStatus === 'unknown' ? 'unpaid' : summary.paymentStatus`. A student who prepaid before booking any lesson therefore showed a correct $0.00 balance (nothing owed against an unknown cost) next to an incorrect "Unpaid" status (should read as having paid, since `totalPaid > 0`).

**Fix** (`Payments.tsx`'s `getPaymentInfo`, a few lines, with tests - no backend change, since `computePaymentSummary`/`combinePaymentSummaries`'s own `'unknown'` semantics are correct and used elsewhere): when `paymentStatus` is `'unknown'`, derive the displayed status from the same `totalPaid` figure the page already reads, the same way `combinePaymentSummaries`'s own paid/partial/unpaid branches already do - `'paid'` if `totalPaid > 0`, else `'unpaid'`. `credit`/`balance` are unchanged (`?? 0`, as before). Covered by two new tests in `Payments.test.tsx`: a prepaid, cost-unknown student shows "paid" (not "unpaid") next to its $0.00 balance; a brand-new, truly-nothing-paid student still correctly shows "unpaid" in the same `'unknown'` state.

### Other candidate causes investigated and ruled out

Before landing on the above, several other hypotheses were traced through the actual arithmetic (not guessed) and found not to reproduce the bug: `combinePaymentSummaries`'s own paid/partial/unpaid logic is internally consistent whenever `totalPaid > 0` and the combined `outstandingBalance` is `0` (both the "fully paid, both programs known" and "one program unknown, one program zero-balance" cases resolve to `'paid'` correctly); a stale/inactive BTW enrollment being excluded from `activeEnrollments` would drop real balance data from the list entirely, not just mislabel its status, so it doesn't match a report where balance displayed correctly; `round2` floating-point residue was ruled out since the report explicitly showed balance as exactly $0.00, not a near-zero amount. The list view (`attachProgress`, batch) and single-student detail view (`getStudentById`) do resolve a student's displayed DE enrollment via two separately-written selection helpers (`getDeEnrollmentsBatch` vs. an inline active/completed/updated-at preference order) - not proven to disagree in practice, but flagged here as a latent list-vs-detail inconsistency risk worth knowing about if a future report describes the list and detail pages disagreeing with each other (as opposed to this bug, which was two figures disagreeing on the same page).

---

## 50. Student date of birth is optional (student-dob-optional)

**Creating a student never requires a date of birth, on any path** (the admin form, the guardian-linked create path, or a direct API call). `students.date_of_birth` was already nullable in `001_baseline.sql` (and confirmed nullable in the live schema) - no migration was needed. What changed was purely runtime validation: the two hard `if (!data.dateOfBirth) throw ...` blocks in `studentService.createStudent`/`createStudentWithGuardian`, the route-level `validateRequired(['fullName', 'dateOfBirth'])` on `POST /students`, and the frontend `StudentModal.tsx` create form's `required` attribute/disabled-submit condition are all removed. Editing a student still freely allows adding, changing, or clearing a DOB (`updateStudent` never had a DOB requirement of its own).

### An unknown DOB is treated as a minor everywhere age matters (the safest assumption)

`studentProgressService.ts`'s `calculateAge(dob, ...)` already returned `null` for a falsy DOB, and its own `isMinor = age === null || age < 18` already treated that as a minor - this pattern was found, during this task's own investigation, to already be correctly replicated at every other age-dependent call site in the backend (`studentService.ts`, `enrollmentService.ts`, `certificateService.ts`, `classroomService.ts`, `studentGuardianService.ts`) and on the frontend (`StudentModal.tsx`'s own `isAdult = studentAge !== null && studentAge >= 18`). One real bug was found and fixed in this sweep: `StudentModal.tsx`'s Guardian section red "required" asterisk was additionally guarded with `&& studentAge !== null`, which suppressed the asterisk specifically when DOB was unknown - backwards from "unknown DOB is a minor." Fixed by dropping that extra guard; `!isAdult` alone already correctly covers the unknown case.

### Completion, certificate issuance, and transcript generation are blocked without a known DOB

These three backend write paths are permanent, legally-meaningful records that (unlike ordinary age-dependent math) can't safely proceed on an "assume minor" guess - they need the actual value. Each now starts with `requireDateOfBirth(dateOfBirth)` (new shared helper, `backend/src/utils/dobRequired.ts`), which throws `AppError("Add this student's date of birth to continue", 400, undefined, 'DOB_REQUIRED')` when the student's `date_of_birth` is null:

- **`enrollmentService.markEnrollmentCompleted`** - checked immediately after the existing guardian-check query (which already fetched `date_of_birth`), before the guardian gate itself, so the more fundamental problem (no DOB at all) surfaces first.
- **`enrollmentService.completeAndIssueDeCertificate`** (classroom DE's combined complete+certificate action) - same placement, same reasoning.
- **`certificateService.recordCertificate`** - a new query fetches the student's `date_of_birth` (this function didn't read it before). In the normal flow this is unreachable (completion itself already requires a DOB), but DOB can be cleared again afterward via `updateStudent` (rule 6), so this is checked directly here too rather than trusting the upstream gate alone. The function's own "never gated by age" doc comment stays accurate - this checks DOB *presence*, not the age it computes to.
- **`transcriptService.generateWithdrawalTranscript`** - already selected `s.date_of_birth` in its join but never used it; now gates on it. 13 CCR §340.27 entitles a minor specifically, and an unknown DOB is treated as a minor everywhere else in this app, so the right can't be safely confirmed without knowing it.

**Frontend**: `apiErrorMessage.ts` gained a sibling `apiErrorCode(err)` helper that reads the same error envelope's optional `code` field. `StudentModal.tsx`'s three corresponding mutations (`completeEnrollmentMutation`, `recordCertificateMutation`, `generateTranscriptMutation`) each check `apiErrorCode(mutation.error) === 'DOB_REQUIRED'` and render a shared `renderDobRequiredNotice()` banner ("Add this student's date of birth to continue" + a "Go to Details tab" link) instead of - or, for the certificate form, in addition to suppressing - their existing generic error message. The link (`goToDobField`) switches to the Details tab and scrolls to the DOB field via a new `dobFieldRef`, reusing the file's existing scroll-section convention. One endpoint-level wrinkle: `enrollmentsApi.getWithdrawalTranscript` requests `responseType: 'blob'` (it serves a downloadable file on success) - axios still wraps a non-2xx JSON error body as a `Blob` under that responseType, so `apiErrorMessage`/`apiErrorCode`'s `.response.data.error`/`.code` reads would silently find nothing. Fixed by catching the error inside that one API function, detecting a `Blob` response body, and parsing it back into the same JSON shape a normal request would have gotten, before re-throwing - transparent to every caller's existing error handling.

### The "Birth date missing" badge (`studentStatus.ts`'s shared `getNeedsAttentionReasons`)

A `!student.dateOfBirth` check was added as one more entry in `getNeedsAttentionReasons` - the exact same shared, single-source-of-truth function that already produces the "Needs guardian"/"Fee due"/"No-show follow-up"/"Follow up" pills rendered identically in both the Students list (table and card views) and `StudentModal`'s own detail-view summary. This ~3-line addition satisfies "a badge in both the student's page and the students list" for free, with no new component and no risk of the two surfaces drifting apart. **Not** wired into `UnifiedSearchResults.tsx` (the 2+ character search-overlay component `Students.tsx`'s search box shows) - that component deliberately renders only the lightweight `PersonSearchResult` shape `GET /search/people` returns (no progress/attention data at all, per its own doc comment), and widening that endpoint's response shape to carry attention-flag data was judged out of scope for what the task asked for (a small badge/notice, not a search-overlay redesign) - flagged here as a known gap if a future report asks why the badge doesn't show while typing in that search box specifically.

---

## 51. Email dates and times use the school's clock (email-dates-tenant-time)

Closes the two email items from §46's follow-up list (reminder emails, lesson invite email). No migration, no new dependency.

### What was actually true about the data

`lessons.date`/`start_time`/`end_time` are the **school's own wall-clock** (§7) - a 5:30 PM Pacific lesson is stored `date = 2026-12-31`, `start_time = 17:30:00`, even though that instant is already Jan 1 in UTC. So an email must print those values as the school's day and time, and must never convert them to or from UTC or the server's zone. Only genuine instants (a reminder's *due time*) need real timezone math. The bugs were in how the values were read and rendered, not in what was stored.

### Every place an outgoing email prints a lesson date or time

Only two files call `sendMail`: `lessonInviteService.ts` and `notificationProcessor.ts`. Everything else was checked and has no email date/time output.

| Place | Before | Now |
|---|---|---|
| `notificationProcessor.getLessonDetails` -> all four templates in `templates/emailTemplates.ts` (24h reminder, 1h reminder, booking confirmation, cancellation; subject, HTML and text each) | date: `new Date(lesson_date).toLocaleDateString(...)` in the *server's* zone (wrong day when the server is behind UTC); time: raw Postgres text like `17:30:00` | date: `l.date::text` -> `formatTenantDateLong(date, tenantTimezone)`; time: `formatWallClockTime12h` ("5:30 PM") |
| `lessonInviteService.sendLessonInviteForLesson` (subject, HTML, text, `.ics`) | read `l.date` as a pg `Date` and took `toISOString().split('T')[0]`; pg parses a `date` column at midnight in the Node process's zone, so a non-UTC process shifts the day | `l.date::text AS lesson_date`, no `Date` round-trip; same shared formatters |
| `templates/emailTemplates.ts` | prints whatever `lessonDate`/`lessonTime` it is handed | unchanged (wording/design untouched); now receives display-ready text |
| `notificationQueueService.ts` | history/queue reads return `l.date`/`start_time` for the Notification History page (an admin screen, not an email) | unchanged here - see follow-ups |
| `instructorLicenseNotificationService.ts` | in-app (not email) notification text; already uses `daysBetweenTenantDates` | unchanged |
| `notificationService.ts`, `config/email.ts` | no lesson dates/times | unchanged |

The shared formatters live in `backend/src/utils/tenantTime.ts` (the single timezone module, §7): `formatTenantDateLong` (the invite's old private `formatDate`, moved; `lessonInviteService.formatDate` is kept as a thin exported wrapper so existing callers/tests are unchanged) and `formatWallClockTime12h` (the invite's old private `formatTime`, moved, plus a guard so a malformed value is returned as-is instead of printing `NaN`). The invite `.ics` already emitted correct UTC `DTSTART`/`DTEND` instants and is unchanged.

The only visible wording change is the *time* in the four reminder-pipeline emails: it now reads "5:30 PM" (the same style the invite email already used) instead of the raw `17:30:00`.

### Reminder timing ("when to send")

- **Queueing** (`lessonService.createLesson`) already derived the lesson's real start instant with `zonedWallClockToUtc` in the tenant zone and subtracted 24 h / 1 h of real elapsed time, so the *instants* were right. That math now lives in `instantBeforeTenantWallClock` (tenantTime.ts) so it is unit-testable; across a DST shift "24 hours before" is 24 elapsed hours (the local clock reads 23 or 25 hours earlier), not "same clock time yesterday".
- **Bug found and fixed - how the instant was written.** `notification_queue.scheduled_send_time` is `timestamp without time zone` holding UTC wall-clock. The code bound a JS `Date`; pg serializes a `Date` in the **process's** zone and Postgres silently drops the offset for this column type, so under any non-UTC process the stored due time was off by the process's UTC offset (probed: a 16:00Z instant stored as 12:00 under `TZ=America/New_York`). Production runs `TZ=UTC`, which is why it never showed, but §7 makes "server timezone is irrelevant" an invariant. The instant is now bound as an ISO string through a new `utcTimestampParamSql` helper (`($N::timestamptz AT TIME ZONE 'UTC')`) - the same "never bind a `Date` into a UTC wall-clock column" rule §45/§46 applied to payments and `completed_at`. Applied at the three reminder inserts in `createLesson` and `notificationQueueService.createTestNotification`.
- **Bug found and fixed - the processor could not run at all.** `notificationProcessor` selected columns that do not exist (`scheduled_for`, `retry_count`, `lessons.lesson_date`; the real ones are `scheduled_send_time`, `attempt_count`, `lessons.date`), so `processQueue()` and `retryNotification()` always errored before building an email. Reading the lesson date and the due time is exactly what this task touches, so those three column names were corrected and the due-check now compares against the current UTC wall-clock explicitly (`scheduled_send_time <= NOW() AT TIME ZONE 'UTC'`). Nothing was scheduled or enabled: there is still no cron, `processQueue` still only runs from the manual `POST /notifications/process`.

### Guard

`noServerLocalDateDerivation.test.ts` now also scans `notificationProcessor.ts`, `notificationQueueService.ts` and `templates/emailTemplates.ts` (empty allowlists), and the stale `lesson.lesson_date.toISOString().split('T')[0]` allowlist entry for `lessonInviteService.ts` was removed.

### Numeric string coercion at the email boundary (`fix/email-numeric-string-coercion`)

Closes the two numeric-string items from this section's original follow-up list (`lessons.cost` crashing booking confirmations on `.toFixed(2)` and `lessons.duration` printing `"120.00 minutes"` in invite emails). No migration, no new dependency.

- **Shared pure helper (`backend/src/utils/numericCoercion.ts`):** `coerceFiniteNumber` converts Postgres `numeric` strings (like `"70.00"`, `"0.00"`) and finite numbers into JS `number`s, returning `undefined` (never `NaN`) for `null`, `undefined`, empty/whitespace strings, or non-finite values; `coerceWholeMinutes` rounds finite duration values into whole minutes (`"120.00"` → `120`).
- **Service boundaries:** `notificationProcessor.getLessonDetails` (typed raw `LessonDetailsRow`) now coerces `cost`, `duration`, and `vehicle_year` once into numbers when constructing `LessonDetails`. `lessonInviteService.sendLessonInviteForLesson` (typed raw `LessonInviteRow`) now coerces `duration`, `lesson_number`, and `hours_required` once when constructing `LessonInviteData`.
- **Defensive templates:** `emailTemplates.ts` (`generateBookingConfirmationEmail`, `generate24HourReminderEmail`, `generate1HourReminderEmail`) and `lessonInviteService.ts` (`generateICSContent`, `generateEmailHTML`, `generateEmailText`) also run defensive coercion so a direct caller passing a numeric string, `0`, `"0.00"`, `""`, `null`, or `undefined` never throws or prints `NaN` or raw `.00` decimals. The existing zero/missing-price display rule is preserved: non-zero prices render `$XX.XX`, while `0`, `"0.00"`, `""`, `null`, and `undefined` all omit the Cost row/line identically.

### Known follow-ups (found, not fixed)

- **Booking-confirmation emails crash on a lesson with a cost** — **FIXED** (see "Numeric string coercion at the email boundary" above).
- **Invite email "Duration" printing `"120.00 minutes"`** — **FIXED** (see "Numeric string coercion at the email boundary" above).
- **Rescheduling does not re-queue reminders.** `updateLesson` never touches `notification_queue`, so a moved lesson keeps reminders due relative to its *old* time (the email body, read at send time, shows the new date/time).
- **Notification History page** (`NotificationHistory.tsx`) prints `lessonDate`/`lessonTime`/`scheduledSendTime` raw from `notificationQueueService`; fixing it means resolving display values server-side (the frontend must not do timezone math).
- **`recordNotificationFee`** inserts into `treasury_transactions`, which does not exist in the migrated schema; the insert fails and is swallowed (logged), so notification fees are never recorded.
- **No scheduler:** automatic reminder sending is still not wired up (`notificationQueueService` header documents this).

---

## 52. User names and the profile icon (user-profile-names)

No migration: `users.full_name` and `users.phone` already exist (`full_name` nullable since migration 002; `phone` is `varchar(20)`). No new dependency.

### What was wrong (all three reported findings verified)

1. **Header** (`Header.tsx`) printed `localStorage['user_name'] || 'Admin User'` and `localStorage['user_email']`. Nothing in the frontend ever writes those keys, so every user was "Admin User" with no email, and the round icon was a button with no handler. `InstructorLayout` has no fallback of its own - it renders the same `Header` - so one fix covers both layouts. No other layout or component had the fallback (`Sidebar` and `AccountSwitcher` never print the user's name).
2. **Accept invite** collected only a password; `inviteUserToTenant` creates the user with `full_name = NULL`, so `TeamSettings` showed "Pending User" for invited *and* active members forever.
3. **No self-service**: `PATCH /users/:id` is `requireRole('owner','admin')` and edits memberships, so an ordinary user had no way to set their own name or phone.

### Header identity and avatar menu

> Since §103 there is no header. The same identity, initials and menu now sit behind the round avatar: at the bottom of the rail, or at the top right of the page below 1024px (`NavRail.tsx`, `AccountSheet.tsx`, `AccountItems.tsx`).

`Header` renders `UserMenu` (`components/layout/UserMenu.tsx`), which reads the signed-in user from `useAuth()` only. The name shown is the trimmed full name, else the email (never repeated on a second line); the avatar is a round button with initials; clicking it opens a menu with **My profile** (`/profile`) and **Log out** (the old standalone logout icon was folded into it). The menu repeats name and email, because the inline name/email block is hidden below the `sm` breakpoint. Outside-click, Escape and choosing an item close it; `aria-haspopup`/`aria-expanded` are set. `utils/userDisplay.ts` holds `getDisplayName`, `hasFullName` and `getInitials` - first letters of the first and last word of the name (`\p{L}` based, so apostrophes, accents and non-Latin names work; code-point safe), falling back to the email's first letter/digit, then `?`; none of it can throw on null/empty input.

### My profile (`/profile`, `pages/Profile.tsx`)

One route for every role - no `RequireRole`, because it is the user's own account. `ProfileRoute` in `App.tsx` shows it in `AppLayout`; an instructor is led to `/my/profile`, which has the same forms in a window (§28). Editable: full name (max 100) and phone (max 20). Read-only: email, role, school name. A **Change password** section calls the *existing* `POST /auth/change-password` (client-side: min 8 characters, confirmation must match). Saving calls `authApi.updateProfile` and then `useAuth().refreshUser()`, so the header changes immediately. This page is the sign-in *account*; an instructor's own record (license, contact info) is separate, and changing one doesn't change the other.

**Session-preservation wrinkle in `authApi.changePassword`:** the endpoint answers a wrong *current* password with `401`, and the shared axios interceptor treats every 401 as an expired session and deletes the stored token - a typo would silently log the user out. `changePassword` now captures the token/tenant id first and restores them for that one case (a `401` whose message is "Current password is incorrect"); any other 401 (a genuinely expired token) is left to log out as before. The backend status code was deliberately not changed (existing endpoint, backward compatible) - see follow-ups. *(Since §64: the interceptor itself skips that one 401, so the restore is now belt and braces. A successful change returns a fresh token, which `changePassword` stores.)*

### `PATCH /api/v1/auth/me` (self-service)

Authenticated users of any role; `{ success, data, message }` envelope; `data` is the same payload as `GET /auth/me` so the client can refresh from it. Route-layer middleware (all in `middleware/validate.ts`, the hand-rolled pattern): `rejectUnknownBodyFields(['fullName','phone'])` - any other field (`email`, `role`, `tenantId`, `userId`, `id`, `membershipStatus`, ...) is rejected with **400**, not silently ignored; `validateFullName` (required, trimmed in place, 1-100 Unicode characters, no control characters; apostrophes, hyphens and accents are allowed); `validateOptionalPhone` (absent = leave unchanged, `null`/blank = clear, otherwise trimmed, <= 20 chars, digits and `+ ( ) . - # x` and spaces only).

The SQL lives in `authService.updateCurrentUserProfile`: it updates **only** `full_name` (and `phone` when sent) for the user id and tenant id taken from the verified JWT - never the body - and only `WHERE EXISTS` an *active* membership of that user in that tenant, so a token for a tenant the user does not belong to (or a suspended membership) changes nothing and returns 404. No personal data is logged.

### Accept invite saves the name

`AcceptInvite.tsx` has a required **Your full name** field (max 100) sent with the password; `POST /auth/accept-invite` accepts an optional `fullName` (route-level `validateFullName(..., { required: false })`: blank/missing = not provided). **Backward compatible:** an old link/cached page that sends only a password still activates the account, leaves the name empty, and the user is then prompted by the banner below.

- `userService.acceptInvite` stores the name with `COALESCE(NULLIF(BTRIM(full_name), ''), $3)`: it only *fills* a missing name and never overwrites one already on the account (a user can belong to several schools, and this call is authenticated only by the invite token).
- New public **`GET /auth/invite-info?token=`** returns just `{ email, fullName }` for a valid pending invite (same validity rules and generic error as accept) so the form can show who is joining and pre-fill a name already on file. Note the invite modal itself does not collect a name today (`usersApi.invite` accepts one but the backend ignores it), so a pre-fill can only occur for an existing account being invited to another school. It is deliberately **not** behind `authLimiter`: the token is a secret 256-bit value, and every page load makes one lookup, which would otherwise burn the 10-per-15-minutes credential budget (shared with login and accept-invite for the whole IP, e.g. a school office). The general `apiLimiter` still applies.

### "Add your name" banner

`ProfileNameBanner` (rendered at the top of `<main>` in both `AppLayout` and `InstructorLayout`) shows "Add your name so your team can recognize you. Go to My profile" while `fullName` is empty/whitespace. Dismissing hides it for the rest of the browser session (`useSessionState`, keyed by user id), so it returns at the next sign-in until a name exists; it is never shown on `/profile` itself, and it disappears for good once a name is saved.

### Team page labels

`TeamSettings` replaces "Pending User": a member with a name shows name over email; with no name and status `invited` shows the email over "Invited, not signed up yet"; with no name otherwise shows the email over "Name not set". The status badge and every action are unchanged. The row avatar uses the same `getInitials`.

### Instructor names can disagree with account names

`instructors.full_name` (the instructor *record* used for scheduling, lessons, emails and earnings) and `users.full_name` (the sign-in account, now editable by the user) are separate columns, linked only by `user_tenant_memberships.instructor_id`. Nothing syncs them, so an instructor who edits their account name here will not change what appears on lessons or schedules, and an admin editing the instructor record does not change the account name. This task deliberately did not touch the instructors table.

### Known follow-ups (found, not fixed)

- **Possible account takeover through invites - FIXED in §53** (`invite-no-password-overwrite`). Originally: `inviteUserToTenant` accepted any email, including one that already belonged to an existing account, and `acceptInvite` then set `password_hash` for that user.
- `POST /auth/change-password` returns `401` for a wrong current password; `400`/`403` would not collide with the interceptor's "expired session" handling (the frontend works around it, above).
- The Team table does not scroll horizontally on a phone (Status/Role/Actions are cut off), and the accept-invite page hard-codes a light gradient so its heading is nearly invisible in dark mode. Both pre-existing.
- The invite modal does not collect a name, so an admin cannot pre-set one.

---

## 53. Invites can no longer take over an existing account (invite-no-password-overwrite)

No migration, no new dependency. A security fix found while building §52.

### The hole

A `users` row is **global** - one per email, shared by every school the person belongs to, with one password. `inviteUserToTenant` accepts any email, including one that already had an account, and `acceptInvite` then unconditionally set that user's `password_hash`. An owner/admin of school A could invite the email of a person who belongs to school B, accept their own invite with a password they chose, and then log in as that person - taking over their account and every membership it has.

### The fix (step 3 design: the accept call needs the signed-in session of the same account)

`acceptInvite` first classifies the invited account (it reads only *whether* a password exists, never the hash):

| Account state | What a link may do |
|---|---|
| **Brand-new** - no password **and** no active membership anywhere | Original flow, old links included: the invitee sets a password (and optionally a name). The write is guarded in SQL (`... WHERE password_hash IS NULL`), so two racing accepts cannot both set one. A password is required (400 without). |
| **Existing** - has a password, or an active membership somewhere | The password is **never changed** and any password in the request is ignored/not required. The caller must be **signed in as that same account**: no session = **401**, a session for a different user = **403** (even an admin of the inviting school). Only then is the membership for the invite's school activated. |
| Password-less **with** an active membership elsewhere (an account an admin created without a password) | **409** - nobody can prove they own it from a link; an admin sets a password for it instead. |

Why this design: it is the smallest thing that is safe. Proving ownership of an existing account already exists (logging in), so the accept call simply requires the JWT whose `userId` equals the invite's user. `POST /auth/accept-invite` now runs `optionalAuthenticate` (new, in `middleware/auth.ts`): a valid `Authorization` bearer sets `req.user`; a missing, malformed, expired or stale token is treated as "not signed in" and **never rejected**, so a brand-new invitee whose browser holds an old token is unaffected. The token's school is irrelevant - only the user id is compared - so a person signed in at their *other* school can accept their invite here. The membership activation is also race-safe (`... WHERE id = $1 AND status = 'invited'`), so a replayed or concurrent accept 400s.

`GET /auth/invite-info` (still token-only, still no login) now returns `{ email, fullName, existingAccount }`. `existingAccount` is the only thing revealed about the account's state, and for an existing account `fullName` is **withheld** (null) - §52's pre-fill would otherwise have let whoever holds the link (including the inviting admin) read an existing account's name. It is not routed through `authLimiter` (see §52).

**Frontend:** `AcceptInvite.tsx` branches on `existingAccount`. For an existing account there are no password/name fields: not signed in -> "You already have an account. Sign in to join this school." with a **Sign in to join** button to `/login` carrying the invite link as `state.from`; signed in as the invited email -> **Join this school** (calls accept with the token only); signed in as someone else -> an explanation and **Sign out**. `Login.tsx` now returns to `from.pathname` **plus `from.search`** (previously the query string was dropped, which would have lost the token). The server is authoritative; the email comparison in the page is only a hint.

### Step 4: every other path that touches an existing user's `password_hash` / `full_name`

| Path | Finding | Action |
|---|---|---|
| `userService.acceptInvite` | The takeover above. | **Fixed.** |
| `userService.resetUserPassword` (admin reset of a teammate) | Tenant-scoped to "has a membership here", but the password is global: an admin could reset the password of any account that also belongs to - or is pending at - another school, once that account had a membership at the admin's school (which `POST /users` made trivial to create, next row). A **real takeover path** by itself. | **Fixed.** All the target's memberships are read; none for this tenant = 404, **any for another tenant (any status) = 403**. Teammates who belong only to this school are unaffected. Trade-off: a person who legitimately works at two schools can no longer be reset by either school's admin (there is still no self-service "forgot password"; they can change their own password while signed in). |
| `userService.createUserAndAddToTenant` (`POST /users`) | For an existing email it silently **attached that account to the admin's school as an active member, with any role, and returned the person's name/phone** - no consent, a PII leak, and the first half of the reset chain above. | **Fixed.** An existing email now returns **409** ("invite them instead") before any write; only the id is looked up. New emails behave as before. (Nothing in the frontend calls this endpoint.) |
| `inviteUserToTenant` | Creates a placeholder user (null password/name) for a new email; for an existing email it only adds an `invited` membership. The answer has the same fields for both (§72 "Invited, and not accepted yet"). No write to the existing user. | No change needed (the dangerous step was accepting). |
| `authService.changePassword` | Requires the current password. | OK. |
| `authService.updateCurrentUserProfile` (§52) | Writes only the caller's own `full_name`/`phone`, scoped to an active membership. | OK. |
| `tenantSignupService` | Rejects an existing email with 409 before inserting. | OK. |
| `userService.updateUserMembership` (`PATCH /users/:id`) | Writes only membership columns. | A status can't be changed while the membership is `invited`: accepting is the only way in (§72 "Invited, and not accepted yet"). |

### Known follow-ups (found, not fixed)

- **Placeholder accounts can still be claimed by whoever holds an invite link for them.** An email that has never registered becomes a password-less placeholder when invited. If two schools invite the same new email, either admin can accept first and set the password; likewise an admin can accept their own invite for an address they do not control (the same as before this task, "keep new-user links working exactly as before"). The real person is then locked out of that address. Closing it needs email verification (proof of mailbox), which this app does not have.
- No email is sent for invites yet - links are copied by hand - so possession of a link is the only proof of identity for a brand-new invitee.

---

## 54. Notification routes: tenant scoping and role gates (fix/notifications-tenant-scoping-and-roles)

No migration, no new dependency, no API shape change. Closes the "notification routes tenant scoping and role gates" item from §51's follow-ups.

### The hole

`routes/notifications.ts` ran only `authenticate` + `requireTenantContext`, so **any** signed-in member of any school - an instructor included - could call every route. Worse, two of them were not scoped to the caller's school at all:

- `POST /notifications/process` called `notificationProcessor.processQueue()` with no tenant: `getPendingNotifications` selected every school's due `notification_queue` rows, so one school's user could send (and mark sent/failed) every other school's queued emails.
- `POST /notifications/:id/retry` looked the row up by `id` alone (`SELECT * FROM notification_queue WHERE id = $1`), so any school's notification id could be re-sent and re-marked by a user of a different school.
- `markNotificationSent`/`markNotificationFailed` updated `WHERE id = $1` with no tenant filter.

Impact today is limited because SMTP is not configured in production (§51), but the holes would have gone live the moment email was turned on.

### The fix

- **Processor** (`services/notificationProcessor.ts`): `processQueue(tenantId)` and `getPendingNotifications(tenantId)` require a tenant and filter `WHERE tenant_id = $1`. There is deliberately **no all-schools mode** and still **no scheduler** - processing only ever happens from the manual endpoint, for the caller's own school. `retryNotification(id, tenantId)` looks the row up `WHERE id = $1 AND tenant_id = $2` and throws `AppError('Notification not found', 404)` when nothing matches, so another school's id is indistinguishable from a missing one (existence never leaks across schools). `markNotificationSent(id, tenantId)` / `markNotificationFailed(id, tenantId, message)` add `AND tenant_id = $2`; `processNotification` passes the queue row's own `tenantId`. These four functions have no other callers (checked by search: the controller, plus tests).
- **Controller** (`controllers/notificationQueueController.ts`): `processQueue` and `retryNotification` take the tenant from `getTenantId(req)` - never from the request body.
- **Routes** (`routes/notifications.ts`): role gates are applied **per route**, never via `router.use(requireRole(...))` (§28 explains why a router-wide gate leaks onto other routers mounted at the same prefix). `requireRole` re-reads the membership from the database on every request.

| Route | Allowed roles |
|---|---|
| `GET /notifications/queue` | owner, admin, staff |
| `GET /notifications/history` | owner, admin, staff |
| `POST /notifications/process` | owner, admin, staff (staff use the Notification History page's Process Queue button) |
| `POST /notifications/:id/retry` | owner, admin; `validateUUID('id')` runs after the role gate, so a malformed id is a 400 |
| `POST /notifications/test` | owner, admin |

Instructors get 403 on all five. The frontend needed no change: the Notification History page is already owner/admin/staff only, and it only calls `/history` and `/process`.

- **Defense in depth** (`services/lessonService.ts`): the student/instructor email lookups that feed the queued booking and cancellation notifications in `createLesson` and `cancelLesson` now read `WHERE id = $1 AND tenant_id = $2`. `createLesson` already validates both ids against the tenant earlier, so this does not change behavior today; it keeps an email lookup from ever resolving another school's person if that earlier check moves.

### Tests

- `notificationRoutesTenantScoping.test.ts` (mocked DB, real Express app): instructor 403 on all 5 routes with nothing executed; staff 200 on `/queue` and `/process`, 403 on retry and test; malformed retry id 400 before any query; another school's id 404 with the lookup bound to `[id, callerTenantId]` and no UPDATE issued; `/process` calls `processQueue(callerTenantId)` and the real pending-rows SQL filters `tenant_id = $1`.
- `notificationTenantScopingRealDb.integration.test.ts` (real Postgres, two fake schools): `processQueue(A)` sends and marks only A's row while B's row is byte-identical (`row_to_json`) afterwards; retrying B's id as A rejects with 404 and B is unchanged with no email sent; the mark functions with the wrong tenant change nothing, and with B's own tenant they do (so the negative case is not vacuous).
- Existing tests updated for the new signatures (`notificationProcessorEmailDates.test.ts`, `emailDatesTenantTimeRealDb.integration.test.ts`) and for `requireRole`'s membership lookup on `/history` (`lessonBookingNotificationQueue.test.ts`); `lessonBookingNotificationQueue.test.ts` and `lessonReviewTransitions.test.ts` now also assert the tenant-scoped email lookups.
- Regression-proven: with the four source files temporarily reverted, 16 of the new/updated assertions fail (every new route and real-DB case except the staff-on-`/queue` positive control, which was allowed before too); all pass with the fix. See `docs/TESTING.md` §2.83.

### Known follow-ups (found, not fixed)

- `retryNotification` holds one pooled connection for the whole retry while `processNotification` checks out further connections (lesson lookup, mark, fee). Pre-existing; harmless at current volume.
- `notificationProcessor.ts` still logs with `console.*`, including the recipient email address at info level on a successful send; moving it to `createLogger` and logging ids only is a separate cleanup.
- `recordNotificationFee` still inserts into the nonexistent `treasury_transactions` table (§51, unchanged).

---

## 55. Go-live operator scripts store UTC, like the app (fix/go-live-bootstrap)

No migration, no new dependency, no API or login change. Found while dry-running the go-live procedure (`docs/OPERATIONS.md` §7) against a fresh, empty local database.

### The bug

§45 made "every `timestamp without time zone` column holds UTC wall-clock" an enforced rule by giving the app's pool `options: '-c timezone=UTC'`. The two operator scripts open their **own** `pg` connection and never got that option:

- `npm run signup:invite` (`src/scripts/signupInviteCli.ts`) - `generate` writes `created_at` (default `now()`) and `expires_at = NOW() + N days` in the Postgres **server's** default zone. The signup endpoint checks `expires_at > NOW()` in a UTC session, so on a non-UTC server a code lived hours shorter (or longer) than printed. Measured on a Pacific local server: stored 480 minutes off, and `list` showed a code that had expired two hours earlier as `active`.
- `npm run bootstrap:tenant` (`database/bootstrap-first-tenant.js`) - the school's, owner's and membership's `created_at` and `tenant_settings.onboarding_completed_at` were written in the server's zone.
- Separately, `list`/`generate` printed dates by letting `pg` parse them into JS `Date`s, which `pg` does in the **laptop's** zone (§45's read-path rule) - so even correctly-stored UTC values would print 7-8 hours off on a Pacific laptop.

Production has probably been unaffected because Railway's Postgres defaults to UTC (§45), but that is luck rather than a guarantee, and both scripts are meant to be run from the operator's laptop.

### The fix

- `signupInviteCli.buildCliClientConfig()` and the new `database/scriptClientConfig.js` (`scriptClientConfig()`, used by the bootstrap) return the same five `DB_*` settings as before plus `options: '-c timezone=UTC'`. An explicit `options` also overrides any `PGOPTIONS` on the operator's machine.
- `generateCode`/`listCodes` format every timestamp in SQL as UTC text (`to_char(col, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`) and `listCodes` decides `used`/`active`/`expired` in SQL with the signup endpoint's own `expires_at > NOW()` test, so the CLI and the endpoint can never disagree. Output is labelled UTC.
- `GenerateCodeResult.expiresAt` and `InviteCodeListRow`'s timestamps are now ISO strings (only this CLI uses them); `InviteCodeListRow` gained `status`.

### Not changed (follow-ups, found during the same dry run)

All three were **fixed in §56** (`fix/health-check-and-small-fixes`):

- **`run-all-migrations.js` has the same missing UTC option.** It only affects `schema_migrations.applied_at` and any `NOW()` inside a migration's own SQL (e.g. 006's onboarding backfill). Harmless on a UTC server; left alone because the task scoped the fix to the two scripts.
- **`GET /health` checks for the demo seed account** (`admin@budgetdrivingschool.com`), not database reachability: on a clean production database it reports `DEGRADED (missing admin)` forever, and it returns HTTP 200 even when the database is unreachable.
- **`POST /availability/instructor/:id`, `PUT /availability/:id` (with notes) and `POST /availability/instructor/:id/schedule` 500 on every database built from the migrations**: `availabilityService` writes `instructor_availability.notes`, a column no migration creates. The app's own screen uses `PUT /availability/instructor/:id/week`, which works, so go-live is not blocked.

### Tests

`signupInviteCli.test.ts` gained connection-setting and SQL-shape assertions; `goLiveScriptsUtcRealDb.integration.test.ts` (real Postgres) simulates a Pacific-default server with `PGOPTIONS` and proves `generate`'s expiry, `list`'s status/format and the bootstrap's timestamps are UTC. With the UTC option removed, 5 of these fail (480 minutes off; an expired code listed as `active`). See `docs/TESTING.md` §2.84.

---

## 56. Health check, instructor-hours writes, migration runner UTC (fix/health-check-and-small-fixes)

Closes the three follow-ups listed in §55. No migration, no new dependency, no login/auth change.

### `GET /health` tests the database, not the demo account

`app.ts`'s health check ran `SELECT COUNT(*) FROM users WHERE email = 'admin@budgetdrivingschool.com'` - the seed data's demo account. On a clean production database (no seed) it reported `"database": "degraded (missing admin)"` forever, and it always answered HTTP 200, even when the query failed. It now runs `SELECT 1`:

| Database | HTTP | Body |
|---|---|---|
| answers | 200 | `success: true`, `status: "UP"`, `database: "healthy"` |
| query fails | 503 | `success: false`, `status: "DEGRADED"`, `database: "unreachable"` |

The other fields (`message`, `environment`, `version`, `timestamp`) are unchanged, and the connection error is never echoed. Nothing in the repo reads `/health` (the frontend does not); if Railway's **Healthcheck Path** is set to `/health`, Railway now sees a 503 when a new deployment cannot reach its database (`docs/OPERATIONS.md` §7 step 22).

### Instructor-hours writes no longer touch the missing `notes` column

`availabilityService.createAvailability`, `updateAvailability` and `setInstructorSchedule` (behind `POST /availability/instructor/:id`, `PUT /availability/:id` and `POST /availability/instructor/:id/schedule`) wrote `instructor_availability.notes`, which no migration has ever created, so all three answered 500 on every migrated database. They no longer write it; a `notes` field a client still sends is ignored (a `PUT` carrying **only** `notes` gets the existing `400 No fields to update`). The read mapping (`transformAvailability`) and the `InstructorAvailability.notes` type are unchanged, so response shapes are the same (`notes` was, and stays, always empty). No migration: removing the write was chosen over adding a column nothing uses. The weekly-grid endpoint the app's screen uses (`PUT .../week`) never wrote `notes` and is unchanged.

**Consequence worth knowing:** `setInstructorSchedule` deactivates all of an instructor's active slots and then inserts the new ones as separate statements, not in a transaction. While the insert always failed, every call wiped the instructor's hours and then answered 500. It now succeeds, but it is still not transactional (see follow-ups).

### Migration runner: UTC session

`database/run-all-migrations.js` now connects with `options: '-c timezone=UTC'`, the same as the app pool and `database/scriptClientConfig.js` (§55), so `schema_migrations.applied_at` and any `NOW()` inside a migration are UTC wall-clock on a server of any default zone.

### Tests

- `healthCheck.test.ts` (mocked DB): 200/`healthy` with exactly one `SELECT 1` and no `users`/demo-account lookup; 503/`unreachable` when the query fails, without echoing the error.
- `availabilityWritesRealDb.integration.test.ts` (real app, real migrated Postgres): create 201 and stored (a `notes` field ignored); update 200 and stored; `notes`-only update 400 (not 500); schedule replace 200 with exactly the new days active.
- `migrationRunnerUtcRealDb.integration.test.ts`: the runner's source sets the UTC option, and the real runner, run as a child process against a brand-new throwaway database with `PGOPTIONS` simulating a Pacific-default server, records every migration with `applied_at` within minutes of UTC now.
- Regression-proven: with the three source files reverted, all 8 fail - the hours calls with 500, `/health` with 200 while the database is down, and the runner 480 minutes off. See `docs/TESTING.md` §2.85.

### Known follow-ups (found, not fixed)

Both **fixed in §57** (`fix/availability-roles-and-transaction`):

- **Instructor-hours write routes have no role gate.** `availabilityRoutes.ts` runs only `authenticate` + `requireTenantContext`, so any member of a school - an instructor included - can create, change or replace any instructor's hours in that school (never another school's: every query is tenant-scoped). Same class of gap §28/§54 closed elsewhere.
- **`setInstructorSchedule` is not transactional** (deactivate-all, then insert one by one): a failure part-way leaves the instructor with fewer hours than before. Nothing in the app's screens calls it today.

---

## 57. Instructor-hours routes: role gates, and an all-or-nothing schedule replace (fix/availability-roles-and-transaction)

Closes §56's two follow-ups. No migration, no new dependency, no change to login or to any other route.

### Which case: no instructor screen reads or edits hours

Checked before choosing the gates, by walking every file reachable from the instructor-role screens - `InstructorLayout`, My Today (`/my/today`), My Students (`/my/students`), My Profile (`/my/profile`) and the shared `/profile` page (30 files). They make exactly five API calls: `authApi.updateProfile`, `authApi.changePassword`, `instructorsApi.getMe`, `lessonsApi.getByInstructor`, `studentsApi.getByInstructor`. **None reads or edits availability.** The only screens that do are `Lessons.tsx` (`getAllInstructorsAvailability`) and `Scheduling.tsx` (`InstructorWeeklySchedule`, `WeeklyAvailabilityGrid`: read + `setWeekAvailability`), both behind `RequireRole` with `ADMIN_STAFF_ROLES` (owner/admin/staff). `Settings.tsx` shows school-wide scheduling settings, not hours.

So, per the agreed rules: reads stay with whoever uses them today (owner/admin/staff), and writes are owner/admin/staff only - an instructor gets 403 for every instructor's hours, **including their own**. The "an instructor may change only their own hours" branch was not needed.

### Routes gated (per route, never `router.use` - §28)

| Route | Allowed |
|---|---|
| `GET /availability/all` | owner, admin, staff |
| `GET /availability/instructor/:instructorId` | owner, admin, staff |
| `POST /availability/instructor/:instructorId` | owner, admin, staff |
| `POST /availability/instructor/:instructorId/schedule` | owner, admin, staff |
| `PUT /availability/instructor/:instructorId/week` | owner, admin, staff |
| `PUT /availability/:id` | owner, admin, staff |
| `DELETE /availability/:id` | owner, admin, staff |

Instructors and viewers get 403 on all seven. The role gate runs before `validateUUID`, so a caller without the role learns nothing about id validity. `requireRole` reads the membership from the database on every request, never the JWT claim. Owner/admin/staff are not restricted per instructor (they manage everyone's hours).

**Deliberately unchanged** (outside "instructor hours"; they share the router): time-off (`/availability/instructor/:id/time-off`, `/availability/time-off/:id`), scheduling settings (`GET`/`PUT /availability/settings`), and slot search/booking checks (`find-slots`, `find-slots-ranked`, `date-presets`, `check-conflicts`, `validate-booking`). See follow-ups.

### `setInstructorSchedule` is all-or-nothing

`POST /availability/instructor/:id/schedule` deactivates every current slot and inserts the new ones. These now run in **one transaction** on a single `getClient()` connection (`BEGIN` → deactivate → inserts → `COMMIT`; any error → `ROLLBACK` and rethrow; `client.release()` in `finally`), the same shape as `studentGuardianService.setPrimaryGuardian`. A failure anywhere leaves the instructor's hours exactly as they were. The instructor-belongs-to-tenant check still runs first, outside the transaction, for a clean 404. The weekly-grid save (`setWeekAvailability`) is a separate function and was not changed.

### Tests

- `availabilityRoutesRoles.test.ts` (real Express app, mocked DB and service): for all seven routes, an instructor gets 403 for **another** instructor's hours and for **their own**, a viewer gets 403, and nothing behind the gate runs; owner, admin and staff each succeed for any instructor; a stale "instructor" JWT whose membership is now staff is allowed (fresh lookup); a malformed id is 400 for an allowed role; a route outside the hours gate is still not role-gated (originally the time-off read; since §58 the settings read).
- `availabilityScheduleTransactionRealDb.integration.test.ts` (real Postgres): with two existing slots, a replace whose **second** insert fails in Postgres (`'25:99'` is not a valid time) - after the deactivation and the first insert already ran - leaves the original two slots active and unchanged and adds no rows, both called directly and through the real HTTP route; a successful replace swaps in exactly the new slots; 25 failing replaces in a row (more than the pool's 20 connections) followed by a normal read still answer, proving each failure released its connection.
- Regression-proven: with the routes and service reverted, 24 fail - all 21 "should be 403" cases and 3 of the 4 real-DB cases (on the old code the failed replace wipes the old hours). See `docs/TESTING.md` §2.86.

### Known follow-ups (found, not fixed)

All three **fixed in §58** (`fix/availability-remaining-gates`):

- **`PUT /availability/settings` has no role gate.** Any member of a school, an instructor included, can change the school-wide scheduling settings (buffer time, limits per day, etc.). Same class of gap as the one fixed here; it is a school setting, so owner/admin (like `PUT /tenant/settings`, §28) is the natural gate - left for a decision.
- **Time-off writes have no role gate** (`POST /availability/instructor/:id/time-off`, `PUT`/`DELETE /availability/time-off/:id`): any member can add or remove any instructor's time off. No instructor screen uses them today either.
- **A schedule entry with an invalid time** (e.g. `25:99`) reaches Postgres and returns a generic 500 rather than a 400 - safe now (nothing is changed), but the route could validate times up front.

---

## 58. Remaining availability gates: scheduling settings, time off, and time validation (fix/availability-remaining-gates)

Closes §57's three follow-ups. No migration, no new dependency, no frontend change, no change to login.

### Who uses these routes (checked first)

- **Time off** (`GET`/`POST /availability/instructor/:id/time-off`, `PUT`/`DELETE /availability/time-off/:id`) is used only by `TimeOffManager`, rendered on the Scheduling page (owner/admin/staff). Walking every file reachable from the instructor-role screens (My Today, My Students, My Profile, the shared `/profile`, `InstructorLayout`) found no time-off or scheduling-settings use; those screens still make only the five calls listed in §57.
- **Scheduling settings** are saved (`PUT /availability/settings`) only by `Settings.tsx` and the onboarding wizard's `StepDefaults` (`bufferTimeBetweenLessons`); both routes are `RequireRole` owner/admin, and the wizard is the owner's first-login flow. They are read (`GET`) by `Settings.tsx` and `WeeklyAvailabilityGrid` (Scheduling page).

### Gates (per route, never `router.use` - §28)

| Route | Allowed | Was |
|---|---|---|
| `PUT /availability/settings` | owner, admin | any member |
| `GET /availability/settings` | any member (unchanged) | any member |
| `GET /availability/instructor/:id/time-off` | owner, admin, staff | any member |
| `POST /availability/instructor/:id/time-off` | owner, admin, staff | any member |
| `PUT /availability/time-off/:id` | owner, admin, staff | any member |
| `DELETE /availability/time-off/:id` | owner, admin, staff | any member |

The settings write matches `PUT /tenant/settings` (owner/admin, §28). Instructors and viewers get 403 on all five gated routes (an instructor even for their own time off); staff get 403 on the settings write. Slot-search/booking-check routes stay ungated. The onboarding wizard is unaffected: it runs as the owner (proved against a real, mid-onboarding school created exactly as self-service signup creates it).

### Time validation (`validate.ts`)

New, read-only validators in the existing hand-rolled style (throw `AppError(400)`): `isValidTimeOfDay` (24-hour `H:MM`, `HH:MM` or `HH:MM:SS`, hours 0-23 - what `<input type="time">` sends and a Postgres `time` returns), `validateTimeFields(fields, { emptyIsAbsent })`, and `validateTimeFieldsInList(listField, fields, { required, onlyWhen })`. Message: `Invalid time for <field>. Use 24-hour HH:MM, for example 09:30.`, where `<field>` names list entries precisely (`schedule[1].startTime`). Applied after the role gate and id check, before the controller, on every write that carries a time:

| Route | Fields | Notes |
|---|---|---|
| `POST /availability/instructor/:id` | `startTime`, `endTime` | already required |
| `PUT /availability/:id` | `startTime`, `endTime` | optional; `null` allowed |
| `POST /availability/instructor/:id/schedule` | `schedule[].startTime/endTime` | both required per entry; `schedule` must be a list of objects |
| `PUT /availability/instructor/:id/week` | `days[].startTime/endTime` | only days with `isActive: true` (only those are saved; the service still requires both times on a working day) |
| `POST /availability/instructor/:id/time-off` | `startTime`, `endTime` | optional; `''` still means "no time" here, as before (the service maps it to null and the screen sends `undefined`) |
| `PUT /availability/time-off/:id` | `startTime`, `endTime` | optional; `null` clears; `''` is a 400 ("send null") because it used to reach Postgres as a 500 |

`24:00` is rejected (Postgres would accept it; no screen sends it). Rejected values previously reached Postgres and came back as a generic 500; nothing was saved then either.

### Tests

- `availabilityRemainingGates.test.ts` (real Express app, mocked DB and service): settings write 403 for instructor/staff/viewer and 200 for owner/admin, including the wizard's exact payload; settings read open to every role; all four time-off routes 403 for instructor and viewer, success for owner/admin/staff; each of the six time-carrying writes returns the exact 400 message for `25:99`, `abc`, `12:60`, `9.30`, `930` and `24:00` with nothing reaching the service, and still succeeds with `09:30`, `9:30`, `23:59:59`; the empty-string, `null`, missing-schedule-time, non-list and non-working-day rules above; a caller without the role gets 403 before any validation; `isValidTimeOfDay` edge cases.
- `availabilityRemainingGatesRealDb.integration.test.ts` (real app, real Postgres): a new school created by `createTenantWithOwner` with onboarding not completed - its owner saves `bufferTimeBetweenLessons` (200, stored); its staff get 403 and the value is unchanged, but can read; time off with `25:99` is a 400 with no row written, and a valid one is stored.
- `availabilityRoutesRoles.test.ts` (§57): its "outside the hours gate" control used the time-off read, which this change gates on purpose; it now uses the settings read, which stays open.
- Regression-proven: with `availabilityRoutes.ts` and `validate.ts` reverted, 75 of the new tests fail (every 403/400 expectation, including 2 of the 3 real-DB cases); the 29 that pass either way are the allowed-role and valid-input controls. See `docs/TESTING.md` §2.87.

### Known follow-ups (found, not fixed)

- **FIXED in §59** (`fix/time-off-reason-dropdown`). **Adding time off from the app fails for almost any reason typed.** `TimeOffManager`'s **Reason** is a free-text box ("e.g., Vacation, Sick leave, Personal"), but `instructor_time_off.reason` has a CHECK allowing only `vacation`, `sick`, `personal`, `training`, `maintenance`, `holiday`, `other` (lowercase). "Vacation", "Sick leave" or "Dentist" violate it and the request returns a 500 (found while writing the real-DB test). Fix options: a dropdown of the allowed codes in the screen, a server-side 400 listing them, or relaxing the constraint (a migration). Needs a decision.
- Time-off **dates** (`startDate`/`endDate`) are not format-checked at the route; not part of this change and not tested here.

---

## 59. Time-off Reason: a dropdown of the allowed codes, validated on the server (fix/time-off-reason-dropdown)

Closes the first follow-up in §58. No migration, no new dependency, no change to who can use these routes (§58's gates are unchanged).

### The bug

`instructor_time_off.reason` has a CHECK constraint (`instructor_time_off_reason_check`, 001_baseline) allowing only `vacation`, `sick`, `personal`, `training`, `maintenance`, `holiday`, `other` (lowercase). The Scheduling page's Time Off form (`TimeOffManager.tsx`) offered a free-text box ("e.g., Vacation, Sick leave, Personal"), so almost anything a person typed - "Vacation", "Sick leave", "Dentist" - hit the constraint and came back as a 500. The backend `InstructorTimeOff.reason` type also listed only 5 of the 7 values.

### One list per package, checked against each other and the database

- **Backend:** `backend/src/utils/timeOffReasons.ts` - `TIME_OFF_REASONS` (the 7 codes) and `TimeOffReason`, now also the type of `InstructorTimeOff.reason`.
- **Frontend:** `frontend/src/utils/timeOffReasons.ts` - `TIME_OFF_REASONS` as `{ value, label }` pairs (one place for both the dropdown and the table, like `adjustmentReasons.ts`) and `getTimeOffReasonLabel`.
- The two packages can't import each other, so tests keep them in step: a backend test reads the frontend file and fails if its values differ from the backend list, and a real-DB test reads the constraint from `pg_constraint` and fails if it allows anything other than exactly this list.

| Value (stored) | Label (shown) |
|---|---|
| `vacation` | Vacation |
| `sick` | Sick |
| `personal` | Personal |
| `training` | Training |
| `maintenance` | Vehicle maintenance |
| `holiday` | Holiday |
| `other` | Other |

### Frontend

The Reason text box is now a `<select>` (label linked with `htmlFor`, same classes as the form's other fields, so it follows light/dark through the page's `color-scheme`). It starts on a disabled "Choose a reason" placeholder with nothing selected; the select is `required` (the browser blocks the submit) and `handleSubmit` also refuses with "Please choose a reason for the time off." if none is chosen. It sends the lowercase value. The Reason column shows the friendly label; an unknown stored value is shown as-is and a missing one as "—" (as before).

### Backend

New `validateOneOf(field, allowed, { required })` in `validate.ts` (read-only, `AppError(400)`): exact match, no case-folding, message `Invalid <field>. Choose one of: <list>.` - for a reason: `Invalid reason. Choose one of: vacation, sick, personal, training, maintenance, holiday, other.` Surrounding spaces are already removed before any route by the app-wide `sanitizeBody`, so `" vacation "` arrives (and is saved) as `vacation`, while `"Vacation"` is rejected.

- `POST /availability/instructor/:id/time-off`: `reason` moved out of `validateRequired` into `validateOneOf('reason', TIME_OFF_REASONS)`, so a missing or empty reason gets the same list-of-choices message instead of a generic "missing field".
- `PUT /availability/time-off/:id`: `validateOneOf('reason', TIME_OFF_REASONS, { required: false })` - approving (`{ isApproved }` only) still works; a reason that IS sent (including `''` or `null`) must be allowed.

### Tests

- `timeOffReasons.test.ts` (backend, mocked service): the list is exactly the 7 codes and matches the frontend file; create accepts each code (201) and rejects `Vacation`, `Sick leave`, `''`, `null`, a number, and a missing reason with the exact 400 message, saving nothing; padded `" vacation "` is saved as `vacation`; update without a reason (approve) still works, each code is accepted, and `Vacation`/`Sick leave`/`''`/`null` are 400.
- `timeOffReasonsRealDb.integration.test.ts` (real app, real Postgres): every code saves (201) and is stored as sent; the CHECK constraint allows exactly the list; `Vacation`, `Sick leave` and `''` are 400 with nothing stored.
- `TimeOffManager.test.tsx` (frontend, new): the field is a labelled, required `<select>` starting on the placeholder with the 7 labels in order; choosing each label sends its lowercase value; it can't be saved without a choice (browser validation, and the component's own check when the form is submitted directly); a server rejection is shown; each stored value is shown with its label.
- `e2e-screenshots/time-off-reason-dropdown.spec.ts` (Playwright, local scratch stack, seed data): desktop and phone, light and dark - the dropdown, the blocked save with no choice, and a saved "Vehicle maintenance" row against a real database.
- `availabilityRemainingGates.test.ts` (§58): three fixtures that sent free-text reasons now send allowed codes.
- Regression-proven: with the routes, `validate.ts` and `TimeOffManager.tsx` reverted, 13 backend and 18 frontend tests fail. See `docs/TESTING.md` §2.88.

### Known follow-ups (found, not fixed)

- **Time-off dates show one day early** for anyone west of UTC (every US school): `TimeOffManager`'s `formatDate` uses `new Date(date).toLocaleDateString()`, which reads a date-only value as UTC midnight. Seen in this task's screenshots (Sep 1 - Sep 2 entered, Aug 31 - Sep 1 shown). Already listed in §46's frontend display follow-ups; the fix is the `parseLocalDate` pattern used in §45.
- There is no way to change a time-off reason after saving (only approve/delete), and notes aren't shown in the list - unchanged by this task.
- **FIXED in §60:** time-off dates showing one day early.

---

## 60. Time-off dates show the day that was entered (fix/time-off-date-display)

Closes the `TimeOffManager.tsx` item from §46's frontend follow-ups (and §59's). Frontend only. No migration, no new dependency, no API change.

### The bug

`instructor_time_off.start_date`/`end_date` are DATE columns - calendar days. The API sends them as `"2099-09-01T00:00:00.000Z"` (`pg` turns the column into a JS Date at UTC midnight; the server runs `TZ=UTC`, §7). `TimeOffManager.tsx` ran `new Date(thatString)` and formatted it in the **browser's** zone: midnight UTC is the previous evening anywhere west of UTC, so time off entered as Sep 1-2 showed as **"Aug 31 - Sep 1"** in every US time zone. Its sort also built `Date` objects.

### The fix

The same pattern the payments screens use (§45): keep only the calendar-day part as a `YYYY-MM-DD` string (a small local `toDateOnlyString`, which also copes with a real `Date` instance, as `studentStatus.ts`'s helper does) and render it through the existing `parseLocalDate` (`utils/timeFormat.ts`), which builds a LOCAL date from the year/month/day - so it prints exactly the day entered, in every zone. The list is sorted newest-first by comparing the `YYYY-MM-DD` strings (`localeCompare`), never `Date` objects. `TimeOffManager.tsx` was also added to `noBrowserLocalDateDerivation.test.ts`'s scanned files with an empty allowlist (that scan catches browser-clock patterns such as bare `new Date()` and `.getDate()`; it cannot see `new Date(dateString)`, which the behaviour test below covers).

This relies on the server keeping its `TZ=UTC` invariant (§7): the API's ISO string carries the right calendar day only because the server parses the DATE column at UTC midnight. Returning `start_date::text` from `availabilityService` would remove that dependency - not done here (frontend-only scope).

### The rest of the frontend

Every `new Date(<arg>)` and `toLocaleDateString`/`toLocaleString` in `frontend/src` was reviewed; the results are recorded under §46's frontend follow-ups (still-open sites by effect, the harmless sort/round-trip sites, related timestamp/UTC-month issues such as `Archive.tsx`'s month headings, and the sites checked and found safe). Only `TimeOffManager.tsx` is in the scheduling/time-off area and fixed here; `InstructorWeeklySchedule.tsx` (also in `components/scheduling/`) was checked and is safe.

### Tests

- `TimeOffManager.hostileClock.test.tsx` (new): for `America/Los_Angeles` and `Pacific/Auckland` (process time zone switched at runtime, and first proved to be in effect), Sep 1-2 renders as "Sep 1, 2099" / "Sep 2, 2099" from both the API's ISO shape and a plain `YYYY-MM-DD`; Jan 1 and Dec 31 stay put; rows sort newest-first by calendar day. The whole `TimeOffManager` test set (29 tests) also passes with the process started in each zone (`TZ=... npx vitest run src/components/scheduling/TimeOffManager`).
- Regression-proven: with the old `TimeOffManager.tsx`, all 4 Los Angeles display/sort tests fail with the reported symptom (`'Aug 31, 2099', 'Sep 1, 2099'`). The Auckland tests pass on old and new code alike - east of UTC, UTC midnight is already the same calendar day locally, so the old code happened to be right there; they guard against a fix that shifts the date the other way. See `docs/TESTING.md` §2.89.

---

## 61. Date bugs that changed a decision: age, permit expiry, day-count alerts, "this month", archive months (fix/date-decisions)

Closes the "Wrong day used in a decision" items and the `Archive.tsx` month heading from §46. Frontend only. No migration, no new dependency, no backend change.

### The bug class

A DATE value - date of birth, learner permit expiration, lesson date, enrollment date - arrives from the API as that calendar day at UTC midnight (`"2026-12-02T00:00:00.000Z"`; the server runs `TZ=UTC`, §7). The old code ran `new Date()` on it and compared against the browser's clock or a local-midnight `now`. In every US zone that instant is the **previous evening**; east of UTC (e.g. Auckland) it is **noon the same day**. So decisions moved by a day near their boundary - in different directions on each side of UTC.

### What changed

All five now compare calendar days as `YYYY-MM-DD` values against the **school's** today (`tenantNow.today` / `tenantNow.monthBoundaries`, or the `now` that callers already build as `parseLocalDate(tenantNow.today)`), using `utils/timeFormat.ts`:

- New shared `toDateOnlyString(value)` in `timeFormat.ts`: the `YYYY-MM-DD` part of an API DATE value (also accepts a plain `YYYY-MM-DD` and a `Date` instance, read as its UTC day). It replaces `studentStatus.ts`'s file-local copy (same rules).
- **1. Age** (`utils/age.ts`): `calculateAge(dob, todayStr)` is now pure calendar arithmetic on two `YYYY-MM-DD` values; `todayStr` (the school's today) is a **required** parameter, and an unknown today (tenantNow still loading) returns `null` - which every caller already treats as a minor, the safe default. A Feb 29 birthday counts from Mar 1 in non-leap years (same rule as the backend). Callers: `StudentModal.tsx` (adult/minor and the new-student hours suggestion) and `turning18.ts`, whose `needsTurning18Alert(student, todayStr)` gained the same required parameter; its callers `Dashboard.tsx`, `Students.tsx` and `StudentModal.tsx` pass `tenantNow?.today` (and list it in their hook dependencies).
- **2. Learner permit** (`studentStatus.ts`, `studentNeedsFollowup` and `getFollowupReason`): a permit is valid **through** its expiration date - expired only when the school's today is after it (`isPermitExpired`). This matches the backend's archive rule (`daysBetweenTenantDates(expiration, today) > 0`).
- **3. Day-count alerts** (`studentStatus.ts`): every "days since" from a DATE value is `daysBetween(toDateOnlyString(value), today)` - whole calendar days (DST-safe), so the thresholds change on the exact day: cancelled/no-show lesson flagged through day **14**, not on 15; gap since the last completed lesson flagged from day **14**; "Inactive" from day **61** (day 60 is still Needs Attention); "enrolled, no lessons" flagged from day **8**. The messages ("Cancelled lesson 14 days ago", "No activity for 61 days", "Enrolled 8 days ago...") now print those whole days. Lesson sorts in these functions compare `YYYY-MM-DD` strings. `lastContactedAt` is a real timestamp (not a DATE value) and is unchanged.
- **4. Instructors "Lessons This Month"** (`pages/Instructors.tsx`): counts completed lessons whose calendar day is within `tenantNow.monthBoundaries` (start and end), not the browser's month and not `new Date(lesson.date) >= monthStart`. Nothing is counted until tenantNow loads.
- **5. Archive month headings** (`pages/Archive.tsx`): the heading is named straight from the month number the records are grouped by (`MONTH_NAMES[month]`), with no `Date` at all - so September's records sit under "September" in every zone.

`age.ts`, `turning18.ts`, `Instructors.tsx`, `Archive.tsx`, `Students.tsx` and `StudentModal.tsx` were added to `noBrowserLocalDateDerivation.test.ts`'s scanned files (`Dashboard.tsx`, `studentStatus.ts` and `timeFormat.ts` already were). Their only matches are pre-existing, harmless, explained lines: `Students.tsx`'s "mark contacted" timestamp, a placeholder guardian card's filler dates, and `StudentModal.tsx`'s four UTC round-trip form prefills (§46).

### Tests

- `src/__tests__/dateDecisions.hostileClock.test.tsx` (new, 28 tests): for **America/Los_Angeles** and **Pacific/Auckland** - the zone is switched at runtime and proved to be in effect, and only `Date` is faked (`vi.useFakeTimers({ toFake: ['Date'] })`) at 10:00 local on the school's today, so code that read the browser clock sees the school's day. Edges: birthday eve 17 / birthday 18 and the turning-18 alert off/on; unknown today gives `null`; Feb 29; permit not expired on its last day / expired the day after with "Permit expired - urgent"; cancelled lesson day 14 flagged / day 15 not; gap day 13 not / day 14 flagged; day 60 Needs Attention / day 61 Inactive; enrolled day 7 not / day 8 flagged; the Instructors page counting Sep 1 and Sep 30 but not Aug 31 (shows 2); the Archive page showing Sep records under "September" and Aug under "August".
- Regression-proven: with the five source files reverted, 16 fail. In **Los Angeles** every fix has an edge that fails (birthday eve, turning-18 alert, permit's last day, cancelled day 14, day 60/61, enrolled day 7/8, the 1st of the month, the month heading); the Los Angeles cases that pass on the old code are the side of each edge it already got right (the birthday itself, the day after expiry) and the day-13/14 gap edge, which goes wrong only **east** of UTC - its **Auckland** test fails on the old code (day 14 counted as 13.5). Auckland also fails on the old code's day counts in the messages (e.g. "Cancelled lesson 13 days ago" for day 14).
- Existing tests updated: `studentStatus.test.ts`'s fixtures were built from the browser clock (`NOW = new Date()`, dates = now minus N x 24h at the current time of day), which made day counts depend on the time of day the suite ran; they now mirror real callers and API data (NOW = `parseLocalDate(TODAY)`, dates = that day at UTC midnight). All of its existing expectations are unchanged and pass under `TZ=America/Los_Angeles`, `Pacific/Auckland` and `UTC`. `turning18.test.ts` passes a fixed school today. `StudentModal.test.tsx`'s TenantContext mock had **no** `tenantNow` (age silently used the browser clock); it now provides one, created once, whose today is the UTC day its relative birth dates represent - 7 adult/turning-18 tests depended on it. `Dashboard.test.tsx`'s two turning-18 fixtures built "18 years ago" from the real clock against a fixed school today of 2026-08-17; they now use 2008-08-17 (exactly 18 that day), which also removes a time-of-day dependence. No expectation was changed or loosened.

### Known follow-ups (not in scope)

- The still-open **display** sites in §46 (`PaymentModal.tsx` next-lesson chip, `StudentModal.tsx` DE completion date, `Instructors.tsx` hire dates) and the timestamp items (`Payments.tsx` "Last payment", `Certificates.tsx` default issue date, browser-zone timestamps).
- `Archive.tsx` still **groups** sealed records by the UTC month of `archivedAt` (a timestamp), so a record archived on the evening of the last day of a month in a US school lands in the next month's group. Grouping by the school's month needs the school-local date from the backend (`tenantLocalDateSql`) - a backend change, not made here.
- The backend's own `calculateAge` (studentProgressService) is the authoritative age for completion/certificates and was already tenant-time-correct (§7); this change makes the frontend agree with it.

---

## 62. Remaining display-only date bugs (fix/date-display)

Closes the "Wrong day shown" items and two of the related items from §46. Frontend only. No migration, no new dependency, no backend change.

### What changed

DATE-column values go through `toDateOnlyString` + `parseLocalDate` (§61); "today" comes from `tenantNow.today`; a real timestamp is shown in the school's zone. Never `new Date()` on a date-only value, never the browser clock.

| Screen | Before | Now |
|---|---|---|
| **Record Payment - "Next lesson" chip** (`PaymentModal.tsx`) | `new Date(nextLesson.date)` - a lesson on Sep 1 read "Aug 31" in every US browser | the lesson's calendar day: "Next lesson (Sep 1)" |
| **Student record - "Completed on [date]"** for driver education done elsewhere (`StudentModal.tsx`) | `new Date(externalDeCompletedDate)` - a day early in the US | the entered day, e.g. "Sep 1, 2026" |
| **Instructors - "Hired [date]"** (`Instructors.tsx`, table and card) | `new Date(hireDate)` - a day early in the US | the entered day, e.g. 9/1/2020 |
| **Certificates - Record void date default** (`Certificates.tsx`, `VoidForm`) | `new Date().toISOString()` - the UTC date, i.e. **tomorrow** after ~4-5pm Pacific (and yesterday in Auckland mornings) | `tenantNow.today`; if tenantNow hasn't loaded when the form opens, the field fills in once it does unless the admin already typed a date |
| **Payments - "Last payment" date** (`Payments.tsx`, table and phone card) | the UTC calendar day of the payment's `createdAt` instant - the **next** day for anything recorded in a US evening | that instant's calendar day in the **school's** zone |

The "Last payment" date is a timestamp, so it uses the existing tenant-time formatting pattern from `AuditColumn.tsx` (`Intl.DateTimeFormat` with `timeZone: tenantNow.timezone` - converting an already-correct UTC instant into the school's zone; not browser-local, not date-fns-tz), now available as `formatInstantDateInTenantZone(instant, timezone)` in `utils/timeFormat.ts`, with `DEFAULT_TENANT_TIMEZONE` (`America/Los_Angeles`, the backend's default) for the moment before tenantNow loads. Which payment counts as "last" is unchanged (latest `createdAt` instant). The column comment that called the old value "school-local" was corrected. `AuditColumn.tsx` itself is unchanged.

The "Hired" line is now shown only when `hireDate` is present. `hire_date` is `NOT NULL` in the database, but some test fixtures (and any partial record) leave it out, and `toDateOnlyString(undefined)` throws, which would crash the whole Instructors page. The old `new Date(undefined)` rendered "Hired Invalid Date" instead.

`PaymentModal.tsx`, `Certificates.tsx` and `Payments.tsx` were added to `noBrowserLocalDateDerivation.test.ts` with no allowlisted lines (`StudentModal.tsx` and `Instructors.tsx` were already scanned, §61).

### Tests

Each screen's own test file gained a `(fix/date-display)` block for **America/Los_Angeles** and **Pacific/Auckland** (zone switched at runtime and proved in effect), reusing that file's mocks:

- `PaymentModal.test.tsx`: a next lesson dated Sep 1 - sent as `2026-09-01T00:00:00.000Z` and as `2026-09-01` - is labelled "Next lesson (Sep 1)", never "Aug 31".
- `StudentModal.test.tsx`: external DE completed 2026-09-01 reads exactly "Completed on Sep 1, 2026 - Acme Driving School".
- `Instructors.test.tsx`: hired 2020-09-01 shows "Hired 9/1/2020", never 8/31/2020. A separate test checks that an instructor with no hire date shows no "Hired" line and the page still renders. It fails on main, which shows "Hired Invalid Date".
- `Certificates.test.tsx` (gained a stable TenantContext mock with `today: '2026-09-01'`): with the browser clock pinned to 7pm Sep 1 in Los Angeles (already Sep 2 UTC) and 9am Sep 1 in Auckland (still Aug 31 UTC) - each block first asserts the browser's UTC date really differs - the void form's Date defaults to `2026-09-01`.
- `Payments.test.tsx`: a payment created at `2026-08-18T02:30:00.000Z` (7:30pm Aug 17 Pacific) shows **8/17/2026** in the table, never 8/18/2026, for a Pacific school in either browser zone.
- Regression-proven: with the five screen files reverted, 8 fail - every Los Angeles case (both "Next lesson" shapes, DE completion, hire date, void default, last payment); Auckland also fails on the void default and the last payment (wrong in every zone where the school's day differs from UTC), while the three DATE-value displays happened to be right east of UTC. See `docs/TESTING.md` §2.91.

### Still open (§46)

- Timestamps shown in the browser's zone rather than the school's: `PaymentArrangementDialog.tsx:133`, `StudentModal.tsx:2932` (fee-flag date), `StudentModal.tsx:3189` (certificate issue-date prefill from `completedAt`), `NotificationHistory.tsx:254`, `Treasury.tsx:251`.
- Out of scope by instruction (backend): `Archive.tsx` grouping by UTC month (§61), and sending DATE columns as plain text.

`AuditColumn.tsx` now uses the shared `DEFAULT_TENANT_TIMEZONE` from `utils/timeFormat.ts` instead of its own copy of the same value (`chore/shared-tenant-timezone-fallback`; no behavior change).

## 63. Scroll model: one scroll area, no stuck scrolling on phones (fix/mobile-scroll)

**Symptom:** on phones (iPhone Safari and Brave, Android), scrolling sometimes stopped partway, and the user had to put a finger somewhere else to keep going.

**Cause:**
- **The shell was taller than the screen.** `AppLayout` and `InstructorLayout` used `h-screen` (`100vh`) for the shell, and the page scrolled inside `<main>`. On phones `100vh` ignores the browser toolbar, so it is taller than the visible screen and the document behind the shell could also scroll a little.
  - That left two scrollers stacked on top of each other, so a swipe could land on the wrong one and stall.
  - The bottom of `<main>` could also sit behind the toolbar.
- **Modals had the same height problem.** Their scroll cards were capped at `max-h-[90vh]`, which has the same toolbar error.
- **Inner scroll boxes passed their overscroll on.** When one hit its end, the overscroll ("scroll chaining") went to whatever was behind it.

**The model now:**
- **One page scroller:** `<main>` (`flex-1 overflow-y-auto overscroll-contain`) is the only thing that scrolls a page inside the app shell.
- **Shell fixed to the visible screen:** both layouts' outer `<div>` is `fixed inset-0 flex overflow-hidden`, not `h-screen`. It fills exactly the visible screen, and the document never scrolls behind it.
  - The fixed elements inside it still position against the screen, because the shell has no transform or filter. These are ToastContainer, the phone sheet (§103) and the modals. The rail and the bar (§103) are `absolute` in the shell, beside `<main>`, so they never scroll with it.
  - The portalled row menus are rendered into `<body>` and stack above the shell.
  - Pages outside the shell keep normal document scrolling, and no global `html`/`body` overflow lock was added. Those pages are Login, AcceptInvite, Privacy, Terms, NotificationHistory, the print pages, onboarding, ErrorBoundary and AuthPageShell. (NotificationHistory is inside the shell; since §103 it no longer sets its own `min-h-screen`.)
- **Modal height (`dvh`):** modal scroll cards use `max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh]`. The windows of today keep to `.window-room` (§133) instead, which knows the keyboard too.
  - Tailwind emits the `dvh` rule inside `@supports (height:100dvh)` after the `90vh` rule.
  - Phones on iOS 16+ or Chrome 108+ get the visible-screen height.
  - Older ones keep the previous `90vh` behavior rather than losing the cap. A bare `max-h-[90dvh]` would be ignored there, leaving the card uncapped and unscrollable.
- **Inner scrollers keep their overscroll (`overscroll-contain`).** These are:
  - the modal cards above
  - PaymentHistoryModal's overlay. Its inner wrapper also changed from `min-h-screen` to `min-h-full`, so it fills the overlay exactly instead of always being slightly taller.
  - SmartBookingForm's times, its details and its list of students (§117)
  - the classroom AddStudentPanel and MakeUpStudentPicker lists
  - the rail's list, the More panel, the account menu and the phone sheet (§103)

  `overscroll-behavior` is simply ignored by older browsers, which behave as before.
- **What stayed the same:**
  - The `.overflow-y-auto` class stays on every scroller. (SmartBookingForm looked for it by that name until §117.)
  - `useSwipeNavigation` used passive listeners and was not the cause, so it was left alone then. It is gone since §114.
  - The `overflow-x-auto` table wrappers were unchanged then; since §114 they keep a sideways slide to themselves. The iPhone check showed no sideways sticking on table swipes (TESTING.md §2.92).

**Why the `supports-` variant is required:** a bare `max-h-[90vh] max-h-[90dvh]` pair does not work. Tailwind sorts arbitrary-value utilities itself and emits `.max-h-[90vh]` after `.max-h-[90dvh]`, so 90vh wins on every phone whatever the class order in the JSX. The `supports-` variant is emitted after the base utilities, so it wins where dvh exists.

**Guard:** `components/layout/scrollModel.test.tsx` checks both layouts:
- **Layouts:** the shell is `fixed inset-0` with no `h-screen`/`100vh`, and `<main>` is `overflow-y-auto overscroll-contain`. These checks fail on the old layouts.

**Rule for new code:**
- Don't use `h-screen`/`100vh` for anything inside the app shell.
- Cap a scrolling popup with `max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh]`.
- Give inner `overflow-y-auto` boxes `overscroll-contain`, and rows that slide sideways `overscroll-x-contain` (§114).

`min-h-screen` on the standalone pages outside the shell is fine. It is a minimum height on a page that scrolls the document normally, and since §131 it leaves out the TEST bar.

## 64. Login sessions: 12-hour tokens, checked on every request, cancellable everywhere (fix/session-tokens)

**Before:**
- A login token was a signed JWT that lasted 7 days.
- `authenticate` only checked the signature.
- A deactivated or removed team member kept working until the token expired.
- A changed role stayed in the token, though `requireRole` re-read it.
- `POST /auth/logout` did nothing on the server.
- The frontend cleared the token *before* calling logout, so the call didn't even carry it.

**Token lifetime:** `JWT_EXPIRE` defaults to **`12h`** (`config/env.ts`). The Railway variable must be removed or set to `12h` (OPERATIONS.md go-live step 20). The Google OAuth state tokens (`utils/googleOAuthState.ts`) and Google Calendar tokens are separate and unchanged.

**`users.token_version`** (migration `009_user_token_version.sql`, `integer NOT NULL DEFAULT 0`):
- **Per user, not per school membership.** A login identity is one `users` row even when the person belongs to several schools.
- **In every token:** every token the server issues carries it as the `tv` claim. These are login (`authService.login`), signup (`tv: 0`, a brand-new user) and the change-password response.
- **Cancelling:** bumping the column (`token_version + 1`) cancels every token that person holds, on every device and at every school.
- **Old tokens:** a token without a `tv` claim (anything issued before this change) is refused, so everyone signs in once after the deploy.

**Per-request check.** `authenticate` (`middleware/auth.ts`) first verifies the signature, then runs one query, `sessionService.loadActiveSession`. The query uses the `users` primary key and the memberships `user_id` index. For the token's `userId` and `tenantId`, it confirms all of the following:
- the user exists and `users.status = 'active'`;
- `users.token_version` equals the token's `tv`;
- there is an **active** membership in that tenant.

It then **overwrites `req.user.role` and `req.user.instructorId` with the database values**, so `requireRole` and every ownership check (`req.user.role === 'instructor'`, `req.user.instructorId`) see today's role, not the one in the token. `requireTenantContext`/`getTenantId(req)` are unchanged; the tenant they read has now been confirmed as one the user belongs to.

What happens when the check fails, or can't run:

| Case | Result |
|---|---|
| Bad signature, expired, wrong `tv`, inactive user, no active membership (including a token for a school the user never belonged to) | **401 "Session expired, please sign in again"**. The same message for every case, so it never reveals which check failed. Never a 403 and never data. |
| Malformed ids, or a missing or non-integer `tv` | Refused **before** querying, so a bad id can't become a 500 |
| The database query itself fails | **500**, not 401, so a database blip doesn't sign every open browser out |
| `optionalAuthenticate` (accept-invite) runs the same check | Any refusal or failure leaves the caller **signed out**. The request is never rejected, so a stale browser token can't break an invite link. |

**What cancels tokens** (each bump is in the *same SQL statement* as the change it belongs to):

| Action | Where | Effect |
|---|---|---|
| Log out (`POST /auth/logout`) | `sessionService.revokeAllSessions` | **Signs out everywhere**: every device, every school. Not just this browser. |
| Change own password (`POST /auth/change-password`) | `authService.changePassword` (`UPDATE ... RETURNING token_version`) | Every other device is signed out. The response's `data.token` is a fresh token for *this* session (role from the database), which the frontend stores, so the person who changed it stays signed in here. |
| Admin password reset (`POST /users/:id/reset-password`) | `userService.resetUserPassword` | The member is signed out everywhere. |
| Deactivate a member (`PATCH /users/:id` with a status other than `active`) | `userService.updateUserMembership` (CTE) | The member is signed out everywhere. |
| Remove a member from a school (`DELETE /users/:id`) | `userService.removeUserFromTenant` (CTE) | The member is signed out everywhere, including other schools, where they can sign in again. |
| A member's role change (`PATCH /users/:id` with a **different** role) | `userService.updateUserMembership` (CTE) | The member is signed out everywhere. |

Not bumped: re-sending the current role or `status: 'active'`, and changing only the instructor link (it is read from the database on every request anyway). **Nor is anything done to an invitation that isn't accepted yet** (removing it, or changing its role or instructor): that person isn't in this school yet, and stays signed in at their other one. The statement that makes the change looks at the status itself (§72).

**Why role changes bump too:** a new role already applies instantly through the per-request check. Signing the member out as well means their open screens (menus and pages chosen for the old role) are replaced on their next action instead of lingering. This can never sign out the admin making the change: `updateUserMembership` refuses to change your own role (403) before any write. Real-DB tests confirm the admin's token and `token_version` are untouched.

**Trade-off:** cancelling is per user, so deactivating, removing or re-roling someone at one school also signs them out at any other school they belong to. Their other memberships still work after they sign in again. Today login always picks the oldest active membership, and there is no school switcher.

**Frontend:**
- **401 handling:** `api/client.ts` still clears credentials on a 401. When the refused request carried a token, it also calls `markSessionEnded()` (`api/sessionEnd.ts`). That signs the tab out at once (`AuthContext` listens for `bdp:session-ended`, so `ProtectedRoute` sends the user to `/login`) and leaves a one-time notice: the login page shows **"Your session ended. Please sign in again."**
- **401s that are not a session end:**
  - a wrong current password on change-password (nothing is cleared, so the user stays signed in);
  - the login request (wrong password);
  - the logout request.
- **Logout:** `AuthContext.logout` awaits `POST /auth/logout` *before* clearing local storage, so the request carries the token. It clears storage even if the call fails or takes more than 5 seconds.
- **Storage:** tokens stay in localStorage. Moving them is out of scope.
- **Since §101** a 401 clears the stored session only if it is still the one the request used, and a session removed in one tab signs out the others.

**Deploy order:**
- **Backend first:** once the backend deploys, every existing token (no `tv`) is refused, so everyone signs in once.
- **Old frontend, new backend:** a password change signs that device out too, because the old frontend ignores `data.token`.
- **New frontend, old backend:** it keeps the old token when no new one comes back.

**Tests:**
- `sessionTokensRealDb.integration.test.ts` (15 tests, real Postgres).
- `sessionTokenLifetime.test.ts` (6 tests: the 12h default, authenticate decisions).
- Frontend: `client.sessionEnded.test.ts`, `AuthContext.test.tsx`, `Login.sessionEnded.test.tsx` and `auth.test.ts`.
- **Fake-database tests:** test files that mock `config/database` get a token-trusting stand-in for the session check from `src/__tests__/setup.ts`. They have no database rows to check against, and an extra query would consume their queued mock answers. Every real-database test runs the real check.
- See TESTING.md §2.93.

## 65. Email is off by default, and off is safe (fix/email-off-safe)

**Email is OFF unless `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` are all set** (`config/email.ts` `isEmailConfigured()`). There is no default host any more. `getEmailConfig()` used to fall back to `smtp.gmail.com` when `SMTP_HOST` was unset. Production has no `SMTP_*` variables, so email is off there. Startup prints `Email: ON (SMTP)` or `Email: OFF - ...`.

**Variable name:** `SMTP_PASS` is the only password name the app reads. If `SMTP_PASSWORD` is set without `SMTP_PASS`, startup prints one `WARNING:` line saying to rename it (`getEmailEnvWarnings()`). The value is never printed.

**What "off" guarantees:**

| Sender | With email off |
|---|---|
| `notificationProcessor.processQueue` (`POST /notifications/process`) | Returns at once without reading or changing any row. Queued rows stay `pending` with `attempt_count` unchanged, so repeated runs never wear them down to `failed`. The response says "Email is off - nothing was sent..." and `data` is `{ emailEnabled: false, sent: 0, expired: 0, failed: 0 }`. |
| `notificationProcessor.retryNotification` (`POST /notifications/:id/retry`) | Still a 404 for another school's id or a missing id. Otherwise nothing is sent or changed, and `data.outcome` is `'email_off'`. |
| `lessonInviteService` (instructor invite at booking) | Does nothing: no lesson lookup, no transport, returns `false`. |
| `createEmailTransporter()` | Refuses (throws) rather than build a transport from an incomplete config. The processor builds its transporter lazily, on the first real send. |

**Stale reminders are never sent.** Before sending, the processor checks each row (on both `processQueue` and manual retry). It marks the row `status = 'cancelled'` with `error_message` `Expired: ...` instead of sending when:
- it is a `reminder_24h`, `reminder_1h` or `booking_confirmation` and its lesson has **already started**, or
- it is **more than 1 hour past its `scheduled_send_time`** (any type).

Details:
- **Status:** `cancelled` is an existing status, so there is no migration. An expiry is not counted as a send attempt.
- **Where it's computed:** both comparisons run in Postgres against `NOW()`. `scheduled_send_time` is a UTC wall-clock. The lesson start is `(lessons.date + lessons.start_time) AT TIME ZONE <school timezone>`, using the school's timezone (`resolveTenantTimezone`), never the server's.
- **Cancellations:** a `cancellation` notice is not tied to the lesson start, only to the 1-hour rule.
- **Already-sent rows:** a manual retry of an already-`sent` row still sends again. Send-once belongs to the notification engine below.

**Treasury writes are skipped unless `BSV_ENABLED`.** `treasury_transactions` is not created by any migration (001-009), so the old unconditional "Phase 1" Postgres writes failed every time:
- `NoopLedgerService.recordTreasurySplit` (BSV off) now only logs. It no longer calls `treasuryService`, so priced bookings stop logging "Treasury split recording failed". `NoopLedgerService` no longer imports `treasuryService` at all.
- `treasuryService.createTransaction` returns `null` without touching the database unless `BSV_ENABLED` (defence in depth; with BSV on, `BsvLedgerService` still delegates to it).
- `notificationProcessor`'s 1-sat notification fee is written only when `BSV_ENABLED`. It runs *after* the row is marked `sent` and outside the send's error handling, so a fee failure is logged and can never turn a sent notification back into `pending`/`failed`. Booking was already protected by its own try/catch.
- The table is deliberately not created. The per-notification fee is being retired. The notification history's `totalFeesSats`/`totalFeesUsd` remain a nominal display figure.

**Instructor earnings (fix/instructor-earnings-no-treasury):** `GET /instructors/:id/earnings` no longer joins `treasury_transactions`. It always returns `totalFees: 0` and `netEarnings = grossEarnings`; platform fees return only when the BSV treasury is built. Other details:
- **Same totals as before:** completed lessons only, the optional date range, and the same response shape.
- **Starts from the instructor row** (`instructors i ... WHERE i.id = $1 AND i.tenant_id = $2`), so another school's or an unknown instructor id is a **404**. Before, it gave zeros, and in practice a 500 from the missing table.
- **Numbers, not strings:** `COUNT`/`SUM` strings are coerced to numbers, and an instructor with no lessons gets zeros.
- See TESTING.md §2.96.

**Next:** a notification engine with **preview mode**: a queue, a scheduler, re-queue on reschedule, send-once, expiry of stale reminders, per-school templates, and a send log with the sent time and a salted content fingerprint. Nothing reaches families in preview. After that, a **connected-Gmail sender** per school ("Connect Gmail", Gmail API with the `gmail.send` scope only). Senders plug in behind the engine; SMTP is not the long-term path.

**Tests:** `emailOffSafe.test.ts` (config, warning, invite sender, treasury guard) and `emailOffSafeRealDb.integration.test.ts` (real Postgres: email-off rows untouched, stale rows expired in the school's timezone, no treasury errors on booking or sending, BSV-on fee failure leaves the row `sent`). See TESTING.md §2.95.

---

## 66. Students with records are archived, never deleted (fix/student-delete-safe)

**The rule:** a student can be permanently deleted only if they have **no history at all**, such as a typo or an empty duplicate. Any student with records gets a **409**, nothing is touched, and the screen points to Archive (§16) or Withdraw (§11). Instruction records must be kept at least 3 years (VC §11108, 13 CCR §344.32, `docs/research/ca-dmv-recordkeeping.md` §6), and payments are append-only (§41).

**Why:** `DELETE /students/:id` was commented "soft delete" but ran `DELETE FROM students`. The foreign keys cascade:
- `students` → `enrollments` → `lessons`, `payments`, `fee_flags`, `de_attendance`, `de_cohort_enrollments`
- `students` → `invoices`, `payment_plans`, `lesson_invites`, `follow_ups`, `recurring_lesson_patterns`, `student_guardians`

So a student with lessons and payments disappeared together with all of them, and the response said "Student deleted successfully". When a non-cascading key blocked it (`certificates.enrollment_id`, `payment_adjustments.payment_id`, `vehicle_mileage_log.lesson_id`, `blockchain_records`, `leads.converted_to_student_id`), the user got a bare 500, and `Students.tsx` swallowed it ("nothing happens"). The route also had no role gate, so any member, viewer included, could delete.

**What counts as history** (`studentDeleteRule.ts`, §126). Every student has one enrollment from creation (Constraint A), so an enrollment blocks only when it is not empty. Any one of these gives a 409:
- **An enrollment that has left its initial state:** `status <> 'active'`, `completed`, `completed_at`, `completion_hash`, `ledger_txid`, `reopened_at`, `withdrawn_at`, `external_de_completed`, non-zero `manual_completed_hours`, or `payment_arrangement_set_at`.
- **Anything under an enrollment:** lessons (any status, including cancelled and no-show), payments (any status, including voided or refunded), certificates (issued or void), DE attendance, cohort membership, or fee flags.
- **Anything on the student:** invoices, payment plans, fee flags, lesson invites, follow-ups, recurring lesson patterns, a converted lead (`leads.converted_to_student_id`), or archive history (`archived_at`, `archive_hash`, `archive_held`, `archive_held_at`).

**What is removed** when the student has none of that: the student, its empty enrollment row(s), and its `student_guardians` link rows. Each removal is an explicit tenant-scoped `DELETE`, not a cascade, so this keeps working if the keys are later tightened. **Guardian records are never deleted**, because a guardian may be shared with a sibling.

**One transaction, locked.** The check and the delete run on one client:
1. `SELECT ... FROM students ... FOR UPDATE`.
2. `SELECT ... FROM enrollments ... FOR UPDATE`.
3. The history check.
4. The deletes.

A foreign-key insert (a lesson, payment, certificate, invite and so on) takes `FOR KEY SHARE` on its parent row, which conflicts with `FOR UPDATE`. So a record being added at the same moment either commits first and is seen by the check, or waits and then fails its foreign key. It is never cascade-deleted unseen. Another school's student id, or an unknown id, gets a **404**, since the first `SELECT` filters by `tenant_id`.

**Response:**
- 409, with `error` set to *"This student has lesson, payment or certificate records, which must be kept. Archive the student instead."*
- `code` tells the frontend which next step will work:
  - `STUDENT_HAS_RECORDS_CAN_ARCHIVE`: the student is not archived and has a completed enrollment, which is what `archiveStudent` accepts.
  - `STUDENT_HAS_RECORDS_CANNOT_ARCHIVE`: everyone else.
- Owner/admin only: `requireRole('owner', 'admin')` on the route itself, never `router.use` (§28).

**Frontend** (`components/students/DeleteStudentDialog.tsx`, opened from the Students list):
- **Delete action:** shown to owner/admin only, and since §126 only when the server would allow it.
- **Confirm step:** *"Permanently delete this student? This can't be undone."* Nothing is sent until "Delete permanently" is clicked.
- **409, can archive:** the server's message plus **Archive instead**, which uses the existing `POST /students/:id/archive`.
- **409, cannot archive:** the server's message, then: *"This student has records that must be kept, so they can't be deleted or archived yet. If they've stopped training, open the student and Withdraw their enrollment (the reason is recorded). If this is a duplicate, contact support."* Below it, **Open student record**, which opens the record on its Enrollments tab, where the existing Withdraw flow is. There is no Archive button, because the dialog never shows a button that would fail.
- **Any other error** (403, network) is shown in the dialog. Nothing fails silently.

**Delete audit (every `DELETE FROM` in `backend/src`, and every delete route):**

| Delete | What it does | Can it destroy records that must be kept? | Action |
|---|---|---|---|
| `studentService.deleteStudent` (`DELETE /students/:id`) | Hard delete, cascading through enrollments | **Yes**: lessons, payments, fee flags, attendance, invoices and more | **Fixed** (this section) |
| `paymentService.deletePayment` (`DELETE /payments/:id`) | Always 409, "Use Void instead" | No | None (§41) |
| `instructorService.deleteInstructor` (`DELETE /instructors/:id`) | `UPDATE ... status = 'terminated'` | No (soft) | None |
| `vehicleService.deleteVehicle` (`DELETE /vehicles/:id`) | `UPDATE ... status = 'retired'` | No (soft) | None |
| `availabilityService.deleteAvailability` | `UPDATE ... is_active = false` | No (soft) | None |
| `guardianService.deleteGuardian` (`DELETE /guardians/:id`) | Hard delete, 409 while linked to any student (and `student_guardians.guardian_id` is `RESTRICT`) | No. Guardian identity is not DMV-required (research §2), and a linked guardian can't be deleted | None |
| `studentGuardianService.unlinkGuardian` (`DELETE /students/:id/guardians/:gid`) | Deletes the link row only; a minor's only guardian can't be unlinked | No. The guardian record stays | None |
| `classroomService.removeCohortEnrollment` (`DELETE /classroom/cohorts/:cohortId/enrollments/:enrollmentId`) | Deletes cohort *membership* | No. `de_attendance` has no key to membership, and each attended day keeps its `session_id` → cohort | None |
| `adjustmentService.clearPaymentArrangement` (`DELETE /enrollments/:id/payment-arrangement`) | `UPDATE` clearing the marker columns | No (a marker, not a record) | None |
| `availabilityService.deleteTimeOff` | Deletes an instructor time-off row | No (not a student record) | None |
| `instructorServiceAreaService` | Replaces an instructor's service areas | No | None |
| `googleCalendarService` / `googleCalendarSyncService` | Removes a calendar connection or mirrored event | No (copies of data held here) | None |
| `userService.removeUserFromTenant` (`DELETE /users/:id`) | Deletes a membership | No (the user and their `created_by` references remain) | None |

There is no delete path at all for lessons (cancel only), enrollments (outside the empty case above), certificates (void only), fee flags or attendance.

**Recommended later (not in this PR):** a migration changing the cascading keys under `students`/`enrollments`/`lessons`/`payments` (`enrollments.student_id`, `lessons.enrollment_id`, `payments.enrollment_id`, `fee_flags.*`, `de_attendance.enrollment_id`, `invoices.student_id`, `payment_plans.student_id`) to `RESTRICT`. Then the database itself refuses to cascade away records even if a future code path issues a bare `DELETE`. `deleteStudent` already deletes its empty rows explicitly, so it needs no change when that lands.

**Follow-ups (not in this PR):**
1. Extend Archive to withdrawn (dropout) students, with their own retention/eligibility rule and seal.
2. A "merge duplicate students" tool that moves lessons and payments onto the right student, append-only and audited.

**Tests:** `studentDeleteRealDb.integration.test.ts` (real Postgres: every history type blocks with row counts unchanged, the typo student is deleted, the sibling's guardian survives, 404 across schools, the concurrent-payment lock), `studentDeleteRoles.test.ts` (403 for instructor/staff/viewer, the 409 shape), `DeleteStudentDialog.test.tsx`, `Students.test.tsx`. See TESTING.md §2.97.


## 67. Drop student (feat/student-close-out, reworked in feat/drop-student-balance-box)

**Name mapping.** Users see **Drop student** / **Dropped** everywhere. The internal names are unchanged and stay that way: the API path `/students/:id/close-out`, the table `student_close_outs`, the `close_out_id` columns, the `close_out_summary` notification type, the `closed_out` archive-worklist reason, and code names such as `closeOutService`, `CloseOutPanel` and `closeOutAvailable`. Rows written before the rename keep their stored `withdrawal_reason` text ("Closed out: Moved away"); new drops write "Dropped: Moved away". `userFacingText.test.ts` (backend and frontend) fails if "Close out" / "Closed out" appears anywhere outside a comment.

**What it is:** one guided, owner/admin-only action for a student who is leaving before finishing. In **one transaction** it:
1. records a `student_close_outs` row (who, when, why);
2. withdraws every active enrollment through the shared withdraw write (`markEnrollmentsWithdrawn`), with `withdrawal_reason` "Dropped: Moved away" and `close_out_id` set;
3. cancels every **future** scheduled lesson through the shared cancel write (`markLessonsCancelled`), cancels their pending reminders, queues an instructor cancellation notice per lesson, and creates a fee flag only for lessons the user ticked. Google Calendar events are cancelled after commit. **Past lessons are never touched**;
4. **never writes off and never archives** (since feat/drop-student-balance-box). The money is settled afterwards, any time, from the Balance box (see "Drop student + Balance box" below). `amount_written_off` is therefore always 0 and `archived` always false on new `student_close_outs` rows; the columns stay for older rows.

The parts of this section written for feat/student-close-out that describe a balance choice inside the dialog (Keep owed / Write off) or an archive at close-out time describe the **old** behaviour; "Drop student + Balance box" at the end of the section is authoritative where they differ.

**Future vs past** is decided on the school clock: a lesson is future when its school-local start (`date + start_time` in the tenant timezone, `tenantTime.ts`) is after `NOW()`. A 9:00 lesson later today is future, one at 8:00 this morning is past. Never a calendar-date or server-local comparison.

### Schema (migration `010_student_close_out.sql`)

- **`student_close_outs`** (append-only: `UPDATE`/`DELETE` raise via `reject_append_only_mutation()` triggers). `tenant_id`, `student_id`, `reason_code` (CHECK: `dropped_out`, `moved_away`, `switched_school`, `finished_elsewhere`, `duplicate_record`, `other`), `note` (required for `other`, CHECK), `enrollments_withdrawn`, `lessons_cancelled`, `amount_written_off`, `amount_kept_owed`, `archived` (CHECK `NOT archived OR amount_kept_owed = 0`), `student_notified`, `created_by`, `created_at`.
- **`balance_write_offs`** (append-only, same triggers). `tenant_id`, `enrollment_id`, `entry_type` (`write_off` | `reversal`), `amount > 0`, `reason_code`, `note`, `reverses_id`, `close_out_id`, `created_by`, `created_at`.
  - Write-off reasons: `uncollectable`, `goodwill`, `billing_error`, `other`.
  - Reversal reasons: `written_off_by_mistake`, `family_paid`, `other`.
  - `other` needs a note.
  - `reverses_id` is set exactly for reversals (CHECK).
  - The `check_balance_write_off_reversal()` BEFORE INSERT trigger enforces that a reversal names a write-off of the same tenant and enrollment, for the same amount, not already reversed.
- **`enrollments.close_out_id`**, **`lessons.close_out_id`**: nullable FKs (`ON DELETE RESTRICT`). They link what a close-out changed.
- **`notification_queue.close_out_id`** plus the new `notification_type` value **`close_out_summary`** (CHECK: a summary must carry its `close_out_id`). This is extra to the original schema sketch. It lets one summary email list every cancelled lesson, rendered from `lessons.close_out_id` at send time.
- The reason lists live in three places: the CHECKs, `backend/src/utils/closeOutReasons.ts` and `frontend/src/utils/closeOutReasons.ts`. `closeOutReasons.test.ts` fails if they ever disagree in values, order or labels.

### Balances: one calculation, write-offs included

Balances stay **derived, never stored**. `balanceService.loadEnrollmentBalances` + `computeBalance` is the single calculation:

`outstanding = max(0, total cost - net paid - written off)`, where `written off = write-offs - reversals`. When the outstanding is 0 because of a write-off, the status is `written_off`.

The sites that use it, which must agree:
- the student list (`studentService.attachProgress`) and student record
- the enrollment list (`enrollmentService.attachProgressAndPayments`)
- Who owes you (`getWhoOwesYou`), the period summary (`getPaymentPeriodSummary`), receipts (`getPaymentReceiptData`), and the payment-history running balance (`getPaymentHistoryRunningBalance`)
- quick amounts (`getPaymentQuickAmounts`, pool = net paid + written off)
- payment status (`paymentStatusService`), and the payment target fallback below
- the archive worklist and the archive seal
- the delete check (§66), and the close-out preview, close-out and standalone write-off

The student-level balance now sums **all** of a student's enrollments (BTW + DE), not only the display enrollments.

**Credit and extra lessons (feat/extra-lessons, §135).** $200 is left on the finished program and two extra lessons cost $300. The $200 stays where it was paid: no payment is moved, split or copied. `loadEnrollmentBalances` lets the credit of one program pay what an extra program owes, and takes it off once, on both sides (`balancesOf`). So the student's balance, who owes you, the running balance in the history, credits to refund and the refund itself all see the same $0, and money received is only ever what was received. It is done **only for a student who has an extra program**; for everybody else each program stands by itself, as before.

- A write-off is possible once no extra lesson is on the calendar. It ends the extra lessons when nothing else is open.
- Dropping a student is refused while extra lessons are running: the lessons are cancelled instead.

**A fee paid to the school is not lesson money (fix/fees-part-2).** A no-show or late-cancellation fee is in no program's cost, so its payment counts in no balance either. Before, a $50 fee took lesson credit from $270 to $320, and a student who owed $90 seemed to owe $40.

- **One rule, in `balanceService`:** `feePaymentsSql` lists the payments that were for a fee. `lessonMoneySql` leaves them out of a sum, `feeKindJoinSql` names them in a list. **A new query that adds up payments for a balance uses `lessonMoneySql`; one that says what the school received doesn't.**
- **How one is recognized:** the fee points at it (`fee_flags.paid_payment_id`), the fee pointed at it until it was voided (the `fee_flag.unpaid_after_void` line, below), or it corrects one that is (`payments.corrects_payment_id`, any number of times). Never `payments.payment_type`: anyone who records a payment can choose `cancellation_fee`. No column and no migration, so fees paid before this are right too, and no locked payment (§107) was touched.
- **Left out of:** every site above, credits to refund, who owes you with its "last payment", the running balance in the history, "Last paid" under a student's balance, and the choice of program for a new payment (`resolveTargetEnrollmentForPayment`).
- **Still counted as money received:** Collected, refunds and by method, the number of payments, the payments list, the history, the receipt and the export. There it is named "No-show fee" or "Late-cancellation fee" (`feeKind` on the payment). Its receipt leaves out the program's totals, which don't count it. It also still counts for "has money records" (delete, §66) and for the warning about a payment that looks like a duplicate.
- **Refund credit** refuses a fee's payment (400). The payment itself can be refunded, voided and corrected as any other, and the lesson balance stays as it is.
- **After a void the fee is unpaid again** (fix/fee-after-void): `outstanding`, for its full amount, with the same reason, lesson, program and payee, so it shows wherever unpaid fees show and can be marked paid again. `reopenFeeOfVoidedPayment` (`services/feeAfterVoid.ts`) does it from `createAdjustmentTx`, where a direct void and one that staff asked for (§73) both pass, in the void's own transaction.

  | What happens to the payment | The fee |
  |---|---|
  | Voided | unpaid again |
  | Refunded, a part or everything | stays paid |
  | A part refunded, then the rest voided | unpaid again, for the full amount |
  | Corrected | stays paid, by the new payment; a void of that one makes it unpaid, also after several corrections |

  - Only a fee that is `paid` and owed to the school. One that was waived, cleared or is unpaid already isn't touched, and an instructor's fee has no payment.
  - The student may be dropped, completed or archived: an unpaid fee of theirs was already listed and could be marked paid, and this one is no different.
  - **The voided payment stays a fee's payment**, also after the fee is paid again. `paid_payment_id` can point at one payment only, so the line in `audit_log` keeps the earlier one: action `fee_flag.unpaid_after_void`, the fee, who and when; old value `{ status: 'paid', paidPaymentId }`, new value `{ status: 'outstanding', amount, reasonCode, voidedPaymentId, voidAdjustmentId }`. **`feePaymentsSql` reads `paidPaymentId` from it, so never rename that key or the action.** It is the one place where money is read from the logbook: nobody can change or delete a line.
  - **Locks:** first the payment, then the fee. "Mark paid" and a waiver lock the fee and never ask for a payment that exists, so nobody waits in a circle. Two voids wait for each other on the payment, and the second is refused.
  - The question before the void says "The fee becomes unpaid again.", with ", for its full amount" when a part was refunded. So do the request of staff and the page of whoever decides it.
  - **Voided before this change:** those fees stay `paid`, and the app has no step that changes them.

**The close-out balance excludes the lessons being cancelled** (`excludeLessonIds`). A scheduled future lesson's cost is part of the normal total. If the close-out counted it, it would keep owed, or write off, money for lessons that are about to be cancelled. Preview, close-out and archive therefore use the balance as it will stand after the cancellations.

### Money rules

- **Keep owed (default):** the student is **not** archived. Their lists show "Closed out - owes $150", and the dialog says *"Because $150 is still owed, this student stays in your lists until it's paid or written off."*
- **Write off:** always the full remaining balance, one row per owing enrollment. There is no partial amount: collect part first, then write off the rest.
- **Re-check under lock:** the preview's `expectedOutstanding` and `expectedFutureLessonIds` are re-checked after `SELECT ... FOR UPDATE` on the student, enrollments and lessons. A difference returns **409 `BALANCE_CHANGED`** ("The balance changed - please review again") or **409 `LESSONS_CHANGED`**, and the dialog reloads its summary.
  - A concurrent payment insert takes `FOR KEY SHARE` on the enrollment, so it either commits first and is seen, or waits for the close-out.
- **Standalone write-off** (`POST /students/:id/write-off`): for a closed-out student who still owes, with the same full-balance and re-check rules. Owner/admin.
- **Reversal** (`POST /write-offs/:id/reverse`): a new `reversal` row; the write-off itself is never edited. Refused while the student is archived (restore first). Owner/admin.
- **Later payment from a closed-out student:** `resolveTargetEnrollmentForPayment` used to require an active DE enrollment. Now, when the DE enrollment is missing or not active, the payment goes to the enrollment with the largest outstanding balance. The old behaviour is unchanged otherwise, including the 400 when no DE enrollment exists and nothing is owed.
- **Who owes you** also lists an owing withdrawn enrollment that belongs to a close-out, even with no unpaid completed lesson (a package student). The row shows "Closed out - owes $X (reason)". `oldest_date` falls back to the school-local close-out date.

### Archive

Archive eligibility is extended: a student whose enrollments are **all completed or withdrawn**, with at least one withdrawn, can be archived **only while nothing is owed** (`409 STUDENT_STILL_OWES` otherwise). The rules for a completed enrollment (§16) are unchanged.

Worklist (`getArchiveWorklist`):
- **Withdrawn:** listed once *every* enrollment clears its own rule. A withdrawn enrollment clears `archive_inactivity_grace_days` after its school-local withdrawn date. Row: "Withdrawn Wed, Mar 3 - Moved away, 90+ days ago". The server sends `graceDays`.
- **Closed out, balance now settled:** listed right away. Row: "Closed out Thu, Dec 3 - Moved away - balance settled".
- **Owing students are never listed.** The response carries `waitingOnBalance.count`, and the Archive page shows "N students waiting on an unpaid balance", linked to Payments.
- Completed students who owe are also kept off the worklist. ~~A manual archive of an owing *completed* student is still allowed~~ - **changed in feat/drop-student-balance-box:** a manual archive now returns 409 for *every* student whose money is not settled (see "Archive: money must be settled, for everyone" below).

**Seal (no PII):** withdrawn programs, write-offs and drops are in it. The list is in §124.

Restore works as before. Archiving again makes a new seal.

### Notifications

- Instructors get a cancellation notice per lesson, and the calendar event is cancelled.
- **Notify student** is off by default and sends **one** `close_out_summary` email listing the cancelled lessons with school-local dates ("Monday, March 1, 2027"). The reason is never included.
  - It is hidden and refused for `duplicate_record`, or when neither the student nor a guardian has an email.
- Pending reminders for the cancelled lessons are cancelled.
- **Fee flags are never automatic.** Each lesson inside the late-cancellation window gets an unticked checkbox.

### API (role gates on each route, §28)

| Route | Roles | Purpose |
|---|---|---|
| `GET /students/:id/close-out` | owner, admin | Preview: enrollments to withdraw, future lessons (late-window flag), past lessons kept, balance after cancellations, `canNotifyStudent` |
| `POST /students/:id/close-out` | owner, admin | Do it. 409 `CLOSE_OUT_NOT_AVAILABLE` / `BALANCE_CHANGED` / `LESSONS_CHANGED` |
| `POST /students/:id/write-off` | owner, admin | Standalone full-balance write-off |
| `GET /students/:id/write-offs` | owner, admin, staff | Write-offs and reversals, with `balanceAfter` |
| `POST /write-offs/:id/reverse` | owner, admin | Reversal entry |

Another school's student or write-off returns **404**.

**Optional fields and null.** The dialog sends explicit nulls (`note`, `writeOffReasonCode`, `writeOffNote`) for fields it isn't using. `validateOneOf(..., { required: false })` treats `undefined` and `null` as "not provided", and removes a null from the body so later layers see a missing field. `''` and any other non-allowed value is still a 400. The only other optional use, `PUT /availability/time-off/:id` `reason`, therefore now accepts `reason: null` and leaves the reason unchanged. It used to be a 400; setting it to NULL would violate `NOT NULL`.

**When Close out is offered.** One rule, `closeOutUnavailableReasonFor` in `closeOutRecords.ts`: available when the student is not archived and either has an active enrollment, or has a withdrawn, uncompleted enrollment and no close-out yet. `closeOutService` uses it to refuse. The student list and record use it for `closeOutAvailable`, from facts selected with the student row (`closeOutFactsColumnsSql`, no extra query), so a completed or already closed-out student is never offered the action. The record's close-out is looked up by student, so closing out an already-withdrawn enrollment, which links no enrollment, still shows.

The §66 delete 409 now:
- names the blockers, e.g. *"This student has a completed enrollment and 2 lessons, which must be kept, so they can't be deleted."*;
- returns `meta.blockers` (blocker kinds) and `meta.canCloseOut`. That is true for a non-archived student with an active enrollment, or with a withdrawn, uncompleted enrollment and no close-out yet.

Close-outs and write-offs count as history: a student with either can never be deleted.

### Frontend

- `CloseOutDialog` shows, in order:
  - the reason (and a note for Other);
  - the summary ("This will: Withdraw ..., Cancel N upcoming lessons, Keep N past lessons, Keep $X owed / Write off $X, Archive / Not archive");
  - the lessons, with late-fee checkboxes;
  - the balance choice, with its write-off reason;
  - Notify.
- **Where Close out starts** (owner/admin only, and only when `closeOutAvailable`):
  - the student record's header (**Close out**, next to Book Lesson);
  - the student's **⋯** menu, as "Drop student" (§126);
  - Payments → Who owes you;
  - the blocked-delete dialog (**Close out instead**).
- `CloseOutPanel` (record, Enrollments tab) is the close-out's history: who, when and why, the standalone write-off, and the write-off list with **Reverse**.
- **Student actions are one menu.** What is in it, and how it looks and behaves, is §126 now. The menus on Payments still use `common/ActionMenu`. It replaced the scattered per-row Edit, Book and Delete icons, and the card view gains Delete. The quick status buttons (mark contacted, mark complete, fees paid or waived) stay on the row. The card keeps its primary **Book** button.
- **Menu behaviour** (`common/ActionMenu`, on Payments):
  - Keyboard: Enter, Space or ↓ opens it on the first item; ↑ ↓ Home End move; Escape closes and returns focus; Tab closes.
  - Touch: a 44px trigger and 44px rows, on a laptop too. It looks like the other menus: `menu-glass` with a `menu-card` (§126). The menu is clamped inside the viewport and flips above when there's no room below.
  - It's portaled, so table overflow never clips it.
  - On scroll or resize it re-anchors to its trigger, and closes only once the trigger leaves the screen. Scrolling inside the menu is ignored. (Closing on any scroll made it shut immediately when a page was still settling after a smooth scroll.)
- **Withdrawn DE enrollments:** `computeDeStatus` returns `withdrawn` ("Withdrawn", muted badge) for a withdrawn, uncompleted DE enrollment. In the Students list, a closed-out student's DE status reads "Closed out" with the close-out label, as the BTW path already did, instead of "12 hours logged".
- **Who owes you menu** (owner/admin): Record payment; Close out when `closeOutAvailable`; Write off when `writeOffAvailable`. Never Delete.
  - Write off opens `WriteOffDialog` (the same `ReasonForm` as the record) for `studentAmountOwed`, the student's whole remaining balance across enrollments.
  - Both flags come from the server, using `closeOutUnavailableReasonFor` / `writeOffUnavailableReasonFor`. The write-off route uses the same rule.
  - Other roles keep only the Record payment button.
- Payment history lists write-offs and reversals with the balance after each.
- Total Due = Paid + Written off + Outstanding.
- Students, Payments and Who owes you show "Closed out - owes $X" or "Closed out - <reason>".

**Known gaps (not in this PR):**
- `archive`, `archive-hold` and `restore` routes still have no `requireRole`.
- Who owes you counts unpaid *completed* lessons, so scheduled future lesson costs appear in a student's total but not in Who owes you (pre-existing).
- Some archive worklist dates for completed enrollments still go through `toISOString` (pre-existing, §16 path). The seal's dates don't any more (§124).

**Tests:**
- `closeOutRealDb.integration.test.ts` (34, real Postgres)
- `closeOutReasons.test.ts`
- the updated mocked suites
- `CloseOutDialog.test.tsx`, plus close-out cases in `DeleteStudentDialog.test.tsx`, `Archive.test.tsx`, `studentStatus.test.ts` and `PaymentHistoryModal.test.tsx`

See TESTING.md §2.98.

### Drop student + Balance box (feat/drop-student-balance-box)

The leaving flow was split in two: **dropping** a student (lessons and enrollments) and **settling their money** (the Balance box), which can happen any time afterwards.

**The Drop dialog** (`DropStudentDialog`, replacing `CloseOutDialog`) has only:
- a required reason (a note is required for Other);
- the upcoming lessons that will be cancelled, each inside the late window with an **unticked** late-fee box that says whose the fee will be ("owed to Tom Webb", or "owed to the school");
- **Notify student** (off by default; hidden and refused for Duplicate record);
- one read-only money line, from the preview's balance after the cancellations: "Owes you $150" / "You owe them $200 credit" / "Balance settled" (or "Balance unknown: check the enrollment cost"), followed by "Settle it any time from the Balance box."

The payload is exactly `{ reasonCode, note, expectedOutstanding, expectedCredit, expectedFutureLessonIds, lateFeeLessonIds, notifyStudent }` (`note: null` when unused). `expectedCredit` is re-checked under lock like `expectedOutstanding` (409 `BALANCE_CHANGED`). An old client's `balanceAction: 'write_off'` is refused with 400 - the drop never writes off. The result is `{ closeOutId, enrollmentsWithdrawn, lessonsCancelled, pastLessonsKept, amountOwed, amountCredit, feeFlagsCreated, studentNotified }`, message "Student dropped. Settle any balance from the Balance box."

**Unknown cost after a drop counts as $0** (`balanceService`, `costUnknownCountsAsZero`). Once a student has **no active enrollment**, a withdrawn, not-completed enrollment whose cost is not computable (no `total_cost` and no cost-counted lesson - typically paid up front, then dropped before the first lesson, so the drop cancelled every lesson) costs $0, so everything paid on it becomes credit. Active and completed enrollments keep "unknown" exactly as before. **An unknown balance never counts as settled for archiving.**

**After a drop, reopened** (§11): the student is active again, and the drop record and `close_out_id` stay as history. They can be dropped again, which makes a second record. A student's drop is shown only while a program is withdrawn, not completed, and none is active (`getLatestCloseOutsBatch`), so once the reopened program is completed the student isn't shown as "Dropped" again.

**Lifecycle status** (`studentLifecycleFor` in `closeOutRecords.ts`, and the same rule in SQL, `studentLifecycleSql`): archived, else **active** (any active enrollment), else **dropped** (a withdrawn, not-completed enrollment), else **completed**, else active (a new student with no enrollment). Every student in the list and record carries `lifecycleStatus`.

**Students list filter.** Chips **Active / Dropped / Completed / Archived** above the program tabs, defaulting to **Active** (kept per session). The filter runs on the server: `GET /students?status=active|dropped|completed|archived` filters and paginates in SQL and returns `statusCounts: { active, dropped, completed, archived }` for the chips. Any other `status` value is a 400. Without `status` the route behaves exactly as before (non-archived students, no `statusCounts`). Every other count on the page (program tabs, cards, status chips) follows the filter, because it counts only the students loaded. Under the default Active filter the BTW "Completed" card and chip are therefore mostly empty: completed students live under the Completed lifecycle chip.

**The Balance box** (`BalanceBox`) is the first thing on the record's **Enrollments** tab (moved from the Details tab in fix/balance-placement, see below), for any student with money history (`balance.hasMoneyHistory`: any payment or write-off), for owner/admin/staff. Its headline comes from `student.balance = { owed, credit, unknown, hasMoneyHistory }`, which the server computes with the one balance calculation. Actions:
- **Take a payment** (owner/admin/staff);
- **Refund credit** (owner/admin, when `credit > 0`);
- **Write off** (owner/admin, when the server's `writeOffAvailable` is true, i.e. Dropped or Completed, and `owed > 0`);
- **History** (the payment history modal).

An archived student's balance still shows, with History only (restore first; the server refuses the actions too). `CloseOutPanel` now shows only the drop record ("Dropped {date} - reason") and the write-off list with **Reverse**; its write-off button moved to the Balance box. Write off (`POST /students/:id/write-off`) is now allowed for **any non-active owing student** (dropped or completed), not only a closed-out one.

**Refund credit** (`POST /students/:id/refund-credit`, owner/admin; `creditRefundService.refundStudentCredit`). Body: `{ reasonCode, note, refunds: [{ paymentId, amount, refundMethod }] }`. Records only - no card processor is called. Each row becomes an ordinary append-only `payment_adjustments` refund (the same write as a single-payment refund, `adjustmentService.insertAdjustmentRow`). Rules, all re-checked under `SELECT ... FOR UPDATE` on the student, their enrollments and every named payment (locked in id order):
- each amount > 0 and no more than that payment's remaining (unrefunded) amount;
- a payment may only be refunded toward **its own enrollment's** credit (refunding a payment of an enrollment with no credit would make it owe: 400);
- per enrollment, the refunds add up to no more than its credit;
- a payment named twice, a bad method or reason, or Other without a note: 400;
- a payment that was for a fee (see "A fee paid to the school is not lesson money"): 400, also when staff ask for the refund (§73);
- all rows are written or none. Two clicks, or two admins at once, can never refund more than is held (the second gets 400).

A cross-tenant student or payment returns **404**; staff, instructor and viewer get **403**; an archived student gets 409. The dialog (`RefundCreditDialog`) groups the student's payments by enrollment (only enrollments holding credit, newest payment first), prefills newest-first up to the credit (`prefillRefunds`), shows each enrollment's running total "Refunding $X of $Y credit", and disables Save while anything is over a cap, the total is $0, or Other has no note.

**Refund method (migration `011_refund_method.sql`).** `payment_adjustments.refund_method text`, nullable, with a CHECK: NULL, or a refund row with one of the `payments.payment_method` values. No backfill: older refunds and every void stay NULL, and history shows **"Method not recorded"** for them. Every new refund (Refund credit and the single-payment Refund dialog's new **Refunded by** field, which defaults to the payment's own method) must carry a method. ADD COLUMN is DDL, so the append-only triggers on `payment_adjustments` are untouched, and the ledger hash payload is unchanged.

**Payments page.**
- **Credits to refund** (`GET /payments/credits-to-refund[?studentId=]`, owner/admin/staff; `paymentReportingService.getCreditsToRefund`): every non-archived **Dropped or Completed** student with credit (active students left out since fix/balance-placement; with `?studentId=` any status, for the Refund credit dialog), with `lifecycleStatus`, `credit` and the per-enrollment payment breakdown the dialog uses. Each row's ⋯ menu: **Refund credit** (owner/admin) and **Open student**. The list is hidden when empty.
- **Who owes you** ⋯ (owner/admin): Record payment; **Drop student** (when `closeOutAvailable`, i.e. still enrolled, or withdrawn and not yet dropped); **Write off** (when `writeOffAvailable`).

**Archive: money must be settled, for everyone.** Ready to Archive requires **not Active AND owed = 0 AND credit = 0 AND the balance is known**. `balanceService.archiveMoneyBlocker` is the one rule, used by the worklist, the manual archive and the seal. A manual archive (`archiveStudent`) of **any** student - including a completed one, which used to be allowed - returns 409 with:
- `STUDENT_STILL_OWES`: "Still owes $X: record a payment or write it off first."
- `STUDENT_HAS_CREDIT`: "You owe them $X credit: refund it first."
- `BALANCE_UNKNOWN`: "Balance unknown: check the enrollment cost."

The worklist response carries `waitingOnBalance`, `waitingOnRefund` and `waitingOnUnknownBalance` counts. The Archive page shows "N students waiting on an unpaid balance" (linked to Payments, see Who owes you), "N students waiting on a refund" (linked to Payments, see Credits to refund) and "N students waiting on an unknown balance" (check the enrollment cost). Dropped rows read "Dropped Thu, Dec 3 - Moved away - balance settled".

**Behaviour changes:**
- A completed student who owes can no longer be archived until settled (paid or written off); one holding credit, until it is refunded; one with an unknown balance, until the cost is fixed.
- The drop never writes off or archives; both are separate, later steps.
- Write off is offered for completed owing students too.
- `/students` without `status` is unchanged; the UI now always sends one.

**Where Drop student starts** (owner/admin, when `closeOutAvailable`): the record header (**Drop student**), the Students list ⋯ menu, Payments → Who owes you ⋯, and the §66 blocked-delete dialog (**Drop instead**).

**Tests:**
- `dropBalanceRealDb.integration.test.ts` (real Postgres): prepaid drop → credit → refund → archive; the unknown-cost rule (dropped vs active vs completed); refund caps, split payments, partial and over-refunds, other enrollment / other school, roles, bad input, double submit (sequential and concurrent), archived; Credits to refund over HTTP with roles; completed owing → 409 → write off → archive; completed credit → refund → archive; the lifecycle filter and `statusCounts` over HTTP; the balance field per role.
- `closeOutRealDb.integration.test.ts`, rewritten for the new payload: the drop never archives or writes off; write-off and archive are separate steps; `expectedCredit` stale → 409; old `balanceAction: 'write_off'` → 400.
- `userFacingText.test.ts` (backend and frontend).
- Frontend: `DropStudentDialog`, `BalanceBox`, `RefundCreditDialog`, `CreditsToRefundList`, the `RefundDialog` method field, the Students lifecycle filter, the Archive waiting counts, and the renamed labels throughout.

See TESTING.md §2.99.

### Balance chip, Balance box on Enrollments, "Paid ahead" (fix/balance-placement)

Frontend placement and wording only, plus one list filter. Balances are unchanged: every figure is still `student.balance` from `balanceService`, and nothing is recomputed in the browser. No migration.

**Record header chips.** A full-width chip row under the name, on every tab, at desktop and 375px. It is its own line so the header buttons (Book, Drop student, Close) never cover it; from `sm` up it is indented under the name. In order:
- **Status chip** (`LifecycleStatusChip`): Active / Dropped / Completed / Archived from the server's `student.lifecycleStatus`. Labels and colours come from **one** shared constant, `frontend/src/utils/studentLifecycle.ts` (`LIFECYCLE_STATUSES`), which the Students list filter chips and Credits to refund also use. Tones: Active neutral (so it doesn't shout), Dropped warning, Completed success, Archived info. Shown to every role that can open the record; status is not money.
- **Balance chip** (`BalanceChip`, wording from `balanceChip()` in `utils/balanceText.ts`):

  | Server balance | Chip | Tone |
  |---|---|---|
  | owed > 0 | "Owes $X" | danger |
  | credit > 0, Dropped / Completed / Archived | "Credit $X" | warning |
  | credit > 0, Active | "Paid ahead $X" | neutral |
  | unknown | "Balance unknown" | warning |
  | settled, with money history | "Settled" | muted |
  | no money history | no chip | - |

  Shown only to roles that see money (owner/admin/staff, `canSeeMoney`); never to instructors or viewers. It is a button: it switches to the Enrollments tab and scrolls to and focuses the Balance box (`tabIndex=-1`, `scroll-mt` clears the sticky header). Accessible name, e.g. "Balance: owes $150.00, open balance".
- then the existing needs-attention chips.

**Balance box moved** from the top of the Details tab to the top of the Enrollments tab, above the drop record and the enrollment cards. Details is student information only. The actions and role rules are unchanged.

**"Paid ahead".** For an **active** student holding credit, the box headline reads "Paid ahead $X" (neutral), not "You owe them $X credit": it is money paid for lessons still to come. Refund credit stays available to owner/admin. Dropped, Completed and Archived students keep "You owe them $X credit".

**Credits to refund leaves out active students.** `getCreditsToRefund` without `studentId` skips `lifecycleStatus === 'active'`, so the Payments list holds exactly the students the Archive page counts as "waiting on a refund". With `studentId` (the Refund credit dialog) it still returns that student at any status, because Refund credit stays available for an active student who has paid ahead. Nothing else calls it.

**Not changed (for UX review):** the Students list's workflow status (`StudentStatusBadge`, and the BTW status filter chips: Scheduled / Ready to Book / Needs Attention / Completed / Inactive) sits beside the lifecycle chips and overlaps in wording: two different "Completed" chips (lifecycle *Completed* = no active enrollment, at least one completed; BTW filter *Completed* = the workflow bucket), the BTW *Inactive* bucket (dropped, suspended or quiet for 60+ days) vs lifecycle *Dropped*, and the badge's own muted "Dropped" (computed in the browser by `utils/studentStatus.ts` from enrollment status) vs the amber lifecycle *Dropped* chip (server rule), which can disagree.

**Access control for the credit and balance data** (checked before merge, with real-database tests):

- `GET /payments/credits-to-refund` (the list and `?studentId=`): owner/admin/staff only (`requireRole`, per route). Instructor and viewer get 403 on both. Every query is filtered by the caller's `tenant_id`. **Fixed:** a `studentId` that isn't a student of the caller's school (another school's, or made up) used to answer 200 with an empty list. It now answers **404**, the same for both cases, so a caller can't tell them apart.
- **The Balance chip's data** (`student.balance` on `GET /students/:id` and `GET /students`) goes only to roles that see money. Another school's id is 404 for every role. Instructors get the record with no money field at any depth. Two leaks were found and fixed in `studentController`:
  - `withoutMoney` now also removes each `enrollments[].paymentSummary` from the single-student read. Before, an instructor opening an assigned student's record still received each enrollment's owed / credit / paid figures.
  - An instructor membership that isn't linked to an instructor record (`user_tenant_memberships.instructor_id` NULL) used to fall through on `GET /students` to the whole school's list, money included. It now gets an empty list.

See TESTING.md §2.100.

## 68. Instructor data access: student enrollments, and the removed status route (fix/instructor-data-leaks)

Two student routes gave instructors data they must not have. Fixed in `studentController`:

| Route | Before | After |
|---|---|---|
| `GET /students/status/:status` | No role handling: an instructor got every student with that enrollment status, money included. Nothing called it (the frontend's `studentsApi.getByStatus` was never used). | **Removed**, with its handler, `studentService.getStudentsByStatus`, its tenant-isolation unit test and the unused frontend API function. The path now answers 404. |
| `GET /students/:id/enrollments` | Any instructor could read any student's enrollments, with price (`totalCost`), balance (`paymentSummary`) and the payment arrangement. | **Instructors:** only their own students (by the lessons they teach, §28; an instructor login not linked to an instructor record has none), otherwise **403**, the same as `GET /students/:id`. The response has no `totalCost`, `paymentSummary` or `paymentArrangement*` (`enrollmentWithoutMoney`). **Owner, admin and staff:** unchanged. Another school's student id is 404 for every role. |

The instructor's own screens (Today, My Students, Profile) never call either route; they use `GET /students/instructor/:id` and lessons. A click-through confirms they are unchanged.

**Found in the audit, not fixed here; all fixed by §69** (fix/instructor-permissions). Checked against a real database as a linked instructor, using a student assigned to a different instructor:

- **Money still sent to instructors:**
  - `GET /students` and `GET /students/:id` still send `activeEnrollment.paymentArrangement{SetAt,SetBy,Note}`.
  - `GET /students/:id` still sends `enrollments[].totalCost` and `enrollments[].paymentArrangement*`. `withoutMoney` removes only `paymentSummary` there.
- **Unassigned students' data an instructor can read:**
  - `GET /students/archive`: every archived student.
  - `GET /students/archive-held`: every held student.
  - `GET /students/archive-worklist`: the whole school's worklist and waiting counts.
  - `GET /students/:id/guardians`: any student's guardians.
  - `GET /students/:studentId/fee-flags`: any student's fee amounts.
- **Writes an instructor can make on any student** (no role gate and no assignment check):
  - `PUT /students/:id`. Its response is the updated student, without money.
  - `POST /students` and `/students/with-guardian`.
  - `POST /students/:id/enrollments`. Its response includes `totalCost` and the payment arrangement.
  - `POST /students/:id/enroll-in-btw`.
  - `POST /students/:id/archive`, `/archive-hold`, `/archive-hold/clear` and `/restore`.
  - The guardian link, unlink and edit routes.
  - `POST /students/:studentId/fee-flags/mark-paid`. Its response includes fee amounts.
- **Already correct:**
  - `GET /students/:id` gives an unassigned student 403.
  - `GET /students/instructor/:otherInstructor` gives 403.
  - `/write-offs` and `/close-out` give 403 via `requireRole`.

See TESTING.md §2.101.

## 69. Instructor permissions: deny by default on /students (fix/instructor-permissions)

**Rule.** An instructor sees only their own students (by the lessons they teach, §28), never money, and changes no student, guardian, enrollment, archive or fee record. Owner, admin and staff are unchanged. Everything stays tenant-scoped: another school's id is still 404.

**Mechanism (`middleware/requireRole.ts`).**

- `requireRole(...roles)` now returns a middleware tagged with `allowedRoles`, so a test can read each route's rule from the router.
- `NOT_INSTRUCTOR` = owner, admin, staff, viewer. A route gated with `requireRole(...NOT_INSTRUCTOR)` refuses an instructor with **403 before any handler runs**, so nothing is written.
- `allowAnyRole()` is the explicit "every signed-in role" rule for the five reads instructors may call. It makes no database query; `authenticate()` has already loaded the current role. The controller then narrows an instructor to their own students (§28) and strips money.
- **Deny by default:** `studentRoutePermissions.test.ts` walks every route the running app registers. It fails CI if any `/students*` route has no rule, or a rule placed after the handler. It also fails if instructors can reach any `/students*` route outside the five reads in the table below. A route added later without a rule fails CI.
- **Viewer is unchanged.** It is in `NOT_INSTRUCTOR`, so it keeps whatever it could do before, writes included. Tightening viewer is a separate decision. *(Superseded by §70: viewer is now read-only, and the meta-test, renamed `apiRoutePermissions.test.ts`, covers every router.)*

**Routes changed** (instructor only; every other role is as before):

| Route | Before (instructor) | After (instructor) |
|---|---|---|
| `PUT /students/:id` | 200, record changed | 403, nothing changed |
| `POST /students`, `POST /students/with-guardian` | 201, student created | 403, nothing created |
| `POST /students/:id/enrollments`, `POST /students/:id/enroll-in-btw` | 201, enrollment created (response had price) | 403 |
| `PATCH /enrollments/:id` | 200 | 403 |
| `POST /students/:id/archive`, `/archive-hold`, `/archive-hold/clear`, `/restore` | allowed | 403 |
| `POST /students/:id/guardians`, `DELETE /students/:id/guardians/:guardianId`, `PUT .../:guardianId/primary`, `PUT .../:guardianId` | allowed | 403 |
| `POST /guardians`, `PUT /guardians/:id`, `DELETE /guardians/:id` | allowed | 403 |
| `POST /students/:studentId/fee-flags/mark-paid`, `POST /fee-flags/:id/waive`, `POST /fee-flags/:id/record-payment` | allowed | 403 |
| `GET /students/archive`, `/archive-held`, `/archive-worklist` | the whole school's lists | 403 |
| `GET /students/:studentId/fee-flags` | any student's fee amounts | 403 |
| `GET /students/:id/guardians` | any student's guardians | own students only (§28), and not when the last lesson is more than 90 days ago, else 403; another school's student 404 |
| `GET /students`, `GET /students/:id` (and `/students/instructor/:id`, `/students/:id/enrollments`) | `totalCost` and `paymentArrangement{SetAt,SetBy,SetByName,Note}` on `activeEnrollment` and `enrollments[]` | none of those, at any depth (`enrollmentWithoutMoney`, `withoutMoney`) |

**Instructor screens make no blocked call.** My Schedule, lesson details, My Students (Active and History), and My Profile only read: `/auth/me`, `/tenant/*`, `/instructors/me`, `/lessons/instructor/:id`, `/students/instructor/:id`, and the calendar feed and Google status. Their writes are lesson complete, no-show and cancel, calendar feed setup, Google connect, and logout. None is on the list above.

**Still open (outside `/students`, not changed here):**

- **Guardians:** `GET /guardians`, `/guardians/candidates`, `/guardians/exact-match`, `/guardians/:id` and `/guardians/:id/students` let an instructor read any guardian in the school.
- **Enrollments:** `GET /enrollments/:id` and `GET /enrollments/:id/payment-status` send money for any enrollment. `GET /enrollments/:id/withdrawal-transcript` is open to every role.
- **Fee flags:** `GET /instructors/:instructorId/fee-flags` has no role gate. The UI shows it only on the admin Earnings page.
- **Lesson cancel:** an instructor cancelling a lesson can still create a fee flag server-side. That is the lesson flow, not a fee-record edit.

See TESTING.md §2.102.

## 70. Permissions for the rest of the API: deny by default everywhere, viewer read-only (fix/permissions-rest-of-api)

**Rule.**

- **Owner, admin, staff:** unchanged.
- **Instructor:** reaches only what an instructor screen calls. Those routes are narrowed to their own lessons, their own students (§28), and their own profile, calendar feed and Google connection, with no money at any depth. Everything else is 403 before any handler runs, so nothing changes.
- **Viewer:** read-only. Every write is 403 and the database is unchanged. The exceptions are their own account (log out, own name and phone, own password) and four booking-check POSTs that compute and change nothing. Viewer still reads what it read before, money included.
- Everything stays tenant-scoped: another school's id is still 404.

**Mechanism (`middleware/requireRole.ts`).** Every rule middleware carries `allowedRoles`, so a test can read each route's rule from the router.

| Rule | Who | Database query |
|---|---|---|
| `requireRole(...roles)` | the named roles | re-reads the membership (older routes, unchanged) |
| `allowRoles(...roles)` | the named roles | none: `authenticate()` already loaded the role from the database on this request (§64) |
| `allowAnyRole()` | every signed-in role | none |
| `allowOwnAccount()` | the signed-in user, on their own account only | none |
| `publicRoute()` | anyone, no sign-in (marked `public: true`) | none |

Role sets: `NOT_INSTRUCTOR` = owner/admin/staff/viewer (reads), `OFFICE` = owner/admin/staff (writes), `OFFICE_AND_OWN_INSTRUCTOR` = owner/admin/staff/instructor (an instructor's own-lesson and own-connection actions; the controller checks "own").

**Deny by default for the whole API.** `apiRoutePermissions.test.ts` (renamed from `studentRoutePermissions.test.ts`) walks every route the running app registers (185) and fails CI if:

- any route has no rule;
- any rule sits after the handler;
- a non-public route has an empty rule;
- the public list, the instructor list or the viewer non-GET list differs from the exact lists in the test.

A route added later without a rule fails CI.

**Rule runs before validators.** On payments (`POST /payments`, adjustments, refund, period-summary, export), certificates (certificate, complete-and-issue-de-certificate, void), vehicles (POST) and lessons (`/lessons/student/*`), the role rule now comes before the body and query validators. A refused role gets 403, not a 400 that would tell it which fields are missing.

**Routes that had no rule and now have one:**

| Router | Routes | Rule |
|---|---|---|
| app | `GET /health`, `GET /calendar-feed/:token.ics`, `POST /signup/validate-code`, `POST /signup`, `GET /google-calendar/oauth-callback` | public |
| auth | `POST /auth/login`, `GET /auth/invite-info`, `POST /auth/accept-invite` | public |
| auth | `POST /auth/logout`, `GET`/`PATCH /auth/me`, `POST /auth/change-password` | own account |
| tenant | `GET /tenant/current`, `GET /tenant/settings` | any role |
| search | `GET /search/people` | not instructor |
| instructors | `GET /instructors`, `/:id`, `/:id/service-areas` (earnings: §72) | not instructor |
| instructors | `POST /instructors`, `PUT /:id`, `DELETE /:id` | office |
| instructors | `GET /instructors/me` | any role (own record) |
| vehicles | the 3 GETs | not instructor |
| vehicles | POST, PUT, DELETE | office |
| lessons | `GET /lessons`, `/:id`, `/date-range`, `/status/:status`, `/student/:id`, `/student/:id/most-recent`, `/student/:id/last-completed-note` | not instructor |
| lessons | `GET /lessons/instructor/:instructorId` | any role (own lessons only for an instructor; price removed) |
| lessons | `POST /lessons`, `PUT /lessons/:id` | office |
| lessons | `POST /lessons/:id/complete`, `/no-show`, `/cancel` | office + own instructor (viewer 403) |
| availability | `GET /availability/settings`, `GET /date-presets`, `POST /find-slots`, `/find-slots-ranked`, `/check-conflicts`, `/validate-booking` | not instructor |
| dashboard | `GET /dashboard/no-show-alerts`, `/license-expiry-alerts`, `/review-queue` | not instructor |
| dashboard | `POST /dashboard/alerts/:id/dismiss`, `POST /dashboard/review-queue/:date/complete-all` | office |
| classroom | all 7 GETs | not instructor |
| classroom | all 7 writes (cohorts, join, remove, close, attendance) | office |
| calendar feed | `GET /calendar-feed/feed/status/:instructorId` | any role (own feed for an instructor) |
| calendar feed | `POST /calendar-feed/feed/setup/:instructorId` | office + own instructor |
| Google | `GET /google-calendar/status/:instructorId` | any role (own for an instructor) |
| Google | `GET connect`, `POST disconnect`, `POST resync` | office + own instructor |
| onboarding | `GET /onboarding/status` | not instructor |
| guardians, enrollments, fee flags | the 9 reads listed under "Still open" below | any role (placeholder until the follow-up PR) |

**Viewer writes closed** (viewer was in `NOT_INSTRUCTOR`, or the route had no rule): every student, guardian, student-guardian, enrollment PATCH, archive and fee-flag write from §69, plus vehicles, instructors, lessons (create, edit, complete, no-show, cancel), dashboard dismiss and complete-all, classroom writes, and calendar feed and Google changes. All are now 403 for a viewer.

**What a viewer can read:** the tenant; students (list, one, by instructor, enrollments, guardians, fee flags, the three archive lists); guardians and enrollments (reads); search; instructors (list, one, service areas, own record); instructor fee flags; vehicles; every lesson read; availability settings, date presets and the booking checks; dashboard alerts and review queue; classroom reads; whether an instructor has a calendar link (§93) and Google status; onboarding status. A viewer was refused payments, users, notifications, certificates, treasury, write-offs, close-out and getting-started counts before this change, and still is.

**Instructor routes called by an instructor screen.** None of the booking helpers, `POST /lessons` or the classroom routes is called by an instructor screen (My Schedule, My Students, My Profile, lesson details), so all are 403 for instructors. The instructor's own actions keep their controller "own" checks, and each has a test that another instructor's lesson or profile gets 403:

- lesson complete, no-show and cancel: `loadLessonForOwnerCheck`;
- calendar feed: `isOwnFeedOrElevated`;
- Google connection: `isOwnConnectionOrElevated`;
- `/lessons/instructor/:id`: `isInstructorSelf`.

The lesson list and the complete, no-show and cancel responses drop `cost` and `deDiscountApplied` for an instructor (`lessonForCaller`).

**Frontend.** A viewer's screens are the Dashboard and Profile. On the Dashboard, a viewer sees no write buttons: Student, Schedule Lesson, Payment, the empty-day "Schedule a Lesson", alert dismiss, and the schedule widget's Complete, No-show, Cancel and Correct (`TodaysScheduleWidget readOnly`). It also makes no call the server refuses, because the payments, period-summary and getting-started queries are off and Revenue This Month is hidden. Pre-existing and not changed here: the sidebar still lists Students, Lessons and Notifications for a viewer, but those pages are owner/admin/staff only and send a viewer back to the Dashboard. (Closed in §71: the viewer's sidebar now has Dashboard only.) Home was rebuilt in §104: the same rule, with the new buttons, and revenue is gone for everyone.

**Still open (follow-up PR):** all closed in §71.

- `GET /guardians`, `/guardians/candidates`, `/guardians/exact-match`, `/guardians/:id` and `/guardians/:id/students`.
- `GET /enrollments/:id`, `/enrollments/:id/payment-status` and `/enrollments/:id/withdrawal-transcript`.
- `GET /instructors/:instructorId/fee-flags`.
- An instructor's cancel reason and fee rule.

See TESTING.md §2.103.

## 71. Permissions PR B: role-change sessions, viewer personal fields and sidebar, last instructor reads, instructor fee flags, instructor cancel reason (fix/permissions-pr-b)

Closes the "Still open" list from §70.

**a. A role change ends the user's sessions.** Already true before this branch, no code change. `userService.updateMembership` bumps `users.token_version` in the same statement whenever the role actually changes, and `authenticate()` checks the version and reads the role from the database on every request (§64). A token issued before the change gets 401 everywhere, including `allowRoles` routes. A new real-database test pins it: staff signs in, the owner demotes them to instructor through the Team page's `PATCH /users/:id { role: 'instructor' }`, and the old token gets 401.

**b. A viewer no longer gets instructors' personal fields.** Before this branch a viewer reading `GET /instructors` or `/instructors/:id` got each instructor's driver's license number and expiry, date of birth and home address. `instructorForCaller` (instructorController) now removes `dateOfBirth`, `address`, `addressLine1`, `addressLine2`, `city`, `state`, `zipCode`, `driversLicenseNumber` and `driversLicenseExpiration` unless the caller is owner, admin or staff, or an instructor reading their own record. Instructors were already 403 on these routes (§70).

**c. Viewer sidebar.** (Since §103 the rail and the bar; the page list and its roles are the same, in `components/layout/nav.ts`.) The sidebar shows a viewer only Dashboard. Every other item now names the roles that see it (`OFFICE_ROLES` = owner/admin/staff, `ADMIN_ROLES` = owner/admin), so Students, Lessons and Notifications are hidden, and so are the independent-tenant items (My Schedule, My Students, My Vehicles, Scheduling, Payments, My Earnings). Owner, admin and staff see what they saw before.

**Step 1: the last reads an instructor could reach.**

| Route | Owner/admin/staff | Viewer | Instructor |
|---|---|---|---|
| `GET /guardians`, `/candidates`, `/exact-match`, `/:id`, `/:id/students` | 200 | 200 | 403 (was 200) |
| `GET /enrollments/:id`, `/enrollments/:id/payment-status` | 200 | 200 | 403 (was 200) |
| `GET /enrollments/:id/withdrawal-transcript` | 200 | 403 (was 200) | 403 (was 200) |
| `GET /instructors/:id/fee-flags` | owner/admin 200, staff 403 | 200, same fields as owner/admin | own id only, trimmed (below) |

No instructor screen calls the guardian or enrollment routes. The instructor allow-list in `apiRoutePermissions.test.ts` drops those 8 routes (31 → 23).

**Instructor fee flags (`GET /instructors/:id/fee-flags`).** This is an instructor-earnings view:

- Owner and admin see any instructor's flags. A viewer gets the same fields, read-only.
- An instructor sees only their own (`:id` must be their own instructor id, otherwise 403). Each flag is trimmed by `feeFlagForInstructorView` to: `id`, `studentId`, `studentName`, `lessonId`, `lessonDate`, `reason`, `amount` (a number), `status` and `waivedOn` / `paidOn` (the school's local date). The waive reason, who waived it, and any other money are not sent. `status` is passed through as stored: `outstanding`, `cleared`, `paid` or `waived`.
- Staff get 403 here. Staff still read fees per student through `GET /students/:id/fee-flags`.
- Instructors can't waive, record a payment or mark a flag paid (403, unchanged).
- API only. The "Owes you" note in My Students and on the next lesson card is PR C. A colleague's fee is never in this answer; what to collect for them is a route of its own (§72).

**Step 3: an instructor's cancel asks why.**

- Migration `012_lesson_cancel_reason.sql` adds `lessons.cancel_reason text`, nullable, with a CHECK that allows only `student_requested` and `instructor_or_school`. The values and labels live in `utils/cancelReasons.ts` on both sides, and a test checks the backend list, the frontend list and the CHECK agree.
- `POST /lessons/:id/cancel` accepts an optional `cancelReason`. Any other value gets 400.
- **Instructor:** after the "own lesson" check, a cancel without a reason gets 400 "Choose why this lesson is being cancelled".
  - `student_requested` ("Student asked to cancel") applies the same late-cancel fee rule as before: a flag only inside the school's fee window.
  - `instructor_or_school` ("Instructor / school cancelled") never creates a fee flag.
- **Owner, admin and staff:** unchanged. The reason is optional and the fee rule is the same as before. The office screens don't send a reason, and nothing about their flow changes.
- **Viewer:** 403, unchanged.
- **No-show:** unchanged. (Since §107, a no-show corrected to cancelled never gets a late-cancellation fee.)
- The reason is stored on the lesson. Completing a lesson or marking it a no-show (including a correction) sets it back to null.
- **Frontend:** on My Schedule the widget's Cancel (and "Correct" → Cancelled) opens `CancelLessonDialog`, which offers the two reasons with a hint about the fee. "Cancel lesson" stays disabled until a reason is chosen, and "Keep lesson" backs out. Lesson History shows "Reason: …" on a cancelled lesson, and the lesson details panel shows "Cancelled: …".

**What a viewer can read after this branch:**

- the tenant;
- students: list, one, by instructor, enrollments, guardians, fee flags, and the three archive lists;
- guardians (all 5 reads) and enrollments (`/:id`, `/:id/payment-status`), but not the withdrawal transcript;
- search;
- instructors: list, one (without personal fields), service areas, own record; instructor fee flags;
- vehicles;
- every lesson read;
- availability settings, date presets and the booking checks;
- dashboard alerts and review queue;
- classroom reads;
- whether an instructor has a calendar link, without the address (§93), and Google status;
- onboarding status.

As before, a viewer gets 403 on payments, users, notifications, certificates, treasury, write-offs, close-out and getting-started counts, and on every write except their own account.

**Not changed, noted for later:**

- The Dashboard's stat rows (Active Students, Lessons This Week, Active Instructors) still link a viewer to pages that send them back to the Dashboard. (The stat rows are gone since §104; a viewer's "Needs you" buttons still do this.)
- On My Schedule, when the only lesson of the day is cancelled, the widget says "All lessons completed for today!". That wording is pre-existing.

See TESTING.md §2.104.

---

## 72. Roles model: owner / admin / staff / instructor / viewer, fee "Paid to me", role history and audit log (feat/roles-model)

The five roles, each enforced per route (`requireRole` / `allowRoles` on the route, never `router.use` on a shared prefix) and narrowed in the controller where a role sees only its own. The pinned matrix of every role against every route is `backend/src/__tests__/fixtures/routeRoleMatrix.txt`. BSV stays off and this branch adds no BSV code.

**Roles.**

| Role | Can | Cannot |
|---|---|---|
| Owner | Everything. Only the owner changes school settings (`PUT /tenant/settings`), finishes onboarding (`POST /onboarding/complete`), and creates, changes, suspends, removes or invites an owner or admin. | Remove, demote or suspend the last active owner. |
| Admin | Everything else: users below admin, instructors (incl. pay, create/delete, service areas), waivers, refunds/write-offs, undo "Paid to instructor", certificate issue/void, payment edits, treasury reads, availability settings, notification test/retry. | Settings/billing/onboarding; anything on an owner's or another admin's account (change, suspend, reset password, resend invite, remove); inviting or promoting to admin. 403, nothing written. |
| Staff | Students, enrollments, completing and withdrawing a program (§135), booking, cancels, payments taken, per-student fees (`/students/:id/fee-flags`, history, Mark paid), vehicles, classroom, certificate reads and prepare, instructor contact/schedule/availability. | Reopening a program. Users (`/users` → 403), settings, onboarding, instructor pay fields/create/delete/service areas, `GET /instructors/:id/fee-flags`, earnings, waivers, refunds, write-offs, undo, certificate issue/void, payment edit/delete, treasury. (Waivers and refunds become "request" in PR D.) |
| Instructor | Own lessons only: complete (with an optional after-lesson note), no-show, cancel (with reason, §71). Students on their own roster: the whitelisted view below. Their own fees: read, and "Paid to me". What to collect for a colleague, with their own lessons: read only. | Any other money, any other instructor's lessons or list of fees, the record of a student who isn't theirs (§28; 403). |
| Viewer | Read-only, as in §70/§71. Instructor earnings are for the owner, admins and the instructor. | Every write except their own account. |

**Invited, and not accepted yet (fix/team-and-calendar-answers).** All of it is in `userService.ts`.

- **What the office gets.** While a membership is `invited`, `GET /users`, `GET /users/:id`, the answer of `POST /users/invite` and that of `PATCH /users/:id` carry exactly `id` (the user's), `email`, `role`, `membershipId`, `membershipStatus`, `instructorId` and `invitedAt`. It is a list of allowed fields (`INVITED_FIELDS`), so a new column is not in it by itself. The invite answer also has `inviteLink`. The same fields for an email that has an account and for a new one. Once the person has accepted, the Team page shows their name and phone.
- **The hash and the end date of an invitation link** are in no answer of a `/users` route, also not for an active member (`PRIVATE_COLUMNS`).
- **Only accepting makes somebody active.** `PATCH /users/:id` with a status, whatever it is, on an invited person: 400, "This person hasn't accepted the invitation yet.", and nothing is saved. Role and linked instructor can still change, with the owner rules above.
- **An invitation signs nobody out.** Removing it, or changing its role or instructor, leaves `users.token_version` as it is. For an active member nothing changed: removing, suspending or a new role still signs them out (§64).
- **At the same moment.** Accepting and one of these changes can meet. So the status is looked at in the statement that makes the change, not only in the read before it: `DELETE ... RETURNING status` and `UPDATE ... RETURNING status` give the row as it was locked. Inviting again and Resend invite have `status = 'invited'` in their `WHERE`, so they change nothing of somebody who has just accepted (409 and 400). A removal or a change that began before they accepted is made once more: see `role_history` below.

**A school always keeps an active owner (fix/last-owner).** Removing an owner, giving them another role and suspending them are refused when no other active owner is left (400), also when an owner does it to their own account. The owner count and the change are one step, in `userService.ts`:

- `holdingTheOwners` opens a transaction and first locks the school's active owners, always in the order of their id. Only then are the member and the count read, and the change is made before the lock goes. A second change of an owner waits for the first one, and then counts what is there.
- A change of somebody who is no owner takes no such lock. Its statement says `role IS DISTINCT FROM 'owner'`. If they became an owner after the checks, nothing is saved and all checks are done once more (`BecameOwner`, in the same "once more" as `role_history` below), also whether the caller may still do it.
- What closes an instructor's calendars (§93) runs after the commit.
- **Every way out of being an active owner:** `DELETE /users/:id` (removing), `PATCH /users/:id` with a role (another role) or a status (suspending). Nothing else in the app can: removing yourself and changing your own role are refused; there is no "leave the school"; archiving or deleting an instructor leaves their login's membership as it is; an invitation is no active owner yet, and inviting again changes only an invitation; nothing deletes an account or a school, or writes `users.status`.

**Instructor's view of a student** (`utils/instructorStudentView.ts`, applied at any depth, including guardians and enrollments):

- **Shown:** name, phone, pickup address (the home address only when it *is* the pickup), permit status and expiry, minor flag, primary guardian's name and phone, training progress, the last completed lesson's after-lesson note (the newest version only; of a past student only their own), the day of their last lesson with the student. More than 90 days after it: no phone, pickup address, permit or guardian (§28).
- **Hidden:** email, date of birth, home address, permit number, the office's `students.notes`, all money.
- A student who isn't theirs by the lessons they teach (§28) → 403 on the record, guardians and enrollments.

**Fee flags.**

- **Auto-clear removed.** `lessonService.completeLesson` used to call `clearOutstandingFlagsForStudent`, setting every outstanding flag for that student to `cleared` when their next lesson completed. Nothing else read `cleared` as anything but "not outstanding" (balances, worklists and the student list only count `outstanding`). The call and the function are gone; no code path writes `cleared` any more. Existing `cleared` rows are left as they are and read "Cleared (assumed paid)".
- **Payee on the flag** (migration `014_fee_flag_payee.sql`): `fee_flags.payee` (`instructor` | `school`, NOT NULL) is fixed when the flag is created, from `tenant_settings.cancellation_fee_payee`. Reads use the flag's payee, never the current setting. Backfill: a flag with a linked school payment → `school`, every other flag → the school's setting at migration time. The migration prints a per-school report first. Local results: `bdp_drop_fresh` had no schools with flags; `driving_school` had one school with 2 flags, both → `instructor`.
- **New status `paid_to_instructor`** (migration 013) with `instructor_paid_method` (`cash` / `zelle` / `venmo` / `other`), `instructor_paid_on` (the school's date) and `instructor_paid_marked_by`. A CHECK allows it only on an instructor-payee flag. No payment record: the money never reaches the school.
  - **"Paid to me"** (`POST /fee-flags/:id/paid-to-me`, instructor only, method and date required): their own lesson's outstanding, instructor-payee flag only. Another instructor's flag or a school-payee flag → 403. A flag that isn't outstanding → 409. It is the instructor's only write. They can't undo it.
  - **Office Mark paid** (`POST /students/:id/fee-flags/mark-paid`, owner/admin/staff) marks **the fees that were chosen, and no other** (fix/fees-part-2). Body: `{ fees: [{ id, method, paidOn }] }`. A school-payee fee becomes a payment of the school, an instructor-payee fee becomes `paid_to_instructor`. All are saved, or none. Who marked it is recorded either way.
    - **Method and date are always asked, and never filled in.** An instructor's fee takes the four methods above, the school's the six of Record Payment (`cash`, `check`, `credit`, `zelle`, `venmo`, `paypal`). None, an unknown one, a missing date, one that doesn't exist or one after the school's today: 400 with a plain sentence. Before, a school fee was always saved as cash.
    - Each id must be an unpaid fee of this student in this school. If one isn't any more, or never was: 409, "This fee isn't unpaid any more. Nothing was saved. Look at the fees again."
    - **Without `fees`** (a page that was open before the update) it still works when everything is owed to one instructor. With a school fee or two instructors: 409, "Reload the page and try again."
    - `POST /fee-flags/:id/record-payment` asks for the same `method` and `paidOn`. The app no longer calls it: "Take a payment" in the full record opens the same window for that one fee.
    - The payment goes to the program the fee came from (`fee_flags.enrollment_id`), so it also works for a student who was dropped, archived or only takes driver education. It counts in no balance (§67).
    - There is no "undo" for a fee paid to the school: void its payment, and the fee is unpaid again (§67).
  - **Undo** (`POST /fee-flags/:id/undo-paid-to-instructor`, owner/admin only) → back to `outstanding`, the three columns cleared.
  - Mark, office mark and undo are each written to `audit_log` (old → new, who, when) in the same transaction. So is a fee that is unpaid again after a void (`fee_flag.unpaid_after_void`, §67).
- **Waive** stays owner/admin only (staff now 403). The instructor sees "Waived" and the date, never the reason or who.
- **Labels.** Instructor: Outstanding, Paid to you, Waived, Cleared (assumed paid). Office: Outstanding, Paid, "Paid to Maria Lopez", Waived, Cleared (assumed paid), each with who marked it (`GET /students/:id/fee-flags/history`, office roles).

**The office reads whose fee it is (feat/collect-for-colleague).** Every read of a fee for the office carries `kind` (`no_show` or `late_cancellation`), `lessonDate`, `owedToId` (which tells two instructors of the same name apart) and `owedToName`: the instructor of the missed lesson, `null` for a fee owed to the school. It is worked out on each read and stored nowhere, so a lesson corrected to another instructor has the right name at once. An instructor who left keeps their row (`terminated`), and so their name.

- The words come from `utils/feeFlagLabels.ts` (`feeOwner`, `owedTo`, `officeFeeStatusLabel`) and `utils/lessonFees.ts` (`feeWithOwner`): "$50 no-show fee, owed to Maria Lopez". Two fees of two instructors have both names. A fee owed to the school reads as it did ("$50 no-show fee not paid"), except next to an instructor's: then it says "owed to the school".
- Where: the student's page (Balance, Payments, History), the "..." menu of the list and of the page, the full record, `MarkFeesPaidDialog`, the notice in Record Payment (also from Home, Payments and the list), a correction of a lesson (§107), Approvals (§73) and Drop student (§67).
- The student rows have `outstandingFeeOwedTo`, one name or `null` for each of `outstandingFeeReasons`, in the same order. Drop student gets `lateFeePayee`, so it says whose a new fee will be; the approval list gets `owedToName` beside the request, not in its snapshot or hash.

**What the screen says after a fee is cleared (fix/clearing-fees).**

- **One list of what shows a fee:** `refreshFeeViews` (`utils/refreshFeeViews.ts`). Waive, Record payment, Mark paid, "Paid to me", undo, a void of a payment (§67), a decided request (§73) and every mark or correction of a lesson (§107) call it, so the student's page and record, the list, Home, Payments, the balance and the fee's own window are read again at once. A new screen that shows a fee under a new query key goes in that list, and in the test of it.
- **"Fee due" in the open record** goes by the unpaid fees themselves, not by the student the record was opened with: that one is a copy and never changes while the record is open.
- A waive or a payment of one fee that fails says why, and the form stays open with the reason that was typed. One press is one request.
- **A payment never clears a fee by itself.** Record Payment says so (`UnpaidFeeNotice`): "Diego also has an unpaid $50 no-show fee. This payment doesn't clear it.", with "owed to Maria Lopez" where it is an instructor's, or the number and the total of several and what of it is whose. Only for the roles that may read a student's fees; nothing is asked for otherwise. "See fee" opens `MarkFeesPaidDialog` over the payment (owner, admin and staff), so what was typed stays. After it the balance under the payment is read again.
- **Which fee, then how (fix/fees-part-2).** `MarkFeesPaidDialog` is the one window for it. With one unpaid fee there is nothing to choose; with more it asks "Which fee was paid?", with nothing chosen beforehand. Under it stands one card for each one the chosen fees are owed to, "How was Maria Lopez paid?" (`PaidToInstructorFields`, also the instructor's "Paid to me"). When a chosen fee is gone after a refused save, the last one left isn't taken for it. The fees that weren't chosen stay unpaid everywhere, also in the next instructor's "Please collect".
- **A gray "Mark paid" says why** (`WhyGray`): "Choose which fee was paid.", "Choose how it was paid." or "Choose the date it was paid.", tied to the button with `aria-describedby`. The same under the instructor's "Mark paid to me". No method is chosen beforehand.

**Instructor fee reads** (`GET /instructors/:id/fee-flags`, own id only for an instructor): only flags owed to them (`payee = 'instructor'`; a school-payee flag never appears), from every lesson they taught, whether or not the student is on their roster. `feeFlagForInstructorView` sends `id`, `studentId`, `studentName`, `studentPhone`, `lessonId`, `lessonDate`, `kind`, `reason`, `amount`, `status`, `waivedOn`, `paidOn`, `paidMethod`. `kind` is `no_show` or `late_cancellation`; `reason` holds the same word, for a page that was open before `kind` came. **Never the flag's own text:** after a drop it says why the student left (fix/fees-part-2). `studentPhone` is set only while the flag is outstanding (null once paid, waived or cleared) and only on the instructor's own read; the office copy doesn't carry it.

**What to collect for a colleague (feat/collect-for-colleague)** (`GET /instructors/:id/fees-to-collect`, the instructor role only, own id only). A fee belongs to the instructor whose lesson was missed; whoever teaches the student next is asked to collect it.

- `getFeesToCollect` decides everything: the caller's own lessons that are `scheduled`, today or later, or `completed` with today's date, in the school's time zone. Of those students, the fees that are outstanding, owed to an instructor, and from somebody else's lesson. A lesson that is cancelled, a no-show or given to another instructor takes the line with it. A lesson of another day that was finished today is not "today".
- The answer has five fields and nothing else: `lessonId`, `amount`, `kind` (`no_show` or `late_cancellation`), `missedOn`, `owedToName`. Never the reason's text: it can say why a student was dropped. Never a school's fee, a paid or waived one, a phone or a balance.
- Nothing to press. "Paid to me" on a colleague's fee stays 403, and so do their list and pages.
- On the screen: `useFeesToCollect`, and `FeeLines` in `InstructorStudentFees.tsx`, the one component for both kinds of line, in the amber box "Paid to me" already had. If it doesn't load, the lesson shows without the line.

**Instructor screens.**

- **Since feat/instructor-students (§28) the page is called Students.** On top, only what is still owed: "Diego Fuentes owes you $50", "No-show, Dec 21", the phone and "Paid to me". The settled ones of the next line are behind "Settled fees", at the bottom, with the same facts. A student's own page has their fees with "Paid to me" and the fee history. Undo is still only the owner's and an admin's, on the student's page in the office.
- **My Students → "Owed to you"** (top of the page), until then: every fee owed to the instructor, outstanding first. Each row: name, lesson date, fee type, amount, status, the phone while outstanding, and "Paid to me" while outstanding. Nothing else about the student and no link to their record; an off-roster student (a substitute lesson, an unassigned enrollment) stays 403. Settled rows read "Paid to you Dec 5 (Zelle)", "Waived Dec 4", "Cleared (assumed paid)".
- **My Students roster rows,** until then: "Owes you $50 - late cancel, Dec 3" under the name; expanded, each outstanding fee with "Paid to me", then that student's fee history.
- **Since feat/instructor-today (§28):** for a lesson they teach, also one they only cover, an instructor gets the student's phone, and for a student under 18 the main guardian's name and phone. Since feat/note-history also that student's last after-lesson note with its date, and the hours done and needed. Since fix/instructor-students-by-lessons that student is on their list too, because a lesson is booked.
- **My Schedule** (Today since then, with new words): "Owes you $50" on that student's *next* scheduled lesson card only; a colleague's fee with every lesson the server names (above). Complete opens `CompleteLessonDialog` (optional note, "You can edit this for 7 days.", "Not yet" / "Mark completed"). Completed lessons can be opened from Completed Today, and a "Recently completed" card lists earlier completed lessons whose note is still editable. Both are new UI beyond the spec, added because otherwise a note couldn't be reached after the day of the lesson.

**After-lesson note** (`lessons.instructor_note`, migration 013): written by the instructor on completing their own lesson (`POST /lessons/:id/complete { instructorNote }`) or with `PATCH /lessons/:id/instructor-note` within 7 days of `reviewed_at` in the school's time zone, only while the lesson is completed. Anyone else, or after the window → 403. Every write is a new version and one line in `audit_log`, without the text (see below). `lessons.notes` stays the office's booking note. The office sees the current lesson's note and the previous lesson's note in the lesson details panel. The instructor sees the last note on the next lesson, also one they cover (§28), and on the student's page (§28).

**Every version of that note is kept** (feat/note-history, migration `018_lesson_note_versions.sql`). `lessons.instructor_note` is still the newest text, and what everything else reads. The table `lesson_note_versions` has each version: school, lesson, number, text (`NULL`: cleared), who and when; and for a removed text when, by whom and why. The code is `lessonNoteVersions.ts`.

- Writing, changing or clearing a note adds a version, in the same transaction and with the lesson's row locked, so two saves at once are two versions. The same text again changes nothing: no version, no line, no calendar update.
- **The database refuses** to change or delete a version, but for one step: its text is removed, once, with who, when and why. The versions go only when their lesson goes, through the foreign key. A student with a lesson can't be deleted in the app, as before.
- **Filled once by the migration:** from the `lesson.instructor_note` lines of `audit_log`, which had the text until then; a text from before the first line, without name or date; and a note without a line from the lesson itself, without a name. No text twice in a row, and the newest is always the lesson's own.
- If an older release of the app writes a note next to the new table (while a deploy is on its way, or after going back), the next read or write of that lesson's versions adds the missing one, with its date and without a name (`catchUp`).
- **Who sees them:** `GET /lessons/:id/instructor-note/versions`. Owner, admin and staff: all. An instructor: the ones they wrote, of their own lesson. A viewer: 403, and the newest on the lesson as before. A covering instructor, a student or a parent never.
- **On the screen** (`NoteHistory.tsx`: the lesson's window, the panel beside the day, the instructor's own lesson and the note's window): the newest text and, when there are any, "Earlier versions", which opens in place. A cleared note says "Note cleared on Dec 14 by ...".

**Removing a text** (`POST /lessons/:id/instructor-note/versions/:versionId/remove-text { reason }`, owner only; `private_information`, `wrong_student` or `other`). For what should never have been written down. The text goes from the version, and from the lesson if it was the newest; the lesson then has no note and never falls back to an older version. The history says "Text removed on Dec 30 by ...". It can't be undone. The student's coming lessons in Google Calendar are updated, as after every note. The text can still be in: backups made before; `audit_log` lines from before migration 018, which can't be changed; and calendar events of lessons that are over, which aren't written again.

**Instructor earnings.** `GET /instructors/:id/earnings`: the instructor's own copy is lessons, hours, hourly rate and their own fee flags, with no price, gross, net or revenue. Earnings are for the owner, admins and the instructor; anyone else gets 403. No page of the office reads it any more (§136). The office page is renamed "Revenue from lessons", and so is the sidebar link, including the independent-school "My Earnings". A real pay calculation is a later PR.

**Office screens follow the API:**

- Settings: General, Features and Branding are read-only for a non-owner, with "Only the school's owner can change these settings."; Scheduling is unchanged.
- Team: an admin gets no actions on owner/admin rows, no Change role, and no Admin in the invite list.
- Staff:
  - no Revenue from lessons, Treasury or Settings links;
  - Certificates without Record certificate or Record void;
  - Instructors without Add, Delete, Hourly Rate, Service Area or App Access;
  - no Waive;
  - Mark paid opens `MarkFeesPaidDialog`, which asks which fee was paid, how and when;
  - Record payment only on a school-payee flag, in the same window.
- `/onboarding` is owner-only.

**BSV-ready groundwork (migration `013_roles_model.sql`; no chain writes, no personal data):**

1. **`users.identity_id`:** a random UUID per user, UNIQUE, and a trigger refuses any change, so it is stable and never reused.
2. **`role_history`** (user, school, role, `started_at`, `ended_at`, `granted_by`): the current role is the open row, enforced by a partial unique index (one open row per user per school). A trigger on `user_tenant_memberships` closes the open row and opens a new one in the same transaction as every membership change, wherever it comes from, with the actor taken from `app.actor_user_id`, which the backend sets in the same statement through `auditService`'s `actorCte` (`set_config(..., true)`). Guard triggers allow only setting `ended_at` once (NULL → a time ≥ `started_at`). Any other UPDATE, any DELETE and TRUNCATE fail. Existing active members were backfilled with one open row each.
   - **Two changes of one membership at the same moment (fix/remove-while-accepting).** The trigger writes `now()`, the moment the statement began, also when it then waited for the other change. A removal that began just before somebody accepted would so end their role before it started; `role_history_ends_after_it_starts` refuses that, and nothing of the removal is saved. `onceMoreIfItMetAnother` in `userService.ts` then makes the change once more, with a later `now()`. It is around removing (`DELETE /users/:id`) and changing (`PATCH /users/:id`), the two that can end a role.
   - Only after that one constraint, or for somebody who became an owner after the checks (above), and only once; any other error is the answer straight away. The second try does every check again (who may change whom, the last owner, not accepted yet) and reads the caller's role again: somebody who is no longer owner or admin gets a 403.
3. **A role change still ends all that user's sessions** (`token_version` bump, §71; the #63 test is kept). Not that of an invitation (above).
4. **`audit_log`**: role changes, office and instructor "Paid to instructor" marks and undos, after-lesson notes (that one was written, changed, cleared or removed, without the text), and every change of a lesson (§107), each with who, what, when and old → new. UPDATE, DELETE and TRUNCATE are refused by triggers. No foreign keys, so rows outlive what they describe; `tenant_id` is on every row.

**"Marked by" is tenant-scoped.** `users` is a global table, so `feeFlagService`'s `markedByName` lookups for `waived_by` and `instructor_paid_marked_by` now return a name only when that user belongs to the flag's school: a membership there (any status), or a `role_history` row there. `role_history` keeps a closed row after a removal, so a removed staff member's past marks still show their name. A user from another school gets no name. The `paid` branch was already scoped through the tenant-filtered payment.

**Before deploying migration 014,** run the read-only per-tenant report in the PR #64 description against production. It shows total flags, how many become `school` because they have a linked payment record and how many take the current setting, and the current `cancellation_fee_payee`.

**Not changed, noted for later:**

- The lifecycle status is not part of the instructor's student view (excluded on purpose).

See TESTING.md §2.105.

## 73. Approvals: request -> approve, payments void never delete, certificates prepare -> approve (feat/approvals)

Staff ASK for money and certificate changes; an owner or admin approves or declines. Nothing changes until it is approved. BSV stays off; this branch adds groundwork only (audit log, canonical certificate bytes, salt) and publishes nothing.

**Request types** (`backend/src/services/approvalService.ts`, one handler each: normalize -> snapshot -> checkRequestable -> canApprove -> apply):

| Type | Subject | Who may ask | Who approves | What approval does |
|---|---|---|---|---|
| `payment_refund` | payment | staff | owner/admin | the refund adjustment (§41), with `refundMethod` |
| `payment_void` | payment | staff | owner/admin | the void adjustment: kept in history, out of totals and balances. The fee it paid, if any, is unpaid again (§67); the list says so with `feeKind`, beside the request and not in its snapshot or hash |
| `payment_correction` | payment | staff | owner/admin | void "entered in error" + a new linked payment (`payments.corrects_payment_id`); a confirmed payment with no adjustments only; the student never changes |
| `credit_refund` | student | staff | owner/admin | the §67 credit refund, `details.refunds` per payment |
| `write_off` | student | staff | owner/admin | the §67 write-off of what is owed AT APPROVAL (the request carries no figure; the approver sees it) |
| `fee_waiver` | fee flag | staff, school-payee fee only (instructor-payee -> 403) | owner/admin | the waiver; the instructor still sees "Waived" + date only |
| `certificate_issue` | enrollment | staff ("Prepare for review") | owner/admin; staff too when "Staff can issue certificates" is on | records the certificate (mode `record` or `complete_and_issue`) with `prepared_by` / `approved_by` |
| `certificate_void` | certificate | staff | owner/admin | voids in place (serial and reason kept), optional reissue as a new linked record |

Write-off reversal, payment arrangements and undoing "Paid to instructor" stay direct, owner/admin only.

**Rules (enforced in the service, not only the UI):**

- A request changes nothing. A decline changes nothing and needs a reason (400 without). A non-approver -> 403 with the database unchanged.
- **Approved against the record as it is now.** At request time the record is snapshotted (`snapshot`, `snapshot_hash` = SHA-256). At approval it is re-read under `FOR UPDATE`; if the hash differs the approval is refused with 409 `RECORD_CHANGED` and `meta { requested, current, currentHash }`. The approver re-sends `confirmSnapshotHash = currentHash` after looking; the row records `reconfirmed = true`.
- One pending request per (school, type, record): a second -> 409 `REQUEST_ALREADY_PENDING`.
- **Owner/admin act directly** through the existing endpoints (refund, adjustments, refund-credit, write-off, waive, certificate record/complete-and-issue) and the new `POST /payments/:id/correct` and `POST /certificates/:id/void-issued`. Each direct action writes an `approval_requests` row with `direct = true` and requester = approver, so it is logged the same way, and is kept out of the request lists. The pre-§73 endpoints keep their response shapes and error wording.
- Every request, approval, decline and what it did is written to `audit_log` (§72) in the same transaction: `approval.requested|approved|declined`, `payment.refunded|voided|corrected`, `credit.refunded`, `balance.written_off`, `fee_flag.waived`, `fee_flag.unpaid_after_void`, `certificate.issued|voided|blank_voided`, `setting.staff_can_issue_certificates`. The line of a decline only says that there is a reason (`hasReason`, since fix/small-things-2); the text stays in `approval_requests`. Lines from before that keep the text.

**Schema (migration `015_approvals.sql`):**

- `approval_requests`: type, subject, `student_id` (listing only), amount, reason code, note, `details` jsonb, `snapshot`, `snapshot_hash`, status, `direct`, requester and time, decider, time and reason, `reconfirmed`, `result` (ids the approval created). No foreign keys (the subject may be in any of four tables). A guard trigger allows only `pending -> approved|declined`, once, with the decision fields; DELETE and TRUNCATE are refused. A unique partial index enforces one pending request per record and type.
- `tenant_settings.staff_can_issue_certificates` boolean, default false. Only the owner can change it (`PUT /tenant/settings` is owner-only); a non-boolean -> 400; the audit line is written only when the value actually changes.
- `certificates`: `salt` (32 random bytes, hex; a volatile default gives every existing row its own), `fingerprint`, `prepared_by`, `approved_by`, `approval_request_id`, `voided_at`, `voided_by`, `reissue_of_certificate_id`. One ISSUED certificate per enrollment (unique partial index). A guard trigger: no DELETE/TRUNCATE; no field that describes the certificate ever changes; `fingerprint` and `ledger_txid` are set once; the only status change is `issued -> void`, once, with a time and reason. It also blocks a tenant cascade delete and a user hard-delete's SET NULL: the app has neither path, so that only matters for ops.
- `payments.corrects_payment_id`.

**Payments: void, never delete.** `DELETE /payments/:id` still answers 409 pointing at Void (since §41); no code path deletes a payment (a static test scans for one). A voided payment stays in history and is excluded from totals and balances by the existing adjustment math.

**The database locks a confirmed payment (migration `019_payments_locked.sql`, triggers only).** Locked means `confirmed`, and the old status `refunded` (§41).

- `payments_guard` compares the whole row, so a column added later is locked too. What may still change is a short list: `notes`, `reference_number`, `receipt_sent`, `receipt_url`, `updated_at`, `updated_by`, and `created_by` only to `NULL` (a deleted user, by foreign key). Pending to confirmed goes once. Pending and failed payments stay free.
- No delete, also not by a cascade from the enrollment, the student or the school. No path in the app needs one: a student with a payment can't be deleted, and the staging reset drops the whole schema. `TRUNCATE` is refused for the whole table.
- A refusal has the SQLSTATE `BD001`. `errorHandler` answers 409: "A confirmed or refunded payment can't be changed or deleted. Use Refund, Void or Correct instead: they keep the original."
- The app checks first, with the row locked (`SELECT ... FOR UPDATE`): `updatePayment` (§41's messages), and `markPaymentAsReceived`, where only a pending payment becomes confirmed. A second press gets 409 "This payment was already marked as received. Nothing was changed."
- Test cleanup: `fixtures/removePayments.ts`.

**Certificates.**

- Staff with the setting OFF prepare: the request runs the same checklist as issuing (completion, date of birth, serial unused, classroom DE for complete-and-issue) and is re-checked at approval.
- A withdrawn program (§13): a new request is refused with 409, also a void **with a replacement**. A request that was waiting when the student withdrew can't be approved: 409, nothing is written, it stays waiting and can still be declined. After a reopen it can be approved. The status is read next to the snapshot (`checkProgram`) and never stored in it, so a request from before this rule still compares as unchanged. It is checked before `RECORD_CHANGED`: looking again can't make it approvable.
- Setting ON: staff issue directly (logged as a direct action) and may approve or decline prepared certificates. Voiding an issued certificate and recording a blank void stay owner/admin.
- The same person may prepare and approve; it is allowed and recorded as it is.
- A correction is VOID + REISSUE: the old row keeps its serial, reason and enrollment; the new row points back with `reissue_of_certificate_id`. The log shows "Replaces CS..." / "Replaced by CS...".
- Serial inventory, DL 803 data and reconciliation: see §74.

**Canonical certificate record (BSV-ready, nothing published).** `backend/src/utils/canonicalCertificate.ts`. Certificates issued now are version `bdp.certificate.v2`, with the hours really done and the facts kept in the audit log (§125). This is version `bdp.certificate.v1`, of the ones from before: a JSON array of `[name, value]` pairs in a fixed field order (version, certificate, school, serial, form type, status, issue date, enrollment, program, completion date, hours (behind the wheel: the required ones), issuing instructor, preparer and approver `identity_id`, reissue-of, voided-on). Every value is a string; dates are the school's calendar day, already resolved in SQL in the tenant's time zone (a non-`YYYY-MM-DD` value throws); hours are two-decimal strings; text is NFC, UTF-8. There is no field for a name, date of birth, address, licence number or free-text reason. `fingerprint = SHA-256(salt + "\n" + bytes)` is computed at issue and stored; the salt is never returned by the API (`publicCertificate`). Nothing here touches `LedgerService`.

**API:**

- `GET /approvals?view=waiting|mine|decided[&requestType=]`, `GET /approvals/summary` (`{ waiting, myPending }` for the sidebar badge), `GET /approvals/:id`, `POST /approvals` (`{ requestType, subjectId, amount, reasonCode, note, details }`, every key sent), `POST /approvals/:id/approve` (`{ confirmSnapshotHash }`), `POST /approvals/:id/decline` (`{ reason }`). Owner/admin/staff at the route; the service decides per type. Instructor and viewer -> 403.
- `waiting`: owner/admin get every pending request; staff get prepared certificates only when the setting is on (else empty). `mine`: the caller's own requests, any status. `decided`: owner/admin only (staff get their own).
- `POST /payments/:id/correct` (owner/admin; `amount`, `date`, `paymentMethod`, `note` required), `POST /certificates/:id/void-issued` (owner/admin; `{ reason, reissue }`). The certificate issue routes are now owner/admin/staff at the route, with staff gated by the setting in the service.

**Screens:**

- **Approvals** page (`/approvals`, owner/admin/staff) and sidebar link with a count. Owner/admin: Waiting for approval / My requests / Decided; Approve; Decline with a required reason; on `RECORD_CHANGED` a "When asked / Now" table and "Approve as it is now". Staff: My requests with status and the decline reason; "Certificates to approve" when the setting is on.
- Staff "request" mode in the existing dialogs: Refund, Void, Correct (new `CorrectionDialog`) in the payment history menu ("Request refund / correction / void"); Request credit refund and Request write-off in the Balance box; Request waiver on a school-payee fee. Each shows "An owner or admin approves this before anything changes."
- Certificates: staff "Prepare for review" / "Send for review", a "Waiting for approval" chip; owner/admin "Void" (with "Issue a replacement certificate"), staff "Request void".
- Settings -> Features: "Staff can issue certificates" (owner only; read-only for an admin).
- Instructor and viewer see nothing new.

See TESTING.md §2.106.

---

## 74. Certificate inventory: stock batches, hand out, worksheet, reconcile, DL 803 (feat/certificate-inventory)

The school's stock of blank DMV certificate forms, one row per printed form, from the day a shipment arrives until the form is issued, voided, or reported lost. PR 1 of 3. BSV stays off; nothing here touches `LedgerService`, and no personal data is added to any table.

**Schema (migration `016_certificate_inventory.sql`).** Nothing on `certificates` changes (no column, no row).

- `certificate_stock_batches`: one DMV shipment: `form_type` (DL_400B / DL_400C / DL_400D), `serial_prefix`, `digit_count`, `first_number`, `last_number`, `first_serial`, `last_serial`, `quantity` (1-500), `received_on`, `received_by`. A guard trigger refuses every UPDATE, DELETE and TRUNCATE.
- `certificate_stock_serials`: one row per form. It has `serial_number`, `serial_seq` and `form_type`, plus exactly one `state`:

  | State | Meaning |
  |---|---|
  | `in_office` | in the office's stock |
  | `with_instructor` | handed to an instructor |
  | `issued` | a certificate was recorded on this form |
  | `voided` | spoiled or voided |
  | `lost_stolen` | reported lost or stolen |
  | `issued_before_bdp` | used on paper before the school used BDP |

  It also carries `instructor_id` and `held_since` (both set exactly when `with_instructor`; CHECK), `last_holder_instructor_id`, `certificate_id` (the issued certificate or the void record), `state_on`, `state_note`, `spoiled_returned`, `state_changed_at` / `_by`, and `version`. Other CHECKs: only DL 400D can be `with_instructor`; `issued` needs `certificate_id`; `lost_stolen` needs a date and note; `voided` needs a note; `UNIQUE(tenant_id, serial_number)`.
- A guard trigger on serials:
  - no DELETE or TRUNCATE;
  - number, batch and form type never change;
  - every change must raise `version` by exactly one;
  - allowed paths are `in_office -> with_instructor | issued | voided | lost_stolen`, `with_instructor -> in_office | issued | voided | lost_stolen`, and `issued -> voided` (its certificate was voided);
  - `voided`, `lost_stolen` and `issued_before_bdp` are final.

**Serials** (`backend/src/utils/certificateSerial.ts`):

- A serial is letters plus a zero-padded number. The prefix and digit count are kept exactly (CS0000042 stays CS0000042), and typed input is trimmed and upper-cased.
- Both ends of a range need the same letters and the same digit count, and the last must not come before the first. A batch holds at most 500 forms (`MAX_BATCH_SIZE`).
- Two ranges overlap when they share a prefix and their numbers meet, whatever the form type or digit count. Overlap is checked per school, under a per-school advisory lock, with the unique index as the backstop.

**Every change** (hand out, return, worksheet, lost/stolen):

- The caller sends `{ serialNumber, expectedVersion }` for each form it read.
- The server locks the rows `FOR UPDATE` in serial order. Another change made first gives 409 `SERIAL_CHANGED`; a serial the school has no stock row for gives 400.
- A multi-form request is all or nothing.
- Each changed form gets an `audit_log` line in the same transaction: `certificate_stock.received | handed_out | returned | issued | voided | lost_stolen`, subject `certificate_stock_batch` / `certificate_stock_serial`.
- A form named by a pending `certificate_issue` request, or by a `certificate_void` reissue, can't be returned, handed out, recorded again or marked lost (409) until the request is decided.

**The existing certificate paths keep stock in step** (`certificateStockHooks.ts`, called from `certificateService` on the certificate's own transaction):

- **Issue** (worklist record, DE issue, complete-and-issue, approval, reissue):
  - If a batch covers the serial, the form must be `in_office` or `with_instructor` and of the certificate's own form type. Lost, issued before this app, already used: 409. Wrong form: 400.
  - The serial is stored as the stock spells it, and the form becomes `issued`, pointing at the certificate.
- **Blank void** (`POST /certificates/void`): the same check, then the form becomes `voided` with the reason.
- **Void of an issued certificate** (`void-issued`): its form becomes `voided` (`issued -> voided`).
- A serial no batch covers records exactly as before. Nothing changes how a certificate is fingerprinted or voided.

An extra program (§135) is never offered on a worksheet and never makes a finished training look open.

**Record from worksheet** (`POST /certificate-stock/worksheet`, office). One transaction for the whole worksheet. Each DL 400D form held by the chosen instructor is marked one of:

- **Issued**:
  - goes through the EXISTING path (`approvalService` `certificate_issue`): directly for owner/admin, and for staff when "Staff can issue certificates" is on; otherwise as a prepare -> approve request, and the form stays `with_instructor` (`pendingApproval`) until decided;
  - `issue_date` = the worksheet's completion date, issuing instructor = the worksheet's instructor;
  - the enrollment is the student's completed behind-the-wheel enrollment with no issued certificate; with more than one, `enrollmentId` is required;
  - an incomplete enrollment is refused (400), never auto-completed;
  - a withdrawn one is passed over; when it was chosen, or the student has no other, the answer is the 409 of §13;
  - the office must tick `recordMatchesWorksheet`: the date of birth and permit details shown come from the student RECORD, as edited on this screen (see "Student details from the worksheet" below).
- **Voided**: needs a reason, plus a "spoiled form returned" tick. It is recorded directly for every office role even when the setting is off (owner decision), through the existing blank-void path, dated the school's today.
- **Still with instructor**: no change.
- **"Enter another serial"**: a form not held by this instructor is refused with 409 `SERIAL_NOT_ASSIGNED` until `confirmNotAssigned`. A used one is refused (409). A DL 400B/C form, or one not in stock, gets 400.

`GET /certificate-stock/students/:id/btw` returns:

- the record's date of birth, permit number, permit issue date and permit expiration (`dateOfBirth`, `permitNumber`, `permitIssueDate`, `permitExpiration`; office roles only);
- per BTW enrollment: our completed driving hours (§121), those from other schools by school, and the total (§123) against its own `hours_required` (`underRequired`, by the total, is a warning, never a block).
- per enrollment also `withdrawn`, by its status. The worksheet doesn't offer a withdrawn training as an open one. When the student's only training was withdrawn, the hint says "This program was withdrawn, so no certificate can be issued. Reopen the program first." instead of "Mark the training complete first" (§11 "Reopening a program").

**Student details from the worksheet** (feat/worksheet-student-details). Students often enroll before the school has their date of birth or permit; the worksheet arrives with them.

- **Screen.** On a form marked Issued, the four fields show from the student record:
  - a blank one is an input;
  - a filled one shows its value with "Edit", which opens an input holding it.
- **Payload.** Each worksheet entry carries `studentChanges`: `null`, or only the fields that changed (`dateOfBirth`, `learnerPermitNumber`, `learnerPermitIssueDate`, `learnerPermitExpiration`). The screen never sends an empty value or the same value again.
- **Server refusals** (400):
  - a non-Issued form carrying changes;
  - any other field (email, name...);
  - a `null` or empty value: a clear is refused; the student page does that.
- **Order inside the transaction:**
  1. Form checks.
  2. Student changes: `studentService.updateStudent` with the worksheet's transaction, writing only fields that differ from what is on file (`FOR UPDATE` read, tenant-filtered; another school's student gives 404).
  3. The certificates. They read the details just saved; the certificate path requires a date of birth.
- **Failure.** Any failure in any step rolls everything back: no student change, no certificate, no serial change. Every per-form error names its serial at the start of `error` and in `meta.serialNumber`, so the screen shows it on that form and keeps what was typed.
- **Staff with "Staff can issue certificates" off:** the student fields are saved directly (staff can already edit students), and the certificate goes for approval.
- **Same values on two forms.** Two forms for the same student must carry the same values (400 otherwise).
- **Audit.** One `audit_log` line per student whose fields changed:
  - `student.details_updated`, subject `student`;
  - `new_value = { source: 'certificate_worksheet', fields: [column names, e.g. 'date_of_birth', 'learner_permit_number'], serialNumbers, instructorId }`, `old_value = null`;
  - never a date of birth or permit number.
  - Edits on the student page are still not audit-logged (unchanged).
- After a save, the screen reloads the student's details and hours.
- Nothing is copied onto the certificate or the stock serial.

**Student date rules, shared** (`backend/src/utils/studentDateRules.ts`, called by `studentService.updateStudent`, so the student page `PUT /students/:id` and the worksheet can't drift):

- **Real dates.** `dateOfBirth`, `learnerPermitIssueDate` and `learnerPermitExpiration` must be real `YYYY-MM-DD` dates (2009-02-30 is refused). A bad one is a 400 naming the field; before this it reached Postgres and came back as a 500. Absent, `null` and `''` behave as before (`''` clears it on the student page).
- **Issue date on or before expiration.** This is checked only when the update changes either permit date compared with what is on file. The student page sends both dates on every save, so a student who already has inconsistent dates can still have other fields edited.
- **Email for adults (18+).** Unchanged. `updateStudent` now reads the current row with one light tenant-filtered query (email and the three dates as text) instead of `getStudentById`, and takes an optional transaction (`db`, default the pool).

**Reconcile and the 45-day flag.**

- `GET /certificate-stock` returns, per batch, counts by state, with `addsUp` (received = in office + with instructors + issued + issued before this app + voided + lost). It also lists who holds which forms.
- `daysHeld` = the school's today minus the school day it was handed out, both resolved in SQL in the tenant's time zone.
- "Over 45 days" means 46 or more (`HELD_TOO_LONG_DAYS`). It shows on the Stock page and under "Needs you" on Home (office and viewer, §104), via `GET /certificate-stock/held-too-long`.

**DL 803** (`GET /certificate-stock/batches/:id/dl803[?format=csv]`, office):

- One row per form: serial, status, student name, address, date of birth, permit number, date issued, note.
- Student fields only for an `issued` form, read live from the student record; nothing is copied.
- The CSV uses `csvCell` (formula-injection guard).
- Viewer and instructor get 403.

**Existing certificates** (`GET /certificate-stock/existing-certificates-report`, owner/admin): a read-only dry run.

- It lists which already-recorded certificates fall inside an entered batch (`formTypeMatches`, `stockState`, `linked`) and which don't.
- It moves nothing. Linking existing rows is a separate, owner-approved step.

**Who can do what:**

| Action | Owner | Admin | Staff | Viewer | Instructor |
|---|---|---|---|---|---|
| Receive a batch (preview + save), existing-certificates report | yes | yes | - | - | - |
| Hand out, return, worksheet, next/lookup, student BTW summary, DL 803 | yes | yes | yes | - | - |
| Stock summary, batch serials, held-too-long | yes | yes | yes (with student names) | yes (no student data: the key is left out) | - |
| Lost / stolen (date + note, final; the response reminds to tell the DMV) | yes | - | - | - | - |
| `GET /certificate-stock/mine`: own held forms and what the office recorded for them | - | - | - | - | yes (never DOB, permit, address, student id or salt) |

Only DL 400D forms are ever handed out (400 for B/C; also a CHECK). DL 400B/C stay in the office, and the DE issue form suggests the next one in stock (`GET /certificate-stock/next`), or a typed serial when the school has no stock of that form.

**Screens:**

- **Certificates page tabs**: Log (the existing worklists and log, the default), Stock, Record from worksheet.
- **Stock**: totals, a held-too-long banner, "With instructors" (days held, flagged over 45, Return to office), batches (each reconciled, with "Adds up", DL 803 and Serials with a status filter), and the dialogs:
  - Receive forms: count shown before saving; option "Some of these were already issued on paper (before this app)";
  - Hand out: the next N suggested;
  - Return;
  - Lost or stolen: owner, final, DMV reminder.
- **Record from worksheet**: instructor picker, held forms with Issued / Voided / Still with instructor, student search (active students only), DOB and permit details from the record (blank = input, filled = value + Edit, saved on the student) with the tick, errors shown on the form they belong to, the hours warning, and "Enter another serial".
- **DL 803**: `/certificate-stock/batches/:id/dl803`, a bare print page with a CSV button.
- **Viewer**: "Certificate stock" sidebar item (`/certificate-stock`), read-only, no student data.
- **Instructor**: "Certificates" (`/my/certificates`), read-only, from `GET /certificate-stock/mine` alone.
  - "Forms you hold": those held too long first (the server's `heldTooLong`), in amber, "Held for 46 days. Please hand in your worksheet." While one waits for approval the worksheet is already in, so it says "Waiting for approval" instead.
  - "Handed in": the student's name for an issued form, else the serial number; the state in the server's words (`stateLabel`), the date and the note.
  - Serial numbers are read out digit by digit (`sr-only`).
  - The page has no buttons. The disabled "Scan · coming soon" is gone since feat/instructor-profile.
- **Home**: the held-too-long row under "Needs you" (§104).

See TESTING.md §2.107.

---

## 75. Nightly encrypted database backups (feat/nightly-backups)

Railway's Hobby plan has no Railway backups. A separate Railway service, `bdp-backup`, makes one encrypted backup per night and uploads it to a private Cloudflare R2 bucket. It isn't part of the app: no app code, schema, migration, route or variable changed.

- **Code:** `ops/backup/` (`Dockerfile`, `backup.sh`, `lib.sh`; tests in `ops/backup/test/`). The image is Alpine 3.25.0 pinned by digest. Pinned: base digest + Postgres major 18 (`postgresql18-client~18`). Everything else (`bash`, `age`, `rclone`, `curl`, `ca-certificates`, `tzdata`, plus the base's own packages via `apk upgrade`) follows Alpine 3.25's security updates. See OPERATIONS §8.6 (changed in fix/backup-image-pins: an exact pin broke the Railway build when curl 8.23.0 was replaced by 8.24.0). About 56 MiB. It runs as a non-root user.
- **Schedule:** Railway cron `0 10 * * *` (UTC). That's 02:00 PST / 03:00 PDT; Railway cron doesn't follow DST. The script exits when done.
- **Flow:** Healthchecks.io `/start` → config check (refuses a `*.proxy.rlwy.net` URL) → `pg_dump` and server both major 18 → sanity: `schema_migrations`, `tenants` and `user_tenant_memberships` each have at least one row (changed in fix/backup-sanity-no-students: it used to require a student, which blocked backing up a newly live school with none; production gets no placeholder data, so the check now asks for what `migrate` + `bootstrap:tenant` create) → `pg_dump --format=custom --no-owner --no-privileges` over the private network → check (≥ 100 KiB, `pg_restore --list`, core tables' data sections, full read to `/dev/null`) → `age` encrypt to a public key → unencrypted dump deleted → `rclone copyto` to `daily/YYYY-MM-DD.dump.age` (+ `monthly/YYYY-MM.dump.age` on the 1st; dates in `America/Los_Angeles`), with each upload's size read back → local files deleted → success ping. Any failure exits non-zero and pings `/fail` with the step name only.
- **Secrets:** all are Railway variables on `bdp-backup` only: `DATABASE_URL` (reference to the private URL), `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (token scoped to the one bucket), `R2_BUCKET`, `BACKUP_AGE_RECIPIENT` (public key), `HEALTHCHECK_URL`. The private key is never on Railway, in Cloudflare, or in the repo. The script never prints a value, a URL or database content, and it discards tools' own error output for the same reason.
- **Retention** is Cloudflare lifecycle rules, not code: `daily/` 30 days, `monthly/` 1,100 days. The token can write but the script never deletes.
- **BSV:** unrelated. Nothing here touches `LedgerService` or the chain.
- **CI:** the third check, "Backup Image Dry Run", runs ShellCheck, builds the image, and runs `ops/backup/test/run-tests.sh` against a throwaway Postgres 18 with seeded test data. It uses a test key made inside the job, a local folder for R2 and a local receiver for Healthchecks.io.

Operator steps (setup, manual backup, monthly restore test, emergency restore): OPERATIONS.md §8. Tests: TESTING.md §2.109.

---

## 76. Backend dependency security refresh, and body-parser errors reach clients as 4xx (fix/backend-lockfile-security)

PR 1 of the npm audit triage. Lockfile only: every new version is inside the range `backend/package.json` already allowed, so `package.json` is unchanged.

| Package | Before | After | Advisory fixed |
|---|---|---|---|
| express | 4.21.2 | 4.22.3 | (carries the next four) |
| body-parser | 1.20.3 | 1.20.9 | GHSA-27r3-jxmh-p828: one unauthenticated request crashed the process |
| proxy-addr | 2.0.7 | 2.0.8 | GHSA-jqcg-44mw-7w3h (critical; not reachable: `trust proxy` is a hop count, not a subnet) |
| path-to-regexp | 0.1.12 | 0.1.13 | GHSA-37ch-88jc-xwx2 (not reachable: no route has 3+ params in one segment) |
| jsonwebtoken / jws | 9.0.2 / 3.2.2 | 9.0.3 / 4.0.1 | GHSA-869p-cjfg-cm3x (not reachable: the JWT secret is fixed, never looked up from the token) |
| ip-address | 10.2.0 | 10.7.7 | GHSA-mwp4-54f8-5fhr (not reachable: only rate-limit keys from `req.ip`) |

Also moved by express: `qs` 6.13.0 → 6.16.3, `raw-body` 2.5.2 → 2.5.3.

**The crash (reproduced, Node 22.20, body-parser 1.20.3).** `express.json()` decompresses `Content-Encoding: gzip` bodies before any route or auth check. Node's gunzip treats zero bytes after a gzip member as padding and finishes. So a gzip frame, then zero padding, then any other bytes: body-parser read `{}` and moved on, but left the finished decoder piped to the request with no error listener. The later bytes raised an uncaught `Z_DATA_ERROR`, which stops a real server process. 1.20.9 detaches and destroys the decoder once the body is read.

**`errorHandler` now passes body-parser's client errors through.** Before, every error that wasn't an `AppError` became `500 Internal server error`. That included body-parser's own http-errors, which carry a 4xx `status` and `expose: true`: malformed JSON (400), a body over the 1 MB limit (413), an unsupported `Content-Encoding` (415), and a compressed body that doesn't decode (400). A new `isExposedClientError` check in `middleware/errorHandler.ts` sends those with their own status and message, in the usual `{ success: false, error }` envelope. Anything else, including errors with a 5xx status or no `expose: true`, is still a generic 500 with no detail. The frontend never compresses request bodies or sends malformed JSON, so no screen changes; only a broken or hostile request now gets 4xx instead of 500.

Tests: TESTING.md §2.110.

---

## 77. Safe post-login return path (fix/safe-return-path)

After signing in, `Login.tsx` sends the visitor back to the page they were bounced from: `location.state.from`, which `ProtectedRoute` (App.tsx) sets from the URL they opened. A crafted link therefore controls that path. react-router 6 can navigate off-site on some odd paths (GHSA-wrjc-x8rr-h8h6, a backslash; fixed only in 7.18). `//evil.com` and `https://evil.com` are off-site anyway.

**`frontend/src/utils/safeReturnPath.ts`.** `safeReturnPath(path)` returns the path unchanged only if all of these hold:
- it's a string starting with exactly one `/`;
- it has no backslash, raw or `%5C` in any case;
- it has no `://`;
- it has no raw control character (C0, DEL, C1) and no whitespace, Unicode spaces included;
- it has no percent-encoded control character (`%00`-`%1F`, `%7F`);
- it isn't the login page (`/login`, `/login/`, with or without a query or hash).

Otherwise it returns `null`. `Login.tsx`'s `returnPath` uses it, so an unsafe `from` falls back exactly as a missing one did:
- already signed in: `landingPathForRole(role)`;
- after submitting the form: `/`, which `RoleLandingRedirect` sends on.

Query strings are kept, so `/accept-invite?token=...` still works (§53).

**Where it applies.** Every post-auth redirect whose target isn't a constant in our code; today that's only Login. The other variable targets were checked and are fixed in code:
- BackButton `to="/"`;
- GettingStartedChecklist's `href` list;
- HeldTooLongAlert's two constant paths;
- the Google Calendar consent URL, which comes from our backend and is meant to go to Google.

**Live behaviour.** A crafted link to a path that matches no route (`/\evil.com`, `/%5Cevil.com`, `//evil.com`) never reaches Login with its own path: App.tsx's catch-all `*` route turns it into `/` first. The check matters for crafted paths that do match a protected route, such as `/payments/%5Cevil.com/receipt`. Those reach Login as-is and now land on the dashboard.

Tests: TESTING.md §2.111.

---

## 78. bcrypt 6 (fix/backend-bcrypt-6)

PR 3 of the npm audit triage. `backend/package.json`: `bcrypt` ^5.1.1 → ^6.0.0 and `@types/bcrypt` ^5.0.2 → ^6.0.0, with the lockfile.

**Why.** bcrypt 5 downloaded its native binary at install time through `@mapbox/node-pre-gyp`. That build-time chain stayed in the production tree: `tar` 6.2.1 (critical), `minimatch` 3.1.2 and `brace-expansion` 1.1.12 (high), and `rimraf`, `glob`, `make-dir`'s `semver` 6.3.1 (moderate). bcrypt 6 ships its prebuilt binaries inside the package and loads them with `node-gyp-build`, so its only dependencies are `node-addon-api` and `node-gyp-build`. `npm audit --omit=dev` for the backend went from 13 findings (1 critical, 5 high, 7 moderate) to 6 (1 high, 5 moderate: nodemailer, @bsv/sdk, morgan, node-cron's uuid, semver 7 via jsonwebtoken). Those are later triage steps. `tar`, `minimatch` and `brace-expansion` remain only in the dev tree (eslint, nodemon).

**Nothing changes for stored passwords.** bcrypt 6.0.0's changelog lists no hashing change. bcrypt 6 reads `$2a$` and `$2b$` hashes as before, makes `$2b$` hashes, and the cost stays `SALT_ROUNDS = 10` in `authService.ts` and `database/bootstrap-first-tenant.js`. Every existing login, including production's owner (created by `bootstrap:tenant` on bcrypt 5), keeps working with no rehash or migration.

**Production build (Railway, read-only check on 2026-12-16).** `budget-drive-Backend` builds with Railpack 0.44.0 (root `/backend`). Railpack takes Node from `engines.node` (`>=20.0.0`) and installed **Node 20.20.2**; the image is **linux/amd64** on Railpack's Debian (glibc) builder and runtime images. bcrypt 6 includes `prebuilds/linux-x64/bcrypt.glibc.node`. It is an N-API build, so it doesn't depend on the Node major version, and no compiler is needed during the build. bcrypt 6 needs Node ≥ 18. If Railway's Node, OS or CPU ever changes, check `node_modules/bcrypt/prebuilds/` covers it: there are prebuilds for linux x64/arm64/arm (glibc and musl), macOS and Windows.

Tests: TESTING.md §2.112.

---

## 79. Vite 6, and the frontend served by Caddy instead of `vite preview` (fix/frontend-vite-6)

PR 4 of the npm audit triage.

**Vite 6.** `frontend/package.json`: `vite` ^5.1.0 → ^6.4.6 and `@vitejs/plugin-react` ^4.2.1 → ^5.2.0, with the lockfile (esbuild 0.21.5 → 0.25.12, @babel/core 7.28.4 → 7.29.20). Vite 6.4.6 is the first 6.x outside every Vite advisory, including the critical GHSA-p4f5-76q4-ffq7. `vite.config.ts` needed no change: no Sass, no `resolve.conditions`, no library mode, and the one `import.meta.glob` already uses `query`. `VITE_API_URL` is still the only build-time variable.

vitest keeps its own nested Vite (8.1.5, also in an advisory range). It runs only in tests and is left for the dev lockfile refresh.

**Why `vite preview` had to go.** Vite's docs say `vite preview` is not a production server. It sent no security headers, served the hashed `/assets/*` files `no-cache`, and answered a missing `/assets/*.js` with the app shell and status 200. Vite is a devDependency, so `npm audit --omit=dev` never listed its advisories, even though production ran it.

**Caddy, through Railpack.** Railpack (Railway's builder) recognises a Vite app. When the service has **no Start Command**, it serves `dist/` with Caddy. A file named `Caddyfile` in the app root (`frontend/Caddyfile`) replaces Railpack's default one:
- Railpack renders the file as a Go template, so it must never contain `{{`. CI checks this.
- It then writes the file to `/Caddyfile` and starts `caddy run --config /Caddyfile --adapter caddyfile`.

What `frontend/Caddyfile` does:

| Request | Response |
|---|---|
| `/health` | 200, empty |
| `/assets/<file>` that exists | the file, `Cache-Control: public, max-age=31536000, immutable` |
| `/assets/<file>` that doesn't exist | 404, not the app shell |
| a file in `dist/` (e.g. `/index.html`) | the file, `Cache-Control: no-cache` |
| anything else (`/settings`, `/payments/<id>/receipt`, ...) | `index.html` (SPA fallback), `Cache-Control: no-cache` |

- **Headers on every response:**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-Frame-Options: DENY`
  - `Permissions-Policy` (camera, microphone, geolocation, payment and usb off)
  - `Strict-Transport-Security: max-age=31536000`
  - `Cross-Origin-Opener-Policy: same-origin`
  - no Caddy `Server` header (Railway's edge then adds its own, `Server: railway-hikari`, which the Caddyfile can't remove)
- **CSP is report-only:** `Content-Security-Policy-Report-Only` with `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self' https://budget-drive-backend-production.up.railway.app`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'` and `object-src 'none'`. Browsers log violations to the console and block nothing. A follow-up PR switches it to an enforced `Content-Security-Policy`.
- **Other settings:**
  - Compression: zstd and gzip.
  - Dotfiles are hidden.
  - The admin API is off.
  - Railway's proxy is trusted, as in Railpack's default Caddyfile.
- **Port 4173, fixed.** This is the port the `budget-drive` domain targets (it was `vite preview`'s port), so the domain needs no change. It is deliberately not `$PORT`.
- **Two placeholders exist only for local testing:** `BDP_DIST_DIR` (default `/app/dist`, Railpack's path) and `BDP_API_ORIGIN` (default the production backend). Production sets neither.

**Node for the frontend build.** The frontend had no `engines` field, so Railpack used its default, the newest LTS (Node 26.14.0 on 2026-12-17). `frontend/package.json` now has `"engines": { "node": "24.x" }`, which Railpack resolves to the newest Node 24 that is at least 14 days old (Railpack's mise setting `minimum_release_age = 14d`; the first production build after merge got 24.23.0). Node 24 is an LTS line, maintained until April 2028. There's deliberately no `.nvmrc`: Railpack's source applies mise's version files after `engines` and they can override it. CI's frontend job runs Node 24 to match. After go-live the frontend build runs on Node 24 only; nothing Node-based runs in the frontend container any more (Caddy is a Go binary).

**What changes on Railway, and who changes it.** Nothing in this PR touches Railway. After merge, the owner clears `budget-drive`'s Start Command (`vite preview --host 0.0.0.0 --port 4173`) and redeploys. Until then the service keeps running `vite preview`, now Vite 6. Steps, checks and rollback: OPERATIONS.md §9.

`vite.config.ts` keeps its `preview` block (`host`, `allowedHosts`), for local previews and for the rollback.

**Caddy version.** Railpack installs Caddy "latest" for a Node SPA, so production's Caddy version follows Railpack. CI and local tests pin **2.11.9**, downloaded from the official GitHub release and checked against its published SHA-512.

Tests: TESTING.md §2.113.

---

## 80. Backend on Node 24 (fix/backend-node-24)

Node 20 reached end of life in April 2026; its last release is 20.20.2 (2026-03-24), which production's backend ran. Five production packages already declare Node ≥ 22: `@googleapis/calendar`, `google-auth-library`, `googleapis-common`, `gcp-metadata` and `google-logging-utils`. Railway's build log warned about them (`EBADENGINE`) on every deploy.

**What changed:**
- `backend/package.json`: `engines.node` `>=20.0.0` → `24.x`, with the lockfile's copy. `engines.npm` `>=9.0.0` is unchanged; Node 24 ships npm 11.
- Railpack reads `engines.node`, as for the frontend (§79). It installs the newest Node 24 release that is at least 14 days old (24.23.0 on 2026-12-17).
- `backend/` has no `.nvmrc`, `.node-version`, `mise.toml` or `.tool-versions`. `budget-drive-Backend` has no `RAILPACK_NODE_VERSION` or `NODE_VERSION` variable. Nothing overrides `engines`.
- CI: the backend job and the backup job (which runs the backend's `migrate` and `seed`) moved from Node 20 to 24. All three jobs moved from `actions/setup-node@v4` to `@v7`.

**Compatibility check** (the lockfile as of this PR):
- **Declared Node ranges:** each of the 351 packages that declare `engines.node` accepts 24.24.0 (checked with `semver.satisfies`). No package needs a bump.
- **Native code:** `bcrypt` 6 is the only native module in production. It loads an N-API prebuild through `node-gyp-build`, which doesn't depend on the Node major version. On Node 24.24.0 it loaded `prebuilds/win32-x64/bcrypt.node` with no compile, and Railway uses `prebuilds/linux-x64/bcrypt.glibc.node` (§78).
- **npm 11.21 warning:** npm 11 prints `npm warn install-scripts ... bcrypt@6.0.0 (install: node-gyp-build) ... not yet covered by allowScripts`. It's a warning only, and the script still runs. bcrypt wouldn't need it anyway, because the prebuild is loaded at require time. We haven't opted in with an `allowScripts` setting.
- **Removed or changed Node APIs:** our code (`src/`, `database/`, `tools/`, `ops/`, scripts) uses none of them: `url.parse`/`url.resolve`, `punycode`, `new Buffer()`/`SlowBuffer`, the `util.is*()` functions (removed in 23), `crypto.createCipher` (removed in 22), `tls.createSecurePair`, `process.binding`, `fs.F_OK` and friends, `rmdir` recursive, import assertions, `NODE_OPTIONS` flags. Running the whole suite with `--trace-deprecation` on Node 24 printed no deprecation warning, and neither did starting the server.
- **The CI log warnings are not ours.** The `[DEP0040] punycode` and `[DEP0169] url.parse()` warnings in CI came only from the **Setup Node.js / Post Setup Node.js** steps of `actions/setup-node@v4`, in all three jobs. That's GitHub's own action code. v7 runs on Node 24 with updated dependencies. Its breaking changes (automatic npm caching, which we already set explicitly; no dummy `NODE_AUTH_TOKEN`) don't affect this workflow.

**Not changed, listed for later:**
- `@types/node` stays at `^20` (types only, no runtime effect). Moving to `^24` is a major types bump, so it's left for the dev lockfile refresh.
- `tsconfig.json` `target`/`lib` stay at ES2020, which Node 24 runs fine.

**Operator laptops.** The OPERATIONS.md §6-7 scripts (`migrate`, `bootstrap:tenant`, `signup:invite`) still run on Node 22, with an `EBADENGINE` warning from npm (`engine-strict` is off). Node 24 is recommended.

Post-merge checks and rollback: OPERATIONS.md §10. Tests: TESTING.md §2.114.

---

## 81. Dependency catch-up and Dependabot setup (chore/dependency-catch-up)

### Lockfile refresh

Every minor and patch update that fits the ranges already in `package.json` was applied with `npm update` (Node 24.24.0, npm 11.21.3), backend and frontend separately. **Neither `package.json` changed**; only the two lockfiles did. This covers the open Dependabot PRs #94-#101 and #103. Majors stay out: #78 node-cron 4, #82 nodemailer 10, #92 react-router 7, #93 frontend eslint 10 + typescript-eslint 8, #102 backend eslint 10.

| Package area | Direct dependencies moved (production in bold) |
|---|---|
| Backend | **@bsv/sdk** 1.9.9 → 1.10.4, **@googleapis/calendar** 20.1.0 → 20.2.0, **cors** 2.8.5 → 2.8.6, **express-rate-limit** 8.5.2 → 8.7.6, **google-auth-library** 11.2.0 → 11.4.1, **helmet** 8.3.0 → 8.3.1, **nodemailer** 7.0.10 → 7.0.13, **pg** 8.16.3 → 8.23.1; dev: @types/node 20.19.43, @types/nodemailer 7.0.12, @types/pg 8.23.1, vitest + @vitest/coverage-v8 4.1.12, nodemon 3.1.11, prettier 3.10.3, supertest 7.3.2 |
| Frontend | **@tanstack/react-query** 5.90.3 → 5.108.8; dev: @playwright/test 1.66.1, @testing-library/* (jest-dom 7.0.1, react 16.3.3, user-event 14.6.15), @types/react 18.3.33, vitest + @vitest/coverage-v8 4.1.12, autoprefixer 10.7.1, postcss 8.5.35, tailwindcss 3.4.19, eslint-plugin-react-refresh 0.4.26 |

Transitive changes worth knowing:
- **gaxios 7.3.1 → 8.4.0** (backend, production). `google-auth-library` 11.4.1, `gcp-metadata` 9.3.0 and `googleapis-common` 9.4.2 themselves require `^8.3.1`. Our code never imports gaxios. The one thing we rely on is that a revoked refresh token rejects with `invalid_grant` in the error message (`googleCalendarService.getAuthenticatedClient` → "reconnect required"). A new contract test checks this with the real library (TESTING.md §2.115).
- **24 `@aws-sdk/*` / `@smithy/*` packages removed** (backend, dev only). Old `@types/nodemailer` 7.0.3 pulled them in; 7.0.12 doesn't.
- **vitest's nested Vite 8.1.5 removed** (frontend, dev only). vitest 4.1.12 now uses the top-level Vite 6.4.6, so tests and the build use the same Vite. That removes the critical Vite 8 advisory and the "esbuild option is deprecated, use oxc" warnings from test runs.
- **nodemon held at 3.1.11**, not 3.1.14 (dev only). nodemon 3.1.12-3.1.14 require `minimatch ^10`, and every minimatch 10.x is in an advisory range (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4; fixed only in 11). 3.1.11 uses the patched minimatch 3.1.5. `dependabot.yml` ignores exactly 3.1.12-3.1.14, so a later fixed release is still offered.

### Two code changes the updates required

- **`express-rate-limit` default export deprecated (8.7).** `middleware/rateLimiter.ts` now uses the named export: `import { rateLimit } from 'express-rate-limit'` (present in 8.5.2 too). The default export is wrapped in `util.deprecate`, so the server would have printed `[WRN_ERL_DEPRECATED_DEFAULT_EXPORT] DeprecationWarning` once at startup, which OPERATIONS.md §10.1 treats as a failed check.
- **Booking cost box showed "099"** (`SmartBookingForm/ConfirmStep.tsx`). The input was bound to the number `cost` with `parseFloat(value) || 0`. Clearing it made the cost 0 and React wrote **"0"** into the box. Typing "99" then showed "099", because React leaves a number input alone when its text already equals the value ("099" == 99). The cost sent was still 99; only the box was wrong. user-event 14.6.15 simulates this as a browser does, so the existing test started failing (14.6.1 didn't). The box now holds the typed text and passes the number up. When `cost` changes from outside (the tenant default loading, a reset), the text follows unless it already reads as that number. A cleared box stays empty and counts as $0.00, as before.

  The same `parseFloat(...) || 0` pattern is in 8 more inputs, not changed here: `RefundDialog`, `CorrectionDialog`, `InstructorModal` (hourly rate), `StudentModal` (hours required), and `Settings.tsx` (DE discount, lesson length, buffer, max students per day). Fixed in §86, which found 21 in all.

### npm audit, before and after

| | Backend `--omit=dev` | Backend (all) | Frontend `--omit=dev` | Frontend (all) |
|---|---|---|---|---|
| Before | 5 (high 1, moderate 4) | 23 (critical 1, high 4, moderate 17, low 1) | 2 (high 1, moderate 1) | 26 (critical 1, high 14, moderate 11) |
| After | 4 (high 1, moderate 3) | 15 (high 1, moderate 14) | 2 (high 1, moderate 1) | 13 (high 7, moderate 6) |

Every finding left needs a major version:
- **Backend production:**
  - `nodemailer` (high): #82, replaced by #106 (§83);
  - `node-cron` and its `uuid` (moderate): #78, done in #108 (§82);
  - `@bsv/sdk` < 2 (moderate): no PR yet. BSV is off (`BSV_ENABLED=false`), so the SDK is never called.
- **Frontend production:** `react-router` / `react-router-dom` (high): #92, done in #110 (§84).
- **Dev only:** the eslint 8 / typescript-eslint 6-7 chain (`glob`, `minimatch`, `rimraf`, `flat-cache`, `file-entry-cache`): #93 and #102 (#93 replaced by #107), done in #111 (§85).

`semver` (backend production, moderate) was fixed by the refresh.

### Dependabot (`.github/dependabot.yml`)

- **npm, backend and frontend:** weekly (Monday), `open-pull-requests-limit: 5`, `versioning-strategy: increase-if-necessary`. That means an in-range update changes only the lockfile, as `npm update` does; `package.json` changes only for a major. Two groups per area:
  - `<area>-minor-patch` (`applies-to: version-updates`);
  - `<area>-security` (`applies-to: security-updates`).

  Both match `*` with update types `minor` and `patch`. Majors match no group, so each is its own PR.
- **github-actions:** weekly, one group for version updates and one for security updates, majors included. The PR's own CI run uses every action it changes.
- **docker** (`/ops/backup`): weekly. The base image is pinned by tag and digest (OPERATIONS.md §8.6), so Dependabot proposes the new digest in a PR that Backup Image Dry Run tests.
- **No custom labels.** The old file asked for `dependencies`/`backend`/`frontend`/`ci`, which don't exist in the repo, so Dependabot PRs had no labels at all. Dependabot's own default labels are used instead.

### Weekly Dependency Audit (`.github/workflows/dependency-audit.yml`)

- Runs Mondays 15:00 UTC, plus `workflow_dispatch`. There's no `pull_request` trigger, so it is never a PR check.
- A matrix job for `backend` and `frontend` runs `npm audit --omit=dev --audit-level=high --json`. That needs only `package-lock.json`, so nothing is installed.
- `.github/scripts/npm-audit-summary.mjs` prints each high or critical finding (package, range, advisory title and link, fixing version) and adds it to the job summary. It fails the job when:
  - anything high or critical is listed;
  - npm returned an error report;
  - npm exited non-zero with no high finding to explain it;
  - the report is unreadable.
- Permissions: `contents: read`.
- It is **red until #106 (which replaced #82) and #110 (which replaced #92) are merged** (nodemailer, react-router). Operator steps: OPERATIONS.md §11.

Tests: TESTING.md §2.115.

---

## 82. node-cron 4 (chore/node-cron-4)

`node-cron` 3.0.3 → 4.6.0 (Dependabot #78). It has one user: `backend/src/jobs/instructorLicenseCron.ts`.

- **No code change was needed.** The job calls `schedule(expression, handler)` with no options and later `task.stop()`. Both exist in v4 with the same meaning. v4 passes the handler a context object (`{ date, task, ... }`) where v3 passed a `Date`, and our handler ignores its argument. The v3 options v4 removed (`scheduled`, `runOnInit`) were never used.
- **Timezone unchanged:** no `timezone` option is passed, so v4 uses the server clock, as v3 did (production runs in UTC). The default `0 8 * * *` still fires once a day at 08:00 server time. Tenant days are still resolved inside the handler (see the `instructorLicenseCron` entry above).
- **Types:** v4 ships its own types, so `@types/node-cron` (v3 types) was removed. `uuid` drops out of the tree: node-cron 3 was its only user.
- **Startup log:** unchanged: `Initializing instructor license expiry cron job` then `Instructor license expiry cron job started successfully`.

Tests: TESTING.md §2.116.

---

## 83. nodemailer 10 (chore/nodemailer-10)

`nodemailer` 7.0.13 → 10.6.7 (Dependabot #106, which replaced #82 at 10.1.4). This clears the high finding in the weekly Dependency Audit, which needs ≥ 10.6.7.

**Who uses it:** only `backend/src/config/email.ts`, which builds one plain SMTP transport (`host`, `port`, `secure`, `auth`) and runs `verify()`. Messages go out through that transport's `sendMail` in two places:
- `lessonInviteService`: text and html, an `.ics` attachment, a `text/calendar` alternative and a `Content-Type` header.
- `notificationProcessor`: text and html.

**Breaking changes 8 → 10, and why none applies:**
- **8.0:** the error code `NoAuth` became `ENOAUTH`. We never read nodemailer error codes.
- **9.0:** HTTPS fetches of remote content (attachment URLs, OAuth2 token endpoints, proxies) now check certificates. Our attachments are in-memory strings, and we use password auth with no proxy.
- **10.0:** Node ≥ 20 is required (we run 24), and the package is now TypeScript, shipping its own declarations.

No app code changed. Our two message shapes, rendered by nodemailer's stream transport, are byte-identical on 7.0.13 and 10.6.7 (TESTING §2.117).

**Types:** `@types/nodemailer` was removed. Its last release is 8.0.2, there is no 10, and TypeScript was already resolving `nodemailer`'s own `dist/cjs/nodemailer.d.ts` ahead of it.

**Email is still OFF in production** (no `SMTP_*` variables are set), and nothing in this change sets any. When Phase 2 sets `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`, the same transport options reach nodemailer 10.

Tests: TESTING.md §2.117.

---

## 84. react-router 7 (chore/react-router-7)

`react-router-dom` (and `react-router` under it) 6.30.6 → **7.18.8** (Dependabot #92). This clears the frontend's high finding in the weekly Dependency Audit. One of the advisories it covers is GHSA-wrjc-x8rr-h8h6, the open-redirect path issue that `safeReturnPath` works around.

**How:** the official v6 → v7 upgrade guide, in its order:
1. We were already on the last v6 release (6.30.6).
2. The v7 future flags that apply to a declarative `<BrowserRouter>` (`v7_startTransition`, `v7_relativeSplatPath`) were turned on, and the full suite was run on v6.
3. The version was bumped, and the `future` prop removed: both behaviours are always on in v7, which no longer accepts the prop.

The data-router flags (`v7_fetcherPersist`, `v7_normalizeFormMethod`, `v7_partialHydration`, `v7_skipActionErrorRevalidation`) don't apply, because the app uses no data router, loaders or actions.

**Why little else changed:**
- The route table is flat, with absolute paths.
- The only splat is the `*` catch-all, which redirects to an absolute `/`. Every `Link`/`navigate()` target is absolute, so `v7_relativeSplatPath` changes nothing for us.
- `v7_startTransition` wraps router state updates in `React.startTransition`. That works with React 18 and showed no visible change.
- v7 needs React ≥ 18 and Node ≥ 20, and we have React 18.2 and Node 24.
- **Imports stay on `react-router-dom`.** v7 still publishes it as a re-export of `react-router`. Moving about 60 imports to `react-router` is optional in the guide, so it isn't part of this upgrade.

**Unchanged on purpose:**
- `safeReturnPath` (Login's post-login return). It stays as defence in depth, even though the router itself is now patched.
- The Caddy SPA fallback (`frontend/Caddyfile`), which needs no change.

**App code changed:** only `App.tsx`. `AppRoutes` is now exported so the new route-table test can render it, and the `BrowserRouter` `future` prop came and went.

Tests: TESTING.md §2.118.

---

## 85. ESLint 10 and typescript-eslint 8, flat config (chore/eslint-10)

Dev tooling only, for both packages (Dependabot #107 frontend and #102 backend). Nothing ships to production.

**Versions:**

| Package | Backend | Frontend |
|---|---|---|
| `eslint` | 8.57 → 10.17 | 8.57 → 10.17 |
| `@typescript-eslint/eslint-plugin` and `parser` | 7.18 → 8.76 | 6.21 → 8.76 |
| `@eslint/js` (**new**) | 10.0.1 | 10.0.1 |
| `eslint-plugin-react-hooks` | – | 4.6 → 7.1.1 |
| `eslint-plugin-react-refresh` | – | unchanged (`^0.4.5`, 0.4.26 installed) |

**Why the two extra packages:**
- ESLint 10 no longer bundles `@eslint/js`, and in flat config `eslint:recommended` lives only there.
- `eslint-plugin-react-hooks` 4.x peers on ESLint ≤ 8. 7.x is the only line that supports 10.
- `globals` isn't needed: typescript-eslint's flat config turns `no-undef` off for `.ts`/`.tsx`, and we lint nothing else.

**Config:** each package's `.eslintrc.json` became an `eslint.config.js`. The backend one is CommonJS and the frontend one ES module, matching each `package.json` `"type"`. The lint scripts dropped `--ext`: the file set now comes from the config, which lints `**/*.ts` (backend) and `**/*.{ts,tsx}` (frontend) and ignores `dist`, `node_modules` and JS files. The warning caps are unchanged (backend 142, frontend 112).

**Same rules.** The rule set is `eslint:recommended` + typescript-eslint `flat/recommended` + the old overrides. On top of that, these defaults that changed between majors are pinned back:
- **`no-unused-vars` `caughtErrors: 'none'`:** the old default. typescript-eslint 8 changed it to `'all'`.
- **`no-var-requires` on, `no-require-imports` off:** typescript-eslint 8 replaced the first with the second (stricter) in `recommended`. `no-var-requires` is deprecated but still present.
- **`no-useless-assignment` and `preserve-caught-error` off:** both are new in ESLint 10's `eslint:recommended`.
- **Frontend `*.d.ts`: `no-unused-vars` off.** typescript-eslint 8 reports the ambient `interface ImportMeta` in `env.d.ts` as unused.
- **react-hooks:** only `rules-of-hooks` (error) and `exhaustive-deps` (warn), as in 4.x's `recommended`. The React Compiler rules in 7.x's `recommended` are not adopted.
- **Unused `eslint-disable` comments:** the backend didn't report them before and doesn't now (`reportUnusedDisableDirectives: 'off'`). The frontend still passes `--report-unused-disable-directives`.

**Result:** identical lint output to ESLint 8. Both packages lint the same files (334 backend, 409 frontend), with the same findings by file, line and rule: backend 0 errors / 141 warnings, frontend 0 errors / 111 warnings (TESTING §2.119). The full `npm audit`, dev included, went from 12 to 1 findings (backend, `@bsv/sdk` only) and from 11 (6 high) to 0 (frontend).

**Possible later changes** (not adopted here). These are what the new rules would flag today:
- `no-useless-assignment`, 11 hits. Backend: `signupInviteCli.test.ts:64`, `availabilityService.ts:518`, `closeOutService.ts:452`, `paymentService.ts:775`, `schedulingService.ts:89`, `userService.ts:307` and `:522`. Frontend: `DateRangeFilter.tsx:44-45`.
- `preserve-caught-error`, 2 hits: `googleCalendarService.ts:240`, `utils/jwt.ts:41`.
- `no-require-imports`, 3 hits: `goLiveScriptsUtcRealDb.integration.test.ts:6`, `scripts/seedLocalTestData.ts:30`, `services/Ledger/index.ts:27`.
- `caughtErrors: 'all'`, 4 hits.
- react-hooks 7's React Compiler rules.

Tests: TESTING.md §2.119.

## 86. Number boxes show what was typed (fix/number-input-display)

**The bug** (found in §81's booking cost box). A number box bound straight to a number (`value={n}`, `onChange` → `parseFloat(text) || fallback`) can't be empty. Clearing it sets the fallback, React writes that back into the box, and typing 99 then shows "099", or "699" / "15099" where the fallback isn't 0. Where the fallback isn't 0 the saved value was wrong too: typing 99 after clearing saved 699. Four boxes already blanked 0 (`value={n === 0 ? '' : n}`); there clearing worked, but typing `0.50` showed ".50".

**The fix:** one shared component, `components/common/NumberInput.tsx`, the same approach as the booking cost box:
- It keeps the typed text and reports `parse(text)` on every keystroke.
- **`parse` is each box's old rule, unchanged** (its fallback and limits), so the number saved for any typed text is the same as before.
- A value set from outside (loading, a quick-pick chip, a reset) replaces the text unless the text already reads as that value.
- **On leaving the box**, text that doesn't read exactly as the saved value (empty, or past a limit such as 150 in a 1–100 box) becomes `format(value)`. The box then shows what will be saved.
- `format` defaults to `String`. `blankWhenZero` (in `common/blankWhenZero.ts`) keeps the four money boxes that showed 0 as empty doing so. An empty amount there stays empty and the form's existing check still blocks it: Refund and Correction keep their button disabled, and Record payment shows "Amount must be greater than 0".
- An `undefined` value (nothing loaded yet) shows an empty box, as before.

No rounding or conversion changed. Money is still `parseFloat` of the typed text, sent as a number.

**The 21 boxes:**

| File | Box | parse (unchanged) | Empty box |
|---|---|---|---|
| `payments/RefundDialog.tsx` | Refund amount | `parseFloat \|\| 0` | stays empty, button disabled |
| `payments/CorrectionDialog.tsx` | Corrected amount | `parseFloat \|\| 0` | stays empty, button disabled |
| `payments/PaymentModal.tsx` | Record payment amount | `parseFloat \|\| 0` | stays empty, "Amount must be greater than 0" |
| `instructors/InstructorModal.tsx` | Hourly rate | `parseFloat \|\| 0` | stays empty, saves 0 (as before) |
| `students/StudentModal.tsx` | Training hours | `parseFloat \|\| 0` | shows 0 |
| `lessons/LessonDetailsPanel.tsx` | Cost (More details) | `Number` | shows 0 |
| `certificates/stock/CertificateStockSection.tsx` | Hand out: How many | clamp 1–100, `\|\| 1` | shows 1 |
| `pages/Settings.tsx` General | Default hours required per student | `parseFloat \|\| 6` | shows 6 |
| | Default hours, driver education | `parseFloat \|\| 30` | shows 30 |
| | Default classroom DE cost | `parseFloat \|\| 150` | shows 150 |
| | Default online DE cost | `parseFloat \|\| 150` | shows 150 |
| | Archive inactivity grace period | `parseInt \|\| 90` | shows 90 |
| | Standard lesson length | `parseInt \|\| 120` | shows 120 |
| | Default lesson cost | `parseFloat \|\| 150` | shows 150 |
| | Max lessons per student per day | `parseInt \|\| 1` | shows 1 |
| | Driver education discount | `parseFloat \|\| 0` | shows 0 |
| | Cancellation / no-show fee | `parseFloat \|\| 50` | shows 50 |
| | Late cancellation window | `parseInt \|\| 24` | shows 24 |
| `pages/Settings.tsx` Scheduling | Default lesson duration | `parseInt \|\| 0` | shows 0 |
| | Buffer time between lessons | `parseInt \|\| 0` | shows 0 |
| | Default max students per day | `parseInt \|\| 0` | shows 0 |

**Not changed:**
- The booking cost box (§81) is already fixed.
- These boxes hold the raw text or map `''` to `undefined`, so they never had the bug: onboarding `StepDefaults`, `EnrollmentSubPanel`, `Classroom`, `VehicleModal`, `RefundCreditDialog`, StudentModal's DE cost, and LessonDetailsPanel's lesson number.

Tests: TESTING.md §2.120.

§87 later changed three rows above: the Settings boxes no longer fall back to 6/30/150/90/120/1/50/24, an empty hourly rate saves as "not set", and Edit Student's training hours are saved.

## 87. Training hours on edit, "not set" hourly rate, Settings zeros (fix/112-followups)

Three findings from #112.

**1. Edit Student → Training Hours is saved.**
- **What it is:** `enrollments.hours_required` on the student's **active** behind-the-wheel (`driver_training`) enrollment. A student has at most one (unique index `idx_enrollments_one_active_driver_training`). It's the same column create writes (`data.hoursRequired ?? tenant default ?? 6`). Progress, the instructor worksheet's "under required" warning and the records of a certificate and a completed program (`hoursRequired`, §125) all read it. `students` has no hours column.
- **Before:** `updateStudent` ignored `hoursRequired`. The box showed the new number and nothing changed.
- **Now:**
  - `PUT /students/:id` with `hoursRequired` updates that enrollment, and `updated_by` is set to the caller.
  - The enrollment and the student row are written in one SQL statement, so an edit saves whole or not at all. Every check runs before anything is written.
  - **Refused with a 409, and nothing is saved, when:**
    - the student has no active behind-the-wheel enrollment. Hours on a finished or withdrawn program are that program's record, so they aren't changed here.
    - a certificate (issued or void) is on file for that enrollment, because the hours are part of the certificate's canonical record.
  - Sending the number already on file changes nothing and is never refused. With no active program, "on file" is the number the form shows: the hours of the program the student page displays (the latest finished one), or the school default when there is no behind-the-wheel program. A page loaded before this change sends the box on every save, so an untouched edit of a finished or DE-only student keeps working.
  - Another school's student is a 404.
- **What the box shows:** the list and `GET /students/:id` now include `activeEnrollment.hoursRequired` (a number), the hours of the program the student page displays. Before, the box read `progress.hoursRequired`. Progress only carries hours on the minors' hours track, so for adults and finished programs the box showed the school default whatever was on file. Now that saving works, that would have made a saved change look lost.
- **Validation:** create has never had a route check for this field. Update adds `validateNumeric(['hoursRequired'])`, so a non-number is a 400 rather than a database error. Neither route has a range check.
- **Frontend:** StudentModal sends `hoursRequired` on edit **only when the box changed**. So an edit that leaves it alone never trips a refusal: a DE-only student (the box shows the school default), a finished program, or a certificate on file. A refusal shows the server's message, and the form stays open with what was typed. It used to be an unhandled promise rejection.

**2. Instructor hourly rate: empty = "not set".**
- **Model:** `instructors.hourly_rate` is nullable. NULL means "not set": the Instructors list shows N/A, and earnings give no rate. Create already stored an empty or 0 rate as NULL (`data.hourlyRate || null`), but update stored it as-is, so clearing the box saved $0.00.
- **Now:**
  - Update matches create.
  - InstructorModal sends `hourlyRate: null` for an empty or 0 box.
  - The box says "Leave empty if no rate is set - it shows as N/A, never $0."
- No field is required, because a rate can genuinely be unknown, for example for instructors added in onboarding.

**3. Settings number boxes: 0 saves where it means something, otherwise a clear message.**

The boxes used to swap an emptied or 0 box for a hidden fallback (150, 24, 120…), so 0 could never be saved. Now:
- What somebody typed stays until they save (`hooks/useSavedForm.ts`, General and Branding; fix/late-answers). TenantContext fetches the settings again on every tab focus and every five minutes, and that used to put the saved values back over the typed ones. A box nobody touched still follows the server.
- The weekly hours (`WeeklyAvailabilityGrid`) ignore an answer for an instructor who is no longer the one picked. Before, a slow answer showed one instructor's hours under the other's name, and Save stored them there. Hours that don't load: §137.
- An emptied box is 0.
- Save checks each box against its floor. A refused Save sends nothing, and shows the message under the box and in a "Not saved: …" line by the Save button. The messages update as you type.
- The server applies the same rules, with the same wording, at the route layer (`validateNumberFloors` in `middleware/validate.ts`, on `PUT /tenant/settings` and `PUT /availability/settings`), so onboarding and API callers get the same 400.

| Box (field) | 0 allowed? | Rule | Why |
|---|---|---|---|
| Default Hours Required per Student (`defaultHoursRequired`) | No | > 0, ≤ 200 | Every new behind-the-wheel enrollment would start needing 0 hours. The 200 ceiling is the training-hours rule (§91) |
| Default Hours Required per DE Enrollment (`defaultDeHoursRequired`) | No | > 0, ≤ 200 | Same, for driver education |
| Default Classroom DE Cost (`defaultDeClassroomCost`) | No | > 0 | Only a prefill. A single enrollment can still be $0 |
| Default Online DE Cost (`defaultDeOnlineCost`) | No | > 0 | Same |
| Archive Inactivity Grace Period (`archiveInactivityGraceDays`) | No | ≥ 1 | 0 days would make students archive-eligible immediately |
| Standard Lesson Length (`standardLessonLengthMinutes`) | No | > 0 | Divides required hours into a lesson count |
| Default Lesson Cost (`defaultLessonCost`) | No | > 0 | Only a prefill. A single lesson can still be booked at $0 |
| Max Lessons per Student per Day (`maxLessonsPerStudentPerDay`) | No | ≥ 1 | 0 blocks every booking |
| Cancellation / No-Show Fee (`cancellationFeeAmount`) | **Yes** (since §91) | ≥ 0 | $0 = no fee: no-shows and late cancellations flag nothing (§91). It used to be refused, because a $0 fee flagged every no-show as an outstanding $0 fee |
| Late Cancellation Window (`cancellationFeeWindowHours`) | **Yes** | ≥ 0 | 0 hours = no late-cancellation fee (no-shows are still flagged unless the fee is $0). `lessonService` and `closeOutService` already treat 0 that way. The description now says so |
| Scheduling: Default Lesson Duration (`defaultLessonDuration`) | No | > 0 | A 0-minute lesson |
| Scheduling: Buffer Time Between Lessons (`bufferTimeBetweenLessons`) | **Yes** | ≥ 0 | No buffer is valid (the "None" chip). A saved 0 used to reload as 30 (`\|\| 30`); it now loads as 0 |
| Scheduling: Default Max Students Per Instructor Per Day (`defaultMaxStudentsPerDay`) | No | ≥ 1 | 0 means no lessons |

Driver Education Discount already saved 0 (no discount) and is unchanged.

Tests: TESTING.md §2.121.

---

## 88. A test environment for staff practice ("staging") (feat/staging-env)

A second Railway environment, `staging`, runs the same code from `main` against its own empty Postgres, holding fake data only. Staff practise every role in it, and changes can be tried before production. Setup, variables and the staff guide: OPERATIONS.md §12. Production behaves exactly as before: every staging behaviour below is off unless a staging-only variable is set.

**Which environment am I? (`APP_ENV`, `VITE_APP_ENV`)**
- Backend: `config/appEnv.ts` reads `APP_ENV` at call time. `staging` and `development` are recognised. Anything else, including unset or a typo, is `production`, so a missing variable can never turn staging behaviour on in production. Startup logs `App environment: <name>` (staging adds "TEST COPY, practice data only"), and warns on an unrecognised value.
- Frontend: `VITE_APP_ENV` is built into the bundle (Vite). `frontend/src/config/appEnv.ts`: `isStagingBuild()` and `withEnvTitle()`.

**TEST banner (frontend)**
- `components/common/EnvironmentBanner.tsx`, mounted once at the top of `App`, so it's on every route including `/login`. It renders nothing unless `VITE_APP_ENV=staging`.
- In staging: a fixed amber bar ("TEST ENVIRONMENT — practice data only", `role="status"`, above every overlay, z-index 100). It sets `--env-banner-h` on `<html>`: `1.75rem` and the room of the phone's clock (§129). The body's top padding and the fixed app shells (`AppLayout`, `InstructorLayout`: `top-[var(--env-banner-h,0px)]`) use that variable to start below the bar, and with them the rail and the avatar (§103). Without the bar the variable is unset, so everything falls back to `0px`, which is why production's layout is unchanged.
- Tab title: `[TEST] ` is prefixed by the banner at mount and by `TenantContext` when it sets `<school> - Management System`. `withEnvTitle` never adds the prefix twice.

**Email.** Unchanged: with no `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`, email is off (§65). Staging never sets them, so the startup log says `Email: OFF`.

**Google Calendar in staging (§29)**
- Production: all five `GOOGLE_*` variables are set (checked read-only, names only). The sync is one-directional, the app → one dedicated calendar per instructor (`calendar.app.created` scope), with tables `google_calendar_connections` and `google_calendar_events` (migration 005, tenant-scoped, tokens AES-256-GCM encrypted).
- Staging uses its **own** Google Cloud project and OAuth client: its own `GOOGLE_*` values, redirect URI, state secret and encryption key. Production's are never copied, and staging's tokens can't be decrypted with production's key or the other way round.
- Under `APP_ENV=staging`, `testPrefixed()` adds `[TEST] ` to every synced event's title (`googleCalendarSyncService.toGoogleEventResource`) and to the calendar's name (`googleCalendarService`: `[TEST] <school> - Driving Lessons`). It's added once, so updates don't stack it. Production titles are unchanged. The ICS invite attachment is email-only, so with email off it's unchanged and not prefixed.

**Practice data: `npm run staging:seed` (`--reset`)**
- `backend/src/scripts/stagingSeed.ts` (compiled to `dist/`, run inside the staging backend with `railway ssh`). It builds one school, `bdp-practice-school`, through the real services (`createTenantWithOwner`, `createLesson`, `paymentService`, `approvalService`, `feeFlagService`, the certificate stock service), so the data obeys every rule the app does. All names are fake and every email is `@example.test`.
- **Logins:** owner, admin, staff, viewer, and 3 instructors (Mon-Sat 07:00-20:00). All share one password from `STAGING_SEED_PASSWORD` (12+ characters, never committed, never printed).
- **Settings profile** from env, with defaults: timezone `America/Los_Angeles`, lesson cost $75, length 120 minutes, 24-hour window, $25 fee, fee payee `instructor`, "Staff can issue certificates" on.
- **Dates** are relative to "today" in the school's timezone (`tenantToday`/`addTenantDays`):
  - completed lessons spread over the past four weeks;
  - a lesson earlier today, left unmarked (for the Review Queue);
  - later today when the clock allows, otherwise tomorrow;
  - tomorrow and the rest of this week.
  - Sundays are skipped. A lesson that can't fit (a conflict, 409) moves to the next free slot or day.
- **Practice situations:**
  - money: balance owed, credit, a refund, a corrected payment, a pending refund approval;
  - lessons: a late cancel with a fee owed to the instructor;
  - certificates: a student with hours complete and their DL 400D waiting in Maria's hands for the worksheet; blank forms held by two instructors; one form issued and one voided through the worksheet; a DL 400B batch in the office;
  - students: a withdrawn student, and a new one with nothing booked;
  - an instructor's lists (§28), all by lessons: Maria's past students with contact (Lena Ortega) and without (Milo Hart), and one of more than 12 months ago (Nina Flores), who is on no list.
- **Safety: four independent layers** (`stagingSeedGuard.ts`, pure and unit-tested), all checked before any write:
  1. `APP_ENV` is exactly `staging`.
  2. Inside Railway, `RAILWAY_ENVIRONMENT_NAME` (set by Railway, not by us) is `staging`.
  3. `PRODUCTION_DB_HOST` is set, and no host this process would connect to (`DB_HOST`, `PGHOST`, `DATABASE_URL`) matches it. It checks the host, not the database name, because every Railway Postgres is named `railway`.
  4. After connecting, the database holds no school other than the practice school. Production holds a real school, so this refuses even if 1-3 were all mis-set.
  - A plain run on a database that already has the practice school refuses ("use --reset").
- **`--reset`:**
  1. Prints what it is about to wipe (database, host, school, counts) and waits 10 seconds (`--yes` skips the wait).
  2. Google cleanup (`stagingGoogleCleanup.ts`): for each stored connection it deletes the app-created calendar, which removes every staging event, as Disconnect does. Results are reported per instructor: deleted, already gone (404/410), **skipped: access revoked** (`reconnect_required`), not configured (503), or failed. Cleanup never stops the reset.
  3. `DROP SCHEMA public CASCADE` and re-runs every migration. The append-only triggers (audit log, approvals, certificates, adjustments, role history...) refuse `DELETE`/`TRUNCATE` by design, so dropping the schema is the only complete wipe. It never weakens those triggers.
- No migration, no new dependency.

**Not public, and CSP/CORS addresses (Caddy, backend)**
- `frontend/Caddyfile`: with `BDP_NOINDEX=true`, every response carries `X-Robots-Tag: noindex, nofollow`, and `/robots.txt` answers `User-agent: * / Disallow: /` (text/plain). Unset (production): no header, and `/robots.txt` falls through to the app shell as before.
- The CSP `connect-src` comes from `BDP_API_ORIGIN`, which already existed. Staging sets it to its backend, and production keeps the built-in default.
- The backend's CORS reads `ALLOWED_ORIGINS`, which already existed, so it needed no code change.
- `scripts/check-static-server.mjs --staging` checks the staging rules. CI runs Caddy twice: production mode (40 checks) and staging mode (41).

**Login rate limit (finding, not changed here).** `authLimiter` (express-rate-limit, 10 requests per 15 minutes) is keyed per IP (default key, `trust proxy 1`). It counts successful logins, and `/login` and `/accept-invite` share it. An office on one connection is locked out after 10 logins in 15 minutes. The local click-through hit this on the 11th successful login. A per-IP+email change was proposed in the PR. It was approved and made in §89.

Tests: TESTING.md §2.122.

---

## 89. Sign-in and API rate limits: failures only, per account, per user (fix/login-rate-limits)

The single `authLimiter` (§88's finding) counted every sign-in, success or not, per address, and `/login` and `/accept-invite` shared it. A school office on one connection was refused after its 10th sign-in in 15 minutes. The general limit was also per address, so a whole office shared one budget of 500 requests. All limiters are express-rate-limit with in-memory counters (one backend replica; a restart clears them). Addresses are `req.ip` behind `trust proxy 1` (Railway's proxy), with IPv6 grouped per /56 (`ipKeyGenerator`, the library's default).

| Limiter (`middleware/rateLimiter.ts`) | Route | Counts | Key | Limit | Why this number |
|---|---|---|---|---|---|
| `loginFailuresPerAccountLimiter` | `POST /auth/login` | failed attempts only (status ≥ 400) | address + email (trimmed, lower-case, as `authService.login` matches it) | 10 per 15 min | Same budget per account as before. The 11th attempt is refused even with the right password, so guessing one account stays at 40 per hour per address |
| `loginFailuresPerAddressLimiter` | `POST /auth/login` | failed attempts only | address | 30 per 15 min | Slows a spray (one password tried against many accounts) to 120 per hour per address. An office making 30 typos in 15 minutes is far beyond normal use |
| `acceptInviteLimiter` | `POST /auth/accept-invite` | failed attempts only | address | 10 per 15 min | Its own counter: sign-in failures don't block invites and vice versa. Invite tokens are 256-bit, so 10 failures is generous, and accepted invites never count (a school onboarding its staff together) |
| `apiLimiter` | every request | every request | `user:<userId>` when the token's signature is valid and unexpired, otherwise `ip:<address>` | `RATE_LIMIT_MAX_REQUESTS` (500) per `RATE_LIMIT_WINDOW` (15 min), unchanged | 500 was one office's shared budget; it is now each signed-in person's own (about 33 requests a minute, every minute, for 15 minutes). Signed-out traffic (sign-in page, invite page, `/health`) keeps 500 per address |
| `signupCodeLimiter`, `signupLimiter` | self-service signup | every request | address | 10 per 15 min | Unchanged |

Details:
- **Successful sign-ins never count.** `skipSuccessfulRequests` takes back a request's count once its response is below 400.
- **What counts as a failure:** a wrong password, an unknown email, a missing field (400), no active membership (403), and a server error (500). A request refused by the limiter itself (429) also counts, so hammering a blocked account keeps it blocked.
- **Order on `/login`:** per-account first, then per-address. While one account is blocked, colleagues on the same connection still sign in, up to the per-address cap.
- **Message:** a 429 says `Too many failed sign-in attempts. Please try again later.` (accept-invite: `Too many invite attempts...`), in the `{ success: false, error }` shape the frontend already shows.
- **Keying by user without a database lookup:** the key reads the token with `verifyToken` (signature and expiry). A forged token (wrong secret) or an expired one names nobody and falls back to the address, so made-up user ids can't buy fresh budgets. A correctly signed token of a user who has since signed out still keys to that user's own budget, which is harmless: `authenticate` refuses it as before.
- **Keyed by user, not tenant + user:** one person is one budget, whichever school they are working in.
- No migration, no new dependency, no new variable.

Tests: TESTING.md §2.123.

---

## 90. Google Calendar resync: "upcoming" starts at the school's today (fix/google-sync-tenant-today)

Found in #114. `syncAllUpcomingLessonsForInstructor` copies an instructor's upcoming scheduled lessons into their Google Calendar. It runs right after they connect (§29) and when they press **Resync now**. It picked lessons with `date >= CURRENT_DATE`, which is the database's own date, and Railway's Postgres runs in UTC. Two problems followed:

- **Pacific schools:** from 4 pm (PST) or 5 pm (PDT), UTC is already tomorrow. A connect or resync in the late afternoon or evening left the rest of today's lessons out of Google.
- **Schools ahead of UTC:** the night before was still "today" in UTC, so yesterday's past lessons were copied as if upcoming.

**Now:** the school's today is `tenantToday(resolveTenantTimezone(settings.timezone))` (§7), passed as `date >= $3::date`. It is read from `tenant_settings` by the school's own `tenant_id`. A school with no timezone set uses the app default, `America/Los_Angeles`, as everywhere else.

This was the only date-based lesson query in the Google Calendar sync code. Per-lesson sync (create, update, cancel) works on one lesson by id and never compared dates. No migration, no new dependency.

Tests: TESTING.md §2.124.

---

## 91. Phase 1 polish: training hours range, no-show fee off, scheduling and hours display (fix/phase1-polish)

Six items found in #113. No migration, no new dependency.

**1. Training hours (`enrollments.hours_required`): more than 0, at most 200.** `validateTrainingHours` in `middleware/validate.ts` runs on every route that takes them: `POST /students`, `POST /students/with-guardian` (`student.hoursRequired`), `PUT /students/:id` (replaces `validateNumeric`), `POST /students/:id/enrollments`, `POST /students/:id/enroll-in-btw` and `PATCH /enrollments/:id`. 0, negative, non-numeric, `''` and over 200 are a 400 naming the rule ("Training hours must be more than 0." / "...must be 200 or less." / "...must be a number."). A valid value is coerced to a number. `undefined` and `null` mean "not provided": the field is checked only when sent, and Edit Student sends it only when the box changed (§87), so an unrelated edit never trips on a value already on file. Why 200: California behind-the-wheel is 6 hours and driver education 30, and 200 leaves room for longer programs while catching a typo like 600. Settings' two default-hours boxes share the ceiling, so a school default can never make every new enrollment fail. The forms apply the same rule before sending (`frontend/src/utils/trainingHours.ts`): Add/Edit Student under the form, the enrollment panel's two hours boxes with a message under the box and the button disabled. In those two boxes an empty box still means "the school's default".

**2. No-show fee can be turned off: $0 = no fee.** Before, Settings refused $0 on both sides (`allowMin: false`, a hint pointing at the 0-hour window), and `noShowLesson` always created a flag, with the amount the setting held. Now:

- $0 saves (a negative amount is still refused).
- `noShowLesson` and the late-cancellation check in `cancelLesson` create a flag only when the amount is above $0.
- Drop student (`closeOutService.lateCancellationFeeApplies`) offers and accepts a late fee only when the amount is above $0.

The **Cancellation / No-Show Fee** is one setting shared by both fees, so $0 turns off both. To keep the no-show fee but drop only the late-cancellation fee, set the window to 0 hours, as before. Keeping the late-cancellation fee with no no-show fee would need a new column, and is not offered. Flags already recorded are never changed by the setting.

**3. Scheduling preview with a negative or partial max students.** The example schedule built `Array(n)` from the box, so `-3` threw a `RangeError` and blanked the tab, and `100000` hung it. The preview now draws a whole number of lessons from 0 to 10, the box's range, with a "Enter at least 1 student" line at 0. Save is still refused below 1, on the form and on the server. The server also refuses a decimal with "must be a whole number." (`NumberFloorRule.integer`), because the column is an integer and a decimal used to fail in Postgres.

**4. Scheduling tab waits for the saved values.** The tab used to render its boxes with hard-coded defaults (buffer 30) for one frame before the saved values arrived. It now shows a loading state until the saved values are in. If the load fails it shows "We couldn't load the scheduling settings", not made-up values. Missing fields fall back to the database defaults (buffer 15, max students 3), and the ⭐ moved from 30 to 15 minutes to mark that default.

**5. Hours shown without forced decimals.** `frontend/src/utils/formatHours.ts` is the one formatter: it coerces Postgres numeric strings ("6.00"), rounds to 2 decimals and drops trailing zeros ("6", "6.5"). It is used on the progress card, the driver education status line, the enrollment panel, Classroom's online hours, the certificate worksheet, the monthly hours totals, the weekly availability total and the Scheduling lesson length ("2 hours", not "2.0 hours"). Edit Student's Training Hours box coerces the value on file and the school default (`settings.defaultHoursRequired`), so "6.00" shows as 6 and "unchanged" compares numbers.

**6. Edit Student: a refusal is not a console error.** `updateMutation.onError` no longer logs a 4xx, such as hours locked by a certificate: the reason stays on screen. Other failures (5xx, network) are still logged. The browser's own "Failed to load resource" line for the 4xx comes from the browser, not the app, and cannot be turned off.

Tests: TESTING.md §2.125.

---

## 92. Follow-ups to §91: Settings shows what the server does, staging $0 fee, guardian row on a phone (fix/118-followups)

No migration, no new dependency.

**1. Settings > General never shows a value the server won't use.** Every school gets a `tenant_settings` row at signup (with database defaults, e.g. fee $50, window 24 h), so a real school normally sees its saved values. But when there is no saved value (no row: `GET /tenant/settings` answers 404 and `settings` stays `null`), the screen used to fill in its own fallbacks, and three of them differed from what the server does in that case:

| Box | Screen showed | Server does with nothing saved | Now shows |
|---|---|---|---|
| Cancellation / No-Show Fee | $50 | no fee (`noShowLesson`, `cancelLesson`, close-out: amount 0, so no flag, §91) | $0, plus "No fee is saved: no-shows and late cancellations flag nothing." |
| Late Cancellation Window | 24 h | 0 h (no late-cancel fee) | 0 |
| Driver Education Discount | $5 | $0 (`lessonService` `Number(...) \|\| 0`) | 0 |

The other General boxes already matched the server's fallback: default training hours 6, lesson length 120, max lessons per day 1, DE hours 30, DE classroom/online cost 150, archive grace 90 days, fee payee instructor, timezone America/Los_Angeles. Default lesson cost (150) and lesson completion mode / driver education switch are read only by the screen, so there is no server value for them to disagree with. Scheduling already waited for its saved values (§91). The hint also shows whenever the fee box reads 0, saved or typed.

While the school's settings are loading for the first time, the General tab shows a loading state instead of the fallbacks, so it never flashes a made-up fee. Later refreshes (after Save, tab focus, the 5-minute timer) keep the form on screen.

**2. Staging seed: `STAGING_CANCEL_FEE=0` creates no practice fee.** The seed writes its practice late-cancel fee directly, so with the fee at 0 it used to record a $0 fee owed to the instructor. It now follows §91's rule ($0 = fee off): no fee record, and the run's notes say there is no "fee owed to the instructor" to practise with. The rule is `backend/src/scripts/stagingPracticeFee.ts`. Any amount above 0 behaves as before.

**3. Edit Student guardian row on a phone.** At 375px the row's email, phone, relationship picker and Unlink overlapped and ran past the row. The row now wraps: name and contact details on top (a long email is shortened with "..."), the picker and Unlink below them, right-aligned. On a wide screen it is still one line. Layout only; nothing else changed.

Tests: TESTING.md §2.126.

---

## 93. What instructors' calendars show, keeping them current, and closing them when an instructor leaves (feat/calendar-event-content)

Both the Google Calendar sync and the ICS feed build an event with `calendarFeedService.buildLessonEventContent` (§29, §38). That function is now pure: it takes a `CalendarLessonEvent`, which is the lesson row plus pre-loaded extras. `loadCalendarExtras` loads the extras for a batch of lessons in 4 tenant-scoped queries (guardians, enrollments, the enrollments' lessons, and previous notes), so the ICS feed doesn't make one query per lesson. No migration, no new dependency.

**Event description, in order:**

```text
Student phone: (555) 601-1111
Guardian: Rosa Torres, (555) 603-2222        ← minor with a linked guardian (max 2, primary first)
Emergency contact: (555) 609-9999            ← anyone else, or a minor with no guardian linked

Lesson 3 · 4 of 6 hours done
Type: Behind the wheel
Duration: 120 minutes

Notes: <lessons.notes, the office's "Note for the instructor">
Last lesson (Dec 14, James): <that lesson's after-lesson note>
```

- **Minor** means under 18 by `date_of_birth`, judged by the school's today (`calculateAge(dob, timezone)`). An unknown date of birth counts as an adult, so it shows the emergency contact. A guardian with no phone shows the name only. The old "Parent/Guardian:" line showed `emergency_contact_phone`, which is not necessarily a parent.
- **Progress** comes from `computeStudentProgress` (studentProgressService), the same numbers as the progress card. Hours are formatted like `formatHours` (coerced, no "6.00"). "Lesson N" is the office-set `lesson_number`, left out when it is empty. A lessons-based program shows "N of M lessons done", and a finished program shows "Program completed". The old "Lesson #N of M" (`hours_required / 2`) estimate is gone.
- **Last lesson** follows the same rule as `getLastCompletedLessonNoteForStudent` (§80): the most recent completed lesson strictly before this one, by any instructor, in this school. If that lesson has no note, the line is left out. It never falls back to an older note.
- **Never on the calendar:** student record notes, other lessons' after-lesson notes, money or balances, date of birth, permit number, email. A real-database test checks the whole event text.
- **Office note box** (SmartBookingForm Confirm, LessonDetailsPanel) is labelled "Note for the instructor", with the hint "Shown on the instructor's calendar. Don't include payments or private details." The instructor's after-lesson note box (Complete dialog, Recently completed edit) says "The office and the student's next instructor see this." The texts are in `frontend/src/components/lessons/noteCopy.ts`.

**For how long an event keeps the student's details (fix/calendar-events-privacy).** The phone, the guardians or emergency contact, the pickup address and the office's note are in the event of a lesson that is booked or was given, until 90 days after it. They are not in the event of a cancelled lesson, a no-show, or a lesson of 91 days ago or more. The rest stays: the event, its time, the student's name, the progress, type, duration and last lesson.

- **One rule and one number:** `eventHasDetails` and `CONTACT_DAYS` in `utils/contactDays.ts`. `instructorStudents.ts` uses the same `CONTACT_DAYS` for a student's own page (§28). There it counts from the last lesson with the student, here from the event's own lesson. Days are the school's own.
- `buildLessonEventContent` leaves them out, so Google Calendar and the calendar link say the same. A lesson put back from cancelled to booked is written again, and has them again.
- **Events that are in Google already:** `calendarDetailsService.takeDetailsOutOfOldEvents`, once a day for every school (`jobs/calendarDetailsCron.ts`, `CALENDAR_DETAILS_CRON_SCHEDULE`, default `0 10 * * *` server time). Groups of 25, with 0.3 seconds after every event and 3 seconds after a group. It only patches the description and the place. It never makes, deletes, moves or brings back an event; one that is no longer in the calendar counts as done.
- **What is left to do is in `google_calendar_events`:** a row means that the details may be in the event; it is there before they are. Once they are out, the row goes. So a second run asks Google nothing, and a run that stopped goes on the next day. Nothing else reads that table for a decision; an event's id follows from the lesson's.
- **Google is down, busy or refuses:** that instructor's calendar is left alone until the next day, the others go on.
- Writes of one lesson's event take turns (`inTurn`), and each reads the lesson when its turn comes. So the daily job can't take out what somebody has just put back.
- **The log** has the school's id and two counts, never a name or what Google answered.
- **Not reached:** an instructor who is no longer active, or whose Google access has ended. Nothing is written there (below); the calendar is deleted when they leave.

**Keeping other instructors' events current.** A lesson's "Last lesson" and progress lines depend on other lessons. So after an after-lesson note is saved or edited (after COMMIT), and after a lesson is completed, no-showed or cancelled, `lessonService.triggerStudentCalendarResync` calls `googleCalendarSyncService.queueStudentCalendarResync(tenantId, studentId)`. That re-syncs every scheduled lesson of the student from the school's today (`tenantToday`) onwards, each to its own instructor's calendar. It is fire-and-forget: a failure is logged as a warning and never fails the request. Runs for the same student are chained in memory, so two quick saves can't overwrite each other out of order (this relies on the single backend replica). Drop student's close-out cancellations are not re-synced this way: the student has no upcoming lessons left.

**Instructor leaves.** `instructorDepartureService.closeCalendarsForDepartedInstructor` runs, fire-and-forget and logged:

- when `updateInstructor` sets a status other than `active` (`inactive`, `on_leave`, `terminated`);
- when `deleteInstructor` runs (sets `terminated`);
- when `updateUserMembership` sets a membership linked to an instructor to anything other than `active`;
- when `removeUserFromTenant` deletes such a membership;
- when `updateUserMembership` changes the role from `instructor` to another role (§95).

It revokes the ICS feed token (`calendar_feed_token = NULL`) and calls `googleCalendarService.disconnect`, which deletes the BDP calendar from their Google account. Separately, every Google write and delete now goes through `getSyncableConnectionRow`, which returns a connection only if the instructor is `active` **and** has an `active` membership. The ICS feed (`getInstructorByFeedToken`) is served only for an `active` instructor. So even a connection or feed left over from before this change, or one whose disconnect failed, never receives new lesson data. An instructor who comes back reconnects Google and makes a new feed address from My Profile.

**The calendar link (the ICS address), and who is given it (fix/team-and-calendar-answers).** Only `calendarFeedService` reads or writes `instructors.calendar_feed_token`.

- **It is not part of an instructor record.** `instructorService.toInstructor` takes the column out for everything that returns an instructor: the list, one record, `/instructors/me`, and the answers of adding and updating. For every role. A new function there that returns an instructor goes through it too.
- **`GET /calendar-feed/feed/status/:instructorId`** gives `feedUrl` to who may make a link: the office, and the instructor's own login. A viewer gets `hasCalendarFeed`, and `feedUrl` is always `null`. Another instructor: 403, as before.
- **Everybody gets a new link, once.** Migration `020_renew_calendar_links.sql` sets the column to `NULL` for all instructors, and changes nothing else, also not `updated_at`. The old address answers 404. The instructor makes a new one on Profile ("Make my link"), or the office in the instructor's window ("Enable Calendar Sync"), and it goes in the calendar app again. Google Calendar sync is not touched.

**Link to the lesson: not added.** No frontend route opens a single lesson. `/lessons` opens its panel from in-page state, and instructors only have `/my/today`. As asked, no route was built for this.

Tests: TESTING.md §2.127.

---

## 94. @bsv/sdk 4 and dotenv 18 (chore/deps-bsv-dotenv)

Replaces Dependabot #122 and #123. No migration, no new dependency, no change to walletService or treasuryService.

**@bsv/sdk 1.10.4 → 4.3.0.** This fixes the moderate advisory that `npm audit` reported. BSV stays disabled (`BSV_ENABLED=false`, `NoopLedgerService`). Only `walletService.ts` imports the SDK, and `treasuryService.ts` reaches it through walletService. It uses `PrivateKey`, `PublicKey.toAddress`, `Transaction`, `P2PKH`, `Script.fromASM`, `SatoshisPerKilobyte` and `ARC`. None of these changed in a way our code notices: tsc is clean with no edits, and an offline `sendSats` builds the same payment + OP_RETURN + change transaction, whose signature the SDK's interpreter accepts. Changes worth knowing:

- SDK 4 requires Node 22 or newer (we run 24). It ships CommonJS and ESM builds. Production (`node dist/index.js`) uses the CommonJS one.
- The SDK's default ARC HTTP client now uses `fetch` in Node. 1.x used Node's `https` module, and its ESM build (the one vitest loads) had no HTTP client at all.
- `Script.fromASM` refuses empty tokens (double spaces). Our memo script is single-spaced.
- A 2xx ARC answer with a failure status (REJECTED, DOUBLE_SPEND_ATTEMPTED, ...) is now returned as a failure. `sendSats` ignores the broadcast result either way (Found, not fixed, in the PR).

**dotenv 16 → 18.** From 17 on, `config()` prints "◇ injected env (N) from .env" unless `quiet` is set. In 18 it goes to stderr, and it also prints when there is no `.env` file, as on Railway. The line names no variables, but every call (`config/env.ts`, `config/database.ts`, the two scripts, the six `database/*.js` tools, the test setup) now passes `quiet: true`, and `dotenvQuiet.test.ts` checks every call. A missing `.env` is still returned as an error, never thrown, so production reads its variables from the host as before. Also removed in 18, and unused here: `.env.vault` support and `-r dotenv/config` preloading.

**Dependabot:** the `/backend` npm entry ignores semver-major updates of `express` and `@types/express` (OPERATIONS §11.1).

Tests: TESTING.md §2.128.

---

## 95. Calendar follow-ups to §93, and one log line per request (fix/calendar-followups-log-noise)

No migration, no new dependency (`morgan` and `@types/morgan` were removed).

**1. A role change away from instructor closes their calendars.** `userService.updateUserMembership`: when the membership's role was `instructor` and is now anything else (staff, admin, viewer...), `closeCalendarsForDepartedInstructor(instructorId, tenantId, 'role_changed')` runs, the same non-blocking path as a departure (§93): the ICS feed token is revoked and `googleCalendarService.disconnect` deletes the BDP calendar from their Google account. The instructor record linked before the change is the one closed. The Team page sends only `{ role }`, so the link stays. Changing *to* instructor does nothing automatically: the instructor connects Google and sets up a feed from My Profile. A change between two other roles does nothing, even for a member linked to an instructor record.

**2. Moving a lesson refreshes the student's other events.** `lessonService.updateLesson` calls `triggerStudentCalendarResync` (§93) when `lessonWasMoved`:
- the date, start time or end time differs from the stored value, or the instructor differs;
- times are compared to the minute ("13:00" = "13:00:00"), the date as stored text;
- SmartBookingForm's reschedule sends every schedule field, changed or not, so a field merely being present is not a move;
- a details edit (LessonDetailsPanel: type, cost, pickup, vehicle, note, lesson number) re-syncs only the lesson itself, as before.

The moved lesson syncs as before. A change of instructor already removed the event from the old instructor's calendar and created it on the new one (`removeLessonEventFromInstructorCalendar` + `syncLessonToGoogle`, each to its own calendar, with mapping rows keyed by lesson and instructor). That path was checked and had a test already. Now the student's other events are re-synced as well.

**3. Logging: one line per request** (`middleware/loggingMiddleware.ts`, first middleware in `app.ts`). It is written on the response's `finish`, or on `close` if the client left first; a `logged` guard makes it once.

| Status | Level | Line |
|---|---|---|
| below 400 | info | `HTTP Response`: method, path, status, duration, `userId` and `tenantId` when signed in |
| 400-499 | warn | the same, plus `reason` (the AppError's message, or the HTTP status text), no stack |
| 500 and above | warn | the same; the error itself is errorHandler's `Unhandled error` line at **error** level, with the stack |
| slower than 1 s | at least warn | `slow: true` on the same line (the separate slow-request line is gone) |

- **The double "HTTP Response":** the old middleware wrapped both `res.json` and `res.send`, and Express's `res.json` calls `res.send`, so every JSON response was logged twice. Also gone: the `HTTP Request` line on arrival, `morgan`'s access line, and `errorLoggingMiddleware` (an error-level `API Error` line with the redacted body for every refusal). So each request is now one line instead of four or five.
- **A duplicate is a 409 in words** (fix/clear-errors): `utils/duplicateMessages.ts` has one sentence for each unique index a person can run into: an instructor's email, a license plate, a guardian already linked, a second active driver training program. `errorHandler` uses it for every route. Any other unique index stays a 500: add its sentence there. Test: `duplicateMessagesRealDb`.
- **Client errors aren't errors.** `errorHandler` puts a 4xx's reason on the request's line (`setLogDetails`) and logs only a 5xx itself. `logger.error` writes an error that carries a 4xx status (an AppError's `statusCode`, body-parser's `status`) as a warn line with its status and no stack, so a service that logs a caught `AppError(404)` no longer produces an error.
- **Stacks:** real errors (error level) now keep their stack in every environment. It used to be dropped outside development, and the stack shown in production came from errorHandler's multi-line `console.error`.
- **Never written:** request bodies, headers, query strings (`logPath` drops them; Google's OAuth callback carries `code` and `state` there, which `morgan` used to log), and the ICS feed token (`/calendar-feed/[redacted].ics`). `userId` and `tenantId` come from the verified session (`req.user`, `req.tenantId`), never from the client's `X-Tenant-ID` header.
- **Sign-in:** `POST /auth/login` names its line `Sign-in failed` (warn) or `Signed in` (info), with the email masked by `utils/redact.ts maskEmail` (`j***@school.example`). Never the password. A refusal by the sign-in rate limit (429) comes before the controller, so it is a plain warn line with `reason: "Too Many Requests"`.
- The ICS feed route's own `console.error` now goes through errorHandler (a 500 in the JSON envelope, logged once with the stack).

**4. Port in use.** `index.ts` prints `utils/portInUseMessage.ts`: the port, and "stop that process, or set PORT to a free port". It no longer suggests the Windows-only `taskkill /F /IM node.exe /T`, which also ended every other Node process on the machine.

**5. `tools/local-env.js` is quiet.** It loads dotenv by path (`require(path.join(..., 'dotenv'))`), which `dotenvQuiet.test.ts`'s call finder missed. It now passes `quiet: true`, and the finder also matches dotenv loaded by path (§94).

Before/after log samples (production mode) are in the PR. Tests: TESTING.md §2.132.

---

## 96. TypeScript 6, backend and frontend together (chore/typescript-6)

Replaces Dependabot #138 (typescript 5.9.3 → 6.0.3, backend only). Both packages are now on `typescript` ^6.0.3. TypeScript 6 is the last version with the JavaScript compiler API, and the bridge to 7 (the native compiler, §11.1's ignore). Everything 6 reports as deprecated is fixed, not silenced: there is no `ignoreDeprecations` anywhere. No migration, no new dependency.

**Why #138 failed:** `tsc` stopped with `TS5107: Option 'moduleResolution=node10' is deprecated and will stop functioning in TypeScript 7.0`. The backend's `"moduleResolution": "node"` is that option.

**Backend (`backend/tsconfig.json`):** `"moduleResolution": "bundler"` replaces `"node"`, and `"module"` stays `"commonjs"` (TypeScript 6 allows this pair). The emitted JavaScript is unchanged: built from the same sources, all 284 `.js` and `.d.ts` files are byte-identical to TypeScript 5.9's. The source maps match apart from their recorded source path.

`"module": "node20"` (or `nodenext`) was tried and rejected. It makes TypeScript treat our `await import('../x')` calls as real ES-module imports: they would need `.js` extensions and would load differently at runtime, for 40 errors and a changed build.

**Frontend (`frontend/tsconfig.json`):**
- `baseUrl` removed (`TS5101`: deprecated in 6, gone in 7). `paths` (`"@/*": ["./src/*"]`) resolves from the tsconfig's own folder without it. Vite and Vitest set the same `@` alias themselves, so the bundle doesn't depend on it.
- `"types": ["node"]` added. TypeScript 6 no longer loads every installed `@types/*` package (`types` now defaults to `[]`). Tests use `process` and `node:fs`, which `@types/node` provided implicitly until 5.9. The backend already listed it.
- The build's JS and CSS are byte-identical to main's. `index.html` differs only in a Windows checkout's line endings.

**Tools that use TypeScript:**
- **typescript-eslint** 8.76 (peer `>=4.8.4 <6.1.0`) accepts 6.0.3. Lint is clean in both packages with the same warning counts.
- **ts-node** 10.9.2 works:
  - `npm run dev` (nodemon → `ts-node src/index.ts`, type-checked) starts and answers /health;
  - `ts-node --transpile-only` (seedGuard's run of `seedLocalTestData.ts`) passes in the suite.
  - The seed and staging scripts run from `dist` (plain `node`).
- **Vite, @vitejs/plugin-react and Vitest** don't type-check with TypeScript (esbuild strips types), so they're unaffected.

Tests: TESTING.md §2.133.

## 97. Certificate completion dates are the school's day (fix/certificate-completion-dates)

**The bug:** `enrollments.completed_at` is a `timestamp without time zone` holding UTC. Three certificate reads used its UTC day, not the school's day. A Los Angeles completion at 5:30 PM on 2026-12-21 is stored as `2026-12-22 01:30`, so the app showed December 22:
1. `certificateService.getAwaitingCertificateWorklist` returned the raw `completed_at`. The Certificates page sliced it to 10 characters for "Completed ..." and for the record form's default issue date.
2. `getDeReadyForIssuanceWorklist` returned the raw `completed_at` as `readyAt`, sliced the same way.
3. `getCertificateDetail` passed `completed_at` to `formatWallClockDate`, which read UTC parts. That is the "Completed" date on the viewed and printed certificate.

Under a Node process zone east of UTC, the certificate's `issue_date` and `date_of_birth` also printed one day early: a `date` parsed by pg is local midnight, and the formatter read its UTC parts.

**What changed (display and defaults only; no migration, no stored record touched):**
- **Both worklists** return the school's day as `YYYY-MM-DD` text: `tenantLocalDateSql('e.completed_at', $tz)` (§ Tenant Timezone Authority), never parsed into a JS `Date`. `completedAt` / `readyAt` are now `string | null` in the backend and frontend types. Null appears only for a legacy row marked completed with no `completed_at`; the page then shows no date and leaves the issue date empty.
- **The attendance-complete DE row's** `readyAt` is the last attended `session_date` as text (a plain date, never shifted). If none is found, the fallback is the school's today (`tenantToday`), no longer the server's `new Date()`.
- **The certificate detail** reads `issue_date::text`, `date_of_birth::text` and the school's day of `completed_at`. `formatWallClockDate` now formats `YYYY-MM-DD` text by pure string work: "December 21, 2026", the same format as before.
- **The Classroom page's completed online list** (`classroomService.getOnlineDeCompleted`, display only) returns the school's day the same way.
- **Order is unchanged:** both lists still sort by the real completion time, not the day. The BTW list keeps `ORDER BY e.completed_at`. The DE list sorts by the completion instant (`completed_at AT TIME ZONE 'UTC'`, a timestamptz). An attendance-complete row has no completion time, so it sorts at the start of its school day in the school's zone. The list therefore always reads in the order of the dates it shows.
- **The BTW list's under-18 check** is now computed in SQL: `EXTRACT(YEAR FROM age(<school's completion day>, date_of_birth))`. It gives the same answers as the old `calculateAge(dob, tz, completedAt)` (a birthday on the school's completion day counts; leap-day birthdays and a missing date of birth behave as before). It no longer depends on the Node process's zone, which `calculateAge`'s date-only parse does.
- **Tenant scoping** in the touched queries: the student, certificate, cohort, lesson, session, enrollment and instructor joins now also match `tenant_id`. Rows can't change; the joins were already reached through tenant-owned ids.

**Not changed:** `completion_hash`, the fingerprint, how `completed_at` is written, and every stored certificate. Certificates already recorded keep their saved `issue_date`.

**Found, not fixed (same cause):**
- `studentService` archive-ready list. These drive archive rules, so they were left alone:
  - line ~1856: the inactivity clock for a BTW enrollment with no permit expiry and no completed lesson starts from the UTC day of `completed_at`. An evening completion becomes archive-ready one day late, and the next day is shown as its reason date.
  - line ~1869: the DE year-end rollover uses the UTC year. A DE completed on the evening of December 31 (after 4 PM in Los Angeles) counts as the next year and becomes archive-ready a full year late.
  - line ~1874: the `de_year_end` reason date is the UTC day. Left as it is so the shown date agrees with the year that rule used.
- `StudentModal.tsx` ~3375: the student record's own "Record certificate" form pre-fills the issue date from `new Date(completedAt).toISOString()`, the UTC day. The enrollments endpoint carries no school's day, and adding one reorders queries that many mocked tests queue by call order. It is left for its own change. **Fixed by fix/student-record-certificate-date, below.**
- `calculateAge` / `parseTenantDateOnly` (`parseISO` of a date-only string is local midnight) are off by one day when the Node process runs east of UTC. Production runs `TZ=UTC`, so there is no effect today. Shared helpers, not touched.

Tests: TESTING.md §2.134.

### 97.1 The student record's "Record certificate" form (fix/student-record-certificate-date)

**The bug:** on the student record's Enrollments tab, "Record certificate" pre-filled the issue date with `new Date(enrollment.completedAt).toISOString().slice(0, 10)`, the UTC day. A 5:30 PM completion in Los Angeles on December 21 pre-filled December 22. It is the same bug as the Certificates page above, on a different screen.

**What changed (default issue date only; no migration, no stored record touched):**
- `enrollmentService.getEnrollmentsForStudent` (behind `GET /students/:id/enrollments`, and the enrollments inside `GET /students/:id`) adds one field to each row: `completionDate: string | null`. It is the school's day of `completed_at` as `YYYY-MM-DD` text, from `tenantLocalDateSql('completed_at', $3)` with the tenant's resolved zone. It is null when `completed_at` is null (not completed, or a legacy row marked completed with no time).
- `completedAt` and every other field, the row order (`ORDER BY created_at ASC`) and the `tenant_id` filter are unchanged.
- The function now reads tenant settings **before** its SELECT (it needs the zone) and passes them on to `attachProgressAndPayments`, which no longer reads them a second time. For a student with enrollments the number of queries is the same; only the first two swap. A student with none now costs one extra settings read.
- `StudentModal` pre-fills the issue date with `completionDate` exactly as sent, or leaves it empty when it is null. The browser no longer works out a day.
- Types: `completionDate?: string | null` on `Enrollment` in both packages. It is optional because only this read path attaches it (`getEnrollmentById`, the reopen response and others do not).
- Instructors: `enrollmentForInstructor` is a whitelist, so instructors do not get the new field. They cannot record certificates.

**Not changed:** `completed_at`, `completion_hash`, every stored certificate and its `issue_date`, and permissions.

**Found, not fixed (a real timestamp read as its UTC day in the browser):**
- `Students.tsx` ~642: the "new this month / last month / same month last year" counts take the day from `createdAt` with `split('T')`. A student added after 4 PM (PST) or 5 PM (PDT) in Los Angeles on the last day of a month counts as next month's.
- `Students.tsx` ~661: "Completed this month" takes the day from `updatedAt`, not the completion. Any later edit to the student moves the completion into the month of the edit. An edit on the evening of the last day of a month also lands in the next month (UTC day).
- `InstructorModal.tsx` ~54: a new instructor's default hire date is `new Date().toISOString()`, the UTC day of now. After 4–5 PM in Los Angeles it pre-fills tomorrow. It should come from `tenantNow.today`.

**Found, not fixed (display, seen in the click-through):**
- `EnrollmentSubPanel.tsx` ~222: the "Certificate issued" badge's tooltip prints the raw `issueDate` the API sends for a DATE column (`issued 2026-12-21T00:00:00.000Z`). The day is right but the text is not friendly.
- `EnrollmentSubPanel.tsx`, enrollment row header at 375 px: for a completed enrollment awaiting a certificate, the status badges ("completed", "Awaiting certificate") overlap the Reopen and Record certificate buttons. The row doesn't wrap. The buttons still work.

Tests: TESTING.md §2.135.

## 98. Payments "All Time" really is all time (fix/payments-all-time)

> The page itself is **§136** now. What this § says of amounts and of the server still holds.

**The bug:** on the Payments page, a period without both dates quietly became this month.
1. `PaymentPeriodSummaryPanel`: the All Time chip carries no dates, so the request fell back to this month's. The chip said All Time and the totals were this month's.
2. The CSV export had the same fallback. All Time downloaded one month, under a file name with that month's dates.
3. Custom with one date filled mixed that date with a month boundary. A start after this month's end made the server answer 400.
4. When the summary request failed, the cards showed `$0.00`.

**Server.** `GET /payments/period-summary` and `GET /payments/export` accept `?all=true`, meaning no date limits, as well as `?start=&end=`:

| Request | Answer |
|---|---|
| `start` and `end` | the dated period, as before |
| `all=true` | all time |
| no dates, or one date | 400, as before |
| `all=true` with `start` or `end` (even an empty one) | 400 |
| any other value of `all` (`yes`, `false`, empty, sent twice) | 400 |

- The check is `validateDateRangeOrAllQuery` in `middleware/validate.ts`. Leaving the dates out never means "everything": it has to be asked for.
- `getPaymentPeriodSummary` and `getPaymentsForExport` take `start`/`end` as both dates or both `null`. With both `null` they run the same queries without the date conditions. There is no far-away stand-in date. One `null` and one date is refused.
- The rules are the dated ones: Collected is the gross of `confirmed` payments; Refunded is every refund and void plus legacy `status = 'refunded'` payments; pending and failed payments count in neither. So All Time equals the sum of any set of periods that covers every record.
- The response's `start` and `end` are `null` for all time (`string | null` in both packages' types). Nothing in the frontend reads them; the backend controller uses its own `start` for the CSV file name.
- `outstanding` and `paidNotYetScheduled` never depended on the period and still don't.
- The export's file name is `payments-all-time.csv`. Dated names are unchanged.
- Roles, tenant scoping and the route role matrix are unchanged.

**Frontend.**
- `utils/paymentPeriod.ts` (`resolvePaymentPeriod`) decides what the filter asks for: all time, a complete pair of dates, or nothing yet. The totals and the export both use it, so they can't cover different periods.
- All Time calls `paymentsApi.getAllTimeSummary` / `exportAllTimeCsv`. These are separate methods, so a missing date can't turn into `all=true`.
- Query keys: `['payments', 'period-summary', start, end]` for dates, `['payments', 'period-summary', 'all-time']` for all time.
- Custom with a missing date sends nothing, shows "Choose a start and end date" in place of the cards, and turns Export CSV off. An end before the start does the same with "The end date is before the start date".
- A failed summary shows "Could not load the payment totals." with Retry in place of the cards. An amount is shown only from an answer the server gave; until then it is a dash. A real zero shows `$0.00`.
- A failed export shows the existing error toast.
- The page still opens on This Month. That default is now worked out from `tenantNow` instead of starting at All Time and switching, because All Time is now a real request.

`DateRangeFilter` itself is unchanged, so the Lessons page is unaffected. "Net collected this month" is unchanged.

**Found, not fixed:**
- **A legacy payment with `status = 'refunded'` makes Net too low by its full amount.** It is counted in Refunded but not in Collected (which takes `confirmed` only). Measured: an $80 legacy refunded payment on its own gives Collected $0.00, Refunded $80.00, Net -$80.00. The money came in and went back out, so the true net is $0.00. The period holding that payment's `date`, and All Time, are each low by $80.00, on screen and when adding up the CSV. "Net collected this month" and the Dashboard's Revenue This Month use the same figures, for a legacy row dated in their month. Refunds made since migration 007 are not affected: their payment stays `confirmed`, so it is in both. Balances are not affected.
- "Net collected this month" still shows `$0.00` when its own request fails. The Payments period totals above it now show the error.
- `DateRangeFilter` at 375 px: with Custom selected, the end date runs past the card's edge and the clear (X) button is off screen. The Lessons page uses the same component.
- `WhoOwesYouList` at 375 px: the row's text is squeezed into a narrow column under the badge and button.

Tests: TESTING.md §2.136.

---

## 99. New shared look, light and dark (redesign PR 1)

**Main buttons use `action`, never `primary`.** They are near-black in light mode and near-white in dark mode at every school. The school color (`tenant_settings.primary_color`, default `#3B82F6`) is the accent: links, selected items, soft tints, focus rings and the glow behind the page. Status colors (success, warning, danger, info, terracotta, gold) never follow it.

**Why:** white text on the raw color failed contrast (3.68:1 on the default blue, 3.77:1 on Emerald), and as text on a dark card Midnight (`#1E40AF`) was about 1.7:1.

**Which class to use:**

| Tailwind name | What it is | Use it for |
|---|---|---|
| `action` / `on-action` | near-black / white; swapped in dark | the main button. `common/Button` does it for you |
| `primary` | the school color's readable shade for the current mode | words, icons, borders, focus rings. Never a fill under white text: in dark mode it is a light shade |
| `accent-soft` | the school color's tint | selected tabs, days and chips, avatars, step circles; `text-primary` goes on it |
| `accent-raw` | the school color as picked | decoration only: the first page glow (§103), the sign-in gradients. Never behind or as words that rely on it |
| `status-{success,warning,danger}-strong` / `on-status-*-strong` | green, amber or red with the words that go on it | a solid button, badge or icon tile in a status color. Hover is `hover:brightness-90`, never a fixed shade |
| `status-{success,warning}-bar` | green or amber for a thin bar, 3:1 on a card | bars without words (§105). Never words: those need 4.5:1 |
| `status-*`, `gold-*` | fixed | anything that means a status. Words in an info box are `text-status-info-text`, not `text-primary` |

**Tokens** (`index.css`; each has an `-rgb` companion):

| Tailwind name | Light | Dark |
|---|---|---|
| `appbg` | `#f4f6f9` | `#0a0e17` |
| `surface` | `#ffffff` | `#151b28` |
| `surface2` | `#f1f5f9` | `#1b2333` |
| `surface3` | `#e2e8f0` | `#263043` |
| `edge` | `#e6eaf0` | `#263043` |
| `edge-strong` (control borders, 3:1 on `surface`) | `#7f8b9d` | `#64748b` |
| `tx-primary` | `#0b1220` | `#f1f5f9` |
| `tx-secondary` | `#4b5768` | `#a9b6ca` |
| `tx-muted` | `#556276` | `#94a3b8` |
| `action` | `#0b1220` | `#f8fafc` |
| `on-action` | `#ffffff` | `#0b1220` |
| `status-success-strong` | `#166534` | `#4ade80` |
| `status-warning-strong` | `#92400e` | `#fbbf24` |
| `status-danger-strong` | `#991b1b` | `#f87171` |
| `on-status-*-strong` | `#ffffff` | `#0b1220` |
| `status-success-bar` | `#159447` | `#4ade80` |
| `status-warning-bar` | `#c27803` | `#fbbf24` |

(The four `strong` rows and the two `bar` rows exist only as `-rgb` tokens.)

**Never put white words on `bg-status-*-text`.** Those are word colors and turn light in dark mode: the Dashboard's "Complete" was 1.4:1. The older `status-*-solid` tokens are a different thing: one fixed shade in both modes, for dots and bars of the calendar, never behind words.

**The accent rule** (`utils/accentColor.ts`, pure):

| | `soft` | `text` |
|---|---|---|
| light | 16% color + 84% `#ffffff` | HSL lightness lowered, hue and saturation kept, until 5:1 on `soft` |
| dark | 26% color + 74% `#151b28` | HSL lightness raised until 5:1 on `soft` |

A missing or invalid color counts as `#3B82F6`. Only `#RRGGBB` is valid.

**Applying it.** `applyAccent()` (`utils/applyAccent.ts`) is the only place the color reaches the page. Since §100 only `utils/myLook.ts` calls it, with the person's own color or the school's; `TenantContext` just reports the school color. It writes both modes' shades onto `<html>`, and the CSS picks the pair for the current theme. So a theme switch runs no code for the accent, can't flash the old shade, and doesn't depend on ThemeProvider sitting outside TenantProvider. `index.css` holds the default color's shades for signed-out pages. `.accent-scope` lets one part of a page show another color (the Branding preview).

**Buttons.** `common/Button` is a pill in every variant. Both sizes are at least 44px tall on every screen, with text of 15px; `sm` only takes less width (§134). The focus ring is the readable shade with a gap in the surface color.

**Form boxes.** In dark mode a base rule in `index.css` gives inputs, selects and textareas the `surface` color, in place of the browser's grey. It is written with `:where()`, so it has no weight and any `bg-*` class wins (the payment amount stays `bg-transparent`). Checkboxes, radios, color pickers, sliders, file inputs and disabled fields are left to the browser. Light mode has no such rule.

**Page glow.** Replaced by two glows whose strength is worked out per color: §103.

**Printing.** The dark tokens sit inside `@media screen`, so paper always gets the light tokens on white. The certificate, payment receipt and DL 803 say the same words in the same places as before.

**School color setting.** `PUT /tenant/settings` answers 400 unless `primaryColor` is `#RRGGBB` (`validateHexColor` in `middleware/validate.ts`). Absent or `null` means unchanged. The route is still owner-only and tenant-scoped. Settings > Branding keeps Save off while the code is incomplete and says why beside the field. A bad color already stored shows as the default and can be replaced.

Tests: TESTING.md §2.137.

## 100. My look: each person picks light or dark and their own color (redesign PR 2)

Every signed-in role chooses, for themselves only: **Light, Dark or Match my device**, and **School color, one of the six presets, or any color**. It is kept in this browser and never sent to the server. No backend change.

**Storage** (localStorage):

| Key | Holds |
|---|---|
| `my_look:<user id>` | `{ "mode": "light" \| "dark" \| "device", "color": "#RRGGBB" \| null }`. `null` is School color. Absent until the person chooses something |
| `my_look_last_person` | the user id last signed in here, for the reload below. Removed on sign-out |

- Each field is checked on read. A bad one falls back on its own (Match my device, School color) and the good one is kept.
- The old `theme` key is deleted on load and not converted: the app wrote it even when nobody chose, so it can't be told from a choice. Everyone starts on Match my device.
- If the browser refuses the save, the choice is held in memory for that person until the page is closed, and the card says so instead of "Saved".

**One place decides.** `utils/myLook.ts` holds the look and is the only caller of `applyAccent()` and the only writer of the `dark` class. The final color is the person's, else the school's, else `#3B82F6`. Others only report to it: `AuthContext` who is signed in, `TenantContext` the school color (on load, on focus and every 5 minutes), the card and the header button a choice. So a background refresh can't overwrite a personal color. It is a plain module, read with `useMyLook()`, because `ThemeProvider` sits outside the auth and tenant providers.

**Changing person without a reload.** `AuthContext` reports the new person in a layout effect, before the paint, and the school color goes back to the default until the new person's settings arrive. `TenantProvider` ignores an answer that comes after its person signed out, and is keyed by user id, so signing up while signed in doesn't keep the last school's settings.

**No flash on reload.** Two steps, both only if there is still a session token:
1. `public/look-start.js`, a blocking script in `<head>`, sets light or dark before the first paint. It is a file because the CSP allows no inline script (§79). It repeats a few lines of `myLook.ts`; `lookStart.test.ts` keeps the two in agreement.
2. `ThemeProvider` starts `myLook.ts` on its first render with the last person's look, color included, while the sign-in check runs.

The school color itself is not remembered, so someone on School color still sees the default blue until the settings load, as before.

**Printing** uses the light tokens (§99) and the **school's** color, never a personal one: a receipt goes to a customer. `applyAccent()` writes the pair `--accent-print-*` for this.

**Card.** `components/profile/MyLookCard.tsx` on `/profile`, below "Your details": two native radio groups and a color picker, each choice saved at once. The account menu's "My look" goes to `/profile#my-look`; `ProfileRoute` scrolls to it and moves focus to its heading. An instructor's goes to `/my/profile#my-look`, which opens it in a window (§28). The account menu and the phone sheet (§103) have a one-tap light/dark switch: the same setting as the card.

**Branding** (§99) stays owner-only and sets the starting color. The presets are shared (`utils/colorPresets.ts`). If the owner has a color of their own, the success message says their own screen keeps it.

Tests: TESTING.md §2.138.

## 101. One browser, two people: no wrong identity, no leftover data (fix/shared-browser-session)

Frontend only. The server stays the only authority on who may do what; this section is about a browser that several people use.

**Before:**
- The session token is in localStorage, which every tab shares. When B signed in from tab 2, tab 1 still showed A but sent B's token: A's clicks were saved as B's.
- The React Query cache was never cleared and its keys (`['students']`, `['payments']`) name no person or school. After a sign-out and sign-in without a reload, the next person could see the last person's data, for as long as their own request was loading or refused.

**Whose tab it is.** `api/tabSession.ts` remembers who the tab opened for: the user id and school id read from the token, in memory. The token itself is not kept there. The ids are read without checking the signature, only to notice a change. The same person's newer token has the same ids, so signing in again or changing a password interrupts nothing. The same person at another school is a change.

**The check** (`checkTabSession()`) compares that with the stored session. It runs:
- in `api/client.ts` **before every signed-in request**. This is the one that counts: it needs no event;
- before any answer is used;
- on `storage`, `focus`, `pageshow` and `visibilitychange` (`watchTabSession()`).

| The stored session is | What happens |
|---|---|
| the same person and school | nothing; the request carries the stored (newest) token |
| someone else's, or another school's | nothing is sent. `SharedBrowserGuard` takes the page out and shows "Someone else signed in on this browser" |
| gone | nothing is sent. The tab signs out with the usual "Your session ended" (§64) |

**The message** replaces the page instead of lying over it, so nothing behind can be clicked, tabbed to, read aloud or printed. It names no one and has one button, which gets the focus. It stays until that button is pressed, even if the first person signs in again elsewhere. The button goes to `/` and reloads: the old address and its history entry may point at the last person's student.

**Requests without a session.** Sign-in, sign-up, the sign-up code check and invite lookup carry no token. Accepting an invite carries one only if someone is signed in on this tab. So a wrong password on a sign-in page can't sign out the person in another tab.

**A 401** clears the stored session only if it is still the token that request used. If the same person has a newer one, the request is repeated **once** with it: the server refused the first, so nothing was done twice. It is never repeated for anyone else. Logout, the change-password answer and its put-back after a wrong password also leave another person's session alone.

**When a tab changes hands** (sign-out, ended session, someone else, sign-in, sign-up), `handOver()` runs before anything is drawn:
- React Query is emptied: data, loads, retries, and saves still waiting for a connection;
- reads in progress are cancelled. A save already sent is left to finish as its own person: cutting it off would not undo it;
- an answer to an older request **never arrives** at the code that asked. Not even as an error: that could show an alert, or send a follow-up request as the next person.

**The rest of what a browser keeps:**

| What | Where | Decision |
|---|---|---|
| React Query cache | memory | cleared, as above |
| Page state: forms, search text, drafts, toasts | React state | goes with the page. No draft or search text is stored anywhere |
| School settings, name and color | `TenantContext`, `myLook.ts` | already dropped (§100) |
| Browser tab title (school name) | `document.title` | reset when the school closes |
| Page to return to after sign-in | router state | only for the person who was on it (`fromPerson`); an invite or a link opened signed out still works for anyone |
| `lessons-calendar-instructor-filter` (an instructor's id) and every other `useSessionState` key (view modes, tabs, status filters, `profile-name-banner-dismissed:<id>`) | sessionStorage | cleared when a **different** person or school signs in on the tab, also over a reload. The same person keeps them |
| `students_view` (`cards` or `list`, §108) | localStorage | stays: how the page looks, no one's data |
| `tab_last_person` | sessionStorage | new: `<user id>\|<school id>`, no token. What the row above compares with |
| `session_ended_notice` | sessionStorage | stays: one flag, shown once, names no one |
| `auth_token`, `tenant_id` | localStorage | the session itself |
| `my_look:<id>`, `my_look_last_person` | localStorage | stay, per person (§100) |
| Unsaved looks (`myLook.ts`) | memory | stay, kept by person |
| `todaysScheduleWidgetCollapsed`, `dashboard_getting_started_dismissed` | localStorage | stay: one yes/no each, no one's data |
| `notification_settings` | localStorage | stays: on/off switches, written and never read back |
| `stagedGuardianKeySeq` (`StudentModal`) | memory | stays: a counter |

**Limits.** A tab still running the version from before this change is not protected until it is reloaded.

Tests: TESTING.md §2.139.

## 102. Pickup ZIP: read the ZIP, not the street number (fix/pickup-zip)

Scheduling suggestions only. This changes how instructors are **ranked and labeled** ("Travel distance", "coming from"), never which times are offered. No migration, no stored data changed.

**Before:**
- `extractZipCode` took the **first** 5-digit number. "12345 Poway Rd, Poway, CA 92064" gave 12345; "10500 Main St, San Diego, CA" gave 10500. On the server this is where an instructor is "coming from" after a lesson (`findRankedAvailableSlots`); in the booking wizard it is the ZIP the search uses.
- `calculateProximityScore` had no neighbors for San Diego: 91950 (National City) and 92101 (San Diego) scored 30, "different, not adjacent".
- In the wizard, editing the pickup address to one with no ZIP kept the ZIP read from the **previous** address.

**Which number is the ZIP** (`utils/zipCode.ts`, backend and frontend). First hit wins:

| | Rule | Example |
|---|---|---|
| a | the whole text is a ZIP, with or without `-1234` | `91950-1234` → 91950 |
| b | straight after `CA` or `California`, with or without a comma | `…, CA, 92064` → 92064 |
| c | at the very end, allowing `-1234` and a trailing `USA` / `United States` | `…, Poway 92064, USA` → 92064 |
| d | the last 5-digit number from 90000 to 96199 that is not the first thing in the text | `342 Test Ave 91950, front gate` → 91950 |
| e | otherwise none | `10500 Main St, San Diego, CA` → none |

A number at the start followed by a street name is a street number, never a ZIP. In (c) and (d) a number right after Suite/Ste/Apt/Unit/Room/Bldg/Box/Space/Lot/# is a unit, never a ZIP. When there is none: the server falls back to the instructor's home ZIP (as before); the wizard falls back to the student's saved pickup ZIP, then home ZIP, then none.

**Neighbors.** SD_NORTH (919), SD_CENTRAL (920) and SD_SOUTH (921) are neighbors of each other, both ways (score 50). SD_EAST (922) is unchanged. No region renamed, no score value changed; every other pair scores exactly as before.

**The wizard** (`SmartBookingForm`). `resolvePickupZip(address, student)` in `utils/studentPickupAddress.ts` is the one rule: the address's ZIP, else the student's saved pickup ZIP, else their home ZIP, else none. It is recomputed from scratch on **every** address change (`index.tsx`), and used when a student is picked or given. With no ZIP nothing is searched, and the form says what is missing (§117).

**Two copies.** `backend/src/utils/zipCode.ts` and `frontend/src/utils/zipCode.ts` keep `extractZipCode`, the region table and `calculateProximityScore` identical. `backend/src/__tests__/zipCodeParity.test.ts` loads both and runs one address table and every prefix pair through each. Addresses are never logged.

Tests: TESTING.md §2.140.

## 103. The app frame: rail, bar, More, sheet, titles, font (redesign PR 3)

Frontend only. The wide sidebar, the top header, the phone drawer and the instructor tabs are gone. Everyone gets one frame, `components/layout/AppLayout.tsx`; `InstructorLayout` is the same component.

**One list of pages.** `nav.ts` holds every link with its group, roles, tenant types and feature flag, unchanged from the old `Sidebar.tsx`. `frameNav()` turns it into `main` (always in view) and `rest` (More, or the sheet). It only decides what to *show*; `App.tsx` still decides what may be *opened*. Add a page there and it appears in both menus.

| | 1024px and up | below 1024px |
|---|---|---|
| Menu | glass rail (`NavRail`): Home, Lessons, Students, Payments, Certificates, Approvals (count), More | glass bar (`BottomBar`): Home, Lessons, Students, Payments, Book |
| Everything else | More: a glass panel with the old group names and the school's name and logo | the glass menu behind the avatar (`AccountSheet`, a `FloatingCard`); the phone's Back closes it |
| Account | avatar at the bottom of the rail, menu opens upward | avatar at the top right of the page; a dot when approvals wait |
| Instructor | Today, Students, Certificates (when on), Profile | the same four; no Book, no More |
| Viewer | Home, Certificate stock (when on); no More | the same; no Book |

- Only one of the two menus is ever in the page (`useMediaQuery('(min-width: 1024px)')`), so nothing is announced twice. `<main>` keeps its place in both, so turning a tablet does not restart the page.
- **Book** opens `SmartBookingForm` (§117) over the current page, for owner, admin and staff. Once a lesson is booked that page is at its start (§120).
- The bar goes away while the on-screen keyboard is open (`useKeyboardOpen`: a text field has focus **and** the visible part of the screen shrank).
- **Bell:** Notifications is under More. The bell is gone for instructors and viewers: the page it led to sent both of them back.
- "Add New Account" and the account switcher are gone: they only wrote to the console.
- Light/dark in the account menu and the sheet is the same setting as My look (§100).

**Stacking and scrolling.** The rail and bar are `absolute` in the shell at `z-30`; dialogs, the sheet and toasts are `z-50`; the TEST bar is `z-[100]` and the shell starts below it (§88). `<main>` is still the one scroll area (§63). Below 1024px `.frame-main` ends with 108px plus the safe area, so the last row clears the bar, and `scroll-padding-bottom` does the same for the Tab key. A blurred element becomes the box its children are placed in, so **never put a panel inside a `.glass` element**: the rail's glass is a layer of its own, beside its panels.

**Glass** (`index.css`): `.glass` with `--glass-bg`, `--glass-bg-solid`, `--glass-border`, `--glass-shadow`. The solid one is used without `backdrop-filter` support and for `prefers-reduced-transparency`.

**Glows.** `PageGlow` (`.page-glow`) paints two: the picked color at the top left, and a neighbor made from it (`glow()` in `accentColor.ts`) further right. The strength goes up in small steps until the next one would put primary, secondary, muted or accent words under 4.5:1, and never past the approved pictures. The default blue gets 0.19 and 0.24 in light mode, 0.355 and 0.23 in dark. `applyAccent()` writes both modes' values, so a theme switch runs no code. Their middles are at least one radius apart and they fade fast, so where they overlap words stay readable too. Not printed, no scroll area. The phone's section pages of a student (Contact, Notes, Permit...) lie over the page and scroll by themselves, so they draw it with `stays`.

**Titles.** `common/PageHeader` is the only place a page inside the frame writes its `<h1>` (a test checks). It keeps 64px free for the avatar below 1024px. Loading and error screens without a title start below the avatar instead.

**Cards.** `.page-card` is a card straight on the page background: radius 22px, `--card-shadow`, a clear border that only shows in high-contrast mode. A colored border (`border-status-*`) still wins. It is `position: relative`, so a hidden label inside a sideways-scrolling table cannot widen the page. Don't use it for a card inside a card.

**Font.** Inter, one file: `src/assets/fonts/inter/` (Latin, variable, woff2, from `@fontsource-variable/inter` 5.3.2, with its OFL license). It is copied in, not a dependency, and served from our own site, which the policy in `frontend/Caddyfile` allows (`font-src 'self'`). `font-display: swap`, with the old fonts behind it. The certificate, the receipt and the DL 803 sheet carry `.font-document`, the old font list, so paper is unchanged.

Tests: TESTING.md §2.141.

## 104. Home: today, what to mark, what needs someone (redesign PR 4)

Frontend only, over calls that already existed. `pages/Dashboard.tsx` puts it together; the parts are in `components/home/`. It replaces the Dashboard's stat boxes, alert tiles, "Next 7 Days" and `TodaysScheduleWidget`. The widget itself is unchanged and stays on the instructor's page (it left Lessons in §105).

| | 1024px and up | below 1024px (more below) |
|---|---|---|
| Title | weekday; "18 lessons, 7 done, 3 to mark" | weekday; "18 lessons, 7 done", and the date for screen readers |
| Buttons | Find a student, Add a student, Take a payment, **Book a lesson** | Find a student, Take payment (Book is in the bar, §103; Add a student is in the search) |
| Today | `DayCard`: the week strip and `DayGrid`, for today or a picked day | `NowCard`: the lessons going on now, and the next ones |
| Then | To mark (3 rows) and Needs you (3 rows). From 1600px both are on the right, with 6 rows and all rows, and the next day is under the grid | To do, then Rest of the day |

Getting Started stays above it all until done or dismissed (never for a viewer).

**The week strip and the day** (redesign PR 6; `WeekStrip`, `DayCard`, `hooks/useHomeDays.ts`), from 1024px:

- Seven days by `weekOf` (§105), each with the count the title uses (`countOn`: no cancelled, no no-show). The arrows move the day shown by seven days.
- A click shows that day on Home. The title and its line always mean today, so another day is named in the card, with a **Today** button. `aria-pressed` is the day shown; `aria-current="date"` is always today, which keeps an outline.
- `pick` is null while Home follows today, so midnight moves it on; a picked day stays. Every date comes from `tenantNow`.
- Every active instructor has a row, with "2 of 4 done". A day without lessons keeps its rows and open times and says "No lessons on this day". The old message with Book a lesson shows only when there are no instructors either.
- Open times are `useOpenTimes`, as in Lessons Day (§105), with the same booking form and the same line when they can't be loaded.

**The next day** (from 1600px): tomorrow, or else the first of the next 7 days with lessons, or nothing. It is left out when that day is in the card. Below 1600px nothing is asked for it.

**Lessons on Home** come from `GET /lessons/date-range`, one week at a time, through `hooks/useLessonsRange.ts`, which Lessons uses too: the same key and the same cached shape, so one answer serves both and marking or booking refreshes both. An answer carries its own dates. While another week loads, the old day stays under its own name; it is never drawn under the new one. The phone reads today the same way, and another week only when it has to look there for the next day with lessons. Only Needs you, and "Next: ..." on an empty day, still use the list of 1,000 lessons.

**Clock.** `hooks/useSchoolClock.ts` is the ticking clock. It starts from every fresh `tenantNow` (5 minutes, §7), ticks each minute, and moves `today` on at midnight. It never works out a daylight-saving change: the server's next answer brings it, so the clock can be an hour out for up to 5 minutes.

**States** (`utils/homeDay.ts`, `lessonState`), always in words:

| State | Rule |
|---|---|
| Done | status `completed`, never the clock |
| Mark this ("To mark" for a viewer) | `scheduled` and end time <= now |
| Now | `scheduled`, start <= now < end |
| Upcoming | `scheduled`, start later |
| Cancelled, No-show | the status; small and dashed; not counted in the lesson total |

**The grid** works on wall-clock strings only, with no `Date`, so no time zone can move a lesson. 8 AM to 5 PM, longer in whole hours when a lesson or an open time needs it. On Home (`calendar.home`) an hour is at least 76px on a laptop and 56px from 1600px, so 8 AM to 9 PM fits at 1366px; in Lessons it is at least 112px. A longer day scrolls inside the card, names stay in view, and "1 later lesson" points past the edge. A finished lesson on Home is a check and the time, and still says "Done" to a screen reader. From 1600px a block also has the pickup city (`pickupCity`), or nothing when it isn't clear. A lesson shorter than an hour is drawn an hour wide with a bar for its real length. Lessons whose drawn boxes would touch go on separate lines. The blocks are one `<ol>` in time order laid over the drawing, so Tab and screen readers follow the day.

**To mark** is `GET /dashboard/review-queue` as it is, so it always equals the Review Queue page. Which lessons those are is decided in one place, `loadLessonsToMark` in `dashboardService.ts`: still `scheduled`, and their end time has passed on the school's clock. The Students page asks the same function (§108), so a lesson that waits here also waits there, whatever became of the student. It is asked again when a lesson of today ends, also while another day is shown. It shows the oldest 3 (laptop) or 6 (from 1600px), then "See all 7". A lesson of today has no date. On a phone it is the first row of To do.

**Marking** goes through `MarkLessonDialog`, with the calls of `useLessonStatusActions` (`markLesson`), which now also refreshes the no-show alerts, for every page using that hook. The dialog stays open until the server answers; a failure is shown in it and the row stays. The fee sentence (`feeNote`) repeats `lessonService`'s rules: a no-show adds the fee whenever the school has an amount; a cancel only before the start and inside the window; neither when the lesson already has a fee, or when a no-show is cancelled (§107). **Change them together.** "Correct" is in `LessonDetailsPanel` (`onCorrect`, passed by Home and Lessons).

**Needs you** (`hooks/useNeedsYou.ts`), in this order:

| Row | Source and rule | Who | Opens |
|---|---|---|---|
| Certificate forms held too long | `/certificate-stock/held-too-long` (§74) | office, viewer; certificates on | Stock (`/certificate-stock` for a viewer) |
| Licenses, if any has expired | `/dashboard/license-expiry-alerts` | all | Instructors |
| Students ready to finish | `GET /students/overview?step=finish` (§108): its number, and the first two names | office | one: that student's page; more: Students, on "To finish" |
| Requests to approve | `/approvals/summary` `waiting`, count only | office | Approvals |
| Your requests waiting | the same, `myPending` | staff | Approvals |
| Permits expiring | today to 30 days | all | the student when there is one, else Students |
| Licenses, if only expiring | as above | all | Instructors |
| No-show follow-up | `/dashboard/no-show-alerts`; Dismiss when there is one, office only | all | Students, filtered |
| Turning 18 | `needsTurning18Alert` | all | Students, filtered |
| Students to follow up | `isToFollowUp`: `needs_attention`, or an open no-show follow-up (§108) | all | Students, filtered |
| Pending payments | `status = 'pending'`, count only | office | Payments |

Between 1024 and 1600px it shows 3 rows and "2 more", which opens the rest in place. Rows marked `urgent` in `useNeedsYou` (an expired license, a form held too long) are never behind it.

"Nothing needs you right now" shows only when every part loaded. A part that failed says so, with Try again; the same goes for today's lessons and To mark.

**Below 1024px** (redesign PR 6b; `PhoneHome` with `PhoneDay`, `ToDo`, `SearchScreen`, which has the glow, search field and cards of the Students page and an X that empties the field, `MarkLessons`): now, then what to do, on one screen.

- *Every lesson of today is in one group*, by `groupDay` (`utils/homeDay.ts`):

| Group | Holds | Shown as |
|---|---|---|
| now | state Now | tiles, two in a row. All ending at the same minute: "until 2:30 PM" once, with a bar. Otherwise each tile says until when, without a bar |
| next | the first start time still to come | "Next at 2:45 PM", opens in place; tiles when nothing is going on |
| later | every other lesson to come | the line Later |
| earlier | done, to mark, no-show, cancelled, whatever the hour | the line Earlier, with the state in words |

- Tiles are flex items without a `min-width`, so the longest word of a name decides whether two fit. Names wrap and are never cut off.
- *To do* is one list: the lessons to mark, then the rows of `useNeedsYou` in its order. The first 5 show, by the same `firstRows` as on a laptop, so urgent rows are never behind "3 more".
- *The next day* is `useHomeDays`' `next`, as on a big monitor. It and Open calendar go to Lessons with `openDay` (§105). A viewer has no Lessons page (§71), so for a viewer the day is only words and Open calendar is left out.
- *What changes by itself* never closes what somebody opened: open lines are kept by name (next, later, earlier, to do), not by what is in them. `useKeepFocus`: when the element with the focus goes away, the focus goes to the same lesson (`data-lesson`) where it is now, else to the heading of its section.
- *The same place:* `useSamePlace` keeps in memory how far down the page was and which lines were open. It is used with Back, and with a link to Home from the page that was opened from Home. Any other way in starts at the top. Cleared when the browser changes hands (§101). Each page (by its address) has a memory of its own: what Students kept is never given to Payments, and a visit to Payments doesn't push it out (§115). What scrolls is `<main>`, or the part of the page marked `data-keeps-place`.
- *Find a student* is `StudentSearch` with `screen`: the same box, rules and results, over the whole screen, in the part the on-screen keyboard leaves free (`visualViewport`).

**Marking one after another** (`MarkLessons`, from Mark in To do): the lessons of the review queue, in its order, fixed when the panel opens. `MarkLessons` only decides which lesson is next; every step is `MarkLessonDialog` with `series`, so the confirmation, fee sentences and errors are the ones used everywhere. The badges they earned (§122), and who can finish the program now (§108), come together when the panel closes, never in between.

- The panel stays; the confirmation takes the place of the buttons in it. The next lesson comes only after the server has answered.
- The queue is read again when the panel opens and after every save. A lesson no longer in it is passed over with a line that says so. If the page didn't know yet, the server refuses the second mark (409, §107), the queue is read again, and it is passed over then.
- The same for one student, from Students and their own page: `MarkStudentLessons` (§108). There the window makes its own place in the history (`hasPlace`).
- For 400 ms after anything new is shown, taps in the panel are ignored, so the second half of a double tap never lands on what came. The panel stands on the bottom edge, so its buttons keep their place whatever the length of a name.
- *Back* (`useBackCloses`): opening the panel or the search adds a place to the history at the same address. Back takes it away and closes; closing any other way takes it away too. During a save Back is undone. How the places are kept: §116.

**No money totals.** Revenue This Month left Home on purpose; it is "Collected This Calendar Month" on Payments, from the same period summary. Home does not request it.

**Find a student** is the Students page's `GET /search/people`, cut to students. Office only. Enter never opens a result of what was typed before.

**Viewer:** the same strip and days (on a phone: the same page) without open times, To mark without buttons, Needs you without Dismiss, and `LessonSummary` in place of the editable details panel. No call the server refuses (§70, §73).

Tests: TESTING.md §2.142, phone §2.148.

---

## 105. Lessons: a calendar by day, week and month, and a list (redesign PR 5a)

`pages/Lessons.tsx` puts it together; the parts are in `components/calendar/`, the rules in `utils/lessonsCalendar.ts`. It replaces the four number boxes, the Today's Schedule list, the Cards view, `LessonsCalendarView`, `InstructorWeeklySchedule` and `DayDetailModal` (all removed). `TodaysScheduleWidget` is unchanged and stays on the instructor's page.

| View | Laptop (1024px and up) | Phone |
|---|---|---|
| Week (opens here) | `WeekGrid`: a row per instructor, seven columns, Sunday to Saturday | the day list |
| Day | Home's `DayGrid` with its `calendar` options | `TodayList` with seven day buttons, Sunday to Saturday (opens here) |
| Month | `MonthView`: whole weeks, with lessons, to mark and open times for each day | the same table: number, lessons, a dot when something is to mark, a bar for how full the day is |
| List | `LessonsList`: every lesson, searched by the server, in a table | the same as rows, no table |

**The switch on a phone** (fix/phone-lessons-switch): below 1024px `ViewSwitch` (Days, Month, List) stands under the title and above the dates in all three views, also while the lessons load and when they didn't. Always draw it, in that place: it then is the same element in every view, so it keeps the keyboard focus. Days and List have the number cards (§132) between the title and the switch and Month doesn't, so in Month it stands that much higher; between Days and List it doesn't move. Anything only one view has goes below it. Before, Days hid it, and the only way to Month was the search button. That button is still in Days and opens List.

The view and the instructor are kept for the session (`lessons-view-mode`, `lessons-calendar-instructor-filter`). Old values are converted by `savedView`: table and cards open List, calendar opens Month, weekly opens Week, anything else Week.

**One week rule** (fix/week-starts-sunday): `weekOf` in `utils/lessonsCalendar.ts`, Sunday to Saturday, so a Sunday belongs to the week it starts. For today it gives the same days as `tenantNow.weekStart` and `weekEnd` (§7). The columns, phone buttons, title, dates loaded, open times and List's This week filter all come from it. Don't write a second one. Home's week strip (§104) uses it too. All seven days always show, also an empty Sunday; an instructor without Sunday hours has a blank Sunday, never "0 open" or "closed".

**Dates shown.** Week and Day read `GET /lessons/date-range` for that week, Month for the whole weeks the month is on (`monthSheet`, first Sunday to last Saturday, 4 to 6 weeks); never the newest 50. The answer is stored with its own first and last day, so while the next one loads, the old lessons stay under the old dates. Rows are active instructors plus anyone with a lesson in view. Names come from `lesson.studentName` (§47) and `GET /instructors`, which is not paged.

**date-range is exact.** `getLessonsByDateRange` compares with `$2::date`/`$3::date` and returns `l.date::text`. Before, the dates went through a JS `Date`, so a server not running in UTC answered for the wrong days. A parameter that is not a calendar date is a 400.

**Cache.** Keys: `['lessons','range',start,end]`, `['lessons','search',search,today]`, `['lessons','numbers',instructor,today]` (§132), `['availability','all']`, `['availability','open-times',...]`. They don't carry the person or the school: §101 empties the whole cache on any change of either (`App.sharedBrowser.test.tsx`).

**States** are Home's (§104) on today. On another day a scheduled lesson is "Mark this" if the day is over, else upcoming (`stateOn`). The number on a heading leaves out cancelled lessons and says so.

**Open times** (`hooks/useOpenTimes.ts`), only for roles that can book, from today on; on a laptop in Day, Week and Month, below 1024px in Month only:
- Day, Week and Month use this one hook, so a day has the same number in each for the same instructor filter. Don't count them another way.
- One `POST /availability/find-slots` for all days and instructors, with the school's default lesson length. Since §106 find-slots itself offers only bookable times; `bookableTimes` stays as a second guard, for a page left open: times already started, times inside the school's buffer of another lesson, times inside approved time off, and days outside the range.
- Time off has no route for all instructors, so it is read once for each instructor find-slots named.
- All or nothing: if any part fails there are no open times, and one line says "Open times couldn't be loaded".
- Booking, rescheduling, marking and saving a lesson's details (its car) refresh them (under `['availability']`). Hours, time off, cars and settings are changed on other pages, so opening the page always asks again (`refetchOnMount: 'always'`).
- Month passes `keepFor`: while the page stays open, an answer is good for 60 seconds, so going to another month and back asks nothing. Day and Week ask as before. A new change on the Lessons page that can open or close a time must invalidate `OPEN_TIMES_KEY`.
- A click opens `SmartBookingForm` with `preselectedTime`; without a student it asks for one first, then goes to "Check and book" with exactly that time (§117). The server's booking checks still decide.

**Day details.** From 1280px, `LessonDetailsPanel` with `beside` (drawn by `LessonBesidePanel`) stands next to the calendar; the fields come after Edit. Below that it is a window (§133). `ended` puts "This lesson ended. What happened?" first. All marking goes through `MarkLessonDialog`, as on Home. Balance, progress and last note come from calls the panel already made.

**Solid panels.** Nothing of the page shows through a window (§133), and `LessonBesidePanel` is a plain `.page-card`.

**DayGrid** is Home's too. `calendar.home` picks Home's sizes and words; without it the grid is as Lessons shows it. **TodayList** is Lessons' own since Home on a phone was rebuilt (§104).

**Month** (redesign PR 5c) answers three questions for each day: how busy, anything to mark, room to book. It names no instructors.

| A day shows | When |
|---|---|
| "18 lessons", "1 lesson", "No lessons" | always; cancelled ones don't count |
| "3 to mark" (a dot on a phone) | lessons with state `mark` (`stateOn`); not for a viewer |
| "2 open", on a laptop | today or later, open times loaded; not for a viewer |
| "Full" | all of it: today or later, open times `loaded`, at least one lesson, an active instructor the filter shows has weekly hours that weekday, nothing open. Otherwise nothing is written, never a guess. A no-show holds no time, so a day with only no-shows isn't full. Today also: everyone who works still has a lesson to teach |
| "None left", gray, without a bar | today, when the rest of that is true but somebody has no more lessons: their times are over, which isn't the same as taken |
| a bar, green, yellow or red | how full the day is, see below |

- `useOpenTimes` returns `loaded`: false while loading, after a failure, and while the times are still those of another range (`keepPreviousData`). An empty list means "none" only when `loaded`.
- Open times are asked for the month **on screen**, which stays complete until the next month's lessons are here. So one month's numbers never stand under another's name, and a month only passed through costs no find-slots.
- From 1024px the weeks share the height the page leaves them (§131), so the month always fits; too low for three lines, every day has two. Nothing moves when open times arrive.
- A day opened from January's sheet may be in February. `monthLeft` remembers January, and Month goes back to it as long as January's sheet shows the day Day is on; further away it is that day's own month.
- The day's label says it all: full date, lessons, completed, no-show, cancelled, to mark, and "6 open times", "Nearly full, 2 open times", "Full, no open times" or "No open times left today". The bar is hidden from screen readers.

**How full a day is** (feat/month-fullness-colors): `dayFullness` in `utils/lessonsCalendar.ts`, for laptop and phone alike. `open` is the number above; `taken` is that day's lessons that hold their time (`takesPlace`, the server's `HOLDS_ITS_TIME_SQL`), for the same instructor filter. Filled is taken / (taken + open).

| Level | When | Token in light, in dark |
|---|---|---|
| `full`, red | the rule for "Full" | `status-danger-solid`, `status-danger-strong` |
| `nearly`, yellow | something open, and `open * 4 <= taken + open` | `status-warning-bar` |
| `open`, green | more than a quarter open | `status-success-bar` |
| nothing | past days, nobody works, nothing taken and nothing open, loading, failed, a viewer | |

- Every bar reaches 3:1 on a card, on a hovered day and on today's tint for every school color; `tokens.test.ts` holds it. In light mode the lowest is 3.05:1 for amber and 3.41:1 for green, both on today's tint with a black school color. The amber looks like the "to mark" dot, whose own `status-warning-solid` is only 2.94:1 on white. The words use the `-text` tokens.
- In light mode amber is lighter than the red of a full day and well apart from it, also for people who don't see red or green; the same test holds it. The brown `status-warning-strong` was too close to the red.
- These colors mean only how full a day is. The school's color stays on today and the buttons.
- Yellow and green keep at least 5px of color and a gap of 5px, so only a full day has no gap, also without colors.
- The room for the bar is always there. Rows have a least height, not a fixed one, so 200% text makes them grow.
- Below 1024px there are no words in a day, and a key stands under the table: the three bars when there is at least one, "To mark" when something is.
- Two times at the same moment are both counted, also when the school has one free car for them: find-slots checks each time by itself (§118).

**List** (redesign PR 5b) reads `GET /lessons/search` (office roles; `lessonService.searchLessons`), 50 lessons a page. `GET /lessons` is unchanged and still feeds Home, Students, Instructors and the student form.

| Parameter | Rule (anything else is a 400) |
|---|---|
| `q` | up to 100 characters. Every word must be in the student's or the instructor's name, any letter case. `%`, `_` and `\` are plain characters. Never logged, and never repeated in an error |
| `from`, `to` | real `YYYY-MM-DD` dates, both included, either one alone |
| `status`, `instructorId` | one of the four states; a UUID. An instructor of another school finds nothing |
| `page`, `limit` | from 1; 50, at most 100 |

- Lessons, enrollments, students and instructors are all joined on `tenant_id`. Archived students and inactive instructors are included.
- Order: from the school's today on, soonest first; then older ones, newest first; then start time and id, so no lesson is skipped or repeated between pages.
- The answer has `pagination` and `counts: { comingUp, past }`, both for the whole search. The page splits its two groups, "Today and later" and "Past", by `counts`, not by its own date.
- The page (`listFilters.ts`) keeps what is typed apart from what is searched. 300 ms after the last key, search and page change together, so it is one request. The query key holds the whole search, so an older answer can't take the place of a newer one; `keepPreviousData` keeps the old rows meanwhile. Half-typed or reversed Custom dates are not sent.
- Search, filters and page live in `pages/Lessons.tsx`, so they survive opening a lesson or another view. They are not put in `sessionStorage`, because a search holds names (§101).
- The rows have no icons and no status menu. Everything is in the panel: edit, reschedule, complete, no-show, cancel, correct and book again. "Correct" is there for completed, no-show and cancelled lessons, as the old menu had it, so also from Home and Day. "Mark this" in a row opens `MarkLessonDialog`.
- `LessonAudit` at the bottom of the panel took the place of the History column. It shows only when the names came with the lesson, which `date-range` doesn't send. Marking a lesson sets `reviewed_by`, not `updated_by`; then "Last changed" has a date and no name rather than the wrong name.

**Links.** Navigation state `openSmartBooking` (booking form), `scrollToTable` (List, scheduled), `openDay: 'YYYY-MM-DD'` (Day; nothing in the app sends it since Home has its own week strip).

**Keys** (`hooks/useCalendarKeys.ts`): left, right, T, N, ?, and 1 to 4 for Day, Week, Month, List. Off while typing and while any dialog or menu is open. A popup without a dialog or menu role needs `data-modal` or `data-menu`.

**Viewer.** The components have a read-only form (`LessonSummary`, no buttons that write, no refused call), but the route stays office-only (§71), so a viewer is still sent home.

Tests: TESTING.md §2.143, List §2.145, Month §2.147. The switch on a phone §2.166. Pictures: `docs/screenshots/month-fullness-*.webp`, `lessons-switch-375-*.webp`.

---

## 106. Booking safety: one booking per time, and only bookable times offered (fix/booking-safety)

**Double bookings.** `createLesson` and `updateLesson` ran the conflict check and then saved, with nothing held in between, so two requests at the same moment could both pass the check. Now everything that gives a lesson a time, an instructor, a student or a car does both inside `withBookingLocks` (`services/bookingLocks.ts`):

- One transaction: take the locks, check, save, commit. The one that comes second waits, then sees the first one's lesson and gets the usual 409.
- `pg_advisory_xact_lock` on school + day + instructor, school + day + student, and school + day + car. They end with the transaction, whatever happens. The day is the school's.
- The key is a 64-bit number from a SHA-256 of the name. Locks are taken one by one in the order of the numbers, so two bookings can't wait for each other.
- Without a chosen car the server picks a free one under the locks (§118), so every car it may pick is locked for that day. Two bookings then get two cars. Moving a lesson does the same.
- **Inside the callback use only the `db` it gives you.** Asking the pool for a second connection while holding a lock can leave every connection waiting. The check and what it reads (`validateLessonBooking`, `getTenantSettings`, `getSchedulingSettings`, `hasCompletedInternalDriverEducation`) take `db` as the last argument.
- **Email, calendar sync, invites and the ledger run after the commit**, never for a refused booking.
- **The program is looked at once more, and held until the commit** (`holdProgramToBookOn`, `FOR SHARE`; fix/drop-while-booking). A drop, a withdrawal or a completion at the same moment waits for the booking, or the booking waits for it and is refused as for any student without an active program. Before, a student dropped in that instant kept the new lesson.
- An edit works out the new time from the stored lesson, so after the locks it reads the row again (`FOR UPDATE`). If someone else moved the lesson meanwhile, it starts over from what is stored now.
- Edits that touch none of these (notes, a status) take no lock and run no check, as before. Since §107 a cancelled or no-show lesson that comes back does.

New code that creates or moves lessons must go through `withBookingLocks`.

**Open times.** `findAvailableSlots` (find-slots and the ranked search) offered times the booking check then refused. The rules now live once, in `utils/bookingRules.ts`, and both use them:

| Rule | What was wrong |
|---|---|
| Not started | There was no rule. `hasStarted` compares instants, so no time zone can be wrong. The booking check itself still accepts a past time, as before |
| Time off | `start_date`/`end_date` arrived as JS `Date`s and were compared with text, which never matched. They are read as `::text` |
| Buffer | Only the fixed positions left a gap; a lesson elsewhere in the day was compared without the buffer. `lessonInsideBuffer`, with `allowBackToBackLessons`. It counts the instructor's lessons only |
| Dates asked for | `2026-08-03T00:00:00Z` was read as an instant: the evening of the 2nd in the US. The day is now used as written, for find-slots and inside the ranked search. Anything that isn't a date is a 400 |
| Daily maximum | It only limited how many positions were made. `dailyMaximum`, with the check's own count |
| Cars | Added later: the search didn't look at them at all (§118) |

The positions, the ranking and the scores are unchanged.

Found on the way and fixed, because the rules above depend on them:
- `tenantDayOfWeek` gave the wrong weekday on a server east of UTC.
- The booking check looked at only one approved time off per day. With two on one day, the second was ignored.
- Two first-ever reads of a school's scheduling settings could collide on creating the row.

**The final button.** `SmartBookingForm` sets a ref before it sends, so a second click or Enter in the same instant is ignored. It is freed after a refusal, and by "Book another". When no answer came back it stays taken until "Check now" has looked (§127).

Tests: TESTING.md §2.144.

## 107. Correcting a lesson: one fee, no double booking (fix/lesson-corrections)

**What went wrong.** `noShowLesson` added a fee on every call, so a lesson corrected back and forth collected several, and correcting it away from no-show left them all. And a cancelled or no-show lesson doesn't hold its time (`HOLDS_ITS_TIME_SQL`), so when it came back nothing checked whether someone else had been booked there.

**One way to mark a lesson.** `completeLesson`, `noShowLesson` and `cancelLesson` all go through `markLesson` (`lessonService.ts`). One transaction, one database client: lock, read the status, decide, save. Notifications, calendar sync and the rest run after the commit, and only if something changed.

- **A lesson has at most one fee that is outstanding or paid** (`outstanding`, `paid`, `paid_to_instructor`, `cleared`), whatever its reason. `createFeeFlag` inserts only when there is none, and returns `null` otherwise. Waived fees don't count. It relies on the caller holding the lesson row, as every caller does. Drop student goes the same way, and counts only the fees it really added.
- Two normal marks at the same moment: one saves, the other gets the usual 409.
- Correcting to the status the lesson already has changes nothing: no fee, no notification, no new reviewer. (An instructor's after-lesson note sent with it is still saved.)
- A no-show corrected to cancelled never gets a late-cancellation fee.
- As before, a fee that can't be saved doesn't stop the lesson from being marked: that step has its own savepoint. A **waiver** that fails undoes everything.

**`waiveFee`** (optional boolean on `POST /lessons/:id/complete` and `/cancel`; `null` counts as not sent, any other type is a 400) waives every outstanding fee of that lesson in the same transaction, through `approvalService.actDirectly`, so there is a person, a reason ("Corrected from no-show to completed" or "... to cancelled") and an `audit_log` line. Checked in this order, before anything changes:

| | |
|---|---|
| Not owner or admin | 403 |
| Without `allowCorrection: true` | 400 |
| The lesson isn't a no-show, read under the lock | 409 |

Without it the lesson changes and the fee stays outstanding. Paid, cleared and already waived fees are never touched.

**The time has to be free.**

| Change | Check |
|---|---|
| Cancelled or no-show to completed | `findOverlaps` (`schedulingService.ts`): another lesson of the instructor, the student or the car that overlaps and holds its time is a 409. No hours, time off, buffer or daily maximum: this is about the past |
| `PUT /lessons/:id` | never sets a status, and a finished lesson takes only the office's notes: see "A finished lesson is closed" below |

The refusal says who and when: "Marcus Webb already has another lesson from 12:30 PM to 2:30 PM that day."

**Lock order, always the same:** booking locks (§106), then the student and the enrollment (`FOR KEY SHARE`), then the lesson (`FOR UPDATE`), then its fees in `id` order. The student and enrollment come before the lesson because Drop student locks them in that order, and saving a fee needs both. What to lock is read first without a lock; if the lesson turns out to have changed once it is locked, it starts over.

**The dialog.** `MarkLessonDialog` (Home, and Day, Week, Month and List in Lessons) looks up the lesson's fees with `useLessonFees`, always fresh. The confirm button waits for the answer; without one it says "Couldn't check for a fee" with a retry. Words: `utils/lessonFees.ts`.

- Correcting a no-show, owner and admin: a ticked box, "Also waive the unpaid $50 no-show fee", and "owed to Maria Lopez" when it is an instructor's (§72). `waiveFee` is only sent when that box is shown. Staff read that the fee stays unpaid. A paid (or cleared) fee "stays as it is".
- Correcting to no-show: "This adds a ... fee" only when the lesson has none.
- After saving, `useLessonStatusActions` refreshes everything that shows a fee or a balance (`refreshFeeViews`, §72).

My Schedule (instructors) also sends `allowCorrection: true`, but only from a completed lesson, so no fee question comes up there.

**Not changed:** fees that were already in the database. A wrong one is waived by hand on the student's Progress tab.

Tests: TESTING.md §2.146.

### A finished lesson is closed

`PUT /lessons/:id` (`assertEditable`, `lessonService.ts`):

| The lesson | What an edit may send | Else |
|---|---|---|
| scheduled | everything as before, except `status` | 400: "An edit can't change what happened with a lesson. Mark it completed, no-show or cancelled instead." |
| completed, no-show or cancelled | `notes` (the office's) | 409: "This lesson is completed, so only its note can be changed here. To change what happened, use Correct." |

A status changes only through `/complete`, `/no-show` and `/cancel`, with their own checks. So a finished lesson can't go back to scheduled: the app never offered that; book a new one. The rule is checked before anything else and **again with the lesson's row locked**, so an edit that was waiting while someone cancelled the lesson is refused too. Every edit now runs in a transaction, also one that only changes a note.

### The logbook of lessons

Every change of a lesson writes one line in `audit_log` (§72), with `recordAudit`, on the same client and in the same transaction. If the line can't be written, the change isn't saved. The code is `lessonAudit.ts`; `lessonService.ts` is its only caller.

| Action | When | Written by |
|---|---|---|
| `lesson.booked` | booked; several at once: one line each; also when paid while booking | `saveLesson` |
| `lesson.moved` | an edit that changes the day, a time or the instructor | `updateLesson` |
| `lesson.details_changed` | any other edit | `updateLesson` |
| `lesson.completed`, `lesson.no_show`, `lesson.cancelled` | a scheduled lesson is marked: from the lesson, the Review Queue (one or all) or Drop student | `completeLesson`, `noShowLesson`, `markLessonsCancelled` |
| `lesson.corrected` | from one result to another | the same three |

- **Facts only, because a line can't be deleted:** `old_value` and `new_value` hold the date, start, end, duration, instructor, vehicle and enrollment id, type, number, price, status and cancel reason code. Never a name, a phone number, an address or the text of a note. An edit also has `changed`, the list of fields; the pickup address and the notes are only named there.
- **No change, no line:** the same values saved again, a second press, or a correction to the result it already has.
- `actor_user_id` is the signed-in user, `null` for the system itself.
- The lines for fees are separate and unchanged, and so is having a line of its own for the instructor's after-lesson note: completing with a note writes two lines, the lesson and the note.
- **`lesson.instructor_note` has no note text** (since feat/note-history): `old_value` is `null`, and `new_value` is `{ change, version }`, with `change` one of `written`, `changed`, `cleared`, `removed`, and for a removal the reason code. The texts are in `lesson_note_versions` (§72). Lines from before that have the old and the new text. They can't be changed or deleted, so a text removed later can still stand there; no screen shows them.
- `created_at` is the moment the line is written (`clock_timestamp()`), not the start of its transaction, for every line in `audit_log`. Two people changing one record wait for each other, and their lines must read in that order.
- **A new way to write to `lessons` must write its line too.** Lessons from before this have no lines about what happened to them earlier.

### The logbook of payments

The same for money: one line in `audit_log` for each event, on the same client and in the same transaction. No line, no payment, and the other way round. The code is `paymentAudit.ts`. The services that save the payment write the line, so a direct action, an approval and a script all give the same one.

| Action | When | Written by |
|---|---|---|
| `payment.recorded` | recorded, also while booking one or several lessons (§127, §128) and when a fee is paid | `createPayment` |
| `payment.received` | pending became confirmed, by `POST /payments/:id/received` or by an edit | `markPaymentAsReceived`, `updatePayment` |
| `payment.details_changed` | any other edit | `updatePayment` |
| `payment.refunded`, `payment.voided` | a refund or a void; a fee that is unpaid again after the void has a line of its own (§67) | `createAdjustmentTx` |
| `payment.corrected` | a correction: ONE line, on the original, for the voided and the new payment | `approvalService` |
| `credit.refunded` | credit paid back: ONE line, on the student, with every payment in it | `refundStudentCreditTx` |

- **Facts only, because a line can't be deleted:** enrollment id, amount, method, type, date and status, the reason code, and the ids of what belongs together. Never a name, a note, a reference or check number. An edit has `changed`, the list of fields; the notes, the reference number and the transaction id are only named there. A payment type the app doesn't know (an older row) is written as `other`, because that column takes any text.
- Amounts are text with two decimals (`"120.00"`).
- **What a payment may be** (since fix/small-things-2, `validatePaymentBody`): `POST /payments` and `PUT /payments/:id` take the amount, reference and methods of a payment taken while booking (§127), BSV and MNEE only while BSV is on, a known payment type, the status `confirmed` or `pending`, and a real date. Anything else is a 400 with a plain sentence; before, an amount of 0 or below was saved, and locked. `null` is not given, but for the notes, the reference and the transaction id, which it empties. A plain number written as text (`"12.50"`) is that number. The check is at the route: scripts that call `createPayment` themselves don't have it.
- **No change, no line.** `actor_user_id` is the signed-in user, or whoever approved. The request and the approval keep their own `approval.*` lines (§73).
- `ledger.recordPayment` runs after the COMMIT (`services/transaction.ts`), never for a payment that was rolled back. Inside a booking nothing opens a second transaction: `createPayment` takes the booking's, and hands its ledger work to it.
- **A new way to write to `payments` must write its line too.** `paymentWrites.test.ts` has a list of every INSERT, UPDATE and DELETE on payments in the source, and fails for one that isn't on it.
- **Payments from before this (feat/payments-locked) get no line.** Nothing was added afterwards: a line says what was seen when it happened.

---

## 108. Students: the next step first, for every student (redesign PR 7a)

**Before:** the page loaded 50 students and worked out filters, counts and "needs attention" from those 50. A student on page 3 who missed a lesson was in no count.

**Now** the server decides, for the whole school, and the page shows what it says.

### The rule

`backend/src/utils/studentNextStep.ts` (`nextStepFor`): facts in, one step out. No database, no words, only a code and its numbers. The first that fits wins:

| | Step | When |
|---|---|---|
| 0 | mark, attention | a lesson is over and nobody marked it ("A lesson to mark", below). Also before Quiet |
| 1 | call, attention | what `studentNeedsFollowup` finds (permit expired, no lesson 7 days after enrolling, a cancelled lesson or no-show in the last 14 days with nothing new, 14 to 60 days without a lesson; 7 days' grace after "contacted", which an expired permit doesn't get; none of these once all hours are done, below), or an open no-show alert |
| 2 | pay, attention | an unpaid fee, or money owed with a lesson today or already taken |
| 3 | book | active behind-the-wheel program, no upcoming driving lesson (§121) |
| 4 | pay | money owed, only upcoming lessons |
| 5 | add | no birth date, a minor without a guardian, no program |
| 6 | finish | all hours done (below), or every classroom day attended. For the office this is a group of its own, "Ready to finish" (below) |

- **All hours done: Finish stays** until the office marks the program complete, however long it takes; the app never completes a program by itself (fix/finish-stays). It means: an active behind-the-wheel program on the hours track, every required hour reached (hours from another school count, §123), and no lesson still `scheduled`, also not an older one nobody marked. Nothing is left to book for them, so the days since a lesson, a cancelled or missed lesson and an expired permit are no reason to call or to go quiet. Before Finish come only an open no-show alert (call), money (pay) and missing details (add). `allHoursDone` in `studentNextStep.ts` is the one place that decides it, and `nextCallOf` asks the same rule, so "Mark as contacted" promises no later call. A paused program stays Quiet. Adults on the lessons track and online driver education are not in it.
- **Quiet comes before all of them but mark:** more than 60 days without a lesson (not once all hours are done, and not while a lesson waits to be marked), or a suspended or inactive program. No step. No step and not quiet is **On track**.
- **Book steps aside for Finish.** A student with every hour done has no upcoming lesson, so rule 3 would hide rule 6 for ever. "To book" doesn't count them either.
- **A lesson "taken"** is a completed one, or one booked for today or earlier that nobody marked yet. Cancelled and missed lessons don't count.
- **The server never answers Finish** for adults on the lessons track or online driver education: it only knows that finishing is possible. For the adult its step stays "book", and the page offers Finish beside Book (§110). "Mark complete" is in the menu of both.
- **Money** is `student.balance` from `balanceService` and the outstanding fee, never worked out here. `balance.unknown` gives no pay step of its own.

`computeStudentStatus` (`frontend/src/utils/studentStatus.ts`) still serves Home and the student's record. `backend/src/__tests__/fixtures/nextStepCases.json` is **one table of cases that runs against both**. Change a follow-up or quiet rule in both, and in the table, or CI fails. A student with all hours done has status `ready_to_book` there, with the words "All hours done" and the reason "Mark the program complete"; the hours are `hoursReached` of the server's progress, never worked out again.

Home's "students to follow up" (§104) are exactly the students of the Follow up filter: `isToFollowUp`, which is `needs_attention` or an open no-show alert of an active student who isn't quiet. The same table proves both sides. `followUp: true` in it: the step is mark, and the student is in Follow up all the same.

### While extra lessons are running (feat/extra-lessons, §135)

`facts.extra` is true for a student whose running behind-the-wheel program is one of extra lessons. They are under Active, with "Extra lessons" under the name, and the ring keeps its check mark.

- **The step can only be Mark, Call or Pay.** Call only for an open no-show follow-up. Otherwise they are on track: no "book", no "finish", no "no lesson for 20 days", no quiet, and no call for a cancelled lesson, a gap or a permit. They finished, so nobody has to be reminded of anything but the lesson itself and the money.
- **Driver education that is still open** keeps its own steps (a class to finish, something missing). The label stays "Extra lessons".
- The reason is the lesson that is booked, or "No extra lesson on the calendar".
- Home's side is in `studentStatus.ts`, with the same cases in `nextStepCases.json` (`extra`).

### A lesson to mark (feat/mark-on-students)

**Before:** a lesson that was over and never marked showed on Home and Lessons only. Students said "No lesson booked" with Book, or "No lesson for 22 days" with Call, which was wrong as soon as somebody marked it.

**Now** it is the first step, because the answer (completed, no-show, cancelled) can change every other one. Which lessons: `loadLessonsToMark`, the one of the Review Queue (§104), every kind of lesson. The app never marks one by itself.

- **While one waits** the student is not "To book", doesn't go quiet, and a gap, a cancelled or missed lesson or "no lesson yet" is no reason to call. An expired permit and an open no-show alert stay true: they stay in "Follow up", and the button says Mark first. "To pay" stays as it is. A paused student gets the step too, and nothing else.
- **`nextCallOf`** promises no day then, but for a permit that runs out: what became of the lesson isn't known.
- **Whoever it is.** Dropping, completing and archiving a student leave such a lesson as it is, and Home goes on asking for it. So `step=mark` and `counts.toMark` are about every student with one, not only the active ones; without `status` the list has them all. Their card says both: "Dropped, Dec 27 not marked yet". For a student who isn't active it is the only step there is, and `group` stays `null`.
- **Who.** Owner, admin and staff have the button, the pill and the number. A viewer reads the line without a button; `toMark` is `null` and `step=mark` a 403. An instructor's answers say nothing of it: their step, reason and next lesson are what they were.
- **The next lesson** is one that isn't over. So "None booked" can stand under a lesson of today that waits, and the number card "Lesson booked" (§132) doesn't count it either.
- **Mark** opens the windows of Home: `MarkLessonDialog` for one lesson, `MarkStudentLessons` for more, oldest first. It knows the lessons from `lessonsToMark` of the row, and which still wait from the Review Queue.
- **Somebody was faster** (409, §107): "Somebody already marked this lesson as a no-show. Nothing was changed." with only Close, on every page that has this window. Among several the lesson is passed over with a line that says so.
- **A lesson that ends while the page is open:** `lessonEndsAt` beside `counts` is when the next lesson of today ends at the school. `useWhenLessonEnds` asks again at that minute. On the student's page it is the end of their own next lesson.

Pictures: [phone, before and after](screenshots/mark-phone-before-after.webp), [laptop, before and after](screenshots/mark-laptop-before-after.webp).

### Ready to finish (feat/finish-student)

**Before:** a student whose hours were done stood at the bottom of "Next step" and nowhere else. Who didn't look there left them under Active.

**"Ready to finish" means: the rule's next step is `finish`.** There is no second rule. The server says it, and these show it, for owner, admin and staff only:

| Where | What | From |
|---|---|---|
| Right after the last lesson | a card in the window of the badges: "All 6 hours are done", "Finish program" | `ready` beside `data`, in the answer to `POST /lessons/:id/complete` and to a day in the Review Queue |
| Home | "1 student ready to finish" (§104) | `step=finish` |
| Students | the group on top of "Next step", and the pill "To finish" | `counts.groups.finish`, `counts.toFinish` |
| The student's page | the main button, "Next lesson" and the label under the name (§111) | `nextStep`, `reason` |

- **One number.** The line on Home, the pill and the group count the same students. The pill counts the whole school like the other pills; the group follows the filters. A minor and an adult, behind the wheel and driver education in class: whoever the rule says.
- **Who doesn't finish programs hears nothing of it.** For an instructor and a viewer these students are in the group `next`, as before; `toFinish` is `null`; `step=finish` and `group=finish` are a 403; marking a lesson answers without `ready`. Their card still says "All hours done".
- **`ready`** is worked out after the save (`readyToFinish` in `studentOverviewService.ts`), by the rule and from the facts of the page: `studentId`, `firstName`, `fullName`, `enrollmentId` and `hoursRequired`, the student's own. Only for behind the wheel. Nobody ready, or it couldn't be worked out (that is logged): no `ready`, and the lesson counts as saved. A day in the Review Queue is asked once, when all its lessons are saved.
- **Nothing is stored.** Correct the lesson, book another one or add a fee, and every reminder is gone.

### The question before a program is finished

`components/students/finish/FinishWindow.tsx`, the one window for every Finish button: on a card, in the list, on the student's page, in the "…" menu and right after the last lesson. The words are in `utils/finishWords.ts`. "Mark completed" in Programs is a step of its own (§135), with the same title, button and warnings.

- **Read fresh.** It loads the student when it opens, and the button waits for that. What it says comes from there, never from the list, which can be old.
- **The first card:** the program, "6 of 6 hours, 3 lessons done" and the money: owed, an unpaid fee, credit. Above it what to know first: too few hours (§122), no birth date.
- **The second card** says what follows, from `finishing` (`GET /students/:id/overview`, office only): per open program where the student stands afterwards (`studentLifecycleFor`, the rule of §67), which other program is still open, and whether a certificate is next. That last one is true when the program would be on a list of Certificates (§13), and false with fewer hours than are required.
- **A refusal** stays in the window, in the server's words.
- **Finished in the meantime**, in another tab or by somebody else: the window says "Already finished", and nothing is saved twice. `POST /enrollments/:id/complete` answers `alreadyComplete: true` beside `data` when the first press came from elsewhere (§109).
- **Afterwards** `refreshAfterFinish` reads everything again that can show it, and the badges come as always (§122).

Pictures: [phone, before and after](screenshots/finish-phone-before-after.webp), [laptop, before and after](screenshots/finish-laptop-before-after.webp).

### "Mark as contacted" (fix/contacted-clears-notice)

**Before:** a no-show makes two reminders: the lesson itself, and an alert in `notifications`. "Mark as contacted" quieted only the first, so rule 1 still answered "call" and the notice stayed. After a reload the button was back, as if nothing was saved.

**Now** one press does both. `POST /api/v1/students/:id/contacted`, no body, office only (owner, admin, staff). `studentContactService.ts` saves `last_contacted_at` (the server's clock) and closes every open no-show alert of that student, in one transaction: both or neither. A no-show marked later makes a new alert.

It answers `{ onList, back }`:

| | |
|---|---|
| `onList: true` | still to call: the permit is expired |
| `back: { date, reason }` | the first day `nextStepFor` answers "call" again if nothing else happens. `nextCallOf` asks the rule itself for each of the next 14 school days, so the message can't say another day than the page |
| `back: null` | nobody comes back in that time, for example because a lesson is booked |
| `data: null` | saved, but the day couldn't be worked out. The page then leaves that sentence out |

- **The day.** The 7 days are measured at the start of the school's day. Contacted on December 30 in the afternoon, a student is back on January 7: at the start of January 6 it is not 7 days yet.
- **`contactedOn`** on a row of the overview and on the student's page is the school's day of the contact, while the 7 days run; otherwise `null`. An instructor's rows don't have it.
- **An expired permit** stays, because a call doesn't solve it. The line says "Permit expired Dec 12. Contacted today." without a button for the rest of the 7 days. A no-show since then brings the button back, and the line names both.
- **Dismissing alone** is left where nothing else is offered: Home, and "No-show follow-up" in the "…" menu (§126).
- **Not changed:** `PUT /students/:id` still takes `lastContactedAt`, for a page that was open before the update; it closes no alert. A contact writes no line in `audit_log`, as before.

Pictures: [phone](screenshots/contacted-phone-before-after.webp), [laptop](screenshots/contacted-laptop-before-after.webp).

### `GET /api/v1/students/overview`

Read-only. Same roles as `GET /students`, which is unchanged. An instructor gets their own students, without money and without the reasons their role can't see. Service: `studentOverviewService.ts`.

| Parameter | Values |
|---|---|
| `status` | `active` (default, but not with `step=mark`), `dropped`, `completed`, `archived` |
| `step` | `mark` (office only; about every student, see above), `finish` (office only), `book`, `pay`, `call`: everyone the condition fits, not only those whose step it is, so the list has as many as the count says |
| `program` | `btw`, `de` |
| `only` | `no_show`, `turning_18`, `needs_guardian`: the lists other pages link to. Without `status` they look at every student who isn't archived; `no_show` at the archived too |
| `group` | `finish` (office only), `next`, `track`, `quiet` |
| `sort` | `next_step` (default), `name`, `newest`, `oldest`, `last_lesson`, `progress` |
| `page`, `limit` | 50 by default, 100 at most |

Anything else is a 400, as is `step` or `group` with a status other than active. `step=pay` from a role that sees no money is a 403, as is `finish` from a role that finishes no program and `mark` from one that marks no lessons here.

A row is the row of `GET /students` plus `nextStep`, `attention`, `reason`, `nextLesson`, `lessonsToMark` (not for an instructor), `group`, `noShowAlert`, `contactedOn` (above), `scheduledLessons` and `scheduledDrivingLessons` (of those, the ones that count as driving, §121). `counts` has the lifecycle, `toMark` (`null` for who marks none), `toFinish` (`null` for who finishes no program), `toBook`, `toPay` (`null` without money), `followUp` and the group sizes. They count the whole school, not the page; all but the group sizes follow only `program`, the group sizes follow every filter.

Order: for the office, ready to finish by name; mark by the oldest lesson; call then pay with attention, each by the oldest reason; then book, pay, add; On track by next lesson; Quiet by name. Always the id last, so no student is skipped or repeated between pages. "Today" comes from `tenantTime.ts`.

**Cost.** One query per kind of fact for the school, never one per student. All active students are worked out for each request, because the counts and the order need them all. 2,000 active students with 20,000 lessons: about 310 ms, 370 ms the first time, on a development machine. No index was needed.

### The page

`pages/Students.tsx`, `components/students/overview/*`, `hooks/useStudentOverview.ts`, `utils/studentCards.ts`.

- **Words and colors in one place:** `cardView()` turns a row into its ring, line, money and tone. Amber (`status-warning`) only with attention, green (`status-success`) only for Finish and a full ring, the accent for the rest. In the List amber is on the words and the button only, never the row (§110). Neither amber nor green follows the accent.
- **Pages of 50, "Show more".** The key is `['students', 'overview', filters, today]`: everything that refreshes `['students']` refreshes it, and a new school day asks again. Another filter is another key, so an old answer can't replace a newer one. When a total changed between two pages, all are read again.
- **Sections** (Ready to finish, Next step, On track, Quiet) only for active students in the default order, in all three views. In the List the first is a table of its own, and the rest is "Other active students". The pills "To mark" (the first after Active) and "To finish" are left out at 0, unless it is the one chosen. A filter or another sort is one list with a heading. Quiet asks for its rows when it is opened.
- **View:** `students_view` in localStorage. Below 1024px always cards, without a switch. From 1200px there is also Side by side (§115). Filters are in sessionStorage (`students-filters`).
- **Focus** follows the student to the new place (`useKeepFocus`, now for lessons and students). It waits while a dialog is open.
- **Roles.** Owner, admin and, since fix/staff-programs, staff have Finish and "Finish program" or "Mark complete" in the menu (§126, §135). The route stays office-only; the page itself is also safe for a viewer (no writes, no money).

Tests: TESTING.md §2.149.

---

## 109. A program is completed once (fix/complete-once)

**Before:** `POST /enrollments/:id/complete` on a completed enrollment wrote the completion again: date, person, reason and hash. A completion of November 1 became today's. Certificates use that date. A stale page or a double click was enough.

**Now** `markEnrollmentCompleted` writes a completion once.

| The enrollment is | Answer |
|---|---|
| active | 200, "Enrollment marked complete", as before |
| already complete | 200, "Already marked complete", with the record as stored. Nothing is written, and the birth date and guardian checks don't run |
| withdrawn | 409, "This program was withdrawn, so it can't be marked complete." |
| suspended or inactive | 409, "This program is not active, so it can't be marked complete." |
| of another school, or not there | 404, as before |

- **Two requests at once.** The student and then the enrollment are locked before anything is checked (`lockProgram`, §125). The second request waits for the first one, then finds the program complete and answers with what the first one saved. A withdrawal at the same moment is safe the same way.
- **Only an active program.** No screen offers "Mark complete" for another status, and the seeds complete active ones only. So only a stale page could, and it left a row both withdrawn and completed.
- **Reopen** (§11) sets the enrollment active again, so the next completion is a new one with a new date and hash.
- **Who:** owner, admin and, since fix/staff-programs, staff (§135). **Not changed:** `completeAndIssueDeCertificate`, which refuses a second completion with a 400 under its own lock.

**One click, one request.** `frontend/src/hooks/useSendOnce.ts`: a ref, because both clicks of a fast double click can land before the page redraws, so `isPending` is too late. It is free again after a success or a failure. Used by every button that completes a program (`FinishWindow`, and the Progress and Enrollments tabs of `StudentModal`) and by both buttons of `CallPanel`. The two tabs of `StudentModal` now also show why a completion was refused; before, only a missing birth date was said.

Tests: TESTING.md §2.150.

---

## 110. Students: Finish next to Book for adults (feat/students-adult-finish)

**Before:** a minor has a set number of hours, an adult has none, so the app can't know when an adult is done. After their last lesson the card said only "Book", with "Mark complete" in the menu, and "2/2" of what happened to be booked looked like a goal.

**Now** the office decides, with both buttons on the card. The server's rule, counts, order and filters are unchanged: these students are still "To book". Everything is in `cardView()`.

**Finish and Book** (`view.steps`, in that order) when all of these are true. Otherwise there is one button, as before:

- the server's step is `book` (so Call and Pay still win);
- `progress.track` is `lessons`;
- `completable()` has the behind-the-wheel program: at least one lesson done, nothing scheduled, also no past lesson nobody marked;
- there is a birth date, and it makes them 18 or older on the school's day;
- the viewer is owner or admin. Staff see Book, a viewer neither.

Finish opens the same `FinishWindow` (§108), always for the behind-the-wheel program.

**The words**

| | Lessons track | Hours track |
|---|---|---|
| Line, step `book`, a lesson done and nothing scheduled | "2 lessons done, none booked", for every role | as before |
| Ring | the count alone, no arc; read out as "2 lessons done", "No lessons yet". Completed: a full green ring with a check mark (§112) | as before; completed the same |
| Progress in the List (`view.progress`) | the same words | the bar |

They follow the track, not the age, because it is the track that has no set total. A minor pinned to the lessons track gets the words too, but never the second button. `StudentProgressBar` itself is unchanged: the instructor's page uses it.

**Layout.** Two buttons stand in a second row on a phone, and under the money when both don't fit beside it. In the List they are stacked. The "…" is 44 by 44px everywhere; on a phone its empty sides lie in the gap and the card's edge, so names keep their room. On a laptop the line runs on below the "…", so it stays one line and the card as low as its neighbors.

Tests: TESTING.md §2.151.

---

## 111. A student's own page (feat/student-page)

**Before:** a click on a student opened `StudentModal`, an edit form with four tabs. To see when the next lesson is, you opened a form.

**Now** `/students/:id` is there to read. `pages/Student.tsx` has the way back and the frame; everything else is `StudentRecord` (`components/students/page/StudentRecord.tsx`), which Side by side shows too (§115). Everything on it that changes something opens a form or dialog that already existed. `StudentModal` still creates students. Editing is one part at a time (§112).

### Ways in and back

| From | |
|---|---|
| A name, card or row on Students, its search, the Call panel's "Open student", the search on Home, the permit warning on Home, Lessons "Open student", Payments "View student record" | `/students/:id` |
| Old links with `state: { openStudentId }` | `StudentsPage` sends them on with `replace`, so Back doesn't land on the link again |
| "Edit contact info" in the "…" menu, and "Add" on a card | a panel for that part, or the form (§112) |

- The address holds only the id. Nothing about the student goes into the address or the browser's storage.
- **Back** is one step back in the history, or `/students` when the page was opened by its address. Students, Lessons and Payments keep what was on them with `useSamePlace` (§104), in memory only: open "Quiet", the search, the day, the filters, the scroll position. The pages already loaded are still in the query cache (kept for an hour).
- Same roles and frame as `/students`. `isAt()` in `layout/nav.ts` keeps Students selected in the menu.

### `GET /api/v1/students/:id/overview`

Read-only: one row of `GET /students/overview` (§108) for one student, whatever their status, with the same rule (`studentNextStep.ts`) and the same facts (`loadStepFacts`). Same roles. Money is left out for a role that doesn't see it. Unknown id, another school's, or a student who isn't this instructor's: 404. Not a UUID: 400.

### What the page asks for

The student as above, and with `useStudentParts` (`components/students/page/useStudentParts.ts`): lessons, payments, fees, guardians, enrollments, certificates and brothers and sisters, each the existing call for this one student. Never the school's whole list.

- Each part arrives on its own. While it loads there is a gray line, and when it fails it says so with its own "Try again". Nothing is claimed about it before then: no "None booked", "Paid" or empty list.
- A 400, 403 or 404 for the student is "This student wasn't found". Any other failure is "This student didn't load" with "Try again".
- After a form or dialog closes, students, lessons, payments, fees, guardians and Home are read again (`onClosed` in `StudentRecord.tsx`), so the list is right too.

### Shared with the Students page

| | |
|---|---|
| `components/students/overview/useStudentForms.tsx` | every form and dialog of a student, one at a time, and what is in the "…" menu (`menuFor`; the menu itself is `StudentMenu`, §126) |
| `hooks/useFollowUp.ts` | "Mark as contacted", which closes the no-show alerts too, and "Dismiss no-show follow-up", one request each. It remembers nothing: whether somebody was contacted is `contactedOn` of the student (§108) |
| `utils/studentCards.ts` | the ring, the balance, the reason, the days: the same words as on the cards. Also `ageWords`, `nameLabel`, `nameSpoken` and `lessonsCounted` (below), `balanceWords`, `unpaidFeeWords`, `lessonToBook`. Counted hours have a line of their own (§122) |
| `utils/balanceText.ts` | `creditCanBeRefunded`, `debtCanBeWrittenOff`, also used by the Balance box |

**One click, one request.** `useSendOnce` (§109) now also guards the dialogs the page opens: payment, fees paid and its Undo, refund, correction, void, refund credit, write off, drop, delete. Before, a fast double click on "Mark paid" sent two requests.

### Layout

From 1024px: a glass card with the name and three answers (next lesson, balance, who to call), then two columns with every part open. Below it: the three answers, then a row per part with a short answer. A row opens its part over the whole screen (`useBackCloses`), and the phone's Back closes it.

**Under the name** (feat/finish-student): the age, "16 years old", and at most one round label. Without a birth date a yellow "Birth date missing" takes the place of the age. The label (`nameLabel`) is the first that fits:

| | Label | When |
|---|---|---|
| 1 | Archived; "Dropped Jan 1"; Completed; Completed, awaiting certificate | the lifecycle |
| 1a | Extra lessons, blue | extra lessons are running (§135). Nothing below fits them |
| 2 | Program suspended; Program inactive | the program is paused |
| 3 | Ready to finish, green | the rule's next step is `finish`, for who may finish |
| 4 | All hours done | the hours are done and something else comes first; also for a viewer |
| 5 | 2 lessons to go | hours are counted |
| 6 | Driver education | a driver education program is open |
| 7 | No program yet | |

An adult whose lessons aren't counted has none of 4 and 5, so usually no label. What is not in the header stands where it belongs: "3 lessons done" at the top of Lessons (`lessonsCounted`), the program and its class days or online hours in Programs, and why somebody was dropped in Programs and History. For a screen reader the ring and the label are one sentence (`nameSpoken`): "16 years old, 6 of 6 driving hours, 3 lessons done, ready to finish."

**Ready to finish behind the wheel** (§108): the main button is "Finish program", and "Book a lesson" is in the "…" menu. "Next lesson" says "All 6 hours are done" in green, with the last lesson under it and no second button. Adults whose lessons aren't counted and driver education keep "Finish" in that answer and "Book a lesson" as the main button. When something else comes first, nothing changes.

**Extra lessons running** (§135): "Next lesson" shows the lesson, or "None booked" with the last one under it. Lessons says "3 done, 2 extra booked" and has the old and the new ones, the new ones with "extra lesson" instead of a number. Programs has both programs. The "…" menu has no Drop and no Archive.

**Badges** (§122): on a phone a card between the answers and the rows; from 1024px first in the right column. In Side by side the same with two columns, and with one right under the answers.

On a phone "Take payment" and "Book a lesson" take the place of the usual bottom bar. A page asks for that with `PageBar` and `PageCorner` (`layout/pageBar.tsx`, `layout/pageFrame.ts`); the usual bar and avatar come back when the page goes. An archived student has neither button, so the usual bar stays.

The amber line above the answers is one at a time. **A lesson to mark comes first** (`MarkLine`, §108): "Lesson Dec 27, 9:00 AM not marked yet" with "Mark lesson", or "2 lessons not marked yet" with "Mark lessons"; also for a dropped, completed or archived student. The main button, the label under the name and Mark in Lessons stay as they are. After marking the line can be the one to call.

Otherwise it says why to call, with one button, "Mark as contacted" (§108). A viewer sees the reason only. What was saved, and when the student is back, is a message on the screen for 8 seconds, the same from the Call panel.

Who to call is the primary guardian for a minor and the student for an adult. Without a birth date nobody knows, so it is the student.

Tests: TESTING.md §2.152.

## 112. One part of a student at a time (feat/student-edit-parts)

**Before:** "Edit" on `/students/:id` opened all of `StudentModal`, and saving sent every field again. A small change could put back what a colleague had just changed.

**Now** each part opens its own window (`components/students/edit/`, `PanelShell` is a `GlassWindow` since §133, part 3): in the middle on a laptop, from the bottom on a phone. The pages inside it (add or edit a guardian) take its place and have a way back. It has only that part's fields and sends only what was changed.

| Opened by | Opens |
|---|---|
| "Edit" at Contact and address, "Edit contact info" in the "…" menu (also on Students) | `ContactPanel`: name, phone, email, both addresses, both emergency contacts, guardians |
| "Edit" at Permit and DMV, "Add" for a missing birth date | `PermitPanel`: birth date, permit number and dates, training hours |
| "Edit" at Notes | `NotesPanel` |
| "Add" for a missing guardian | `ContactPanel`, on "Add a parent or guardian" |
| "Edit" at Programs, "Add" without a program | `StudentModal` on Enrollments, as before |
| "Full record" in the "…" menu (owner, admin, staff) | `StudentModal` on Details |

`StudentModal` still creates students and does programs, turning 18, fees, archive and hold.

### Saving

- `useEditForm` keeps what is typed apart from what is on file. A field counts as changed only while its trimmed value differs, so typing it back makes it unchanged. A student who is read again in the background changes the fields nobody touched, and no other.
- `changesOf` (`studentChanges.ts`) makes the body of `PUT /students/:id`. The server already took part of a student. Nothing changed: no request.
- An emptied field is sent as `null`, never `''`: `(tenant_id, email)` is unique, so two students with `''` would collide.
- The name goes as first, middle, last and full name together, built by the same `fullNameOf` as in `StudentModal`. An emptied street also empties the old one-line `address`, which would otherwise show in its place.
- **The rules are shared, not copied:** `utils/studentRules.ts` (adult email, who must be reachable, training hours) is used by `StudentModal` and the panels. The panels check only what was changed, so something that was already missing never stops another change. Permit order and hours locked by a certificate are the server's to say; its reason appears at the field.
- One click, one request (`useSendOnce`, §109). A failed save keeps the panel and everything typed.
- After a save the answer goes straight into the page, and students, lessons, payments and Home are read again.
- X, Cancel, Escape and the phone's Back all go through `useLeaving` (`hooks/useLeaving.tsx`, shared with the older forms since §116): they ask "Leave without saving?" when something was typed. For Back, `useBackCloses` has `onHeld`, which puts the history step back and asks.
- Nothing typed is kept anywhere: no draft, nothing in the address or the browser's storage.

### Guardians

Each change to a guardian is its own request and is saved at once, with "Saved" beside them; the panel says so. The calls, the duplicate check and "link or create separately" are the ones `StudentModal` uses (`components/guardians/addGuardian.ts`, `DuplicateGuardianConfirm`). Matching still happens on the server and linking is always a choice. If a guardian was created but linking failed, trying again only links.

Editing someone who also belongs to another student names that student. The Save button waits for that answer; if it can't be read, the notice is a general one. A minor's only guardian can't be removed, as the server requires.

### Also changed

- **Ring:** a completed program is a full green ring with a check mark, read out as "Program completed", on the cards, in the list and on the page. "Completed" comes from the server's `progress` or `lifecycleStatus`, which send no lesson count. Dropped students keep theirs.
- **Archived:** no "Book a lesson" in the "…" menu.
- **Lesson window:** its buttons wrap, so "Cancel lesson" is on the screen at 320px.
- **Order of the page:** laptop left Lessons, Notes, Payments, History; right Contact, Permit, Programs. Phone: Notes directly after Lessons, with the start of the note.

`useVisibleArea` keeps Save above the phone's keyboard, as in every window (§133). No migration, no new dependency, and nothing about the server changed. `StudentModal` has saved only what was changed since §113.

Tests: TESTING.md §2.153.

---

## 113. The second emergency contact, and the full record saves only what changed (fix/second-emergency-contact)

**Before:** the second emergency contact was saved, but every read sent it as `emergencyContact_2FirstName`, `emergencyContact_2LastName` and `emergencyContact_2Phone`, because `snakeToCamel` skipped a "_" before a digit. No page knew those names, so none showed it. The full record (`StudentModal`) took it for empty and sent `''` for all three with every save, which erased it.

**Now:**

- **Names.** `snakeToCamel` converts "_" before a letter or a digit. Checked in the schema and in every query: only `students.emergency_contact_2_first_name`, `_last_name` and `_phone` have "_" before a digit, so no other answer changed. `camelToSnake` (which nothing calls) is its exact way back, also for `address_line1`. `caseConversion.test.ts` takes every column of every migration there and back.
- **The full record sends only what was changed** when a student exists, with the helpers of the panels (§112): the comparison of `useEditForm` and the body of `changesOf`. Emptied is `null`. Nothing changed: it closes without a request. It compares with the student as the form opened, so it never puts back what a colleague changed meanwhile. Creating a student is unchanged.
- **The form also shows a second contact when there is no first one.**

### An email another student has

`(tenant_id, email)` stays unique in the database (`idx_students_email_tenant`, exact text). Creating and updating a student now answer **409 "Another student already has this email"**, and never say who. `studentService` asks before it saves; if two saves arrive at the same moment, the database refuses one and that becomes the same 409. The same email at another school is still allowed. The contact panel shows the reason at the email field. An email sent as `''` is stored as `null`, so two students without one never collide.

### Privacy

- An instructor still gets no second emergency contact on any route, under the old or the new names: an instructor's answers are built from a list of allowed fields (§72). The calendar link still has the first contact's phone where §93 says so, and never the second.
- When the database refuses a row, Postgres sends the whole row back in the error's `detail`. `config/database.ts` no longer logs `detail` and `where`. The code, constraint, table and column are still logged.

### What was erased

Nothing is restored or guessed. The app keeps no copy of the old values, so a contact that the full record erased cannot be brought back from it. A backup (§75) from before that save would still have it. A contact that was never overwritten shows again by itself.

A browser tab that was opened before this version still runs the old form, and can still erase a contact until it is reloaded.

No migration and no new dependency.

Tests: TESTING.md §2.154.

---

## 114. No swipe of our own goes back a page (fix/swipe-back)

**Before:** seven pages (Students, Lessons, Payments, Instructors, Vehicles, Treasury, Notification History) used `useSwipeNavigation`. It listened to the whole document and called `navigate(-1)` after any quick slide of more than 50px to the right, wherever it began. Sliding the filter pills or a table left the page, and so did a slide on a dialog over it, with what was typed.

**Now:**
- **The hook is gone, and nothing replaces it.** Going back by a swipe from the edge is the phone's own gesture. It goes through the browser's history, so it does what Back does: it closes an open panel first and asks about unsaved changes where the page has that (§104, §111, §112). An edge swipe of ours next to it could go back twice.
- **No code goes anywhere from a touch.** Three files hear a touch at all: `ActionMenu` and `usePopover` close a menu on a press outside it, and `useSamePlace` stops putting the page where it was. Only `BackButton`, `useBackCloses` and `Student.tsx` go back.
- **Every row that slides sideways has `overscroll-x-contain`** (`overscroll-behavior-x: contain`) next to its `overflow-x-auto`, with the same breakpoint: filter pills, tables, calendars, tab bars. At its end the slide isn't handed on. Up and down is still handed on, so the page scrolls from a table too. It is not on `html`, `body` or `<main>`, and no touch is ever `preventDefault`ed: the phone's edge gesture must keep working.
- **The way back on a phone:** the bar with the menu is on all seven pages. Payments, Instructors, Vehicles, Treasury and Notification History also have Back above the title. Treasury shows only an error while BSV is off (its routes answer 501); then there is the bar, and no Back.

**What the browser does by itself.** Some browsers have a swipe of their own that isn't only at the edge. In desktop Chromium 159 with a touch screen, a slide to the right of more than about 200px goes back a page, also on an empty page without any script. There `overscroll-behavior-x: contain` on the row, or on `<main>`, does **not** stop it; only on `html` does it. We don't set it on `html`, because on a phone that could take away the edge gesture. What Chrome on a real Android phone and Safari on a real iPhone do is checked by hand (TESTING.md §2.155).

**Guards:** `__tests__/noSwipeNavigation.test.ts` reads the source: who may hear a touch, who may go back, and that every sideways row, and nothing else, has the class. `pages/swipeBack.test.tsx` slides on the seven real pages.

No migration, no new dependency, no backend change.

Tests: TESTING.md §2.155.

---

## 115. Students: Side by side (feat/students-side-by-side)

**Before:** going through several students in a row meant opening a page and going back, each time.

**Now** Students has a third view on a wide screen: the list on the left (366px), the open student on the right.

### The view

- `ViewSwitch` offers Cards, Side by side, List. The value `side` is kept in the same `students_view`. It is offered from 1200px. In a narrower window the button is gone and Cards are shown; what was remembered stays, so the view is back when the window is wide again.
- One exception: while a form of the open student is on the screen, a window that gets narrower keeps the view until the form is closed. Otherwise what was typed would be gone.
- **The list** is the list of Cards: the same query, sections, counts, order, filters, "Show more" and search. `SideList.tsx` only draws it, one button per student, with the words of `cardView()`. Amber is on the words, never on the row: also "Dec 27 not marked yet" (§108). Rows have no buttons, so Mark is on the right, in the line above the three answers. The open row has `bg-accent-soft` and `aria-current`.
- **Keys** (`SideKeys`): Up, Down, Home and End go through the rows across the headings. One row is a Tab stop. Search results are plain buttons that Tab goes through.

### The student is not a copy

`StudentRecord` is the student's page (§111). With `beside` it is shown next to the list, and only this differs:

| | Own page | Beside the list |
|---|---|---|
| Top | Back | "Open the full page" |
| Headings | h1, h2 | h2, h3 (`Heading` in `PartView.tsx` counts one down) |
| The three answers | buttons next to the text | buttons under it |
| Reschedule | in the lesson's row | under the next lesson, and not in its row |
| Columns | two from 1024px | two from 700px of its own width (a container query), else one |
| Focus | goes to the name | stays in the list; a `role="status"` line says who is open |

A change to a student's page is made there, once.

### Who is open

`hooks/useSideStudent.ts`, kept in `useSamePlace` (§104): in memory only, not in the address, the history or the browser's storage.

- The first one opens by itself. After that only the person chooses.
- **After a save** somebody may leave the list (booked, under "To book"). They stay open.
- **Another filter** keeps them if they are among the rows that are loaded, also in a folded Quiet; otherwise the first one opens.
- **Deleted here:** the next one opens, or the one above the last. Deleted by a colleague: "This student wasn't found" stays, the list is read again, and nobody else opens by itself.
- Nobody in the list: "Choose a student".

### Loading

- **After a key** the name changes at once and the student is asked for 300ms after the last key (`load` in `StudentRecord` and `useStudentParts`). A click asks at once. Opening one student is 7 or 8 requests; ten fast Down presses are the same as one student. The server allows 500 per 15 minutes.
- **Never one student under another's name.** `StudentRecord` has the student's id as its key, so nothing of the last one is left, and every query has the id in its key, so a late answer goes to its own student. Until the student is there: the name from the list, and gray blocks.
- A failure is said on the right with "Try again". The list goes on working.

### Scrolling

`.frame-main:has(> .side-by-side)` in `index.css` keeps the page as high as the window, only in this view. The list and the student each scroll by themselves; `<main>` doesn't. The right part has the student's id as its key, so another student starts at the top. After a booking or a move it goes to its start too, and the list stays (§120). The list is marked `data-keeps-place`, which is what `useSamePlace` puts back.

### Found on the way: Payments crashed after a student's page

Students, a student, and then Payments in the menu: "Something went wrong". `useSamePlace` remembered one page only and recognized "the page before" by its number in the history, so Payments was given what Students had kept. It now remembers by address (§104).

No migration, no new dependency, no backend change.

Tests: TESTING.md §2.156.

## 116. Every form asks before typed work is lost (feat/forms-ask-before-leaving)

**Before:** only the edit panels of a student (§112) asked "Leave without saving?". In the older forms the phone's Back left the whole page, and what was typed was gone.

**Now** the same is true for: Book and Reschedule a lesson, a vehicle, an instructor, the full student form and Add a student, Take a payment, a guardian, and the tabs of Settings (`useAskBeforeLeavingPage`). A new form gets it with `useFormDialog`.

### The pieces

| File | What it does |
|---|---|
| `hooks/useFormDialog.tsx` | For a form: a real dialog with a name and the focus inside, Escape, Back, and the browser's warning before a reload. Returns `dialog` (goes around the form), `close` (for every button that closes) and `leaveFor` (for a button that goes on to something else). |
| `useFormPart` (same file) | A part of a form that keeps what is typed to itself, or a dialog over the form, tells the form whether something is unsaved. Outside a form it does nothing. |
| `hooks/useLeaving.tsx`, `common/Ask.tsx` | The question. Moved here from the student's panels, which use the same ones. Since §133 it is a window with a place of its own in the history. |
| `hooks/useAskBeforeLeavingPage.tsx` | The same question for a form that is a page and not a window: the tabs of Settings. It asks for another tab, a link of the app and Back; the browser asks before a reload. A button that leaves by itself (Sign out) doesn't ask. |
| `hooks/useBackCloses.ts` | The places in the browser's history. |
| `utils/formChanges.ts` | Compares a form with what it opened with. |

### What counts as typed

- Only a difference from what the form opened with. What it filled in by itself (today, the hours, the chosen student, their address) doesn't count, and typing something and taking it out again is no change.
- In the student form also: a guardian that is typed or staged, and what is typed in its Enrollment tab and dialogs.
- In booking: also a time that was chosen from the search. A time given by the calendar doesn't count. Once booked, nothing is unsaved.
- When the student is loaded again while the booking is open, the pickup address follows only if nobody has changed it.
- Nothing typed is stored in the browser or the address.

### While saving, and after

Nothing closes the form and Back is undone. A second press sends nothing (`useSendOnce`). After the save, closing never asks. After a failure the form is still there and asks as before.

### Back, and the history

- What is open has places in the history on top of the page, at the page's own address: `state: { over: 1 }`, 2, 3. One for a form, one more for each step in booking and for each dialog over the form. So Back is one step, and a dialog over a form closes before the form.
- `useBackCloses.ts` keeps one list of what is open and compares it with where the browser is after every change. It adds places, or goes back over the ones too many. One form that closes while another opens changes nothing.
- **After a reload** the browser still has the places, and nothing is open. `FollowHistory` in `App.tsx` goes back over them at once: they never use up a Back, and the page is never left because of them. The same for Forward onto such a place.
- A Back that comes before the router has drawn the new place, or together with our own going back, counts as a Back.
- Only `BackButton`, `useBackCloses` and `useGoBack` go back in the history (§114).

### Escape and Back in booking

Back goes one place back and keeps what was chosen: the lesson details, then checking, then the times, then the form closes (§117). Escape shuts the details first. X, and Escape without the details, are about the whole form. It has no Cancel button since §117.

### The menu behind a form

It can't be reached: the form covers it, and Tab stays inside. So there is no link to ask about. Buttons inside a form that lead to something else ("Book Lesson", "Enroll another student", "Mark complete") ask first.

### Real dialogs

Every one of these forms, and Delete student, has `role="dialog"`, `aria-modal`, a name, and `FocusTrap`: the focus stays inside and goes back to the button that opened it, or to the page if that button is gone. After a lesson is booked or moved it goes to the page's heading instead (§120). Delete student has nothing to lose and never asks. The ways to pay in Take a payment are 44px high.

The student's panels (§112) behave as before. They don't warn before a reload.

No migration, no new dependency, no backend change, and nothing a form sends is different.

Tests: TESTING.md §2.157.

## 117. Booking opens on the open times (feat/booking-new-look)

**Before:** five steps (what to search for, instructors, one instructor's times, checking, done). The times were hidden inside each instructor.

**Now** `SmartBookingForm` opens on a week of open times. Picking one, checking it and booking it is all there is. Moving a lesson is the same screen.

### The pieces

Everything is in `components/scheduling/SmartBookingForm/`.

| File | What it does |
|---|---|
| `index.tsx` | What the lesson is, where in the form it is, and what is sent. Draws its own shell: no `GlassWindow` around it. |
| `useBookingTimes.ts` | The open times, a week at a time: what is asked for, and what stays on the screen meanwhile. |
| `WhoStep.tsx`, `ReadyToBook.tsx` | "Who is the lesson for?", when no student is given, and who is ready to book (§129). |
| `Times.tsx` | The week, the days and the start times, for a phone and for a laptop. |
| `LessonDetails.tsx` | "Change": pickup and length; under "More" the price and the lesson number, or when moving the price and, on a phone, the note (§119). |
| `Check.tsx` | The permit, the instructor, the note; and "Lesson booked". |
| `LessonPayment.tsx`, `useLessonPayment.ts`, `attempts.ts` | The payment, its buttons, and the look-up when no answer came back (§127). |
| `picks.ts`, `LessonChange.tsx` | Several times at once: what goes together with them, and "Change" for one of them (§128). |
| `utils/bookingTimes.ts` | The rules, with no React: weeks and limits, one entry for each start time, the words for a distance, the permit. |

### The layout

- **From 1280px:** one window of at most 1300px, the week on the left and "Check and book" on the right. A day with no times gives its column up and is named below; a day that is over is not named.
- **Below that:** the phone's layout. It fills the screen under 768px and is a window from there on. "Check and book" is a step of its own.
- A time clicked on the calendar needs no week beside it, so it is the narrow window on a laptop too.
- The button at the bottom floats. It is `sticky` inside the one scroller, so it takes its own room at the end and never covers the last time. What is picked is scrolled above it when it grows.

### Which times, and how often the server is asked

- `POST /availability/find-slots-ranked`, unchanged. No time of day is sent any more; everything it answers is shown.
- **First:** today to the Saturday after next week, one request. It opens on the week of the first open time, and stepping inside those weeks costs nothing. **After that** one request for each week somebody goes to.
- **"Look further ahead"** asks for the next eight weeks at once. No search is ever longer than the server's 180 days.
- The key of each query holds everything the answer depends on. So an old answer that comes late has no place on the screen, and the same question within 60 seconds isn't asked again. The key starts with `'availability'`: a booking, a move and a refused time (§118) make all of them old.
- While something loads the last times stay, are marked busy and can't be picked. Another student's times are never shown.
- While the details are open nothing is searched. It is searched once, when they are shut, and only if the pickup, the length or the instructor is another one.
- Without a ZIP, or without the school's date, nothing is searched.
- Morning, afternoon and evening have the server's limits (`filterByTimePreference`): before 12:00, 12:00 to 16:59, from 17:00. What is before 6:00 or after 21:00 is in the nearest one.

### Which instructor

- One entry for each start time, holding everyone who is free then **in the server's order**. There is no second ranking. With several of them the form asks who teaches (§130), also when moving a lesson. No code takes the first one.
- The words come from the server's `proximityScore`: **Closest** only for one person whose score is higher than everybody else's at that time, else **Nearby** (70 and over), **A bit further** (50 and over), **Far**. With no ZIP on file for the instructor: "Distance not known". `outsideServiceArea` adds "outside usual area".
- The score is of regions, not of streets. That is why equal scores are both "Nearby".

### What is sent

The same as before, for a new lesson and for a moved one, except that moving names no car since §118, and no kind and no unchanged price since §119. `requestBodies.test.tsx` holds it against requests recorded from the form before this one.

- The button has no price, because the server may take the driver education discount off.

### Finding the student

`GET /search/people`, which searches the whole school on the server, 250 ms after the last key. One request for a search and one to load the student who is picked, however many students there are. The list of the 100 newest is gone.

### The permit

`permitWarning` compares two `YYYY-MM-DD` texts: before the lesson's day warns, the same day doesn't. It never stops a booking.

No migration, no new dependency, no backend change. `GET /availability/date-presets` has no caller in the app any more; it was left in place.

Tests: TESTING.md §2.158.

## 118. Only times that have a car, and a moved lesson keeps one (fix/booking-needs-a-free-car)

**What went wrong.** Booking needs a free car, but the search for open times never looked at cars. So the form offered times that booking then refused, said "just taken", and offered them again. And moving a lesson sent `vehicleId: null`, because found times carry no car, which took the car off the lesson without a word.

### One rule for the car

The rule is `carsFor` and `carIsOut` in `utils/bookingRules.ts`; the reading is in `services/bookingCars.ts`. The search, booking and moving all use them.

| The school and the instructor | The car |
|---|---|
| The instructor has active cars of their own | One of those. All busy: the time isn't available, also when a school car is free |
| Otherwise, the school has active cars of its own | The first one that is free, oldest first |
| Neither | The lesson goes without a car, and cars limit no times |

- Only `status = 'active'` counts. Leased cars are never picked by the server, only by hand.
- A car is out while **any** lesson that holds its time has it, whoever teaches it, also an inactive instructor. Cancelled and no-show lessons hold nothing. End to start is fine; the buffer is about instructors, not cars.
- `checkSchedulingConflicts` looks at every car that is named, whoever owns it. Before, it skipped cars that belong to an instructor. One exception: an edit that moves nothing (a note, say) on a lesson whose own car is in two lessons already can still be saved.
- Who owns a car can be changed later (fix/vehicle-owner-saved): `PUT /vehicles/:id` saves `ownershipType` and `ownerInstructorId` together. Before, it ignored both and said the vehicle was updated. An instructor's car must name an instructor of the school; any other car names nobody. A change counts for the next booking; lessons that already have a car keep it. Test: `vehicleOwnerRealDb`.

### The search

`readCarsForSearch` reads the active cars and the lessons that have one, once for the whole school and range: two queries, and one more when a lesson is moved. The ranked search does it before it goes through the instructors and hands the answer on (`hasCar`). It is the last check of a time, so nothing else about the times or their order is different. Found times still carry `vehicleId: null`: which car it is gets decided when it is booked.

### Moving

A `PUT /lessons/:id` with a date, a time or an instructor and **no** `vehicleId` lets the server decide, under the booking locks (§106), with every car it may pick locked:

1. The same instructor, and the lesson's car is in use and free then: it is kept, whatever the rule would pick.
2. Otherwise the rule above, for whoever will teach it. A lesson without a car gets one.
3. No car free: 409 `vehicle_busy`, and nothing is changed.

Sent with the time the lesson has already, a car it has is left alone, and one without a car gets one only if one is free. The search for a moved lesson (`excludeLessonId`) knows all this, so it leaves out the same times.

`vehicleId` with an id, or `null` to take the car off, works as before. `lessonsApi.update` has two callers: the booking form, which names no car, and `LessonDetailsPanel`, which always does and never sends a time.

### What the form says

Every 409 with a `conflictType` goes back to the times. An amber message right under the header says it, scrolled into view and read out once, until another time is picked:

- First "Nothing was booked." or "The lesson was not moved."
- `vehicle_busy`: "No car is free at that time. Pick another time." Someone came first (`instructor_busy`, `student_busy`, `capacity_reached`, `buffer_violation`): "That time was just taken. Pick another one." The others say their own reason. Words: `refusedTimeMessage`.
- If that day has no times left, the form goes to the next open day and names it. If none is known yet, it looks eight weeks further, once.

The refused time (`slotKey`: day, start, instructor) isn't offered again in this form, whatever the search finds. Others who are free then stay. Another length, pickup or student makes it available again. The note and everything chosen stay.

### Lessons saved before

They were not touched. Upcoming lessons without a car in a school that has cars (only reads):

```sql
SELECT t.name AS school, l.date, l.start_time, l.end_time, i.full_name AS instructor, l.id
FROM lessons l
JOIN tenants t ON t.id = l.tenant_id
JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
WHERE l.status = 'scheduled' AND l.vehicle_id IS NULL AND l.date >= CURRENT_DATE
  AND EXISTS (SELECT 1 FROM vehicles v WHERE v.tenant_id = l.tenant_id AND v.status = 'active'
              AND (v.ownership_type = 'school_owned' OR (v.ownership_type = 'instructor_owned' AND v.owner_instructor_id = l.instructor_id)))
ORDER BY t.name, l.date, l.start_time;
```

A car is added in the lesson's details, or by moving the lesson.

No migration, no new dependency.

Tests: TESTING.md §2.159.

---

## 119. A moved lesson keeps its price, and a lesson has one kind (fix/moved-price-one-lesson-kind)

**What went wrong.** Moving a lesson sent the price in the form, which was the school's default, so a $70 lesson became $150 because its day changed. And the form offered "Road test" and "Observation", which `lessons_lesson_type_check` has never accepted, while the details panel could turn a drive into "Classroom".

### The price of a moved lesson

- The price box starts at the lesson's own `cost`. `PUT /lessons/:id` carries `cost` only if the price in the box is another number. Without it `updateLesson` leaves `cost` alone.
- "The price will be $150.00. It is $70.00 now." shows only then, and is gone when the old price is typed again.
- An emptied box counts as not changed and shows the old price again when it is left (`common/NumberInput`). A typed 0 is a price of $0.
- The length, the pickup and the instructor don't touch the price.
- `cost` already has the drivers ed discount taken off, and `de_discount_applied` says how much it was. Only `createLesson` works it out. A move doesn't take it off again or put it back, also when a new price is typed.
- A new lesson, "Book again" and "Book another" start at the school's default price, as before.

### One kind of lesson

Road tests are the DMV's, observation isn't needed, and drivers ed has its own Classroom section. So a lesson is `behind_wheel` and there is nothing to choose.

| Request | `lessonType` | Answer |
|---|---|---|
| `POST /lessons` | none, `null`, `behind_wheel` | saved as `behind_wheel` |
| `POST /lessons` | anything else | 400 |
| `PUT /lessons/:id` | none, `null`, or the kind it has | saved, the kind untouched |
| `PUT /lessons/:id` | anything else | 400, nothing saved |

- The 400 says "Lessons are behind the wheel. Drivers ed is booked in Classroom." The rule is `assertKind` in `lessonService.ts`, not in the route, because an update has to know the kind the lesson has.
- `updateLesson` never writes `lesson_type`. The app sends no kind on a move or a details save.
- **Lessons saved as `classroom` or `road_test_prep` stay as they are**, and the constraint still allows them. Where they are shown, plain text says so ("Classroom", "Road test prep"; `utils/lessonKind.ts`). For a normal lesson nothing is said that wasn't before.
- They no longer count toward the driving hours (§121).

### Prices that earlier moves changed

They stay as they are, and they can't be found reliably: nothing keeps a lesson's earlier price, and a move, an edit in the details and a price typed on purpose leave the same row. Only one group gives itself away: the discount is noted, but the price is the full default. This only reads, and finds only those (a price typed on purpose can be among them):

```sql
SELECT t.name AS school, l.date, l.cost, l.de_discount_applied, l.updated_at, l.id
FROM lessons l
JOIN tenants t ON t.id = l.tenant_id
JOIN tenant_settings ts ON ts.tenant_id = l.tenant_id
WHERE l.de_discount_applied > 0 AND l.cost = ts.default_lesson_cost
ORDER BY t.name, l.date;
```

No migration, no new dependency.

Tests: TESTING.md §2.160.

---

## 120. After a booking or a move, the page opens at its start (fix/start-of-page-after-booking)

**Before:** after "Done" the page under the form was somewhere down. There were two reasons. Nobody took it to its start; and opening a form took it to its **end**: `FocusTrap` put the focus on the dialog, which stands after everything else on the page, and the browser scrolled there.

**Now**, as if the page had just been opened:

| The form is closed | The page | The focus |
|---|---|---|
| after a lesson was booked, with Done, X, Escape or Back | at its start | the page's heading |
| after a lesson was moved | at its start | the page's heading |
| after "Book another" that is then given up | at its start: one was booked | the page's heading |
| without booking or moving | where it was, to the pixel | what opened the form |

The address, the view, the day, the filters and the search stay. Nothing is loaded again that wasn't before.

### One place

`utils/startOfPage.ts`. The four places that open the form do nothing for it: `SmartBookingForm` knows that something was saved, and calls `startPageOver` while it is taken away. That is before the browser draws, so the old place is never seen without the form.

- **What moves:** `<main>` (§63), or in Side by side the part marked `data-starts-over`, the student. The list, and a week or day grid inside the page, keep their places.
- **Once, and then never again.** A page at 0 stays there when its lists come back longer or shorter, so there is nothing to hold on to and no waiting time. Somebody who scrolls is left alone.
- **`useSamePlace`** may still be on its way to an old place. The page is sent `startsover`, and it lets go, as it does for a touch.
- **The focus:** `FocusTrap`, `useStudentForms` and `useKeepFocus` ask `focusedOnStart()` before they give the focus to anything. The first one that asks puts it on the heading, without scrolling, so it goes there once. In Side by side that is the student's name.
- **A dialog that is still open** (Lessons on a student's page on a phone) keeps its place and the focus. The page under it is at its start already, and the heading gets the focus when that dialog closes.

### Dialogs and the page behind them

- `FocusTrap` opens without scrolling, for every dialog. Before, the page behind any of them could go to its end.
- `still` (booking only) also closes without scrolling, when what opened it is half out of sight. Other forms close as before.
- `PageHeader`'s `<h1>` can get the focus (`tabIndex={-1}`). The ring shows only after the keyboard was used.

No answer from the server ("it may have been saved") doesn't count as booked: the page stays where it was.

**Known limit, older than this:** right after "Lesson booked" the form takes its earlier steps out of the browser's history (`useBackCloses`, §104). A Back in that instant, on a slow phone, is used up by it: the form stays open and a second Back closes it.

No migration, no new dependency, no backend change.

Tests: TESTING.md §2.161.

---

## 121. Only behind-the-wheel lessons count as driving (fix/only-driving-counts-as-driving)

**Before:** every completed lesson of the driving program counted toward the required hours, whatever its kind. New lessons can only be `behind_wheel` (§119), but an older one saved as `classroom` or `road_test_prep` made a student look finished too early, and the certificate worksheet could miss its warning.

### The rule

A lesson counts as driving when its `lesson_type` is `behind_wheel`. It stands once, in `backend/src/utils/drivingLessons.ts`: `countsAsDriving(kind)` for code and `countsAsDrivingSql(alias)` for a query.

- `computeStudentProgress` leaves other lessons out before it counts anything: hours, lessons, percent and label, on both tracks. `lessonType` is a required part of its input, so a caller that doesn't read the kind doesn't compile.
- The app never looks at the kind to decide this. Every lesson the server sends says so itself: `countsAsDriving`.

| Place | Counts |
|---|---|
| Progress everywhere (list, student's page, record, lesson panels, calendar note) | driving |
| Certificate checklist and worksheet: hours, lessons done, lessons still scheduled, `underRequired` | driving |
| Transcript | the total: driving. The list: every lesson, an older one with "Classroom, not counted as driving" |
| Students, next step Book and "All hours done" (§108, §122); `scheduledDrivingLessons` | driving |
| The number a new lesson gets, what is still to book, "Lesson 3, 2 more hours to book" (§122), "2 done, 1 booked" beside Lessons on a phone, the three boxes on the Progress tab | driving |
| What a student owes, lesson prices, instructors' hours and pay, reports, the dashboard's lesson counts | every lesson |
| Cars, times, daily limits, reminders, quiet and follow-up (somebody was in touch), closing a student out | every lesson |
| Finish and "Mark complete" wait while a lesson is on the calendar | every lesson, as before |
| The archive's seal | every completed lesson with its kind, and `hoursTaught` from the driving lessons only (§124) |
| Drivers ed: classroom days and online hours | no lessons at all, as before |

### What staff see

Beside the kind of an older lesson: "Doesn't count toward driving hours" (`notCounted` in `utils/lessonKind.ts`), on the student's page, in both lesson panels and in the History tab. In the panels its own number stands alone ("Lesson 3", not "3 of 3"). A normal lesson says nothing new. When only such a lesson is on the calendar, the card offers Book and says "No driving lesson booked".

### A student who is short

Nothing is refused that was allowed before. The worksheet warns (`underRequired`, never a block, §74), the student's page says "4 of 6 hours", the list offers Book instead of Finish. The owner or an admin can still mark the program complete under Enrollments, and a certificate can still be recorded. Completed programs stay completed; issued certificates keep the hours they were issued with. Which hours a certificate records: §125. A certificate request that was waiting for approval, for a student with an older lesson, is shown to the approver again, because the checklist it was made with has changed.

No migration, no saved data changed. The note in an event that is already in an instructor's Google Calendar changes the next time that lesson is synced; the calendar link (ICS) is right at once.

### A list for the office

Driving students who are completed, or have an issued DL 400D, with fewer driving hours than required. It only reads. No names, phone numbers or permit numbers. Rows where the count changed come first in each school; the others were short before as well. Adults are in it too, although they have no required hours by law.

```sql
WITH hours AS (
  SELECT e.tenant_id, e.id, e.student_id, e.completed, e.completed_at, e.hours_required,
         COALESCE(SUM(l.duration), 0) / 60 AS before,
         COALESCE(SUM(l.duration) FILTER (WHERE l.lesson_type = 'behind_wheel'), 0) / 60 AS now
  FROM enrollments e
  LEFT JOIN lessons l ON l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'completed'
  WHERE e.program_type = 'driver_training'
  GROUP BY e.id
)
SELECT t.name AS school, h.student_id,
       ROUND(h.before, 2) AS hours_counted_before,
       ROUND(h.now, 2) AS hours_counted_now,
       h.hours_required,
       (h.completed_at AT TIME ZONE 'UTC' AT TIME ZONE COALESCE(ts.timezone, 'America/Los_Angeles'))::date::text AS completed_date,
       c.status AS certificate_status
FROM hours h
JOIN tenants t ON t.id = h.tenant_id
LEFT JOIN tenant_settings ts ON ts.tenant_id = h.tenant_id
LEFT JOIN LATERAL (
  SELECT status FROM certificates
  WHERE enrollment_id = h.id AND tenant_id = h.tenant_id AND form_type = 'DL_400D'
  ORDER BY (status = 'issued') DESC, created_at DESC
  LIMIT 1
) c ON true
WHERE (h.completed OR c.status = 'issued') AND h.now < h.hours_required
ORDER BY t.name, (h.before > h.now) DESC, h.completed_at, h.student_id;
```

Tests: TESTING.md §2.162.

---

## 122. Done when the hours are done (fix/finish-goes-by-hours)

A minor needs a number of driving hours, not of lessons. The app turned the hours into lessons and measured progress in those, so three 1-hour drives at a school with 2-hour lessons read "3 of 3", 100%, and Finish was offered at 3 of 6 hours. Now the hours decide, and the lessons are only said beside them.

"Hours are counted" means `progress.track === 'hours'`: a minor, a student without a date of birth on file, or one pinned to hours by an admin. An adult (`'lessons'`) is as before, but for the small word "done" in the circle.

**The rule** is in `computeStudentProgress` (`studentProgressService.ts`) and nowhere else, in whole minutes:

| Field | What |
|---|---|
| `percentComplete` | minutes done of minutes required. 100 only when nothing is left; otherwise at most 99, also for 99.6 |
| `hoursToDo` | required minus done |
| `hoursToBook` | required minus done minus scheduled |
| `lessonsToDo`, `lessonsToBook` | those, divided by the school's standard lesson length, rounded up |

None is ever below 0. The minutes done are added up in one place (`done` there), with the hours from another school (§123). `lessonsRequired` is no longer sent for these students, because how many lessons it takes isn't fixed; adults keep it (the bar for instructors and the lesson panel read it).

**Required hours 0 or missing:** never done, 0%, the circle has only the hours done, and the words are "2 lessons done, required hours not set".

**Next step** (`studentNextStep.ts`), `isReadyToMarkComplete`, "Closest to done", the turning-18 alert and the calendar note ask this rule. WHEN Book comes is unchanged. Finish still waits while a lesson is on the calendar.

**The words** are in `frontend/src/utils/drivingHours.ts`, one function for each sentence; the app never works out what is left (`progressCalculationOwnership.test.ts`).

| Where | What it says |
|---|---|
| Circle (`ProgressRing`) | "4/6" over "hours", read out as "4 of 6 driving hours"; past the goal "7" over "hours". In Side by side's list it is too small for the word, so the line beside it starts with "4 of 6 hours". The text is drawn in the circle's own measure: what fits at one size fits at all |
| Cards, the student's page | "2 lessons done, 1 to go", a line of its own above the one that was there. No "to go" for somebody who left |
| List | "4 of 6 hours", the bar in hours, the lessons under it |
| Lesson not booked yet | "Lesson 3", "2 more hours to book", while there are any |
| Booking form | "1 lesson left, 2 hours"; after booking "1 lesson left to book, 2 hours" or "all 6 hours are booked". From a fresh `GET /students/:id`; when that fails, nothing is said after booking |
| Lesson panels | "Lesson 3" without "of 3", and the hours |
| Record, Progress tab | the big words and the bar are hours, the lessons under them |


**One program does end by itself:** extra lessons (§135). They have no hours and no certificate, so there is nothing to decide. Every other program is finished by a person.

**Completing with too few hours is not refused.** It is said first (`ShortHoursWarning`, words from `shortHours`), in amber with an icon: "Mia has 3 of 6 driving hours." For a minor also "A minor can't get the DMV certificate before 6 hours.", without a date of birth "The date of birth is missing." The button says "Finish with 3 of 6 hours". `POST /enrollments/:id/complete` checks, answers and records as before.

| Way to complete behind the wheel | Warning |
|---|---|
| Finish on a card, in the list, in Side by side or on the student's page | in `FinishWindow` (§108); only offered when the hours are reached, so it shows when a lesson was corrected meanwhile |
| "Finish program" right after the last lesson (below) | the same window |
| "Finish program", for an adult or driver education "Mark complete", in the green card of the three dots (§126), in the same places | the same window |
| Full record, Enrollments, "Mark complete" (also reached from the button at the top of the form) | yes: this is where it can be done with too few hours |
| Full record, Progress, "Mark program complete" for somebody who turned 18 | yes |

Driver education has no driving hours and no warning: the Classroom page, the Enrollments tab, and "Complete & issue certificate" on Certificates.

**The lesson invite** worked out its total as hours / 2. It uses the school's standard lesson length now ("Lesson: 2 of 6" with 1-hour lessons). With 2-hour lessons the text is the same.

The worksheet, the certificate checklist and the transcript add up our driving hours in their own queries (same lessons, same hours). Hours from another school stand beside them there (§123).

### Badges: Mile One, Cali Cruiser, Golden Ticket (feat/student-badges)

`computeStudentBadges`, beside `computeStudentProgress`, is the one rule. Before, the browser counted 1, 2 and 3 lessons for everybody, only in Full record.

| | Counted in hours | Counted in lessons |
|---|---|---|
| Mile One | first driving lesson completed here | first driving lesson completed |
| Cali Cruiser | half of the required hours done | second driving lesson completed |
| Golden Ticket | all required hours done | program marked completed |

- "Done" is `minutesDone`, which progress uses too: our drives (§121) and the hours from another school (§123). Hours or lessons is `progressTrackOf`, live, so somebody who turns 18 before finishing moves to the right column, with progress. For a program that is over it is as of that day: a later birthday takes nothing back.
- Without required hours the last two come only with the program. A completed program has all three. One that was dropped, or a student who is archived, keeps what was earned, with nothing "to go".
- **Nothing is stored.** Correct a lesson, and the badge follows.
- **The day** is that of the lesson that earned it, or of completing. It is `null` when it can't be known: hours from elsewhere reached it by themselves, or their proof is dated after our lesson, so nobody knows which came first.
- It is of the program progress shows (`getDisplayDriverTrainingEnrollmentsBatch`). Driver education only: an empty list.
- **Extra lessons (§135) earn no badge and take none away.** Progress, hours and badges are always of the program that counts hours: an extra one is never `activeEnrollment`, and its lessons are in no number of the finished one. Its `hours_required` is 0, and nothing reads that as "0 of 0".

`GET /students/:id/badges` (`studentBadgeService`), for whoever may open the student: an instructor only those of Students and Past students (§28; otherwise 403), another school 404. Of each badge `badge`, `earned`, `earnedOn` and `toGo`: a number of lessons for the next one, `later`, `completion`, or `null`. Nothing else.

**The moment.** Completing a lesson, a program, or a day in the Review Queue answers `badges` beside `data`, only when that request itself changed something and earned one: what there is now, less what there would be without it. A second press earns nothing. Each entry has the student's first name and `textTo`: under 18 the primary guardian, else the student (also without a birth date, §111), and `null` without a number. An instructor completes only their own lessons, and has these numbers with them (§28); when the lesson was more than 90 days ago `textTo` is `null`. It is worked out after the save; when that fails it is logged, and the save stands.

**On the screen.** `Badges` (`components/badges/`) only draws what the server sends, and knows no role or page, so a student portal can use it. `BadgesCard` is the card on the pages (§28, §111); without badges, or when they don't load, there is no card. `BadgeMomentProvider`, above the pages, shows `BadgesEarnedWindow` once the window that did the marking has closed; whoever completes something calls `celebrate(answer)`. `useHoldBadges` keeps it away while lessons are marked one after another (§104).

**Ready to finish, in the same window** (feat/finish-student, §108). When the answer has `ready`, the student gets a card "All 6 hours are done" with "Finish program", under the badge or by itself. Several lessons marked at once: one window, with a card for each student, whoever can be finished first. "Finish program" puts the question of §108 in its place; Cancel brings it back, and after finishing the other students are still there. A badge that was shown isn't shown again.

"Text Laura" is an `sms:` link with the words in it (`smsLink`): the person sends it from their own Messages. **The app sends nothing and saves nothing.** From 1024px there is also "Copy text". A badge is not the DMV certificate: no text here may say passed, licensed or certified.

Pictures: [phone, before and after](screenshots/badges-phone-before-after.webp), [laptop, before and after](screenshots/badges-laptop-before-after.webp), [the moment on a phone](screenshots/badges-moment-phone.webp), [and on a laptop](screenshots/badges-moment-laptop.webp). Tests: TESTING.md §2.179.

---

## 123. Hours from another school (feat/hours-from-another-school)

Some students start at another school and finish with us. The office adds the driving hours they bring, with proof, and those count toward the required hours. It stays clear which hours were ours, which weren't, and who added them.

**The table** `other_school_hours` (migration `017_other_school_hours.sql`, the only schema change): tenant, enrollment, school name, whole minutes, the date on the proof, its kind (`transcript`, `letter`, `other`), added by and when, removed by and when.

- An entry is never changed and never deleted, only marked removed, once. A trigger refuses anything else, `TRUNCATE` too. A wrong one is removed and added again.
- Checks: minutes above 0, a school name that isn't blank, a known kind, and `removed_by` and `removed_at` both set or both empty.
- The unique index `other_school_hours_no_copies` refuses an exact copy (same enrollment, school without regard to capitals and spaces, date, minutes, not removed), also when two people save at the same moment.
- `enrollments` has no unique key on (id, tenant_id), so no foreign key can say that tenant and enrollment belong together. `otherSchoolHoursService` reads the enrollment by both, locks it, and writes that tenant.
- The foreign key to `enrollments` has no `ON DELETE` action: an enrollment with entries can't be deleted.

**Adding and removing** (`otherSchoolHoursService.ts`, owner, admin and staff):

| Route | Body | Refused with |
|---|---|---|
| `POST /enrollments/:id/other-school-hours` | `schoolName` (120 characters at most), `hours` (quarter hours, above 0, at most `TRAINING_HOURS_MAX`), `proofDate`, `proofKind`, `proofSeen: true` | 400 for a box that is wrong, a date after the school's own today, or a driver education enrollment; 404 for an unknown enrollment or another school's; 409 for a program that isn't active, a completed program, an archived student, a student who isn't counted in hours, or a copy |
| `POST /enrollments/:id/other-school-hours/:entryId/remove` | none | the same 400, 404 and 409, except that it is allowed for a student who isn't counted in hours any more; 409 when it was removed already |

Both lock the student and then the enrollment, as completing does, so there is never an entry on a program that was completed first. Both write their line in the audit log (`other_school_hours.added`, `other_school_hours.removed`, on the student) in the same transaction, with the school, hours, date and kind of proof. Afterwards the student's calendar events are written again.

**The hours.** `computeStudentProgress` has a required input `minutesElsewhere`, added to the one sum of minutes done, so a caller that forgets it doesn't compile. Its callers load the minutes in one query for all their students (`otherSchoolHoursReads.ts`). `progress.hoursElsewhere` says how many came from elsewhere. `lessonsCompleted` and lesson numbers stay ours. An adult on the lessons track is as before, also with entries. With every hour done elsewhere and no lesson here, the next step is Finish, not "Call: no lessons".

| Where | What it says |
|---|---|
| Circle, list, Side by side, booking form, calendar note, warning before completing | the total, as in §122 |
| Beside it | "1 lesson done here, 1 to go", "No lessons here yet, 2 to go"; without entries as in §122 |
| Student's page, Lessons | each entry above our lessons, with a building instead of the check mark: "2 hours at another school", "Golden State Driving School, Nov 14", "Transcript on file". The last row is "Add hours from another school", only for students counted in hours |
| Student's page, History | "Added 2 hours from Golden State Driving School today by ...", and the same for a removal |
| Full record, Progress | the entries, read only |
| Lesson invite | "Lesson: 1 of 2" counts what is left for us: the required hours less those from elsewhere |

The form is `HoursElsewhereSheet` (a `GlassWindow`, §133), the question before removing `RemoveHoursDialog`. The line "4 of 6 hours after this. 2 more to do." is a preview from the server's own `hoursCompleted` and `hoursToDo`.

**Certificates.** `getCertificateChecklist` returns three figures: `hoursCompleted` (our own, as always), `hoursElsewhere` and `hoursTotal`, and the entries. What is printed on a certificate is as before; its record has all three and the required hours (§125).

| Who asks | What it uses |
|---|---|
| `approvalService`, checking a request | only whose enrollment it is |
| `approvalService`, the snapshot of a request | our own hours as before. Only when the enrollment has entries, also removed ones: `hoursElsewhere`, `hoursTotal` and each entry in words. So a request from before this feature isn't "changed" by new fields, and one is changed once entries are added or removed after it |
| `getStudentBtwSummary`, the worksheet | "4 hours here, 2 at Golden State Driving School", then "6 of 6"; `underRequired` by the total |

**The transcript** for a student who leaves keeps our lessons and "Total completed hours". Entries follow in a part of their own, "HOURS REPORTED FROM ANOTHER SCHOOL", with a line that this school did not give that training. Without entries the file is letter for letter what it was.

**Keeping the records.** A student with entries, also removed ones, can't be deleted. Dropping and archiving keep the rows. The archive seal has the hours and each entry that counts, without the school's name (§124).

**None of ours:** prices, balances, payments, instructor hours and pay, cars and the calendar never see an entry. It isn't a lesson. The proof itself isn't uploaded: the school keeps the copy.

---

## 124. The archive seals what really happened (fix/archive-seal-real-hours)

Archiving makes `students.archive_hash`, a SHA-256 over the student's facts. Until now some of those facts were wrong and they weren't kept, so no seal could be checked. **Version 2** has the real ones and keeps them.

**What is sealed** (`collectSealFacts` in `studentService.ts`): ids, dates, numbers and codes. No name, email, phone, address, birth date or typed text, except the school's own license number and the certificate serials.

| Where | Facts |
|---|---|
| The student | `sealVersion: 2`, `studentId`, `schoolLicenseNumber`, `archiveDate` (the school's day), `enrollments`, and `closeOuts` when there are any: `id`, `reasonCode`, `closedDate`, `lessonsCancelled`, `amountWrittenOff` |
| Every completed or withdrawn program | `enrollmentId`, `programType`, `hoursRequired`, `lessonsTaught`, `hoursTaught`, `certificateSerials`, and `writeOffs` when there are any: `id`, `entryType`, `amount`, `reasonCode`, `reversesId`, `closeOutId` |
| Completed | `completedAt` |
| Withdrawn | `status: 'withdrawn'`, `withdrawnDate`, `withdrawalReasonCode` (the drop's code, null for a plain Withdraw), `closeOutId` |
| Behind the wheel | `hoursElsewhere`, `hoursElsewhereEntries` (`id`, `minutes`, `proofDate`, `proofKind`; not the removed ones), `hoursTotal` |
| Driver education | `hoursCompleted` as the office entered them, null when there are none; `cohort`: the class, its teacher and the days attended |

- `lessonsTaught` has the completed lessons of every kind, in the order date, start time, id: `date`, `durationMinutes`, `kind`, `instructorId`. `hoursTaught` has only those that count as driving (§121).
- Hours are added up in whole minutes, as in §122, and only then become hours with at most two decimals. `hoursTotal` comes from the minutes too, so it can differ by 0.01 from the two figures added.
- Every number is a JSON number (`Number()`), so `"6.00"` from the database and 6 are the same fact. Every date is read as text in SQL. Every list has a fixed order.
- The hash is made over canonical JSON: the keys of every object sorted, no spaces, UTF-8 (`utils/canonicalJson.ts`, the helper of the approval snapshots, §73). Its text may never change.
- A program that is still active isn't in the seal of a student archived for another, completed one, as before.

**Extra lessons** (§135) are sealed like any completed program, with `hoursRequired: 0` and no certificate. Form and version stay 2, because nothing about the form changed.

**A change to what is sealed, or to its form, is version 3**, with its own row here. Hashes that are saved are never made again, changed or cleared: no script, no backfill.

**The line in the audit log** is written in the same transaction: action `student.archived`, the student, who and when. New value: `archiveHash`, `sealVersion` and `facts`. Old value: `{ archiveHash }` with the hash that was there before, or null. If the line can't be written, the student isn't archived.

**Checking a seal.** Take the line's facts, make the hash again, compare. Read only:
```sql
SELECT created_at, actor_user_id, new_value->>'archiveHash' AS hash, new_value->'facts' AS facts
  FROM audit_log
 WHERE tenant_id = '<school>' AND subject_id = '<student>' AND action = 'student.archived'
 ORDER BY created_at;
```
```
cd backend && npm run build
node -e "const {snapshotHash}=require('./dist/utils/canonicalJson'); console.log(snapshotHash(JSON.parse(require('fs').readFileSync(0,'utf8'))))" < facts.json
```
The same hash means that the facts are the ones that were sealed. The last line's hash is the one in `students.archive_hash`. `jsonb` keeps the keys in its own order; the sorting makes that no matter.

**A hash without such a line was made the old way**, before this change. It isn't damage, and it can't be checked, because its facts weren't kept. They were:
- each lesson's minutes times 60 (a 2-hour lesson as 7200), and for a withdrawn program `hoursTaught` 60 times too high;
- for a completed program `totalHours`: the required hours, also when fewer were driven, and for driver education when none were entered;
- no hours from another school, no kind of lesson, older classroom lessons counted as taught;
- for a completed program, lessons at the same time in no fixed order;
- plain `JSON.stringify` in the order the code wrote it, no version.

**Archiving twice.** A student who is archived already is refused with 409, code `STUDENT_ALREADY_ARCHIVED`, "This student is already archived."; the hash, the date and the person stay. The student's row is locked first, so of two people at the same moment one gets the 409. Another school's student is still 404.

"Archive all eligible" sends one request per student. It goes on past this one code and stops at any other refusal, as before. The list is loaded again in every case, also after a refused single "Archive".

The Archive page shows and groups sealed records by the school's own day of `archivedAt` (`schoolDayOf` in `utils/timeFormat.ts`), not the day in UTC, which is already the next one in a US evening.

Tests: TESTING.md §2.165.

---

## 125. A certificate and a completed program record the hours really done (fix/certificate-real-hours)

Two fingerprints say what a student did: `certificates.fingerprint` (§73) and `enrollments.completion_hash` (§12). Until now both took `enrollments.hours_required` as the hours **completed** of a behind-the-wheel program. A program completed at 3 of 6 hours, after the warning (§122), went in as 6; hours from another school (§123) couldn't be seen; and the facts weren't kept, so nothing could be checked once a lesson had changed. **Version 2** has the real hours and keeps the facts, as the archive does (§124).

**The four figures**, in both records (`loadProgramHours` in `programRecords.ts`). Every value is text with two decimals, `""` for what a program doesn't have.

| | Behind the wheel | Driver education |
|---|---|---|
| `hoursRequired` | the required hours | the required hours |
| `hoursTaught` | completed lessons of this program that count as driving (§121) | `""` |
| `hoursElsewhere` | entries from other schools, not the removed ones (§123) | `""` |
| `hoursTotal` | both together | what the office entered (`manual_completed_hours`), `""` when nothing was |

Hours are added up in whole minutes and only then become hours, as in §122 and §124. So `hoursTotal` can differ by 0.01 from the two figures added.

**The certificate, `bdp.certificate.v2`** (`utils/canonicalCertificate.ts`): `v`, `certificateId`, `tenantId`, `serialNumber`, `formType`, `status`, `issueDate`, `enrollmentId`, `programType`, `completionDate`, the four figures, `issuedByInstructorId`, `preparedByIdentityId`, `approvedByIdentityId`, `reissueOfCertificateId`, `voidedOn`. That is version 1 with four figures in the place of `hoursCompleted`; every other rule is as in §73. The fingerprint is SHA-256 over the salt, a line break and the JSON array of `[name, value]` pairs, without spaces. It says what was issued, so `status` is always `issued` and `voidedOn` empty, also after a void.

**The completed program, `bdp.completion.v2`**: `v`, `enrollmentId`, `programType`, `completedAt`, and the four figures. The hash is SHA-256 over canonical JSON (keys sorted, `utils/canonicalJson.ts`), without a salt.

A change to either, or to its form, is a new version.

**The facts are kept in the audit log**, in the same transaction. If the line can't be written, nothing is saved: no certificate, no used stock number, no completion.
- `certificate.issued`, on the certificate: as before, and `version` and `facts`, the list that was hashed. It is written in `insertIssuedCertificateRow`, the one place that writes an issued certificate: directly, after approval, complete and issue, a replacement, and from a worksheet (§74).
- `enrollment.completed`, on the enrollment: `completionHash`, `version`, `facts`. It is written in `completeLockedProgram`, the one place that completes a program, used by `markEnrollmentCompleted` and `completeAndIssueDeCertificate`.

Nothing personal is in either. The salt is in no line, no answer and no log. No page and no route shows anything from the audit log, so nothing new is shown; a test looks for a new reader. The one rule that reads it takes the id of a fee's voided payment (§67).

**At the same moment.** Completing locks the student and then the enrollment (`lockProgram`), the order of adding hours from another school (§123), and reads the hours after that. A lesson is read as it is just before or just after a correction, never half. An approval of "complete and issue" locks in the same order.

**Checking a certificate.** Read only, by someone who may read the database. The salt is a secret: it goes straight from the database into the check, and only the answer is printed.
```
cd backend && npm run build
psql "<database>" -At -v school=<school> -v id=<certificate> <<'SQL' | node -e "const {factsFingerprint}=require('./dist/utils/canonicalCertificate'); const c=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(c.facts, factsFingerprint(c.salt,c.facts)===c.fingerprint ? 'the same' : 'NOT THE SAME')"
SELECT json_build_object('salt', c.salt, 'fingerprint', c.fingerprint, 'facts', a.new_value->'facts')
  FROM certificates c
  JOIN audit_log a ON a.subject_id = c.id AND a.tenant_id = c.tenant_id AND a.action = 'certificate.issued'
 WHERE c.tenant_id = :'school' AND c.id = :'id' AND a.new_value ? 'facts';
SQL
```

**Checking a completed program.** One line for every completion; after a reopen, the last one belongs to `enrollments.completion_hash`.
```
psql "<database>" -At -v school=<school> -v id=<enrollment> <<'SQL' | node -e "const {snapshotHash}=require('./dist/utils/canonicalJson'); for (const c of JSON.parse(require('fs').readFileSync(0,'utf8'))) console.log(c.facts, snapshotHash(c.facts)===c.hash ? 'the same' : 'NOT THE SAME', c.hash===c.stored ? '(the one saved now)' : '(an earlier one)')"
SELECT json_agg(json_build_object('hash', a.new_value->>'completionHash', 'facts', a.new_value->'facts', 'stored', e.completion_hash) ORDER BY a.created_at)
  FROM enrollments e
  JOIN audit_log a ON a.subject_id = e.id AND a.tenant_id = e.tenant_id AND a.action = 'enrollment.completed'
 WHERE e.tenant_id = :'school' AND e.id = :'id';
SQL
```
"The same" means that the facts are the ones that were recorded, whatever has changed since: a lesson corrected, hours added after a reopen, the certificate voided.

**An old one** has no facts: a `certificate.issued` line without `facts`, or no `enrollment.completed` line. It isn't damage, and it stays as it is: nothing makes it again, changes it or clears it. What is wrong with it:
- behind the wheel: `hoursCompleted` is the **required** hours, also when fewer were driven. It must not be used as proof of hours;
- hours from another school aren't in it;
- a completed program was hashed as plain `JSON.stringify` of `enrollmentId`, `programType`, `hoursCompleted`, `completedAt`, without a version.

The code of version 1 (`canonicalCertificateString`, `certificateFingerprint`) and its byte-for-byte tests stay, though only tests use them now: without them nobody could say what an old fingerprint was made of. `loadCanonicalCertificate`, which read the facts from today's tables, is gone: only tests used it, and it can't give the facts of the day of issue. For an old certificate they can still be put together by hand from the certificate, the enrollment and the people's `identity_id`, with `status` `issued`, no `voidedOn`, and `hours_required` (driver education: `manual_completed_hours`) as `hoursCompleted`. It gives the saved fingerprint only as long as none of that has changed.

**Not changed:** `certificates.completion_hash` (it has no hours), what is on a certificate, who may issue, the snapshots of requests (one that waited from before is approved as usual), voiding, reopening, every answer and every screen. No migration. `ledger_txid` stays empty.

Tests: TESTING.md §2.167.

## 126. The "…" menu of a student (feat/student-menu)

**Before:** a narrow list of small words. On a phone it covered the student's name, it repeated buttons of the page, "Edit" and "Full form" didn't say how they differ, and Delete was offered for nearly everybody although the server refuses it (§66).

**Now** `components/students/menu/StudentMenu.tsx`, the same in all four places: the student's page, Side by side, the Students cards and the Students list. `menuFor` in `useStudentForms.tsx` says what is in it. The menus on Payments stay `common/ActionMenu`.

### What is in it

A part with nothing in it isn't drawn.

| Part | |
|---|---|
| The student | Below 1024px: the ring, the name, the ring's words (§122) and X. On a laptop only the name, and only on the cards and in the list (`named`) |
| What needs doing | Green: a program that can be finished ("Finish program"; for an adult whose lessons aren't counted and driver education "Mark complete"), one card each, by the rule and for the people of `finishItems` (§122). Amber: unpaid late or no-show fees, "Mark paid" (owner, admin, staff) and "Waive" (owner, admin). The kind comes from `outstandingFeeReasons` |
| Call, Text, Email | `ContactPart.tsx`. The people open under the buttons, in the order of the Call panel: both use `useContacts` |
| Actions | "Book a lesson" (cards and list, when no Book button is beside the dots, never archived; on the page when its main button is "Finish program"), "Edit contact info" (§112), "Full record" (`StudentModal`), "No-show follow-up", "Archive or hold" (page and Side by side) |
| Leaving | "Drop student" (§67), "Delete" (owner, admin, and `canDelete`) |

- **Nothing is saved from the menu.** Every button opens the panel or dialog that existed. The menu gives the focus back to the dots first, so whatever opens next gives it back there too.
- **"No-show follow-up"** opens the Call panel with "Dismiss no-show follow-up". It took the place of "Call, text or email" for that one thing. It is there for owner, admin and staff when there is a follow-up and Call isn't the next step; when it is, "Mark as contacted" in the Call panel and on the student's page closes the alert too (§108).
- **Calling** is `tel:`, `sms:` and `mailto:`, as in the Call panel. On a laptop the number is large and can be selected, with "Copy"; a refusal by the browser is said in words.
- Guardians are asked for when the menu opens, by the student's id, so one student's menu can't show another's people. The student's own row doesn't wait for them.

### Whether somebody can be deleted

`backend/src/services/studentDeleteRule.ts` (`loadDeleteBlockers`) is the only place that says what blocks a delete. `deleteStudent` asks it inside its lock and refuses as before; `GET /students/overview` and `GET /students/:id/overview` ask it for `canDelete`.

- `canDelete` is only in the answer for owner and admin.
- One query for the whole page of students, never one each. With 200 students on one page it took 5.6 ms (median, local PostgreSQL); one at a time took 551 ms. Asking when the menu opens would cost a request per opening, and Delete would come in late.
- The menu takes the answer when it opens and keeps it until it closes, so Delete never appears under a finger. It is a hint: `deleteStudent` checks everything again.
- **A new table with a foreign key to students** must go into the rule. `studentCanDeleteRealDb.integration.test.ts` fails until it does.

### How it behaves

- It is a labelled `role="dialog"` with ordinary buttons and links. Tab and Shift+Tab work as anywhere, Up and Down go round it as an extra. The dots have `aria-haspopup="dialog"` and `aria-expanded`.
- **Below 1024px** (`common/FloatingCard`, shared with "Who teaches?" since §130): a card near the bottom over a blurred, darker page, with `FocusTrap` and a place in the history (§104). X, a tap beside it, Escape and Back close it. Too tall: it scrolls inside, under the student.
- **From 1024px** (`Popover`): under the dots, or above them when there is no room below. The side is chosen once. It follows its button when the page scrolls and closes when the button leaves the screen. A press outside, Escape, or Tab past either end closes it. When the dots are in the left half of the window it opens to the right.
- **A double tap** opens one dialog: `utils/secondTap.ts` swallows a second click at the same spot within 400ms, which would land on what has just opened.
- **Look:** `.menu-glass`, `.menu-card`, `.menu-veil`, `.menu-sheet`, `.menu-in` in `index.css`. The glass is thicker than `.glass`, so that words keep 4.5:1 and icons 3:1 over any page and with any school color; `tokens.test.ts` works it out over black and over white. No blur (`@supports`) or less transparency asked for: a solid surface. Less motion asked for: no movement.
- Delete is lit in light red and not in the school's color, on which red can't always be read.

**Not changed:** who may do what, the dialogs, and what they save. No migration.

Tests: TESTING.md §2.168.

## 127. The payment is taken while booking (feat/booking-payment)

**Before:** "Check and book" said "Not paid yet" and opened Record Payment as a second window, and it compared with the price before the driver education discount.

**Now** the payment is a part of "Check and book", for ONE new lesson. The lesson and its payment are saved together or not at all. Moving a lesson shows no payment. A lesson can always be booked without one (§43).

### The numbers

`GET /enrollments/:id/payment-status?lessonCost=` (`paymentStatusService.checkPaymentStatus`; `lessonCost` is the price before the discount). The app shows them and works nothing out.

| | |
|---|---|
| `price`, `discount` | what the lesson will cost, and what was taken off |
| `credit` | credit on the program now |
| `owedAfter` | owed on the program once the lesson is booked: `computePaymentSummary` (§67) with the lesson added. A program with its own total price doesn't go up; write-offs count as everywhere |
| `dueForLesson` | the smaller of `price` and `owedAfter` |
| `creditAbove` | what is paid above this stays as credit. It is `owedAfter` without the write-offs, as a write-off never makes credit |
| `covered`, `hasPaymentArrangement` | as before (§43), `covered` with the price after the discount |

`services/lessonPrice.ts` (`priceOfNewLesson`) is the only place that takes the discount off. `createLesson` saves what it says, and this endpoint shows it.

**Before the first extra lesson** (§135) there is no extra program to ask about, so the finished program's id is asked. Its credit counts, and nothing it costs does. While extra lessons run, the two are added up the same way.

### `POST /lessons` with `payment`

- `payment: { amount, paymentMethod, referenceNumber? }`, checked by `validateLessonPayment`: a real number above 0, at most 2 decimals, at most 9,999,999,999.99 (`numeric(12,2)`); cash, credit, zelle, venmo, check or paypal; a reference of at most 100 characters. Any other field in it is a 400. Without `payment` the request, the answer and what is saved are what they were.
- Owner, admin and staff, who could already book and record payments.
- `createLesson` makes the lesson and then calls `paymentService.createPayment` with the transaction's client: confirmed, `lesson_payment`, the school's own today, the same program. The answer also has `payment` (id, amount, method) and `balance` (owed, credit).
- **Inside the transaction only its client is used.** `createPayment` and its helpers take one. A second connection there can wait for ever when the pool is full; the tests run with a pool of one.
- **The ledger, the email and the calendars are told after the commit** (`afterCommit`), so what was rolled back leaves no trace.
- **503** means that COMMIT itself got no answer: nobody can say whether it was saved (`COMMIT_UNKNOWN` in `bookingLocks.ts`). Every other error means that nothing was.

### The screen

`LessonPayment.tsx` (the part and its buttons) and `useLessonPayment.ts` (what is owed, what was chosen, what would be sent). `METHOD_CHOICES` in `utils/paymentMethods.ts` is the one list of methods, also for Record Payment, and `refreshPaymentViews` the one list of what to load again after a payment.

- Nothing says how they paid until somebody does. What is sent is what the button said when it was pressed.
- Credit covers it, it is free, or there is an arrangement: one button, "Book the lesson". With an arrangement "Take a payment" opens the amounts.
- The numbers belong to one price, length and instructor, and to one lesson: anything else asks again, and old numbers are never shown meanwhile.
- The same amount and method in the last 24 hours, more than is owed, and an unpaid fee are said, and stop nobody. A fee is in no amount.

### When no answer comes back

No answer, a 502, 503 or 504, or 45 seconds: it may have been saved. The form then has only "Check now" (`attempts.ts`), and nothing can be sent, not at another time either.

1. Before a payment is sent, the student's payments are read. When that fails, nothing is sent.
2. "Check now" reads the lessons and then the payments. The lesson is the one at that date and time with that instructor, not cancelled. The payment is a confirmed one with that amount and method that **wasn't there before**: an older one just like it isn't taken for it.
3. Both, or only the lesson: "Lesson booked", with the balance from the server. Neither: "You can try again."
4. A slow one can still arrive after that. So the next press looks for it once more before it sends, and so does a refusal.

**Not changed:** who may do what, how a price, a discount, credit or a balance is worked out, fees, Record Payment, moving a lesson. No migration.

Tests: TESTING.md §2.169.

## 128. Several lessons at once, with one payment (feat/booking-several)

**Before:** a family that books all its lessons in one call took one trip through the form for each lesson.

**Now** more than one open time can be picked in `SmartBookingForm`, checked in one list, and paid once. Only new behind-the-wheel lessons of one student. One picked time is what it was: `POST /lessons`, the same body (its screen is a row too since §129 and §130). Moving a lesson takes one time.

### Which times can be picked together

- The server decides, never the app. `POST /availability/find-slots-ranked` takes an optional `picked` (at most 10: date, start, end, instructor, pickup address). They count like booked lessons for everybody: the student's own time and daily maximum, the buffer, the instructor's daily maximum, the cars. A time that would take the place of a pick isn't given either. Without `picked` the answer is what it was.
- The form asks once more for each day that has a pick (`usePickedDays` in `picks.ts`). Until the answer is there, no other time of that day can be pressed. A line says when some times of a day are not shown and others can still be picked (§129).
- **How many:** three (`MOST_AT_ONCE` in `picks.ts`), whatever is left to book (§129; it was what is left, 10 at most). The server's own limit is still 10 (`MOST_LESSONS_AT_ONCE`). `GET /students/:id?lessonMinutes=` adds `progress.lessonsToBookOfLength`; `studentProgressService` works it out (§122), and the answer is unchanged without the parameter.
- Picks are numbered by date and time. A new search takes off only the ones that are no longer open, and says which.

### The numbers of the payment

`GET /enrollments/:id/payment-status?lessonCost=&count=` (`count`: 1 to 10, optional). `price` and `discount` stay those of one lesson. `owedAfter`, `dueForLesson`, `creditAbove` and `covered` are for all of them, and `dueForFirst` is what is due when only the first is booked. The discount comes off each lesson (`priceOfNewLesson`).

### `POST /lessons/several`

`{ studentId, duration, cost, notes, lessons: [{ date, startTime, endTime, instructorId, pickupAddress }], payment? }`. Owner, admin and staff. 2 to 10 lessons. Unknown fields, the same time twice, and lessons that overlap are a 400. `payment` goes through `validateLessonPayment` (§127).

- `createSeveralLessons` and `createLesson` share every step: `prepareLesson`, `saveLesson`, `payWhileBooking`, `afterBooking`.
- **One transaction on one connection.** All locks of all lessons are taken first, in one sorted list without doubles (`bookingLockKeys`), so two of these can't wait for each other. Then each lesson is checked, with the ones before it counted, and saved.
- **A time that isn't free any more is left out, and the others are booked.** Only a booking conflict does that; it comes before anything of that lesson is written. Any other error undoes everything.
- **The payment is recorded in full**, also when a time was left out: the family has paid it. The rest is credit by the rules of §67.
- **None is free:** 409 as for one lesson, and nothing is saved, no payment either.
- **Extra lessons (§135) are all saved, or none.** When one of the times was taken, it is a 409 that says which, nothing is saved, no payment either, and no empty extra program is left.
- **A lesson that this student already has** at that time refuses everything (409, `ALREADY_BOOKED`). It means that the same request came twice, and leaving it out would record its payment twice.
- Emails, calendars, treasury and ledger come after the commit, for each lesson that was saved.
- The answer: `lessons`, `leftOut` (with `conflictType` and `conflicts`), `payment`, `balance`, and `keptAsCredit`: how much is credit only because something was left out.
- 503 means what it means in §127.

### The screen

- "Check and book" has a row for each lesson. "Change" (`LessonChange.tsx`) is for that lesson alone: instructor, pickup, "Remove this lesson". Length and price are the same for all of them. A new pickup keeps the time and the instructor.
- The lesson numbers are given by the server, from the next free one on. One typed by hand is only possible with one lesson.
- One or more left out: which and why (`leftOutReason`), and "Pick another time" on that day. The payment part starts fresh, so the credit is used.

### When no answer comes back

`attempts.ts` (§127) takes a list of lessons. Before several are sent, the student's lessons are read too, and one that was there before is never taken for one of these. All of them, some of them or none are found; the lessons and the payment are saved at one moment, so when one lesson is there, everything that was saved is. Why one is missing can't be looked up, so the screen says only that it wasn't free any more.

**Not changed:** who may do what, when a time is free, how prices, discounts, credit and balances are worked out, fees, moving a lesson, Record Payment. No migration, no new dependency.

Tests: TESTING.md §2.170.

## 129. Booking on a phone (fix/booking-on-a-phone)

**Before:** with the keyboard open the page behind showed under the booking form. On an iPhone that opened BDP from its home screen the words of the TEST bar were under the clock, with a gap below the bar. The form began with an empty search field, and the most that could be picked was hard to guess.

### The keyboard, the clock and the TEST bar

- **Cause of the first:** `useVisibleArea` gave the outer element the `top` and `bottom` of what is visible. So the element itself ended at the keyboard, and behind the keyboard, which lets things show through, was the page.
- **Now** an outer element always has the size of the screen. `roomFor(useVisibleArea())` gives it `--free-top` and `--free-bottom`, and only what is **in** it uses them, as padding. Never put them on `top`, `bottom` or `height`.
- The booking form's background also goes half a screen past every edge, because iOS moves a fixed element while the keyboard slides.
- `useStillPage` holds `<main>` while the form is open and gives it back as it was. When the keyboard closes and iOS left the window scrolled, it is put back to 0.

| Who uses it | What was found |
|---|---|
| `SmartBookingForm` | The whole layer stopped at the keyboard, its background too. |
| `LessonDetails`, `LessonChange` | The same: the dark layer and the sheet stopped there. Both are now `PhoneSheet` in `parts.tsx`. |
| `students/edit/PanelShell` | The dark layer was right. The panel stopped at the keyboard, so the dimmed page showed through under it. |

- **Cause of the second:** with `viewport-fit=cover` the page starts under the clock. The bar was 28px from the very top, so its words were behind the clock; and every page kept clear of the clock **and** of the bar, one below the other. That is the gap. The keyboard moving the page up hides the bar as well.
- **Now** the bar is 28px **and** the strip of the clock (`--env-banner-h`), with its words below the clock, and it goes along when the page is moved. Two variables in `index.css` are the one place for the top:

| Variable | Without the bar | With it |
|---|---|---|
| `--page-safe-top` | `env(safe-area-inset-top)` | `0px`: it is part of the bar |
| `--page-top` | the larger of 24px and 12px under the clock | `14px` under the bar |

Use them, with `--env-banner-h`, instead of `env(safe-area-inset-top)`.

### "Who is the lesson for?"

- Below 1024px the heading gets the focus, so the keyboard stays shut. On a laptop the field has it, as before.
- **"Ready to book"** is `GET /students/overview?status=active&step=book`, the same students and the same number as "To book" on the Students page (§108). The app has no rule of its own. The first 20, in the server's order. `toBookLine` makes the one line out of what that answer has.
- While somebody types the title gives its place to the field. It stays the same `<input>`, or the keyboard would close.
- **Search results show the phone number, not what is left to book.** `GET /search/people` doesn't say it, and it would take a request for each student. The email address is gone from them.
- `SEARCH_FIELD` (`utils/searchField.ts`) is what makes a field a search that nobody fills in: `type="search"`, no name, label or placeholder with "email" or "phone" in it, and the attributes password managers look for. All three student searches use it.

### Who finished behind the wheel (feat/extra-lessons, §135)

`lessonBooking` of `GET /students/:id` says what a new lesson belongs to: `{ extra, enrollmentId, reason }`. It is the same rule the booking asks again under its locks (`lessonBookingFor` in `services/extraLessons.ts`), so the form and the server can't disagree.

- **`extra`:** the form is what it always is. Once a time is picked, and on "Check and book", a blue note says "Leo finished behind the wheel. This is an extra lesson." or "These are extra lessons."
- **`reason`:** nothing can be booked. The form shows the sentence in place of the days, before a time is picked: who is dropped, archived, withdrawn from behind the wheel or never had it, and what to do first. It doesn't ask for open times then.
- The price, the discount, the credit and the ways to pay are those of every lesson (§127).

### Up to three lessons

- `MOST_AT_ONCE = 3`. More than what is left to book is only said (`extraWords` in `drivingHours.ts`), and only when the server gives `lessonsToBookOfLength`. A longer length takes nothing off any more.
- **"Add lesson 2"** goes to the first day after the last pick that has open times (`nextAfter` in `useBookingTimes.ts`). When there is none in what was searched it looks ahead once, as "Look further ahead" does. It picks nothing.
- From the first pick on, a phone shows length and pickup as one small line.

### "Check and book" on a phone

- Below 1280px, and on a laptop too since §130, one lesson is a row like several. Who is free, in the server's order, is in "Change", with a way on to length, price and lesson number. A pickup changed there is that of all lessons, as in the lesson details, so the times are looked up for it.
- The bar at the bottom floats, unless it would leave less than 120px above it (large text on a small phone): then it stands at the end.
- With 1, 2 or 3 lessons all amounts, methods and buttons fit on 390x664 without scrolling.

**Not changed:** prices, payments, credit, balances, what is sent and saved, roles, when a time is free, moving a lesson. No migration, no new dependency, nothing on the server.

Tests: TESTING.md §2.171.

## 130. Only a person chooses the instructor (fix/who-teaches, fix/only-a-person-chooses)

**THE RULE.** An instructor gets on a lesson only because a person

1. pressed that name in "Who teaches?" or in "Change",
2. chose it in the instructor menu,
3. pressed a time in that instructor's own row of the calendar, or
4. pressed a time that exactly one person is free for at that moment.

In every other case the form asks. It never replaces one instructor with another, also not with a notice, and also not when only one other person is left.

**Why it is written down like this.** fix/who-teaches (#187) let the form ask at one place. Four others still chose: the student's page put the last lesson's instructor in the menu, moving with "Any instructor" took the first one, and the two effects that hold a pick against a new search took the first of those who were left. Two picks in each other's way could even be swapped without an end.

### One function decides

`teacherFor(options, chosen)` in `SmartBookingForm/teacher.ts`: who is free, and what a person chose, gives one of the options or `'ask'`.

| Free | Chosen | Answer |
|---|---|---|
| Nobody | Anybody or nobody | ask |
| One | Nobody | that one |
| Several | Nobody | ask |
| Any number | Somebody who is free | that one |
| Any number | Somebody who isn't free (any more) | ask |

**Nothing else in the folder may take an instructor out of a list of options.** `teacher.test.ts` reads the source and fails on `options[0]` and the like. Rows that only draw a name are listed there by hand.

### What the form can be given

`BookingStart` in `SmartBookingForm/index.tsx` has three shapes, and a mix of them doesn't compile:

| Shape | Props | Instructor |
|---|---|---|
| A new lesson | `lastLesson?` (its id, length and pickup address) | None. The menu says "Any instructor" |
| A clicked time | `clicked` (instructor, date, start and end, together) | Whose row it was in, for that time only |
| Moving | `existingLesson` | Its own, in the menu |

### Every place that opens it

| Place | File | Shape |
|---|---|---|
| "Book" in the bar of a phone | `components/layout/AppLayout.tsx` | new |
| Home: Book a lesson, Book Lesson after "Add a student" | `pages/Dashboard.tsx` | new |
| Home and Lessons: Book Again | `pages/Dashboard.tsx`, `pages/Lessons.tsx` | new, with that lesson's length and pickup address |
| Home: an open time in the calendar | `pages/Dashboard.tsx` | clicked time |
| Home: Reschedule | `pages/Dashboard.tsx` | moving |
| Lessons: Book a lesson, a link that opens it | `pages/Lessons.tsx` | new |
| Lessons: an open time in the calendar | `pages/Lessons.tsx` | clicked time |
| Lessons: Reschedule | `pages/Lessons.tsx` | moving |
| A student's page, also beside the list: Book, Book Again | `students/overview/useStudentForms.tsx` | new, with the last lesson |
| A student's page: Reschedule | `students/overview/useStudentForms.tsx` | moving |
| Students: the next step of a card, the "…" menu, Book Lesson in the full record and after "Add a student" | `students/overview/useStudentForms.tsx` | new |

`pages/everyBookingForm.test.tsx` has the same table and does the same with each: with three free, nobody is on the lesson until a name is pressed, and the pressed one is saved. **A new place that uses `<SmartBookingForm` fails there until it is in that table.** Add it here too.

### When it asks

| The time | A press |
|---|---|
| Several are free | "Who teaches?" opens. Nothing is picked until a name is pressed. Also when moving |
| One is free, or one is chosen in the menu | Picked at once |
| Picked, and somebody else is free too | "Lesson 2" (moving: "Who teaches?"): the one who has it is checked. For a new lesson "Remove this lesson" is under the list |
| Picked, and nobody else is free | Taken off (moving: it stays) |
| A fourth one | "Three lessons at once...", as before |

- `asks` in `SmartBookingForm/index.tsx` is this table. `WhoTeaches.tsx` draws the window and knows nothing about picks.
- The rows are everyone who is free then, in the server's order, with the words of `howFar` (§117). There are no minutes or miles, because the server gives none. Nobody is preselected.
- **"taught last time"** stands behind the distance words of whoever has the student's last lesson, for a screen reader too. It is the lesson that length and address come from; opened without one, the newest of the student's lessons that the form has loaded anyway. No request is made for it. Nothing is said when that person isn't free then or has left, or when that lesson was cancelled. When moving it is **"teaches it now"**, at the lesson's own instructor. "teaches lesson 1" is about the other picks.
- Who else is free at a picked time comes from `usePickedDays`, which asks for everybody. So with one chosen in the menu, a second press on a time can still offer the others.
- A picked time says its instructor, on the time and in the bar of a phone. A screen reader hears "10:00 AM, picked, lesson 1, Renee Okafor".

### When the chosen one isn't free any more

- A new search takes **that pick** off: "Renee Okafor isn't free on Wed, Dec 30, 9:00 AM any more. Press the time to choose somebody else." With others left it adds that the lesson was taken off. With somebody in the menu it says to choose "Any instructor", because the time isn't on the screen for the others then.
- The other picks, the note, the price and what was chosen for the payment stay. "Check and book" counts what is left; with nothing left it goes back to the times, on that day.
- A pick counts as bookable only after it was found with exactly the details that are on the screen. Of two lost on one day the last one is taken off first, as without it the other may be fine; until that is known nothing can be booked.
- Another pickup address changes who is close, not who is free: that alone takes nobody off.
- When moving, choosing somebody in the menu puts them on the picked time if they are free then; if not, the time is taken off and the notice says so.
- While the times load, the window stays and the names can't be pressed. If its time is gone, it closes and the notice says so, scrolled into view. A name chosen in "Change" that is no longer free changes nothing, and it says who the lesson is still with.

### The window

- `common/FloatingCard.tsx` is the shell of the "…" menu (§126), taken out of `StudentMenu.tsx`; both use it. It is on the page itself (`OverThePage`), so its veil also covers the strip of the clock and the TEST bar (§129).
- **Below 1280px**, where the form has the phone's layout, it is the card near the bottom over the soft, darker form. **From 1280px** it stands beside the time without a veil: under it, else over it, else at its side, always inside `[data-booking-window]`. With 200% text there may be no room beside the time; then it covers the time instead of leaving the window.
- The header and "Remove this lesson" stay; the list between them scrolls.
- It is a part of the form (`useFormPart`), so Back and Escape close only the window. The focus goes back to the time (`FocusTrap`); after a pick on a laptop too.
- `ignoreSecondTap` on opening, choosing and closing: a double tap can't also press what has just appeared or what was under it.

### One lesson on a laptop

The list of instructors in the panel on the right is gone. One lesson is a row like several, under "1 lesson" with "2 more to book" when the server gives the number. "Change" has all that the panel had. The list is still there for a move and for a time clicked in the calendar.

**Not changed:** which times are open, their order, prices, payments, roles, and what is sent for the same choice (`whoTeaches.test.tsx` and `requestBodies.test.tsx` hold it). No migration, no new dependency, nothing on the server.

Tests: TESTING.md §2.172 and §2.176. Pictures: `docs/screenshots/only-a-person-phone.webp`, `only-a-person-laptop.webp`.

---

## 131. Fit the screen (fix/fit-the-screen)

**The rule the owner agreed:**
- **A calendar always fits the screen:** nothing cut off, and no empty space below it on a big monitor.
- **Lists scroll.**
- **The main button of a screen or window is always visible.**

Before, Month with six weeks was 123px too tall at 1280x593 and 75px at 1366x641, 18px more with the TEST bar, and stopped growing at 140px a week on a big monitor. Home was up to 180px too tall. The heights were made of `100dvh` less a fixed number, and the TEST bar (§88) was not in that number.

### How a page fits (from 1024px)

- `.fit-page` (`index.css`), directly in `<main>`, is as high as `<main>` and a column. What is in it shares the height that is left: real layout, no numbers to keep up to date. The legend, a notice or the TEST bar takes its height and the calendar gets the rest.
- It is never lower than its content needs. Then `<main>` scrolls as on every other page (§63), and nothing overlaps.
- Lessons (Day, Week, Month) and Home have it. List and all other pages don't: they are lists.

### Month

- The table is drawn as a grid, so that the weeks share the height equally (`auto-rows-fr`). It has its roles written out (`table`, `row`, `cell`), because a table that isn't drawn as one is no table to some screen readers.
- **Two forms, one for the whole month.** Three lines as before (number; lessons; "2 to mark" and "9 open"; the bar), or, when a week is too low for that, two: the number with "9 open", "Full" and "2 to mark" beside it, then the lessons, then the bar. Words, sizes, colors and labels are the same.
- `useLowRows` chooses. The room there really is = the height of the weeks less what `<main>` scrolls. That is the same number in both forms, so it can't go back and forth, and it doesn't look at what is in a day, so nothing moves when the open times arrive. Three lines need 91px a week, 99px below 1280px (the last line can wrap), times the size of the text. A day too narrow for two things beside each other (large text) keeps three lines, and the page scrolls. The card's padding must stay the same in both forms.
- A phone keeps its own form, and the page scrolls clear of the floating bar.

### Week and Day

- The card goes down to the end of the page. More rows than fit scroll in it, with the days or hours and the names still in view.
- In Day the blocks share the height, from 92px to 140px each. The lesson's details beside it are as high as the calendar and scroll in themselves.

### Home

- Lists keep their own height as long as there is room. With less, the day, "To mark" and "Needs you" get lower and scroll, each in its own card (`ScrollCard`) with the heading in view. From 1600px the next day gets lower before today does.
- Never lower than three instructors and two rows of a list (`.home-room` in `index.css`, in rem). Less than that and the page scrolls: with larger text, a lower window, or while "Getting Started" or a notice stands above it.
- These cards don't have `overscroll-contain` (§63), so that at their end the wheel moves a page that does scroll.

### "There is more below"

`common/MoreBelow.tsx`: a small arrow at the lower edge of a card that goes on, because many computers show no scroll bar and a row can end exactly at the edge. It takes no presses and says nothing to a screen reader. Week, Day with the lesson's details, Home and the panel of the booking window have it.

### The booking window (from 1280px)

- Its height is what is left under the TEST bar. Before, it had 4px of space under the bar.
- **`low:`** (`tailwind.config.js`) is a laptop window up to 860px high. There the window goes closer to the edges, title and "3 lessons left" stand on one line, spaces are smaller, the panel is 384px instead of 360px, and four amounts stand beside each other. Every button and field stays at least 44px high and text keeps its size.
- At 1366x641, also with the TEST bar, and with 1, 2 or 3 lessons, all amounts, six payment methods and both buttons are in sight, also with a permit warning. "Add a note" can be below it. An unpaid fee, a typed amount or a discount notice can still make the panel scroll. The buttons are outside the part that scrolls.

Before and after, with the TEST bar: [Month 1280x593](screenshots/fit-month-1280x593.webp), [1366x641](screenshots/fit-month-1366x641.webp), [1920x945](screenshots/fit-month-1920x945.webp) and [390x664](screenshots/fit-month-390x664.webp), [Home 1366x641](screenshots/fit-home-1366x641.webp), [booking 1366x641](screenshots/fit-booking-2-lessons-1366x641.webp).

### For new code

- A height made of `100vh`, `100dvh` or `h-screen` must count `--env-banner-h`. `src/__tests__/windowHeight.test.ts` runs in the GitHub checks and fails when it doesn't; its few exceptions each have a reason. Better is `.fit-page`.
- `min-h-screen` counts it by itself (`tailwind.config.js`). In production there is no bar and it is `100vh` as before.

**Not changed:** counts, words, open times, what a press does, amounts, payment methods and their order, what is sent, permissions. No migration, no new dependency, nothing on the server.

Tests: TESTING.md §2.173.

---

## 132. Number cards on Students and Lessons (feat/number-cards)

Three small cards under the title of each page. Before the redesign there were bigger ones, which counted only the students or lessons the page had loaded. These count the whole school, on the server.

### What each number means

"Today", "this week" and "this month" are the school's own (`tenantTime.ts`). A timestamp is turned into the school's date in SQL (`tenantLocalDateSql`) before it is compared.

| Card (on a phone) | Counts | Doesn't count |
|---|---|---|
| **New this month** (New) | students whose `created_at` is in this month, whatever their status is now, archived too | |
| **Lesson booked** (Booked) | active students (`studentLifecycleSql`, as "Active" in §108) with a scheduled lesson still to come, of any kind: today or later, and not over yet (`loadLessonsToMark`, §108) | archived, dropped or finished students |
| **Finished this month** (Finished) | students with a program completed this month by `enrollments.completed_at`. Two programs are one student. Archived later still counts | a completion that was undone; one without a completion time; a student who is dropped; extra lessons that ended (§135) |
| **Today** | lessons today, no-shows too | cancelled lessons |
| **This week** | the same from Sunday to Saturday (`tenantWeekBoundaries`, the week of the calendar) | cancelled lessons |
| **Done this month** (Done) | lessons with status completed in this month, of any kind, and their hours from start and end time, not from `duration` | every other status |

- **"Upcoming" has one meaning**, `isUpcomingSql` (`utils/upcomingLessons.ts`): scheduled, today or later. It goes by the day alone, so for "Lesson booked" and for the next lesson of the overview (§108) the lessons of today that are over are left out as well. The two name the same students.
- **Dropped has not finished.** Somebody is dropped when they left a program and have no active one. So who finished driver education and then dropped driving isn't in "Finished", also after they are archived. Who finished one program and is active in another is.
- **Against last month** ("+5 on last month"): New and Finished up to today, against last month up to the same day (`tenantMonthSoFar`). When last month is shorter, its last day counts as the same day: on March 30 it is compared with the whole of February. A minus is in the same grey, and no difference shows nothing.
- They are always about now, whatever dates the calendar shows and whatever is searched or filtered on Students.
- Lessons follows the menu "All instructors". The menu is the same choice in every view.

### The two routes

`GET /api/v1/students/numbers` and `GET /api/v1/lessons/numbers?instructorId=`, both in `services/pageNumbersService.ts`. Read-only, for owner, admin and staff, who are the ones who can open these pages; a viewer and an instructor get a 403. The answers are counts, and minutes for the hours: no names, no money. A malformed `instructorId` is a 400 and one of another school finds nothing, as in `/lessons/search`.

- **Why not what was there:** the counts of `/students/overview` follow the program filter and have none of these three numbers, and every request works out all active students. `/lessons/date-range` would load every lesson of a month, with names, to count them.
- **Cost.** One query for each kind of number: three for Students, one for Lessons. With 2,000 students and 20,000 lessons, on a development machine: Students 14 ms (slowest of 29: 22 ms), Lessons 5 ms (9 ms), one instructor 5 ms (14 ms). No index was needed.

### On the page

- `common/NumberCards.tsx` draws them for any page. It gets finished words (`value`, `extra`, `sentence`) and a `state`, so amounts such as "$12,345" work too. `StudentNumbers`, `LessonNumbers` and `PaymentNumbers` make the words. A card can have a `state` of its own, for numbers that come from different reads.
- **A phone** (below 1024px): label above number, 58px high, 8px apart. **From 1024px**: icon, number, label and extra on one line, 56px high, 12px apart. These are least heights and all text is in rem: with larger text, a narrow screen or a big number the extra goes below, the card grows, or the cards go below each other. Nothing is cut off.
- **They only show.** Solid (`page-card`), no hover, no focus stop, no animation of the number. A screen reader hears a list with a name and one sentence for each card.
- **Loading** is the same cards with a quiet block. `room` is an extra that always comes (the hours): on a phone its place is kept from the start, so the page doesn't move at 320px either. **Failed** is a dash, never a 0, and the rest of the page works. An answer with a number missing is a failure too (`api/pageNumbers.ts`).
- On a phone the hours are whole from 100 lessons or 100 hours on ("104 206 hrs"), because one decimal more doesn't fit beside the number. The sentence and the laptop have the decimal. From 375px all of this fits beside each other; on a narrower phone, or from 1,000 on, the extra goes below, and then the card grows when the numbers arrive.
- **Right without a reload:** the keys are `['students','numbers',today]` and `['lessons','numbers',instructor,today]`, so whatever refreshes the students or the lessons refreshes them. Another instructor shows the quiet blocks until their own numbers are there, never the last one's.
- **Not in Month** (six weeks must fit, §131), **not in Side by side** (§115: the two lists need the height), and not on the Guardians list. One student's page, Home and the instructor's pages have none.

### Fit the screen (§131)

The cards take their height in `.fit-page` and the calendar gets the rest, so Week and Day still end inside the screen at every size of TESTING.md §2.173, with the TEST bar too. The calendar has a least height (320px in Week). A window 1366px wide starts to scroll below 522px high, and below 540px with the TEST bar.

**Not changed:** what is saved, permissions, statuses, the rules of the overview. No migration, no new dependency.

Pictures: [Students](screenshots/number-cards-students.webp), [Lessons](screenshots/number-cards-lessons.webp), [a phone](screenshots/number-cards-phone.webp).

Tests: TESTING.md §2.174.

## 133. Windows in glass, part 1: the shared window and the short ones (feat/glass-windows-1)

**Before:** the short windows over a page were built in five ways. Most had no real dialog, on a phone Back left the whole page behind them, the buttons could scroll out of sight, and three questions were the browser's own.

**Now** there is one, `common/GlassWindow.tsx`: a glass frame with the title and X on top, solid cards that scroll, and the buttons always in sight below. It is `common/FloatingCard` (§126, §130) with `asWindow`, `FocusTrap`, and the history of §116. The menus drawn with `FloatingCard` are as they were.

### Making a new window

```tsx
<GlassWindow
  title="Paid to me"
  onClose={onClose}
  saving={mutation.isPending}   // nothing closes it, and Back is undone
  dirty={method !== null}       // X, Escape and Back ask first
  onSubmit={...}                // with a type="submit" button in the footer
  footer={<>
    <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>Not yet</Button>
    <Button type="submit" loading={mutation.isPending}>Mark paid to me</Button>
  </>}
>
  <WindowCard>...</WindowCard>
  {mutation.isError && <WindowProblem>{apiErrorMessage(mutation.error, '...')}</WindowProblem>}
</GlassWindow>
```

1. **Everything one reads, types or decides on is on a `WindowCard`.** On the glass itself only the title and `line`, one line below it. A name may be in the title. `line` may say whose window it is: the name of the student. Never put an amount or a certificate number in it.
2. **Buttons go in `footer`, the main one last.** Near-black, or `destructive` (red) for what can't be undone. They are 48px high by themselves.
3. **Draw it only while it is open**, so that it starts from the beginning. It gives itself its place in the history. If the page already gives it one (`useBackCloses`), pass `hasPlace`.
4. **`justShows`** only for a window in which nothing is typed, chosen or confirmed: a press beside it then closes it too.
5. **Send through `useSendOnce`**, so that a double press counts once, and show a failure with `WindowProblem` in the window. It stays open with what was typed.
6. **Fields** get `WINDOW_FIELD` and `WINDOW_LABEL`, and a choice `windowChoice(on)`, from `common/windowLook.ts`. That is 16px text: with less, an iPhone zooms in.
7. **A question is `common/Ask.tsx`**, which is a `GlassWindow`: `question`, `no`, `yes`, and `mild` when yes can be put right again. The browser's own `confirm`, `alert` and `prompt` are not used anywhere; `noBrowserQuestions.test.ts` fails on one.
8. **Leaving the page together with its window** (a student who was just deleted): `onceOnThePage(() => navigate(..., { replace: true }))`. The window's place goes first, so Back doesn't meet the page that is gone.
9. **A form that already uses `useFormDialog`** (§116) passes what that gives it: `<GlassWindow title="..." form={form}>`, in place of `onClose`, `saving` and `dirty`. Its parts that save by themselves, its question and its places in the history stay those of §116, so nothing is asked twice. A button that goes on to something else still calls `leaveFor`.
10. **A "…" menu is `common/DotsMenu.tsx`**: `MenuRows` in a card, under its button from 1024px and near the bottom below that. The student's and a payment's are both made with it. `danger` makes a line red.
11. **A window with pages in it** passes `pages`: `{ key, element }` for each, drawn with `WindowPage` (title, way back, its own footer). They take the window's place without closing it, so what was typed on the first page stays (`students/edit/PanelShell.tsx`).
12. **There is no second kind of window.** `__tests__/onlyGlassWindows.test.ts` fails on `role="dialog"`, `aria-modal` or a layer over the whole screen in any other file. Its list of exceptions has the reason beside each.
13. Add it to the table in `common/everyWindow.test.tsx` and to `e2e-screenshots/windowStage.tsx`. Every rule here is then tested for it.

### How it closes

| | Nothing typed | Something typed or chosen (`dirty`) | While saving |
|---|---|---|---|
| X, Escape, Back | closes | "Leave without saving?" | nothing; Back is undone |
| Cancel | closes | closes, as it always did; the forms of a vehicle, an instructor and a guardian, the parts of a student (§112), hours from another school and lesson details ask, also as before (§116) | nothing |
| A press beside it | closes only with `justShows` | nothing | nothing |

- Only the top window closes. The page keeps its address and its scroll place, and the focus goes back to what opened it: to the dots when it was opened from a menu, or to the page's title when the button is gone.
- `Ask` has a place in the history of its own, since this change also over the forms of §116: Back takes the question away and nothing else.
- It tells a form it is opened from (`useFormPart`) that something is unsaved, so that form can't be left either.

### Its place and its size

`.window-room` is the screen less the TEST bar, the strip of the clock, the home bar and the phone's keyboard (`useVisibleArea`, §129). The window never gets higher than that; what is between header and footer scrolls. Below 1024px it is at the bottom, 10px from the sides; from 1024px in the middle, `width` `sm`, `md`, `lg` or `2xl`. A very long title is cut after four lines, and after one above the keyboard; a screen reader hears all of it.

### No blur

The frame has the colors of the glass, but nothing shows through and nothing is blurred, also not the page behind it, which only gets darker. Measured with `requestAnimationFrame` while scrolling in the two longest windows over a busy page, the processor slowed down 4 times, 1366x641, no graphics card (the slowest of the four measurements):

| Frame | Lessons | Students |
|---|---|---|
| Before this change (`ModalShell`) | 60 a second | 60 |
| Glass with blur, as the menu of §126 | 20 | 20 |
| Without blur, with the shadow of `.glass` | 32 | 34 |
| **Now: no blur, no shadow** | **60** | **60** |

On a phone's width the difference was small (1 or 2 late frames of 280 with blur, none without). It is the same finding as in §31 and §32. So there is no other version for browsers without blur or for "reduce transparency": the frame is always solid, and `tokens.test.ts` holds its contrast with every school color.

### Movement

It opens in 240ms (`.window-glass`). Nothing waits for that: it can be pressed from the first moment, and `utils/secondTap.ts` swallows the second half of a double tap, which would press what has just opened. A window that closes is gone at once; what fades for 130ms is a picture of it that can't be pressed, focused or heard (`utils/fadeAway.ts`). With "reduce motion" there is neither.

### Which windows

Ask, Drop student, Delete student, Write off; Mark lesson (one, and one after another), Complete, Cancel, Lesson summary; Mark fees paid, Paid to me; Refund, Refund credit, Void, Correct payment, Payment arrangement, the actions of a payment's row; Keyboard shortcuts. Undo "Paid to instructor", delete a vehicle and delete an instructor were the browser's own question and are `Ask` now, with the same words. A delete the server refuses is now said in that window; before, nothing was shown.

**Part 2a** (feat/glass-windows-2a): the forms of an instructor, a vehicle and a guardian; payment history; lesson details, where it is a window (beside the calendar on a laptop it stays a panel, §131); team settings: invite, reset password, resend invite, change role, remove; and the "…" of a payment.

- Payment history (its contents are part 3's now): Refund, Void, Correct and the arrangement open over it, each with its own place in the history.
- Payment history, lesson details and the windows of the team had no Escape and no Back of their own. They have now, as the table above says. Lesson details asks before a typed note is lost, also when Reschedule, Complete, No-show, Cancel lesson, Correct or Book Again is pressed.
- A temporary password and an invite link are shown once: a press beside that window does nothing, and nothing closes it while they are being made.
- On a phone the "…" of a payment says which one: its date and amount.

Pictures: [laptop, before and after](screenshots/glass-windows-2a-laptop-before-after.webp), [phone](screenshots/glass-windows-2a-phone.webp).

**Part 2b** (feat/glass-windows-2b): taking a payment and "Payment recorded"; the form of a student (Add, Edit and the full record); adding a student to a class.

- Taking a payment ("Take a payment") has one button below, Record Payment, and no Cancel, as before. No method is chosen beforehand. After "Payment recorded", closing asks nothing.
- The full record: the title is the student's name. Book Lesson, Drop student, the chips and the tabs are on the first card, and scroll with it; in the header they left no room for the name on a phone. Cancel and Save Changes are below, only on Details, the one tab they belong to. The other tabs save each part by its own button, as before.
- The form of a student keeps its own `<form>` (it tells a browser not to fill in the user's own address), so its button in the footer names it with `form=`.
- "New student" in a class puts the form of a student in the place of the window, never over it, and isn't there while someone is being added. A word typed in the search isn't asked about.
- Adding to a class had no Escape and no Back. It has now, and a double press adds once.
- Lesson details stay a panel beside the calendar. In the classroom, Close class, Remove and a make-up day are questions on the page itself, not windows.

Pictures: [laptop, before and after](screenshots/glass-windows-2b-laptop-before-after.webp), [phone, before and after](screenshots/glass-windows-2b-phone-before-after.webp).

**Part 3** (feat/all-windows-glass): the rest. `ModalShell`, `students/overview/Sheet.tsx` and the white side panel are gone.

- **A student:** Contact and address, Permit and DMV, Notes and the guardian forms (§112), Hours from another school (§123), Mark complete, Call, Filters. City has its own row on a phone. A press beside a form no longer closes it, as in every window with fields. Call, Filters and Mark complete now also close with the phone's Back.
- **Certificates** (§74): the certificate, receive forms, hand out, return, lost or stolen, void. Every step and warning is as before; serial numbers are `font-mono`. A typed serial isn't lost without a question, and a double press saves once.
- **Payments** (`PaymentHistoryModal`): first the balance (24px), or "$20.00 credit" when nothing is owed and something is held; under it total due, total paid and credit on account; and the buttons. Then one line for each payment: date, how it was paid, reference and notes in full, "Recorded by" only when it is known, the amount, a word for its state, the balance after it, and its "…". Refunds, voids and write-offs stand as lines under their payment, in words. "Take a payment" is there for whoever may record one. The figures are those of §48.
- **Lesson** (`LessonDetailsPanel`): day and time (18px), length and instructor, the state in a word, and the actions; pickup, vehicle and phone; the notes; kind, progress and "Balance"; "More details". The state has the words of the Lessons page (`LESSON_STATUS`).
- **New student:** headings of 18px in normal letters, helper text of 14px. The full record keeps its own.
- **Menus:** the account menu on a phone, `ActionMenu` (Call, "more", and the team's) and the "…" of a payment have the same glass.
- **The browser's own questions:** delete time off and the new calendar link are `Ask`. An instructor's invitation is answered in the window, "Process queue" with the app's message.
- "Send Test Email" is gone from Notification settings: it sent nothing.

Pictures: [the forms of a student](screenshots/all-windows-glass-student.webp), [certificates](screenshots/all-windows-glass-certificates.webp), [payments and a lesson](screenshots/all-windows-glass-money-lesson.webp), [menus, search and questions](screenshots/all-windows-glass-menus.webp), [dark](screenshots/all-windows-glass-dark.webp).

**Not a `GlassWindow`, on purpose:** the booking screen (§117), which is a whole screen with its own steps, and the lock of a shared browser, which nobody may close. `onlyGlassWindows.test.ts` has the whole list. The forms inside the Certificates page are parts of that page.

**Not changed:** what is sent and saved, amounts, checks, permissions, required reasons, what is chosen beforehand, and every warning. No backend change, no migration, no new dependency.

Pictures: [phone](screenshots/glass-windows-phone.webp), [laptop](screenshots/glass-windows-laptop.webp).

Tests: TESTING.md §2.175.


---

## 134. The pieces (feat/shared-pieces)

Every page is made of the same pieces. A new screen uses these and draws none of its own. `frontend/src/__tests__/onlySharedPieces.test.ts` fails when an old or a second look comes back.

### Which piece for what

All in `frontend/src/components/common/`, unless the table says so.

| For | Piece | Size | Where |
|---|---|---|---|
| Parts of a page that replace each other (Settings, Certificates, Classroom, Archive, Scheduling, Approvals, Full record) | `Tabs`, with `tabPanel(name, value)` on what it opens | 44px, text 14px | `Tabs.tsx`, `tabPanel.ts` |
| The same things shown another way (Day, Week, Month; Cards, List) | `ViewSwitch` | 44px, text 14px | `components/calendar/CalendarControls.tsx` |
| Table or cards | `TableOrCards` | 44px | `TableOrCards.tsx` |
| A filter to press, also a program | `FilterButton` | 44px, text 15px | `FilterButton.tsx` |
| A range of dates | `DateRangeFilter` | 44px | `DateRangeFilter.tsx` |
| A list in a row of filters | `FilterSelect` | round, 44px | `FilterSelect.tsx` |
| A search | `SearchField` | round, 44px, text 16px | `SearchField.tsx` |
| A field of a form, in a window or on a page | `WINDOW_FIELD`, its label `WINDOW_LABEL` | 48px, text 16px; label 15px above it | `windowLook.ts` |
| One choice out of a few, in a form | `windowChoice(on)` | 48px | `windowLook.ts` |
| A quick amount or length beside a field | `pillLook(on)` | 44px | `pieceLook.ts` |
| Every button | `Button` | 44px, text 15px; `sm` takes less width, not less height | `Button.tsx` |
| A state in a word | `StatusLabel` | round, text 14px | `StatusLabel.tsx` |
| The title of a page | `PageHeader` | §103 | `PageHeader.tsx` |
| Back, beside the title | `BackButton`, in `back` of `PageHeader` | round, 44px | `BackButton.tsx` |
| The "…" of a row in a list | `RowMenu` (a `DotsMenu`), "Actions for (name)" | 44px | `RowMenu.tsx` |
| Back on a page with an address of its own | `RoundBack`: to where the person was, else to the page above | round, 44px | `RoundBack.tsx`, `useGoBack.ts` |
| Edit and delete of a row or a card | `EditDeleteMenu` (a `RowMenu`), and `Ask` with the name in it before a delete | 44px | `EditDeleteMenu.tsx` |
| Something to turn on or off | `OnOffSwitch` | 44px to press | `OnOffSwitch.tsx` |
| Sign-in, sign-up, invite, setup | `AuthPageShell` with `GlassInput` and `GlassSelect`: as high and as round as `WINDOW_FIELD`, with a label that moves up, or stands above the field (`labelAbove`) when it is too long for that | 48px, text 16px | `GlassInput.tsx`, `GlassSelect.tsx` |
| The app's own name | `AppName`. It is in one place, `config/appName.ts`, and empty for now: then nothing is drawn | text 14px | `AppName.tsx` |
| A list or number that didn't load | `LoadError`: "(what) didn't load." and "Try again" (§137) | | `home/ListCard.tsx` |
| A card | the class `page-card` | §103 | `index.css` |
| A window | `GlassWindow`, `Ask` | §133 | `GlassWindow.tsx` |

### Rules

- **No text under 14px, no labels in CAPITALS.** Not under 14px on purpose: the blocks of a calendar, the names in the phone's bottom bar, the word in the progress ring, the certificate, printed pages.
- **The black switch is drawn in one place,** `SwitchRow.tsx` with `switchLook` from `pieceLook.ts`. `Tabs` and `ViewSwitch` both use it, and `pillLook` is the one look of a filter pill. Its row scrolls sideways inside itself when it doesn't fit, and brings the chosen one into view; the page never scrolls.
- **Tabs are words only,** with a count if there is one. They are real tabs for a screen reader (`tablist`, `tab`, `aria-selected`, `tabpanel`). The arrows, Home and End go along them, Enter or Space opens one: opening by itself would throw away what was typed in the open part. `ViewSwitch` and the filters are pressed buttons (`aria-pressed`).
- **The chosen filter** is the person's soft color with its readable shade (§99), at least 4.5:1 in light and dark for every color. Before, "Active" was white on green at 3.3:1.
- **A status is never a color alone.** `tone` says the color (`success`, `warning`, `danger`, `info`, `terracotta`, `gold`, `accent`, `neutral`), the word is always there. "Independent Contractor" is terracotta.
- **A button that is only an icon** has an `aria-label` and `!w-11 !px-0`.
- **Words people read** don't say "BDP". Names in records and code keep it: `issued_before_bdp`, `bdp.certificate.v1` and `v2`, `bdp.completion.v2`, the `BDP-` receipt codes. `recordNamesStay.test.ts` pins them, because fingerprints are made from them.
- **The browser's console** gets no details of people: an error goes through `utils/logProblem.ts` (message, status, code), and `console.log` is not used (`browserConsole.test.ts`).
- **A wide table** scrolls in its own box (`overflow-x-auto`), never the page.

### The test and its list

`onlySharedPieces.test.ts` reads every `.tsx` and looks for five things: text under 14px, square buttons and fields, capitals, a tab look of its own, and a button by hand that is not one of the pieces. What is still there is in `STILL_THERE`, with a reason and a number. The number may only go down. Nothing on it waits for a later job since part B (feat/shared-pieces-b). To stay: calendars, the bottom bar, switches that turn something on, printed pages, the line of the test environment.

Pictures, before and after: part B on a [phone](screenshots/shared-pieces-b-phone.webp) and a [laptop](screenshots/shared-pieces-b-laptop.webp); part A: [phone](screenshots/shared-pieces-phone.webp), laptop ([1](screenshots/shared-pieces-laptop-1.webp), [2](screenshots/shared-pieces-laptop-2.webp)), [dark](screenshots/shared-pieces-dark.webp).

Tests: TESTING.md §2.181.

---

## 135. Programs in a window (feat/programs-window)

"Edit programs" on a student's page opens the window "Programs", with the student's name under it. "Add" where there is no program opens it too. Before, both opened Full record on its Enrollments tab.

**One component, two places.** `components/students/programs/StudentPrograms.tsx` is in the window (`ProgramsWindow.tsx`) and on the Enrollments tab of Full record. What can be done with a program is therefore the same in both, and written once. The older §§ call it `EnrollmentSubPanel`.

One card for each program: its name, a `StatusLabel`, what is done in words with a thin bar when there is a goal, when it started, the reason of completing or withdrawing, and its certificate.

| Action | When | Who |
|---|---|---|
| Mark completed | active; driver education in class only with all 4 days attended | owner, admin, staff |
| Transcript | behind the wheel, not completed, whatever the age | owner, admin, staff |
| Withdraw, with a reason | active | owner, admin, staff |
| Reopen, with a reason | completed or withdrawn | owner, admin |
| Record certificate | completed, without one | owner, admin; for staff the Certificates page, by the school's setting (§73) |
| Add | no active behind the wheel; no driver education at all | owner, admin, staff |

- **Staff complete and withdraw** (fix/staff-programs) exactly as an admin does, also with Finish on the Students page and "Mark complete" in the "..." menu (§108, §126): the same warnings, reason, checks and record, with their own name. What comes after stays where it was: a certificate goes by "Staff can issue certificates" and the approval flow, also on the server, and completing with a certificate in one step is refused whole when the setting is off; a refund or write-off is the owner's or an admin's, or a request (§73); reopening is the owner's or an admin's.
- **A withdrawal is in the logbook:** `enrollment.withdrawn` in `audit_log`, saved with the withdrawal or not at all, with the status before and after, and the drop's id when dropping the student (§67) did it. Never the reason. `markEnrollmentsWithdrawn` is the one place that writes both.
- **One step at a time** opens inside its card (`programSteps.tsx`, `AddProgram.tsx`), with its warning, its reason and a button that says what it does. Too few driving hours is said before completing, and stands on the button (§121).
- **Typed work:** each step tells the window through `useFormPart`, so closing asks first (§116). While a step is being sent, the window can't be closed.
- **No birth date:** the step says so and has a button to where it is filled in: "Permit and DMV" from the window, the Details tab from Full record.
- **Loading and failing** are said. An empty answer is the only thing that shows as "Not enrolled".
- **Under the cards:** the record of dropping the student, and write-offs with Reverse (`CloseOutPanel`, §67). Payments and the balance stand on the student's page itself.

Pictures, before and after: [phone](screenshots/programs-window-phone.webp), [laptop](screenshots/programs-window-laptop.webp). Tests: TESTING.md §2.182.

### Extra lessons after finishing (feat/extra-lessons)

**Before:** a student finished, and months later wanted one or two more lessons. The booking form opened and took a time, and its last button failed. A new behind-the-wheel program made them look brand new, and reopening the old one took away that they had finished.

**Now** the booking makes a program for the extra lessons, beside the finished one, in its own transaction. `enrollments.is_extra` marks it (migration `021`). `services/extraLessons.ts` has all the rules.

**Who gets them** (`lessonBookingFor`): no active behind the wheel, and the latest one completed. Not somebody who is archived or dropped, was withdrawn from it or never had it: each gets a sentence that says what to do first (§129).

**The booking** (`holdProgramToBookOn`) locks the student, looks again, and takes the extra program that is running or makes one: active, `hours_required` 0, no total price. Two people who book at the same moment wait for each other, so there is never a second one (also `idx_enrollments_one_active_driver_training`). A later booking, after they ended, makes a new one.

**They end by themselves, and run again.** `settleExtraLessons` is the one function. It is called at the end of every transaction that marks, corrects, cancels, moves or books a lesson, saves or voids a payment, pays or waives a fee, writes off, or closes a no-show follow-up.

| | When |
|---|---|
| Ends | no extra lesson on the calendar, the student owes nothing, no fee is unpaid, and no no-show follow-up is open. Also when every one of them was cancelled |
| Runs again | an extra lesson is on the calendar again, money is owed for them, a fee for one of them is unpaid, or the open follow-up is about one of them |
| Stays ended | the student is archived, or has behind the wheel again |

- **Lock order** is that of §107: student, program, lesson, then fees and payments. Who locks a fee or a payment first calls `holdStudent` (or `holdStudentOf`) before that. For a student without extra lessons neither locks anything.
- **The logbook:** `enrollment.extra_started`, `enrollment.extra_ended` and `enrollment.extra_running_again`, in the same transaction, with statuses only.
- **The finished program is never written to**, and can't be reopened while extra lessons run. An extra program can't be completed, withdrawn or reopened by hand, and has no hours from another school and no certificate: 409 with a sentence.
- **A new query for "the behind-the-wheel program" of a student** must say which it means: `AND NOT is_extra` for hours, progress, badges, certificates, "finished" and anything for the DMV; both for lessons, money and who the instructor's students are.

**In this window** the extra one is "Extra lessons", with its lessons and "Ends by itself when every lesson is marked and paid", or "Over". It has no buttons.

**The instructor, emails and calendars** say "Extra lesson" where a lesson number or the hours would stand (§28, §29, §121).

**To undo the migration:** going back to the old code is enough, because the old code doesn't look at the column. It then reads an extra program as an ordinary one, so let the extra lessons end first. To take the column away too: `ALTER TABLE enrollments DROP COLUMN is_extra; DELETE FROM schema_migrations WHERE filename = '021_enrollments_is_extra.sql';`. After that nobody can tell the extra programs from the others.

Pictures, before and after: [phone](screenshots/extra-lessons-phone.webp), [laptop](screenshots/extra-lessons-laptop.webp). Tests: TESTING.md §2.185.

## 136. The Payments page (feat/payments-page)

`/payments` has three tabs, one page for each payment, and "By instructor". It replaces the page of §19, §21, §39, §40 and §48, and the page "Revenue from lessons" (§72). Those §§ still hold for the amounts, the refunds and the payments window of a student; for what the page looks like, this one does.

**Where what is**

| Was | Is |
|---|---|
| Net collected this month, period chips, Collected, Refunded, Net | the cards Today and This month; the line above the list, for the chosen period |
| Change from last month | the same line, for This month |
| Outstanding | Owed, first line |
| Paid, not yet scheduled | the card Paid ahead |
| Collected by Method | the window "How they paid", for the chosen period |
| Export CSV | Export, for the chosen period |
| Table and cards of students, All / Owes money / Has credit, status filter, sorting | Students |
| Who owes you, with age, arrangement, Drop, Write off | Owed, "Had a lesson" |
| Credits to refund | Owed, "You owe them" |
| Refund, Void, Correct | the payment's own page; also still in the student's payments window |
| Revenue from lessons: lessons, hours, gross | By instructor, all instructors at once, by month, all time or chosen dates |
| Revenue from lessons: the instructor's fees | Owed, "Unpaid fees", "for (name)" |
| Revenue from lessons: "App fees" and "Net" | gone: the fee was always 0 and net always the same as gross (§72) |

New on the page: every payment by day, unpaid fees of the whole school, "Not started yet" (an unpaid program without a lesson taught), and waiving a fee outside Full record.

**Amounts.** `services/paymentsPageService.ts` reads; it works out nothing anew. Balances come from `loadEnrollmentBalances`, the cards from `getPaymentPeriodSummary`, "Had a lesson" from `getWhoOwesYou`, "You owe them" from `getCreditsToRefund`. `paymentsPageRealDb.integration.test.ts` compares every new answer with the old ones.

- **A day's total** is what came in that day less what was refunded or voided that day. The totals of a period add up to its Net. A pending or failed payment is in the list and adds nothing.
- **A refund or void** is a line of its own on the day it was made, never on the payment's day.
- **While a search or a method is on,** a day's total counts only the lines found, and says "found".
- **A fee** is "for the school" or "for (instructor)". The two are never added together (§72).
- **Had a lesson + Not started yet** = Outstanding of the period summary.
- **Day and month** are the school's own, worked out on the server (§ Tenant Timezone Authority).
- A card that doesn't load shows a dash, and "Try again" is under the cards. Never $0.

**Reads**, all `GET /api/v1/payments/...`, all filtered by `tenant_id`:

| Path | Who |
|---|---|
| `lines` (period, `search`, `method`, `page`), `:id/details`, `students` (`show`, `status`, `sort`, `search`, `page`), `not-started`, `unpaid-fees` | owner, admin, staff |
| `by-instructor` (period) | owner, admin |

A page is 50 rows, at most 100.

**One payment** (`/payments/:id`): what is on record, the receipt, "Refund or correct", and History: recorded, refunded, voided, corrected, each with when, by whom and why. What nobody wrote down is left out. A corrected payment and its new one lead to each other. Staff ask (§73).

**By instructor** (`/payments/by-instructor`): lessons taught, their hours and their price. It is not what came in, and not what anybody is paid. `/instructor-earnings` leads to it. `GET /instructors/:id/earnings` stays for an instructor's own page (§72).

**Files:** `pages/Payments.tsx`, `pages/Payment.tsx`, `pages/ByInstructor.tsx`, `components/payments/page/`, `components/fees/WaiveFeeDialog.tsx`, `utils/paymentWords.ts` (the words of days, methods and reasons).

Voiding the payment of a fee brings the fee back in "Unpaid fees" (§67). Left as it was: "Last paid" also counts a payment that was voided later.

Pictures: [phone, before and after](screenshots/payments-page-phone.webp), [laptop, before and after](screenshots/payments-page-laptop.webp), [the new pages](screenshots/payments-page-new.webp). Tests: TESTING.md §2.183.

---

## 137. Ask first, and a list that didn't load (fix/small-screen-fixes)

**Review Queue.** "No-show" and "Cancelled" open the window that Home and Lessons use (`MarkLessonDialog`, §104): whose lesson, when, and the fee that follows from the school's own settings. "Mark all completed" asks with `Ask`: how many lessons, the day, each time and name, and that no fee is added. What is sent is the same as before. "Completed" for one lesson goes through at once, as before. A save that fails is said, in the window or in a message.

**Weekly hours** (`WeeklyAvailabilityGrid`). Every instructor gets a grid of their own (`key`). When the hours don't load there is no grid and no Save, only "The weekly hours didn't load." with "Try again". A save that ends after another instructor was picked touches nothing on the screen.

**A list that didn't load is not an empty list.** When the server fails and there is nothing from before, a page shows `LoadError`, never "No ... found". When older data is still there, that stays. It is on: Review Queue, Approvals, Vehicles, Instructors (also this month's numbers), Archive (three lists), Classroom (classes, a class's students, online, completed online, the teachers to choose from), Certificates (both worklists, the recorded list, the stock), Guardians, Scheduling (the instructors, time off).

Pictures: [phone, before and after](screenshots/small-screen-fixes-phone.webp), [laptop, before and after](screenshots/small-screen-fixes-laptop.webp). Tests: TESTING.md §2.184.

---

**Note:** For implementation guides and roadmaps, see [BLOCKCHAIN.md](BLOCKCHAIN.md). For operational user guides, see [OPERATIONS.md](OPERATIONS.md).
