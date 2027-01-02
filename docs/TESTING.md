# Manual UI/UX Testing Guide

This document covers two things:

1. **Setup** — the exact commands to get a clean local environment running, from an empty database to both dev servers up.
2. **Checklist** — a manual test pass through the app's core flows, in the order a real user would hit them.

---

## 1. Setup — clean local environment

Run these in order. Commands are shown from the repo root unless noted.

### 1.1 Prerequisites

- PostgreSQL running locally, reachable with the credentials in `backend/.env`
- Node.js 24 (see `engines` in `backend/package.json` and `frontend/package.json`: `24.x`)
- `backend/.env` configured (copy `backend/.env.example` if you don't have one — you need at minimum `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `JWT_SECRET`)
- `frontend/.env` configured (copy `frontend/.env.example`; `VITE_API_URL` should point at your backend, e.g. `http://127.0.0.1:4000/api/v1`)

### 1.2 Install dependencies

```bash
cd backend && npm install
cd ../frontend && npm install
```

### 1.3 Create/reset the database

If the database doesn't exist yet:

```bash
cd backend
node database/setup-db.js
```

If you want a **fully clean slate** (drops and recreates — local dev data only, never run this against anything real):

```bash
cd backend
node -e "
const { Client } = require('pg');
require('dotenv').config();
const client = new Client({ host: process.env.DB_HOST, port: process.env.DB_PORT, database: 'postgres', user: process.env.DB_USER, password: process.env.DB_PASSWORD });
(async () => {
  await client.connect();
  await client.query('DROP DATABASE IF EXISTS ' + process.env.DB_NAME);
  await client.query('CREATE DATABASE ' + process.env.DB_NAME);
  console.log('Database reset: ' + process.env.DB_NAME);
  await client.end();
})();
"
```

### 1.4 Run migrations

The schema is a numbered sequence of migration files (`001_baseline.sql` plus every append-only migration since), applied in order:

```bash
cd backend
node database/run-all-migrations.js
```

Expected output: `001_baseline.sql` listed with `✅ ... completed` (or `⏭️ already applied` on a re-run).

### 1.5 Seed the database

```bash
cd backend
node database/run-seed.js
```

This runs every file in `backend/database/seeds/` in order (`000_admin_user.sql` → `001_budget_driving_school.sql`) and finishes with a data-integrity validation pass. Expected tail of the output:

```
📊 Database Summary:
  - 1 Tenant(s)
  - 9 Students
  - 3 Instructors
  - 3 Vehicles
  - 18 Lessons
  - 27 Payments
  - 0 Active Recurring Patterns

✅ All data integrity checks passed!
```

**Admin login credentials** (printed by the seed, also documented here):

```
Email:    admin@example.com
Password: AdminPassword123!
```

Other seeded logins (all use the same password): `InstructorPass123!` for `marcus.webb@example.com`, `renee.okafor@example.com`, and `devon.ashby@example.com`.

`npm run seed` refuses to run unless `DB_HOST` is this computer (localhost, 127.0.0.1 or ::1) and `NODE_ENV` is not `production`. For hand-testing everything (every role, two schools, driver education, archive, payments), use **`npm run local-env`** instead (§2.94). It builds a fresh database with this seed plus a much fuller fake cast, and starts both servers.

### 1.5a The seeded cast

One lean, lifecycle-covering dataset — every student is in a **different** lifecycle state so every flow below is exercisable without anyone being overloaded with lessons. Every minor's date of birth is `CURRENT_DATE - INTERVAL 'N years'` (never a fixed birth year) so they stay minors regardless of how much real time has passed since the repo was cloned; every lesson/enrollment date is likewise relative to `CURRENT_DATE`, not hardcoded.

**Instructors** — 3, each with a distinct (and partly overlapping) service area, for testing proximity ranking and out-of-area grouping:

| Instructor | License | Service area |
|---|---|---|
| Marcus Webb | Valid, expires in ~400 days | `90001`, `90002`, `90003` |
| Renee Okafor | **Expiring in ~20 days** — exercises the license-expiry alert | `90010`, `90011` |
| Devon Ashby | Valid, expires in ~300 days | `90003` (overlaps Marcus), `90020` |

**Students** — exactly 9, one per lifecycle state:

| # | Student | Lifecycle state | Exercises |
|---|---|---|---|
| 1 | Ivy Delgado | New minor, guardian linked, zero lessons | Fresh booking flow |
| 2 | Owen Castillo | New minor, **no guardian** | `needsGuardian` badge/filter |
| 3 | Mia Torres | Mid-progress minor, guardian linked: 1 completed lesson (2/6 hrs), 1 upcoming | Normal in-progress hours track |
| 4 | Leo Whitfield | Minor, guardian linked, required hours met (6/6), enrollment still active | "Mark complete" → certificate worklist |
| 5 | Ruby Sandoval | Completed minor, guardian linked, **certificate recorded** | Gold certificate badge, Completed filter, certificate log |
| 6 | Caleb Nguyen | **Withdrawn** minor, guardian linked, 2 lessons done before leaving | "Dropped" status, withdrawal transcript |
| 7 | Priya Anand | Mid-progress minor, guardian linked, **outstanding no-show fee** | Fee-at-next-lesson flow end to end |
| 8 | Jordan Vance | Mid-progress **adult**, no guardian, no certificate: 2 completed, 1 upcoming | Adults on the lessons track |
| 9 | Naomi Frasier | Completed **adult**, no certificate, with an older Road test prep lesson that doesn't count as driving (§2.162) | Confirms a completed adult stays out of the minors-only certificate worklist |

Grace Kim's guardian role from the old cast is replaced by: Carla Delgado (Ivy's mother), Rosa Torres (Mia's mother), Grant Whitfield (Leo's father), Elena Sandoval (Ruby's mother), Minh Nguyen (Caleb's father), and Deepa Anand (Priya's mother) — six guardians total, one per linked minor. Owen Castillo is the one minor deliberately left unlinked.

### 1.6 Start the backend

```bash
cd backend
npm run dev
```

Expected: `Server running on port: 4000` (or whatever `PORT` is set to in `.env`) and `[ledger] BSV disabled — using NoopLedgerService`. Confirm with:

```bash
curl http://localhost:4000/health
```
→ `{"success":true,"status":"UP",...}`

### 1.7 Start the frontend

In a second terminal:

```bash
cd frontend
npm run dev
```

Expected: Vite prints `Local: http://localhost:5173/`. Open that URL in a browser.

### 1.8 Or: start both servers with one script

Once dependencies are installed and the database is seeded (steps 1.2–1.5), `./start-dev.ps1` from the repo root does steps 1.6 and 1.7 for you — it frees ports 4000/5173 if anything stale is holding them, then launches backend and frontend each in their own window. Stop both with `./start-dev.ps1 -Stop`.

### 1.9 Full command sequence (copy-paste)

```bash
# Terminal 1 — one-time setup
cd backend
npm install
node database/setup-db.js
node database/run-all-migrations.js
node database/run-seed.js

# Terminal 1 — backend server
npm run dev

# Terminal 2 — frontend server
cd frontend
npm install
npm run dev
```

---

### 1.10 Automated tests on a real database: shared, or one of their own

The `*RealDb` files run when `TEST_DATABASE_URL` is set. They all run at the same time on that one database, each with its own fake schools. So a test may lock and change its own rows, but never a whole table: every other file would wait for it, or fail with "deadlock detected" although nothing is wrong with it.

- **A file that needs `ALTER TABLE`, `CREATE`/`DROP TRIGGER`, `ADD CONSTRAINT`, `TRUNCATE`, an index or a migration's own SQL** gets a database of its own: `ownDatabase()` in `src/__tests__/fixtures/ownDatabase.ts`. It creates an empty one, runs every migration (about half a second) and drops it at the end. Connect only to its `url`, and close every pool before `drop()`, the app's own too.
- **Deleting from an append-only table at the end of a file** (`audit_log`, `student_close_outs`, `payment_adjustments` ...), or back-dating a row in one: `withoutTriggers` in `fixtures/removePayments.ts`. It switches the triggers off for one transaction of one connection, without a lock on the table. Never `ALTER TABLE ... DISABLE TRIGGER`.
- **`testTableLocks.test.ts` checks this** and needs no database. It fails with the file, the line and what to do instead. It reads the text of the tests, so it can't see an `UPDATE` without a school in its `WHERE`: that locks every school's rows and belongs in a database of its own too.
- No retry on a deadlock in a test: it hides a real one.
- The database user must be allowed to `CREATE DATABASE`. A run that is killed can leave one behind, named `bdp_own_...`; drop it by hand.

To see who waited for whom, look in the Postgres log for `deadlock detected`: it names both statements. `log_lock_waits = on` also shows waits that ended well.

## 2. Manual test checklist

Work through these in order — later steps assume earlier ones passed. Use the admin login (`admin@example.com` / `AdminPassword123!`) unless a step says otherwise.

### 2.1 Login

**Do:** Go to `http://localhost:5173`, you should land on `/login`. Enter the admin credentials and submit.

**Pass looks like:** Redirected to the dashboard (`/`). No console errors. A JWT is visible in the login network response (`POST /api/v1/auth/login` → `200`, `data.token` present, `data.tenantId` matches the seeded tenant).

**Also check:** Submitting a wrong password shows an inline error and stays on `/login` (no redirect, no crash).

### 2.2 Home (the Dashboard)

**Do:** Land on `/` after login.

**Pass looks like:** The weekday is the title, with the week, today's lessons, "To mark" and "Needs you" under it (on a phone "Now" or "Next", "To do" and "Rest of the day", no week), without "undefined" or "NaN". No money total. No infinite loading spinners. The full check is §2.142. (The current seed has no lessons pinned to exactly "today" — the seeded lesson dates are relative offsets from `CURRENT_DATE` at the moment `run-seed.js` runs, so what's "on the calendar today" varies lesson-by-lesson; there's no single day guaranteed to show all three instructors booked.)

**Note:** the seed data's lesson dates are relative to `CURRENT_DATE` at the moment `run-seed.js` runs, not to whenever you happen to be testing. If time has passed since seeding, "today's" seeded lessons will no longer be dated today and the widget will correctly show nothing — re-seed (§1.5) immediately before this check if you need to see it populated.

### 2.3 Students

**Do:** Go to `/students`.

**Pass looks like:** All 9 seeded students appear (Ivy, Owen, Mia, Leo, Ruby, Caleb, Priya, Jordan, Naomi — see §1.5a for the full cast table), with progress stages visibly different — Ivy Delgado at 0 lessons, Leo Whitfield at 6/6 required hours (ready to complete), Ruby Sandoval and Naomi Frasier at `completed` status. Every progress bar (table and card view — both render the same shared component) reads `"X / Y lessons"` with a percentage next to it, in one consistent color (blue, or green only at 100%) regardless of whether the student is a minor or an adult — there is no amber tier, and no student should ever show a raw decimal like `"6.00"`. Search and status filter both narrow the list correctly. Opening a student shows their lesson history including a mix of statuses for students who have them (e.g. Priya Anand has a `no_show` lesson).

**Note on ages:** every minor's date of birth (Ivy, Owen, Mia, Leo, Ruby, Caleb, Priya) is seeded *relative to the current date* (`CURRENT_DATE - INTERVAL 'N years'`), not a fixed calendar date, specifically so they stay minors (and therefore stay on the hours track) no matter how much real time has passed since the repo was cloned. The two adults (Jordan Vance, Naomi Frasier) have fixed dates of birth and will simply keep aging normally — that's expected, not a bug to chase.

### 2.3a Progress, completion, and alerts

**Do:** Open **Ivy Delgado**'s or **Leo Whitfield**'s detail record (both seeded minors) and check their Progress tab. Then open the Dashboard.

**Pass looks like:** "Training Progress" shows the hours ("0 of 6 hours" for Ivy, "6 of 6 hours" for Leo), the bar is the same hours, and under it is the number of lessons ("No lessons yet, 3 to go"). Below it a **"Required Hours"** box says what California requires; an adult has no such box. An adult (e.g. **Jordan Vance**) shows only lessons ("2 of 3 lessons (67%)"). Leo has his hours and is still `active`, so "Mark complete" is offered (see §2.45).

**Also check, short lessons:** three 90-minute lessons for a minor, all `completed`: "4.5 of 6 hours", "3 lessons done, 1 to go", and no Finish (ARCHITECTURE.md §122).

**Also check — no-show follow-up:** Mark a scheduled lesson as `no_show` (via its lesson actions). Home's "Needs you" should show a "No-show follow-up" row for that student, with a Dismiss button. Dismissing it removes the row. So does "Mark as contacted" on the student's page (§2.149). Separately, booking that student a new lesson should also clear the alert automatically (refresh the Dashboard to confirm) without needing to dismiss it manually.

**Also check — completion:** Use the "Mark program complete" action (requires a non-empty reason) on any student. The student's status becomes `completed` and they still appear in bookable lists. This is a manual admin decision — there is no automatic hours-threshold completion.

### 2.3b Guardians tab

**Do:** Go to `/students`. Click the **Guardians** segment in the header toggle (next to **Students**, in the same header row — there is no separate top-level nav item for this).

**Pass looks like:** The page body swaps to a guardians list (name, email/phone, paginated) with its own search box behavior — typing filters the currently-loaded page client-side. The "Add Student" button relabels to "Add Guardian" and opens a blank `GuardianModal`. Clicking any guardian row opens that guardian's detail modal.

**Also check — guardian detail:** Open **Carla Delgado**, one of the six seeded guardians — she's linked to Ivy Delgado as primary mother. The modal shows editable first/last/email/phone fields and a **Linked Students** section listing every student currently linked to them (relationship badge, a star icon on the primary), *not* labeled "past and present" — this app has no unlink history, so the section only ever shows current links. Owen Castillo (also a minor) is seeded with zero guardians on purpose — he's the example for the `needsGuardian` check in 2.3f.

### 2.3c Guardian-first enrollment (the phone-call flow)

**Do:** From an existing guardian's detail modal (2.3b), click **Enroll another student**.

**Pass looks like:** The student form opens in create mode with that guardian already selected in the Guardian section (shown as a name + "Change" link, not the search box). The **last name**, **home address**, and **emergency contact** fields are pre-filled from the guardian's primary (or most-recently-added) linked student. **Date of birth, training hours, and permit fields are blank** — confirm these are never carried over. Fill in the remaining required fields and submit; the student is created and linked to the guardian in one request (`POST /api/v1/students/with-guardian` — check the Network tab, there should be no separate follow-up `POST /students/:id/guardians` call).

**Note if using a seeded guardian/student pair:** every seeded student's address only fills the legacy free-text `address` field, not the structured `address_line1`/city/state/zip columns the student form actually prefills from — so the home-address fields will come up blank. That's expected given the seed data, not a bug; pick a student with a structured address if you want to see the prefill populate.

### 2.3d Student-first guardian entry (the walk-in flow) - fields first, link existing as the secondary path

**Do:** Click **Add Student** (Students tab). In the new "Guardian" section, look at what's showing by default.

**Pass looks like:** Blank **first/last/email/phone** fields and a **Relationship** dropdown are already open - no click needed to reach them. Most guardians being added are new people, not a returning family's existing guardian, so the fields are the default landing spot rather than a search box. A **"Link existing guardian"** action sits above the fields for the rarer returning-family case.

**Also check — link existing guardian:** Click **Link existing guardian**. It swaps to a search box; type a name, email, or phone that matches an existing guardian (e.g. one created in 2.3b). Candidates appear below the box as you type, each showing email/phone and, if applicable, "Parent of: <names>" for disambiguation. A **"Create new guardian instead"** option at the bottom of the list returns you to the blank fields. Clicking a candidate selects it (shown as name + "Change") and reveals the Relationship dropdown. Neither the search nor a selection does anything by itself — no network request fires until you click **Add Guardian**, which stages it into the sub-panel's list (still nothing saved to the server yet).

**Also check — inline match hint:** Back on the blank fields (not the search box), start typing a last name, email, or phone that matches an existing guardian (e.g. type "Rodriguez" if a guardian with that last name exists). Below the fields, an unobtrusive line appears: "<name> ... already exists - link instead?" (with "parent of <student>" context if applicable, same as the search picker shows). Confirm: typing is never blocked or interrupted by the hint appearing. Clicking the hint links that guardian and collapses the form back to the sub-panel's row list, the same as picking it from "Link existing guardian" would. Typing a name with **no** match shows no hint at all.

**Also check — emergency contact "same as guardian":** Check the new "Add an emergency contact" checkbox to reveal the emergency-contact fields (it's unchecked by default on a blank form). With one guardian staged, check "Same as guardian" — confirm it copies name and phone into the emergency-contact fields immediately, with no radio list, and that unchecking the emergency-contact checkbox does *not* clear those fields afterward.

### 2.3e Duplicate guardian confirm (the save-time backstop)

**Do:** Start creating a new student. In the Guardian section's blank fields (no click needed to reach them), enter an email or phone that already belongs to an existing guardian, but **ignore** the inline match hint that appears - don't click it. Click **Add Guardian** anyway.

**Pass looks like:** Instead of staging it, the picker swaps to a confirmation panel naming the matched guardian and their linked students (e.g. "Jane Doe, parent of Alice Smith"), with two buttons: **Link to this guardian** and **Create separate record**, plus Cancel. Confirm: this panel never appears for a name-only match (only email/phone), and nothing is staged until you click one of the two buttons. "Link to this guardian" stages the existing record; "Create separate record" stages a brand-new guardian sharing that contact info (this app allows that on purpose — e.g. divorced parents). This is the same backstop whether the inline hint appeared and was ignored, or the match wasn't visible as a hint at all (e.g. it only matched on phone while you were focused on the email field) - the confirm panel is the final safety net either way. Repeat this same check in **edit mode** (open an existing student, add a guardian via the sub-panel) - the backstop fires there too, immediately rather than at form submit, since edit-mode guardian actions hit the API right away.

### 2.3f Siblings and unified search

**Do:** Using 2.3c or 2.3d, enroll two students under the same guardian. Open either student's detail view.

**Pass looks like:** A "Siblings: <name>" line appears (details view) listing the other student(s) sharing that guardian. Then, from either the Students or Guardians tab, type part of a name/email/phone shared by a student and a guardian into the shared search box.

**Pass looks like (search):** Results overlay the current tab's list regardless of which tab is active, each row labeled "Student" or "Guardian". The status filter chips are hidden while search results are showing. Clearing the box reverts to the normal list for whichever tab is active.

**Note:** existing `needsGuardian` warning banner (in the student form) and the "Needs Guardian" badge/filter chip (Students list) are unchanged by this feature — they exist specifically to flag records created *before* this guardian UI existed, so admins can go back and correct them. The next section (2.3g) is exactly how those flagged records now get resolved.

### 2.3g Adding a guardian to an existing (e.g. seeded) student

**Do:** Open **Owen Castillo** (seeded with zero guardians, `needsGuardian` flagged) in edit mode. Find the guardian sub-panel — previously this picker only appeared in create mode, so a student created before the guardian feature shipped had no way to get one through the UI.

**Pass looks like:** The sub-panel is present and shows "+ Add guardian". Click it - blank fields open directly (fields-first, same as create mode). Either fill them in for a new guardian, or click **Link existing guardian** to search for one (e.g. Carla Delgado), then click **Add Guardian**. Unlike create mode, this fires immediately — check the Network tab for a `POST /api/v1/students/:id/guardians` call (not `with-guardian`, since the student already exists). The new guardian appears as a row in the sub-panel right away, and the `needsGuardian` badge/banner clears without a page reload.

### 2.3h Adding a second guardian, and changing primary

**Do:** On a student who already has one linked guardian, click **+ Add guardian** again in the sub-panel and link or create a second guardian (e.g. divorced parents, or a grandparent who does pickups).

**Pass looks like:** Both guardians now show as rows; the first remains primary (filled star), the second is not primary. Click the star on the second guardian's row.

**Pass looks like (primary change):** The second guardian's star fills in and the first guardian's star empties — never both filled at once. This is a `PUT /api/v1/students/:id/guardians/:guardianId/primary` call, and the previous primary is demoted server-side in the same transaction, not just visually in the UI.

**Also check — relationship:** Change the **Relationship** dropdown on either row (e.g. to "grandparent"). Confirm it saves immediately (`PUT /api/v1/students/:id/guardians/:guardianId`) without needing a form submit, and persists after closing and reopening the student.

### 2.3i Attempting to unlink the last guardian of a minor

**Do:** On a minor student with exactly one linked guardian, look at that guardian's row in the sub-panel.

**Pass looks like:** The **Unlink** button is disabled, with a title/tooltip explaining that a minor's only guardian can't be removed. Add a second guardian (2.3h) — the first guardian's Unlink button becomes enabled once there are two. Unlink it; the remaining guardian's Unlink button becomes disabled again, back to the single-guardian state. For an **adult** student, Unlink is always enabled, even with only one guardian linked.

### 2.3j Creating a student with two guardians at once

**Do:** Click **Add Student**. Stage two guardians via the sub-panel's "+ Add guardian" (2.3d) before submitting — e.g. link one existing guardian and create one new guardian. Confirm the sub-panel shows both staged rows, with the first marked primary by default (you can click the other's star to change which one before submitting). Fill in the required student fields and submit.

**Pass looks like:** Exactly **one** `POST /api/v1/students/with-guardian` request fires (check the Network tab) — not two separate requests, and no follow-up `POST /students/:id/guardians` call. Its request body has a `guardians` array with two entries. The student is created with both guardians linked, and whichever one you set primary in the sub-panel before submitting is the one marked primary after creation.

### 2.3k Creating a minor in Driver Education with a staged guardian (program choice must survive)

**Do:** Click **Add Student**. Switch the program toggle to **Driver Education**, pick Classroom or Online. Fill in a minor's date of birth so the guardian sub-panel appears, and stage a guardian (2.3d) before submitting. Submit. Open the newly-created student's Enrollments tab.

**Pass looks like:** The student has a `driver_education` enrollment (not `driver_training`), with the delivery mode you picked and a course fee matching the tenant's default. If you picked Classroom and selected a class during creation, the student is already on that class's roster — adding them to a cohort must not fail with "student couldn't be added" or similar. The create-success block shows "Go to Classroom" (no cohort picked) or a plain "Close" with no further action needed (a cohort was picked) — never "Book Lesson."

### 2.4 Book a lesson (happy path)

**Do:** Go to `/scheduling` (or open the booking form from a student/instructor). Pick a student with no conflicting lesson (e.g. Naomi Frasier, who is `completed` status but still bookable), pick an instructor with open availability, pick a future date/time that doesn't overlap an existing lesson for that instructor, submit.

**Pass looks like:** `POST /api/v1/lessons` returns `201`. The new lesson appears in the calendar/list immediately (or after a refetch) with status `scheduled`. No error toast.

### 2.5 Book a conflicting lesson (must be blocked)

**Do:** Find one of **Marcus Webb**'s existing seeded lessons (e.g. one of Leo Whitfield's or Jordan Vance's `09:00–11:00`/`13:00–15:00` lessons — check the Lessons page for his exact scheduled dates) and try to book him for an overlapping window on that same date — same student/vehicle doesn't matter, the instructor overlap alone should trigger it.

**Pass looks like:** The request is rejected — `POST /api/v1/lessons` returns `409`, with `error` containing a clear, specific message: `"Scheduling conflict: Instructor already has a lesson during this time"`. The UI surfaces this message to the user (not a generic "something went wrong"), and no lesson is created (refresh the list/calendar to confirm nothing new appears at that slot).

**Also try:** Booking the same **vehicle** (Honda Civic) for two different instructors at an overlapping time, and booking the same **student** twice at overlapping times — both should be blocked with their own specific conflict type (`vehicle_busy` / `student_busy`).

### 2.6 Record a payment

**Do:** Go to `/payments`, click "Add Payment" for a student with an outstanding balance. Confirm the amount pre-fills to their `outstandingBalance` with a "Pre-filled from outstanding balance" caption. Try each method chip (Card/Cash/Venmo/Zelle/PayPal/Check); with `enableBlockchainPayments` off in Settings, confirm BSV/MNEE render locked (dashed border, lock icon, unclickable); turn the flag on and confirm they become normal, selectable chips. Type into the amount field and confirm the "New balance after this payment" box updates live, including showing a "credit" when the amount exceeds the balance. Fill in an optional reference number, submit, and confirm the modal closes and the balance updates in the list. Rapid double-click the confirm button once and check only one payment was created. Open "View History" for that student and confirm the reference number appears in its own column.

**Pass looks like:** `POST /api/v1/payments` returns `201` exactly once even after a rapid double-click. The payment appears in the payments list and in that student's payment history, with the correct amount/method/reference number/status. The student's `outstandingBalance`/`totalPaid` reflects the change. BSV/MNEE chips are disabled when `enableBlockchainPayments` is off and selectable when it's on, in both light and dark themes.

### 2.6a Driver Education course fee

**Do:** In Settings' Training Defaults, confirm "Default Classroom Driver Education Cost" and "Default Online Driver Education Cost" are present and editable. Create a new student, choose Driver Education, pick Classroom - confirm the "Course fee" field pre-fills to the classroom default and is editable; switch to Online and confirm it re-prefills to the online default (unless already edited). Create the student with the default fee, then go to `/payments` and confirm their outstanding balance matches the DE fee and Add Payment pre-fills the same amount. Record a payment for the full fee and confirm the balance drops to $0 and status becomes "Paid." For a student with both a Behind-the-Wheel balance and a Driver Education balance, confirm the Payments page shows one combined total, not just the BTW figure.

**Pass looks like:** The DE enrollment's `totalCost` matches the tenant default (or the edited value) and is a genuine, non-negative number. `GET /api/v1/students` returns `paymentSummary.outstandingBalance` equal to the DE fee for a DE-only student. `POST /api/v1/payments` succeeds against a DE-only student (previously always 400'd) and the resulting `enrollment_id` is the DE enrollment. A student with both programs shows `totalPaid`/`outstandingBalance` as the sum of both. Booking a Behind-the-Wheel lesson for a student with a completed internal DE enrollment still applies the existing per-lesson discount, unaffected by any of this.

### 2.6b Payments page parity (row-click, hover actions, sorting, summary cards)

**Do:** Go to `/payments`. Click anywhere on a student's row (not a button) and confirm it opens the same `PaymentHistoryModal` "View History" always opened. Hover a row and confirm two icon buttons (Add Payment, View History) appear under the student's name without reflowing the row; on a touch device (or by tabbing to focus a button) confirm they're visible without hovering. Click a button inside the row and confirm it opens the correct modal without also triggering the row-click's history modal. Change the sort dropdown to "Highest Balance First" and confirm the list reorders by `outstandingBalance` descending. Confirm the three summary cards read "Total Outstanding," "Collected This Month," and "Students with a Balance," and that a DE-only student's balance is included in all three. Record a payment with a reference number from a row, then click that row to confirm the reference number appears in the Reference # column of the resulting history view.

**Pass looks like:** Row-click opens the existing history modal, not a new surface. Hover/focus-reveal matches Students.tsx/Lessons.tsx's exact behavior (hidden-then-revealed on hover-capable devices, always visible on touch). Sorting by balance puts the highest `outstandingBalance` student first. Summary card totals correctly include DE course-fee balances alongside BTW lesson-cost balances (no under-counting). The reference number entered at payment time is visible in that same student's payment history.

### 2.7 Treasury status (ledger seam)

**Do:** With a valid admin token, call:

```bash
curl http://localhost:4000/api/v1/treasury/status \
  -H "Authorization: Bearer <token from login>"
```

**Pass looks like:** `200 OK` with body `{"success":true,"data":{"enabled":false,"provider":"noop"}}` — confirming `BSV_ENABLED=false` is wired through to the noop ledger. (If you also poke `GET /api/v1/treasury/balance`, expect `501` with `{"success":false,"message":"Ledger disabled"}` — that's correct, not a bug.)

### 2.8 Calendar feed

**Do:** Go to `/instructors`, open an instructor (e.g. Renee Okafor), find the calendar feed section in the modal (ICS subscription URL / status / regenerate button).

**Pass looks like:** The feed status loads without error (`GET /api/v1/calendar-feed/feed/status/:instructorId`). Clicking "set up" or "regenerate" returns a feed URL. Opening that URL directly in a browser (or `curl`) returns `Content-Type: text/calendar` with the instructor's upcoming lessons as `VEVENT` entries — you should see the seeded future lessons for that instructor.

### 2.9 Notifications

**Do:** Go to `/notifications` (settings) and `/notification-history`.

**Pass looks like:** Notification settings page renders its toggles and "Save" persists to `localStorage` without error (this page is local-only, no backend call — that's expected, not a bug). `/notification-history` loads via `GET /api/v1/notifications/history` (may be empty on a fresh seed since no notification jobs have run yet — an empty state is a pass, not a failure). No console errors on either page.

### 2.10 Team Settings: invite, accept, and role enforcement

**Do:** As admin, go to `/settings` → **Team** tab. Click "Invite User", enter a new email, pick a role (`admin`/`staff`/`instructor` — the dropdown doesn't offer `owner`/`viewer`), submit. Copy the invite link from the response (shape: `http://localhost:5173/accept-invite?token=<64-char-hex>`). Open it in a private/incognito window, set a password, submit.

**Pass looks like:** The invite call returns `201`/`200` with the link. Opening the link renders the **Accept Invite** page (`/accept-invite`) with a **Your full name** field plus password + confirm-password fields — not a redirect to `/login` or a blank page. Submitting a name and a matching password pair shows a success message and redirects to `/login` after ~2s. Logging in with the new email + chosen password succeeds and lands on the dashboard, and the header shows the name just entered (see §2.81).

**Also check — role enforcement:**
- Log in as one of the seeded instructor accounts (`marcus.webb@example.com` / `InstructorPass123!`). Confirm the sidebar does **not** show Instructors, Vehicles, Scheduling, Instructor Earnings, Treasury, or Settings nav items (these are restricted to `owner`/`admin`/`staff` per `Sidebar.tsx`'s role filter).
- With that instructor's token, call `POST /api/v1/users/invite` directly (e.g. via curl or the browser devtools network tab replaying the request) — expect **403**, not 200.
- **Caveat to be aware of, not a bug to chase:** nav-item hiding is cosmetic/client-side only. If an instructor manually types `/settings` into the URL bar, the Settings page still mounts client-side (there's no route-level role guard, only nav-link hiding) — the actual protection is that its data-fetching API calls will 403. Confirm this is what actually happens (page shell renders, but team data / actions fail or don't load) rather than the page silently leaking admin data.

### 2.11 Ranked slot search

**Do:** Open the booking form without a preselected instructor (e.g. `/scheduling` → "Book a Lesson"), search for slots for a student whose pickup zip differs in distance from each instructor's home zip. Separately, open the booking form **from a specific instructor's calendar** (preselected instructor).

**Pass looks like:** In the unscoped search, results are ordered by proximity score descending (closest instructor/location first), and within equal proximity, by date/time ascending — you should be able to see slots for the closest instructor's zip region appear before a farther one. In the preselected-instructor case, **every** returned slot belongs to that one instructor only — no other instructor's availability appears in the list.

### 2.12 Conflict copy: buffer, capacity, and vehicle conflicts

**Do:** Trigger each of these and confirm the UI shows its message (`refusedTimeMessage` in `frontend/src/utils/conflictMessages.ts`) after "Nothing was booked.", not a generic "something went wrong":
- **Buffer violation:** with "Allow back-to-back lessons" off (Settings → Scheduling, the default), book a lesson for an instructor, then try to book another lesson for the **same instructor** starting less than the buffer window (15 min by default) after the first ends. Expect: *"That time was just taken. Pick another one."* (since §2.159)
- **Capacity reached:** book 3 lessons for one instructor on one day (3 is the default `default_max_students_per_day`), then try to book a 4th new lesson for that instructor on that same day. Expect: *"That time was just taken. Pick another one."* (since §2.159)
- **Vehicle busy:** since §2.159 the open times leave out every time without a free car, so two windows are needed: see §2.159, by hand. It counts for every car, whoever owns it. Expect: *"No car is free at that time. Pick another time."*

### 2.13 Stale-slot recovery

**Do:** Start a booking in one browser tab/session (search for slots, land on the slot-picker). In a second tab/session, book that same slot first (same instructor/time) so it's taken. Back in the first tab, select the now-stale slot and confirm.

**Pass looks like:** The confirm request fails with a conflict (`instructor_busy`/`student_busy`/`capacity_reached`/`buffer_violation`), the app searches again, and you're back at the open times. An amber message right under the header reads: *"Nothing was booked. That time was just taken. Pick another one."* That time is no longer offered for that instructor. For `vehicle_busy` see §2.159.

### 2.14 Reschedule on a full-capacity day

**Do:** Book 3 lessons for one instructor on one day (hitting the default capacity). Then try two different things:
1. Use the **"Reschedule"** button on an existing lesson for a *different* student — this opens a fresh booking flow. Try to book it onto the same full day for the same instructor.
2. Use the **pencil/edit icon** on an existing lesson to open its edit modal directly, and change its date to that same full day for that same instructor.

**Pass looks like:**
1. The reschedule-via-button path creates a genuinely new lesson request and correctly gets blocked with a `409` / `capacity_reached` conflict, same as any other new booking.
2. The direct edit-modal path (`PUT /lessons/:id` → `lessonService.updateLesson`) also gets blocked with a `409` conflict — `updateLesson` re-runs the same 6D scheduling-conflict check (`validateLessonBooking`) whenever the edit actually touches a schedule-relevant field (date, start/end time, instructor, vehicle, or a genuine student reassignment), excluding the lesson's own current slot from its own conflict check. A notes/status/cost-only edit skips the check entirely, since it can't affect scheduling. See `backend/src/__tests__/lessonServiceUpdateRealDb.integration.test.ts` for real-Postgres coverage of both the conflict case and the "doesn't conflict with itself" case.

### 2.15 Theme toggle

**Do:** Sign in and click the sun/moon icon in the header. Hard-reload the page (not just a client-side navigation).

**Pass looks like:** The UI switches between light and dark at once (a `dark` class is added/removed on `<html>`). After a hard reload the same theme is still there, with no flash of the other one. In devtools, `localStorage` has `my_look:<your user id>` with `"mode":"light"` or `"dark"`, and no `theme` key. The My look card (§2.138) shows the same choice.

### 2.16 Treasury status (ledger seam)

**Do:** With `BSV_ENABLED=false` in `backend/.env` (the documented default — see note below if your local `.env` differs) and a valid admin token:

```bash
curl http://localhost:4000/api/v1/treasury/status \
  -H "Authorization: Bearer <token from login>"
```

**Pass looks like:** `200 OK` with body `{"success":true,"data":{"enabled":false,"provider":"noop"}}`. There is no UI surface for this endpoint (the Treasury page only calls `/statistics`, `/balance`, and `/transactions` — none of which are the same as `/status`), so this is curl/API-only, which is expected, not a gap.

**Note:** the ledger implementation is chosen once at backend startup from `BSV_ENABLED`, not per-request — if you change it, restart the backend for it to take effect.

### 2.17 Changing a tenant's timezone

**Do:** Go to `/settings` → **General** tab, find the **Localization** card, change **School Timezone** from Pacific to `Eastern Time (New York)`, click **Save General Settings**. Then check three backend-sourced surfaces: (a) go to `/scheduling` and search for available slots for tomorrow, (b) book a new lesson and check its stored date/time, (c) send/regenerate a lesson invite or calendar-feed URL for an upcoming lesson.

**Pass looks like:** The save succeeds (`PUT /api/v1/tenant/settings` returns `200`, no "Invalid timezone" error). Scheduling's "tomorrow" search window now reflects the Eastern calendar day, not whatever it showed under Pacific — near a day boundary (e.g. testing late in the Pacific evening) this can visibly shift which date "tomorrow" resolves to. A freshly booked lesson's stored `date`/`start_time` match the wall-clock time you selected in the booking form (a "2pm" slot is still stored as `14:00:00`, per Constraint A — only which zone "2pm" is interpreted in has changed). The lesson invite's date text and the `.ics` feed's `DTSTART`/`DTEND` (viewed in a calendar client, or inspect the raw `.ics` text for a `Z`-suffixed UTC instant) reflect the new Eastern time correctly.

**Also check — invalid input:** Attempt `PUT /api/v1/tenant/settings` with `{"timezone": "Not/A_Real_Zone"}` directly (curl or devtools). Expect `400` with an "Invalid timezone" message, and confirm (via a follow-up `GET /api/v1/tenant/settings`) the tenant's timezone was **not** changed.

**Known gap, not a bug to chase:** the frontend does not yet resolve its own "today"/"this week" boundaries (Dashboard, Lessons, the calendar view, the instructor weekly schedule) through the tenant's timezone — those still use the browser's local clock. Changing the tenant's timezone in this test will not visibly change what those specific pages consider "today" unless your browser's own timezone happens to match. This is a tracked, deliberate follow-up (see docs/ARCHITECTURE.md § Tenant Timezone Authority), not something this checklist step is meant to catch.

### 2.18 Going to a later week

**Do:** Book a lesson for a student and press the right arrow until next month.

**Pass looks like:** one week at a time, Sunday to Saturday, and the times of that week only. The left arrow stops at this week. (The presets and the From/To dates this section was about are gone: §2.158.)

### 2.19 No open times

**Do:** Choose an instructor who has no hours in the next two weeks.

**Pass looks like:** the form says there are no open times and offers "Look further ahead".

### 2.20 Booking three lessons for one student in a single session

**Do:** Book a lesson for a student, then press **Book another**. Do it once more, then press **Done**.

**Pass looks like:** after each booking the form says when, who and where. "Book another" keeps the student and the details and opens on times after the lesson just booked. All three lessons are on the student's page, each checked like any other booking.

### 2.21 Rebooking a returning student with prefilled preferences

**Do:** Book for a student who has had a lesson, and for one who has not.

**Pass looks like:** for the first, the times are of the last lesson's instructor, with that lesson's length and pickup address, and the menu goes to any other instructor or to "Any instructor". For the second, everyone's times. Moving a lesson works the same way: its instructor is chosen and can be changed.

### 2.22 Booking screenshots

The old script photographed steps that are gone. Pictures of the new form at six sizes, light and dark, come from `new-booking.spec.ts` (§2.158).

### 2.23 Default lesson cost

**Do:** Go to `/settings` → **General** tab → **Training Defaults** → **Default Lesson Cost**, change it to a new value (e.g. `$175`) via either the number input or one of the quick-select chips, and click **Save General Settings**. Then open the booking wizard for any student, search, and select a slot to reach the Confirm step.

**Pass looks like:** The save succeeds and the field still shows the new value after a page refresh. The Confirm step's **Cost ($)** field is prefilled with the new tenant default (not the old hardcoded `50`), and the **Confirm Booking - $175.00** button label reflects it. The field is still freely editable — type a different amount, confirm the booking, and check the created lesson's stored cost matches what you typed, not the tenant default. Existing lessons booked before the change keep whatever cost they already had (no backfill).

**Also check — "Book Another":** from the success step, click **Book Another Lesson**. The next Confirm step's cost field resets to the tenant default again, not to whatever you'd typed for the previous lesson in this session.

### 2.24 Timezone auto-detect suggestion

**Do:** This one needs a tenant whose `tenant_settings.timezone` is genuinely `NULL` — a brand-new tenant created after this feature shipped qualifies; an existing tenant that already has a timezone value (including ones sitting at the old default) will never show the suggestion, by design. If you don't have a fresh tenant handy, this is easiest to verify by temporarily nulling the row directly (`UPDATE tenant_settings SET timezone = NULL WHERE tenant_id = '<id>'`), reloading `/settings` → **General**, and restoring the original value afterward. Set your OS/browser timezone to something other than Pacific before loading the page, so the detected suggestion is visibly different from the fallback shown in the dropdown.

**Pass looks like:** A suggestion banner appears above the timezone dropdown reading "Suggested, based on your browser: **\<your zone\>**" with a **Use this timezone** button — the dropdown itself still shows the ordinary hardcoded Pacific fallback, unchanged, until you act. Clicking **Use this timezone** updates the dropdown to the suggested zone but does **not** save anything by itself — the banner's job is done at that point (it won't reappear once the value differs from the suggestion), and only clicking **Save General Settings** afterward persists it. Once any timezone is saved (whether the suggestion or a manually picked one), `tenant_settings.timezone` is no longer null and the banner never appears again for that tenant, even if you clear the dropdown back toward the old value.

**Also check — existing tenants never see it:** on a tenant whose timezone is already set to anything (including the pre-migration default), confirm the banner never renders, regardless of what the browser's detected zone is.

### 2.25 Editing a weekly availability grid and saving

**Do:** Go to `/scheduling` → select any instructor → **Availability** tab. Check a currently-unchecked day, set a Start time, End time, and pick a Max Students value, then click **Save Week**.

**Pass looks like:** The summary line at the top (e.g. "4 days · 26 hrs") updates immediately as you edit, before you ever click Save. **Save Week** is disabled until you actually change something, then becomes enabled. After clicking it, the button shows a saving state, then the page reflects the saved values. Refresh the page (or re-select the instructor) — the day you just configured still shows checked with the same start/end/max-students values, confirming the write persisted to `instructor_availability`, not just local state.

### 2.26 Unchecking a day (row survives, inactive, not deleted)

**Do:** On an instructor with at least one working day configured, uncheck that day's checkbox. Before saving, re-check the same box.

**Pass looks like:** Unchecking immediately collapses the row to a muted **Not working** label — the Start/End/Max Students inputs disappear. Re-checking it again (still before saving) instantly restores the exact times and cap it had before, with no network request in between — this is a pure local-state restore within the same editing session. Now click **Save Week** with the day left unchecked, and confirm via the API directly (`GET /api/v1/availability/instructor/:id` with a valid token) that no row for that day of week appears in the response — the row still exists in the database (it was deactivated, not deleted), it's just excluded because the endpoint only returns active rows.

### 2.27 Copying one day's times and cap to all checked days

**Do:** Check at least two days with different start/end times and max-students values. Click **Copy to all checked days** on one of them.

**Pass looks like:** Every other currently-checked day's Start, End, and Max Students fields immediately update to match the row you copied from — unchecked days are untouched. This is a local edit only: open your browser's network tab first and confirm no request fires from the copy click itself; the copied values only reach the server once you click **Save Week** afterward.

### 2.28 Confirming slot search reflects an edited end time

**Do:** Shorten an instructor's availability for a specific day to a tight window that fits exactly one short lesson — e.g. `09:00`–`10:00` — and save. Then, using the booking form (or `POST /api/v1/availability/find-slots-ranked` directly), search that instructor on that date for a 60-minute lesson, then again for a 120-minute lesson.

**Pass looks like:** The 60-minute search returns exactly one slot, `09:00`–`10:00`, filling the window. The 120-minute search on the same day returns zero slots for that instructor — a lesson that can't fit inside the real, explicit end time is correctly rejected, not padded out past it. (If the student you're testing with already has another lesson booked that same day, you'll see zero slots for an unrelated reason — the one-lesson-per-student-per-day rule, not this feature; pick a student with no existing lesson on the test date.)

### 2.29 Reviewing a day in the Review Queue

**Do:** Ensure at least one `scheduled` lesson exists whose end time has already passed (seed data or a quick manual booking with a past date works). Go to `/`, find the **Lessons Need Review** alert, and click it.

**Pass looks like:** The Review Queue page lists day groups, most overdue first, each row showing student/instructor/time and three buttons (**Completed**/**No-show**/**Cancelled**). A day more than 24 hours overdue shows a visible "Overdue >24h" badge/warning styling; a day within the last 24 hours does not. Click **Mark all completed** on one day group, and **Mark (number) completed** in the question — every lesson in that group moves to `completed` (confirm on the Lessons page, filtered to Completed), and that day group disappears from the queue once empty.

### 2.30 Marking a no-show and seeing the fee flag appear

**Do:** On the Lessons page, open **List** and click a `scheduled` lesson's status badge to open the inline menu, choose **No-show**.

**Pass looks like:** A toast confirms the lesson was marked no-show, and the Status filter counts update (`Scheduled` count decreases by one, `No Show` increases by one). Open that student's record → **Progress** tab: an **Outstanding fee** banner appears listing the amount (matching `tenant_settings.cancellation_fee_amount`), reason ("No-show"), and date — never blocking anything else on the page.

### 2.31 Seeing the fee at booking

**Do:** With the student from §2.30 still carrying an outstanding fee (or **Priya Anand**, who is seeded with an outstanding no-show fee already in place — no setup needed), book a lesson for that student and pick a time.

**Pass looks like:** a note with the unpaid fee and its amount, saying it is collected separately and doesn't stop the booking. Book the lesson and confirm it succeeds.

### 2.32 Waiving a fee, and confirming it clears on the student's next completed lesson

**Do:** On the student record's Progress tab, click **Waive** next to the outstanding fee, type a reason, click **Confirm Waive**.

**Pass looks like:** The banner disappears immediately (or shows zero outstanding fees). Separately — with a *different*, still-outstanding fee flag on some student — mark that student's next lesson **Completed** (from the Lessons page or the Review Queue) and re-open their Progress tab: the outstanding fee banner is gone there too, cleared automatically by the completion, not by a manual waive.

### 2.33 Confirming a fee never appears in revenue or payments reporting

**Do:** Note the **Total Revenue** figure on `/payments` and the lesson value of the fee flag's source lesson's instructor on `/payments/by-instructor`, both *before* creating a fresh no-show fee flag (§2.30). Create the flag, then re-check both figures. Then go to `/settings` → **General** and confirm **Who Collects the Fee** is set to **Instructor** (the default) — with it set this way, open that student's record and confirm no "Take a payment" action is offered next to the outstanding fee at all.

**Pass looks like:** Both the Payments page's Total Revenue and the instructor's gross/net earnings are unchanged before and after the fee flag is created — a fee flag is never summed into either. With `cancellation_fee_payee = 'instructor'`, no "Take a payment" button appears anywhere. If you switch the setting to **School** and reload the student record, a **Take a payment** action does appear next to the outstanding fee; clicking it asks how and when it was paid, and then creates a real row on `/payments` (Total Revenue now increases by that amount; what the student owes or has as credit stays the same) and the fee flag's own status changes to `paid` — this is the one deliberate exception, and only reachable this way.

### 2.34 Saving an instructor's Driving School Instructor License

**Do:** Open an existing instructor's record and edit it. Under **Driving School Instructor License**, enter a license number and an expiration date, then save. Reload the page (or reopen the instructor from the list) and edit again.

**Pass looks like:** Both the license number and expiration date you entered are still there on reopen — they persisted, not silently discarded. The section is labeled "Driving School Instructor License" with a caption noting it's not a driver's license.

### 2.35 Adding and removing instructor service-area ZIP codes

**Do:** On the same instructor's edit form, scroll to **Service Area**. Type a 5-digit ZIP and click **Add**; repeat for a second ZIP. Click **Save Service Area**. Then remove one of the ZIPs (the × on its chip) and save again. Try adding an invalid entry (e.g. `921` or `abcde`).

**Pass looks like:** Each valid ZIP appears as a chip after adding; after saving and reloading, the saved list matches what you added. Removing a ZIP and re-saving persists the removal. The invalid entry is rejected with an inline message before it's ever added to the list.

### 2.36 Booking inside an instructor's configured service area

**Do:** Configure a service area for one instructor that includes a specific ZIP (e.g. `90210`). Book a lesson for a student whose pickup ZIP is that same ZIP. Also give a second instructor a service area that deliberately excludes that ZIP (or leave a third instructor unconfigured) so that several are free at one time.

**Pass looks like:** for a time when several are free, the one inside their area is chosen first and is listed above the one outside. An instructor with no area set is never outside. "Outside usual area" stands behind each one whose area leaves the ZIP out. Nobody is ever left out because of it.

### 2.37 Booking where only an unconfigured instructor is available

**Do:** Pick a pickup ZIP that no instructor has explicitly configured as part of their service area (i.e. every instructor in the tenant still has an empty service-area list, the default). Search for slots.

**Pass looks like:** Results appear normally, with no "Outside their usual area" section — every instructor with no configured service area is always treated as in-area, regardless of the pickup ZIP.

### 2.38 Booking where the closest instructor's configured area excludes the pickup ZIP

**Do:** Configure the instructor who would otherwise rank closest (best proximity to the pickup ZIP) with a service area that deliberately excludes it (e.g. their service area is `10001`, you search with pickup ZIP `90210`). Make sure at least one other, unconfigured or genuinely in-area instructor also has availability for the same search.

**Pass looks like:** The closest instructor's slots still appear — they are never dropped just because they configured a service area — but grouped under an **"Outside their usual area"** heading, sorted below the in-area group even though their raw proximity score may be better than any in-area instructor's. This is the exact scenario a prior version of this feature got wrong: configuring a service area used to risk losing your own closest-match slots to unconfigured competitors. It no longer does — service area only affects which group a result appears under, never whether it appears at all.

### 2.39 An approaching license expiry shows a warning on the Dashboard and the instructor record

**Do:** Edit an instructor whose license is currently valid, and set their **License Expiration** to a date within the next 30 days (but not past). Save, then check the Dashboard and reopen that instructor's record.

**Pass looks like:** Home's **Needs you** has an "instructor license expiring" row with that instructor's name and the days left (or, with others also affected, a count). Reopening the instructor's record shows an "Expiring soon" pill next to the license section heading. The Instructors list shows the same status, in both card and table view.

### 2.40 An expired license shows danger styling everywhere, and would escalate weekly

**Do:** Set an instructor's **License Expiration** to a past date. Check the Dashboard, the instructor record, and the Instructors list.

**Pass looks like:** Home's row reads "instructor license expired" and moves to the top of **Needs you**. The record's status pill ("Expired") and the list badge show danger (not warning) styling. The actual escalating reminder is cron-driven (daily) and not something to wait a real day for during manual testing — to verify the notification side specifically, either wait for the next scheduled cron run with a test instructor whose expiration lands on a threshold boundary (180/90/30/14/7 days out, or a multiple of 7 days past expiry), or check the `instructor_license_notifications` table directly after one run to confirm a row was recorded and a matching row exists in `notifications` for each admin/owner user.

### 2.41 Renewing a license clears the alert and status immediately

**Do:** Take an instructor currently showing as expired or expiring (from 2.39/2.40) and edit their **License Expiration** to a comfortable future date (more than 180 days out). Save, then check the Dashboard, the instructor record, and the Instructors list again.

**Pass looks like:** Home's license row no longer lists that instructor (or disappears entirely if they were the only one). The instructor record's status pill is gone. The Instructors list shows "Valid" (or no badge) for that instructor. All three update immediately on save — no separate "clear" action, no cron wait.

### 2.42 An instructor with no expiration date recorded is flagged, not silently treated as compliant

**Do:** Create a new instructor without filling in **License Expiration** (or edit an existing one and clear the field). Check the Dashboard, the instructor record, and the Instructors list.

**Pass looks like:** That instructor does **not** appear in Home's license row (there's no date to compute a threshold from, so the cron never processes them) — but the instructor record shows a "Missing" pill and the Instructors list shows a "License Missing" badge, both styled with the same danger weight as "Expired." The instructor is never silently shown as if their license were valid.

### 2.43 Viewing a student with exactly one (driver_training) enrollment

**Do:** Open any existing student's record and go to the **Enrollments** tab.

**Pass looks like:** Exactly one enrollment card is listed, labeled "Driver Training," showing an `active` (or `completed`, depending on the student) status badge and the same progress figure the **Progress** tab already shows for this student — the two tabs never disagree. Only an **Add driver education enrollment** action is offered (not "add driver training" — this student already has an active one).

### 2.44 Adding a second enrollment (driver education) and confirming both display independently

**Do:** On the same student's **Enrollments** tab, click **Add driver education enrollment**, enter a completion date and hours (e.g. 30), and confirm.

**Pass looks like:** A second card appears labeled "Driver Education," independently showing its own completion date/hours — the driver_training card above it is unchanged. Reload the student record: both enrollments are still there, in the same state. The **Progress** tab and the Students list are both unaffected — they still reflect only the driver_training enrollment's progress, since that's the program lessons/scheduling attach to.

### 2.45 Completing a driver_training enrollment, then adding a new one (the returning-student case)

**Do:** On a student with an active driver_training enrollment (**Leo Whitfield** is seeded with his 6/6 required hours already met, ready for this), go to **Enrollments**, click **Mark complete** on it, enter a reason, and confirm. Then go to the **Students** list and find that student.

**Pass looks like:** On the Students list, that student's progress bar reads **"No active enrollment"** (muted styling) — not blank, not a zero-percent bar, not an error. Booking a new lesson for that student is refused (a clear 400, not a crash) until a new enrollment exists. Back on the student's **Enrollments** tab, an **Add driver training enrollment** action now appears (it didn't before, while the first one was still active) — click it, fill in hours required, and confirm. The Students list now shows normal progress again for this student, resolving against the new enrollment; the completed enrollment's card is still listed above the new one, still showing `completed` and its recorded reason.

### 2.45a Reopening a program (fix/reopen-withdrawn-program)

See `docs/ARCHITECTURE.md` §11 "Reopening a program".

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run reopenProgram studentCompletion
cd frontend && npx vitest run StudentModal WorksheetSection
```

- `reopenProgramRealDb` (a database of its own): Withdraw and Drop student, then reopened, with a lesson, a payment and a write-off that stay as they are; the line in the logbook; the certificate list and issuing; booking again; every refusal, checked against every row of the school; a completed program with its certificate. At the same moment, 15 rounds each: two reopens, two programs of one student, reopen and withdraw, drop, or a new driver training program. With the old service 22 of the 36 fail.
- `StudentModal`: who sees the button, the words for each kind, and a refusal that stays while the programs are read again. `WorksheetSection`: the hint for a student whose only training was withdrawn.

**By hand**, as the owner, on a phone and a computer:
1. A student's page, Programs, Edit, **Withdraw** a program. **Pass looks like:** the box says that an owner or admin can reopen it later. After "Confirm withdraw" the card has **Reopen**.
2. **Reopen**. **Pass looks like:** the box says that cancelled lessons stay cancelled and a write-off stays written off; the button is gray until there is a reason. After "Confirm reopen" the card says `active`.
3. **Drop student** with a lesson on the calendar, then reopen. **Pass looks like:** the student is under Active again, the lesson is still cancelled, and a new one can be booked.
4. Reopen a completed program. **Pass looks like:** the words about completing it again and its certificate, as before.
5. The same withdrawn program in two windows; reopen it in both. **Pass looks like:** the second says "This program is already active.", the card behind it says `active`, and the message stays until you close the box.
6. As staff: no **Reopen** button.

### 2.46 Recording a certificate from the certificates worklist

**Do:** Mark a minor's `driver_training` enrollment complete (§2.45, e.g. Leo Whitfield once you've completed him there). Open the **Certificates** page from the nav. Confirm the student appears in the "Awaiting certificate" worklist with their completion date. Click **Record certificate** on their row, enter a serial number (e.g. `CS7218767`) and confirm the pre-filled issue date, then submit. (**Ruby Sandoval** is seeded already past this exact step — her enrollment is `completed` with a certificate already recorded — so opening her record directly is the fastest way to see the *end state* of this flow: the gold badge on her Enrollments tab, and the Certificates page's Issued count already includes her.)

**Pass looks like:** The row disappears from the worklist immediately. The **Issued** tile's count increments by one. Reopening the student's record's **Enrollments** tab shows a gold `Award`-icon "Certificate issued" badge on that enrollment, next to its `completed` status, with the recorded serial and issue date. Recording the same serial number again anywhere in the tenant is rejected with a clear error (duplicate serial), and recording a second certificate for the same enrollment is rejected (409 — one certificate per enrollment).

**A withdrawn program gets no certificate** (ARCHITECTURE §13).

*Automated, server* (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run withdrawnNoCertificate`. Withdraw and Drop student, both lists, every way to issue, requests, the last gate, another school, and twenty rounds of withdrawing and issuing at the same moment. A refusal is checked against every row of the school: nothing is written.

*Automated, app:* `cd frontend && npx vitest run Certificates WorksheetSection StudentModal`.

*By hand*, as the owner:
1. Classroom: a class with one student, all 4 days ticked. Certificates, Driver Education: the student is under "Ready for issuance". Their page, Programs, Edit, Withdraw. **Pass looks like:** the student is no longer on the list.
2. **Reopen** the program (§2.45a). **Pass looks like:** on the list again, and "Complete & issue" works.
3. With another such student, open the row in Certificates, withdraw the program in a second window, then press "Complete & issue" in the first. **Pass looks like:** "This program was withdrawn, so no certificate can be issued. Reopen the program first." under the form. Close the row: it is gone.

### 2.47 Recording an adult's certificate directly from a completed enrollment (not in the worklist)

**Do:** **Naomi Frasier** is seeded as a completed adult with no certificate — exactly this scenario, no setup needed. Open the **Certificates** page and confirm she does **not** appear in the worklist (minors only). Instead, open her student record, go to **Enrollments**, and click **Record certificate** directly on her completed enrollment.

**Pass looks like:** The same inline serial+date form appears as on the worklist row. Recording succeeds with no age check anywhere in the flow, the gold certificate badge appears on the student record exactly as it does for a minor, and the **Issued** tile on the Certificates page increments — even though this enrollment was never listed on the worklist itself.

### 2.48 Voiding a certificate

**Do:** On the **Certificates** page, click **Record void** in the page header. Enter a serial number, a reason (e.g. "Damaged in storage"), and a date, then submit.

**Pass looks like:** The **Void** tile's count increments by one. The awaiting-certificate worklist is completely unaffected (a void has no enrollment and never appears there). Attempting to void the same serial number a second time, or to record it later as an issued certificate, is rejected — serial numbers are unique per tenant regardless of issued/void status.

### 2.49 Withdrawing an enrollment and generating a training-received transcript

**Do:** **Caleb Nguyen** is already seeded `withdrawn` (reason: "Moved out of state", 2 completed lessons before leaving) — open his record's **Enrollments** tab to see the end state directly, or pick a different, still-**active** student and click **Withdraw** yourself to walk the transition live. Enter a reason and confirm. Then click **Generate transcript** on the now-withdrawn enrollment.

**Pass looks like:** The enrollment's status badge changes to `withdrawn` (danger styling), the withdrawal reason displays on the card, the **Withdraw** action disappears (only available on `active` enrollments), and a **Mark complete** action is no longer offered either (withdrawal and completion are mutually exclusive). Clicking **Generate transcript** downloads a `.txt` file named `transcript-<Student Name>-<date>.txt` — open it and confirm it lists the student, program, enrollment date, the withdrawal date and reason, every lesson on that enrollment (date, duration, instructor, status), and total completed driving hours (§2.162). Separately, confirm **Generate transcript** is also available (and produces a transcript with "Status: active" instead of withdrawal info) on a still-**active** enrollment that hasn't been withdrawn — the action has no age check and isn't restricted to withdrawn enrollments specifically.

---

### 2.50 Payments: sort by payment date, and the "Collected This Month" trend indicator

**Do:** Open the **Payments** page. Change the sort dropdown to **Payment Date (Newest First)**, then to **Payment Date (Oldest First)**. Separately, note the figure and small print on the **Collected This Month** card.

**Pass looks like:** Sorting by date reorders the student rows by each student's most recent payment (newest-first puts whoever paid most recently at the top; oldest-first reverses it); a student with no payments at all sorts to the end regardless of direction. The **Collected This Month** card shows the usual dollar figure, plus a small line below it with a trend arrow (pointing up in success-green if this month's total is ahead of last month's, down in danger-red if behind) and text reading `±$<diff> vs last month ($<last month's total>)` — visually the same treatment as the Students page's own "New This Month" card (§2.4x area). Both this figure and the Students page's "New This Month"/"vs last month"/"vs last year" numbers are resolved from the driving school's own timezone, not the browser's — if you're testing from a browser in a different timezone than the school's configured one, near a month boundary, both should still agree with what the school's calendar actually says, not your local one.

### 2.51 Notification history loads with real data, and editing a student's DOB / a lesson's pickup address actually saves

**Do:** Book a new lesson through the normal booking flow. Then open **Notification History** (nav → Communication). Separately, open an existing student's record and change their **Date of Birth**, save, then reload the record. Do the same for an existing lesson's **Pickup Address** via the pencil-icon edit modal.

**Pass looks like:** Notification History loads without an error and shows the just-booked lesson's booking-confirmation (and, if far enough in the future, reminder) rows with a real student/instructor name and lesson date — not a blank error page. The student's Date of Birth shows the new value after reload, not the old one. The lesson's Pickup Address shows the new value after reload, not blank/unchanged. All three were previously silent no-ops (DOB and pickup address saved with no error but never actually changed; Notification History 500'd on every visit) — see `docs/ARCHITECTURE.md` §22.

**Known limitation, not a regression to chase**: no email is actually sent for these queued notifications — there is no automatic scheduler running (`notificationCron.ts`'s scheduler has never been wired up), and the manual "Process Queue" button on the Notification History page currently processes zero rows even when clicked (a separate, still-open column-name mismatch inside the automatic-processing code path, `notificationProcessor.ts`'s `scheduled_for`/`retry_count` vs. the real `scheduled_send_time`/`attempt_count` columns). The rows themselves being written and readable is what this test covers.

### 2.52 BSV wallet key safety (dormant scaffolding, `BSV_ENABLED` stays `false`)

**Do:** This is not a UI test — there is no user-facing surface for this, since `BSV_ENABLED` stays `false` in every normal environment. If you need to verify it directly: temporarily set `BSV_ENABLED=true` in `backend/.env` with `BSV_PROTOCOL_WALLET_WIF` left unset or blank, then try to start the backend (`cd backend && npm run dev`).

**Pass looks like:** The backend refuses to start at all, printing a plain, instructive error — `BSV_ENABLED is true but BSV_PROTOCOL_WALLET_WIF is not configured. Set this environment variable before enabling BSV.` — with no private key of any kind printed anywhere in the output. Setting `BSV_PROTOCOL_WALLET_WIF` to any non-empty value (a real key isn't needed just to prove the check passes) lets the backend start normally. **Revert `BSV_ENABLED` back to `false` afterward** — this is dormant scaffolding, not a feature to leave toggled on in a dev environment.

**Do not do this against a real/shared environment** — this test is about confirming the *refusal to start* and the *absence of a logged key*, not about actually running with BSV enabled. See `docs/ARCHITECTURE.md` §23.

### 2.52a Nothing says BSV is on while it is off (fix/only-what-is-true)

**Automated:**
```bash
cd backend && npx vitest run src/__tests__/onlyWhatIsTrue
cd frontend && npx vitest run src/onlyWhatIsTrue.test.tsx
```
They render every email, the calendar file, and every page for each role, with BSV off and the school's old BSV switches on. The words looked for: blockchain, on-chain, BSV, satoshi, sats, MNEE, "Protocol (BDP)".

**By hand** (`npm run local-env`, as the owner):
- Settings → Features: no BSV part and no "Power User Mode" switch. The staff certificates switch and Calendar Sync are there.
- Open `/treasury`: it goes to Home. More has no Treasury.
- By instructor on the Payments page: lessons, hours and lesson value, and no word about fees of the app.
- Vehicles: add two cars with only an owner, then edit each and save. **Pass:** both save. Give one a registration date, save, clear it, save: the date is gone.

### 2.53 Google Calendar sync for instructors

**Requires one-time operator setup before this is runnable** — a Google Cloud OAuth client published to **"In production"** status (not left in "Testing," which issues refresh tokens that silently expire after 7 days), plus `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`/`GOOGLE_OAUTH_REDIRECT_URI`/`GOOGLE_OAUTH_STATE_SECRET`/`GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY` configured in the backend environment. See `docs/ARCHITECTURE.md` §29. **This full walkthrough has not yet been performed against a real Google account** — the steps below are what to run once setup is complete, not a confirmed-passing result.

**Route registration order, and the redirect target, matter here and have broken this flow in production before.** `GET /api/v1/google-calendar/oauth-callback` must be registered in `app.ts` *above* every `app.use(API_PREFIX, ...)` router mount — several of those routers apply `authenticate` as a blanket with no path argument, which rejects every request under `/api/v1` that reaches it with a 401 before Express checks whether the path matches anything in that router, regardless of what sits below it. If a future change moves this route below one of those routers again, the symptom is exactly what was reported and reproduced in production: the instructor approves on Google's consent screen, then the browser lands on a raw `{"success":false,"error":"Authentication required. No token provided."}` response instead of being redirected back into the app. `googleOAuthCallbackRouteOrdering.test.ts` is a regression test against the real mounted Express app (supertest, no Authorization header) that fails if this ever regresses — it should stay green. Separately, the callback's redirect target is `/my/profile` (the instructor's real profile route, where `instructors/profile/GoogleCalendar.tsx` reads `?googleCalendar=connected|denied|error`) — not `/profile`, which this app has never had a route for.

**Do:** As an instructor with some upcoming lessons already booked, open **Profile**, press **Connect** next to Google Calendar and then **Connect Google Calendar**. Complete the real Google sign-in/consent screen. After the redirect back, book a new lesson for this instructor, then edit it (date/time or reassign to a different instructor), mark one lesson completed/no-show, and cancel another. Check the instructor's actual Google Calendar after each action. Also try: revoking the app's access from Google's own "Manage third-party access" page, then changing a lesson again; reconnecting afterward; clicking **Resync now**; editing an event's time directly in Google Calendar and then changing that same lesson in this app; and finally **Disconnect**.

**Pass looks like:** A dedicated "Driving Lessons" calendar appears in the instructor's Google account (separate from their primary calendar) containing every upcoming lesson that existed before connecting (the backfill). A new booking appears on that calendar within moments, not after a long delay. An edit updates the same event in place rather than creating a duplicate; reassigning to a different instructor removes it from the old instructor's calendar and adds it to the new one. Completing/no-showing a lesson leaves its event visibly unchanged (still a normal confirmed event); cancelling marks the Google event cancelled. After revoking access, the next lesson change does not error out or fail the booking — My Profile shows a "Reconnect needed" state instead. Reconnecting resumes syncing. "Resync now" re-pushes every upcoming lesson and reports completion. An edit made directly in Google Calendar is silently overwritten the next time that same lesson changes in this app — this is expected, one-directional behavior, not a bug. Disconnecting removes the dedicated calendar from the instructor's real Google account.

**Do not treat a slow/failed Google API call as a booking failure** — every booking, update, and status change must succeed immediately regardless of whether the Google sync behind it succeeds, is slow, or fails; that's the whole point of the fire-and-forget design. If a lesson action in the app itself ever waits on or fails because of Google, that's a regression to report, not expected behavior.

### 2.54 Lesson edit modal: no blur anywhere in the modal chrome, scoped requests only (screenshot script, manual, on-demand)

Not part of the automated suite or CI — a Playwright script verifying the lesson-edit-redesign performance/blur fixes (`docs/ARCHITECTURE.md` §31, §32).

**Do:**
```bash
cd frontend
# lesson-edit-performance-blur.spec.ts is gone: see "Browser specs" in §2.94
```
Requires both dev servers already running (backend on `:4000`, frontend on `:5173` — see §1) with the repo's seed data loaded, and at least one lesson in the Lessons table to click Edit on.

**Pass looks like:** Both light and dark runs pass. The script asserts `getComputedStyle(el).backdropFilter` is `none` on the modal's scrollable panel, its sticky header, AND the fixed outer overlay (§32 — the overlay's blur turned out to be the actual cause of remaining scroll jank, not the panel/header fixed in §31) and saves `e2e-screenshots/__screenshots__/lesson-edit-after-{light,dark}.png`. Open the screenshots and confirm the card still reads clearly as a distinct surface over the dimmed page behind it, and that the page content behind the modal (e.g. the Lessons table) renders sharp, not blurred — the fix traded blur everywhere in the modal chrome for solid/near-solid backgrounds and a plain dim backdrop, not for a flat, indistinguishable look.

### 2.55 Lesson edit scroll performance trace (measurement script, manual, on-demand)

Not part of the automated suite or CI, and not a pass/fail test — a Chrome DevTools Protocol trace-capture tool used to find the actual cause of a reported scroll-jank regression (`docs/ARCHITECTURE.md` §32), not to re-check that the fix stays in place (§2.54 above does that). Re-run this if a future scrolling-performance report needs real measurement rather than reading the code.

**Do:**
```bash
cd frontend
# lesson-edit-scroll-trace.spec.ts is gone: see "Browser specs" in §2.94
```
Requires both dev servers running and a large seeded tenant — a throwaway script inserted 300 students (each with an active `driver_training` enrollment) and 2,000 lessons directly via SQL into the primary tenant, tagged `notes = 'PERFSEED'` for identification and cleanup; see §32 for the method. Without a comparably large dataset, every scenario will measure as smooth regardless of whether a real regression exists, since the jank scales with how much content sits behind the modal's (now-removed) blurred overlay.

**Pass looks like:** There is no pass/fail here — the script prints a summary table (average/max frame time and dropped-frame count per scenario, from real `requestAnimationFrame` sampling during a scripted scroll) to stdout and saves raw CDP trace JSON to `e2e-screenshots/__traces__/*.json` (gitignored) for deeper inspection in `chrome://tracing` if needed. Read the printed numbers against the table in `docs/ARCHITECTURE.md` §32 to judge whether a new regression has appeared.

### 2.56 Reschedule a real lesson in place (manual, on-demand)

Not part of the automated suite or CI — live verification of the `existingLesson` reschedule flow (`docs/ARCHITECTURE.md` §33) against the real running app and real Postgres, not mocks. **Mutates a real lesson row** — only run this against a local dev database you can freely modify, never a shared or production one.

**Do:** confirm at least one `scheduled` lesson in the tenant has a date/time genuinely in the FUTURE relative to the real current date — a lesson that's `scheduled` but already past (missed without being closed out) is correctly excluded from reschedule eligibility and won't show the button. If none exists, insert one directly (see the spec file's own header comment for the exact `INSERT`), then:
```bash
cd frontend
npx playwright test lesson-reschedule-live.spec.ts
```
Delete the throwaway lesson afterward if you inserted one for this run.

**Pass looks like:** the test passes, meaning: a "Reschedule lesson" button was found and clicked, the student was shown locked (no "Change" button — proves `existingLesson` mode, not a blank new booking), a real `findRankedAvailableSlots` search ran and returned results, picking a slot and confirming closed the modal immediately (no "Book Another" offered), and a screenshot was saved to `e2e-screenshots/__screenshots__/lesson-reschedule-after-live.png`. Separately confirm directly against Postgres that the lesson count is unchanged and the SAME `lessons.id` now carries the new date/time — the test's own `console.log` output shows the row's before-state and the slot picked, but doesn't itself assert against the database.

### 2.57 Lesson details panel (screenshot script, manual, on-demand)

Not part of the automated suite or CI — a Playwright screenshot of `LessonDetailsPanel` (`docs/ARCHITECTURE.md` §35, the component that replaced `LessonModal`), both light and dark theme.

**Do:**
```bash
cd frontend
# lesson-details-panel.spec.ts is gone: see "Browser specs" in §2.94
```
Requires both dev servers already running (backend on `:4000`, frontend on `:5173` — see §1) with at least one scheduled lesson in the Lessons table to click Edit on.

**Pass looks like:** both light and dark runs pass. The script asserts no `<select name="studentId">` exists anywhere in the panel (a structural guard that this is genuinely the new details panel, not the old flat `LessonModal` form) and saves `e2e-screenshots/__screenshots__/lesson-details-panel-{light,dark}.png`. Open the screenshots and confirm the student/instructor names resolve correctly (not blank or "Loading..."), the read-only schedule summary and status badge render, and the editable fields are limited to lesson number, vehicle, cost, pickup address, and notes — no date/time/student/instructor inputs.

### 2.58 Lesson details panel v2: summary-first redesign, all three lesson states (screenshot script, manual, on-demand)

Not part of the automated suite or CI — a Playwright screenshot of the redesigned `LessonDetailsPanel` (`docs/ARCHITECTURE.md` §36), covering a scheduled, a completed, and a cancelled lesson, each in light and dark (6 screenshots). Supersedes §2.57's spec, which only ever covered the scheduled/edit case.

**Do:** seed (or confirm) three specific lessons for this tenant — one `scheduled` with a genuinely future date/time (so `canReschedule` is true), one `completed` with notes AND a second, earlier completed lesson for the same student (to exercise the "Last lesson" note), and one `cancelled`. The spec file's own header comment names the exact students used in the original run; update it if your seed data differs. Then:
```bash
cd frontend
# lesson-details-panel-v2.spec.ts is gone: see "Browser specs" in §2.94
```
Requires both dev servers already running (backend on `:4000`, frontend on `:5173` — see §1).

**Pass looks like:** all 6 runs pass and save `e2e-screenshots/__screenshots__/lesson-details-panel-v2-{scheduled,completed,cancelled}-{light,dark}.png`. Open the screenshots and confirm: the header shows the student's name and a display-only status badge (no dropdown affordance) with date/time/duration as the subtitle (whole hours/minutes, e.g. "2 hours" or "90 min" — never a raw decimal like "120.00 min", per §37); the summary grid shows phone/instructor/pickup/vehicle and, where the lesson's own enrollment has the data, Progress ("Lesson N of M" only when the lesson's own `lessonNumber` is set, otherwise "N of M completed") and, labeled "Balance", the running paid/owed totals — omitted entirely when `paymentStatus` is "unknown"; the completed lesson's screenshot shows the "Last lesson" note block with the earlier lesson's date and notes; the scheduled lesson's screenshot shows the full action row (Reschedule left, Complete/No-show/Cancel right) and the editable Notes/Pickup/Vehicle fields with Admin details collapsed; the completed and cancelled screenshots show no action row and no editable fields other than Notes, with the cancelled one showing "Book Again" instead.

### 2.59 Lessons list: View button on completed/no_show rows (regression test, automated)

Part of the automated suite (`frontend/src/pages/Lessons.test.tsx`, new) — covers the discoverability fix in `docs/ARCHITECTURE.md` §36 (a completed/no_show row previously rendered no visible action at all, even though clicking the row itself already opened `LessonDetailsPanel`).

**Do:**
```bash
cd frontend
npx vitest run src/pages/Lessons.test.tsx
```

**Pass looks like:** a completed lesson and a no_show lesson each render a "View lesson" button that opens `LessonDetailsPanel` on click, "No actions available" never renders for any status, and a cancelled lesson still shows "Book Again" rather than "View."

### 2.60 "Last lesson" note ordering (real-Postgres integration test, automated)

Part of the automated suite, gated behind `TEST_DATABASE_URL` (`backend/src/__tests__/lessonServiceLastCompletedNoteRealDb.integration.test.ts`) — covers `docs/ARCHITECTURE.md` §37's fix: the note must come from a completed lesson strictly *before* the one being viewed, never a later one.

**Do:**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/lessonServiceLastCompletedNoteRealDb.integration.test.ts
```
Without `TEST_DATABASE_URL` set, every case in the file is an explicit no-op (not a silent gap) — same convention as the other `*RealDb.integration.test.ts` files.

**Pass looks like:** all 4 cases pass — an older completed lesson's note never shows a later lesson's note even when one exists; a same-day tie resolves to the earlier `start_time`; a lesson with nothing completed before it shows nothing (even with a later completed lesson present); a non-`completed` (e.g. cancelled) lesson that happened earlier is ignored.

### 2.61 `excludeLessonId` query param validation (automated)

Part of the automated suite (`backend/src/__tests__/validateUUIDQuery.test.ts`) — covers `docs/ARCHITECTURE.md` §37: a malformed `excludeLessonId` on `GET /lessons/student/:studentId/last-completed-note` must 400 at the route layer, not reach the service as a raw string.

**Do:**
```bash
cd backend
npx vitest run src/__tests__/validateUUIDQuery.test.ts
```

**Pass looks like:** a well-formed UUID passes through; a malformed string, a missing value, a SQL-injection-shaped string, and an array value (Express's shape for a repeated query key) all throw a 400 `AppError` without calling `next()`.

### 2.62 "Lesson #N of M" only when N <= M, everywhere it's built (automated)

Part of the automated suite — covers `docs/ARCHITECTURE.md` §38: rescheduling a lesson could inflate its stored `lessonNumber` past the estimated total, producing a nonsensical "Lesson #4 of 3" in the Google Calendar/ICS description, the invite email, and `LessonDetailsPanel`'s Progress cell.

**Do:**
```bash
cd frontend
npx vitest run src/components/scheduling/SmartBookingForm/__tests__/requestBodies.test.tsx
npx vitest run src/components/lessons/LessonDetailsPanel.test.tsx
cd ../backend
npx vitest run src/__tests__/calendarFeedService.test.ts
npx vitest run src/__tests__/lessonInviteService.test.ts
```

**Pass looks like:** `requestBodies.test.tsx`: the request that moves a lesson never includes a `lessonNumber` key at all (the stored number is left untouched server-side). `calendarFeedService.test.ts` and `lessonInviteService.test.ts` each print the full "N of M" form when `N <= M`, and only the bare "#N" form (no "of M") when `N > M`. `LessonDetailsPanel.test.tsx`'s Progress cell does the same: "Lesson N of M" when `N <= M`, bare "Lesson N" otherwise.

**Known limitation, by design:** this fix only prevents new inflation and nonsensical display going forward — it does not rewrite any `lessonNumber` already inflated by the bug before this fix. Correct an already-wrong stored number by hand via `LessonDetailsPanel`'s More details section.

### 2.63 Payments phase 1: credit balance, period summary, who-owes-you, receipts, CSV export

Covers `docs/ARCHITECTURE.md` §39. Additive-only — no migration, no change to `createPayment`/`updatePayment`/`refundPayment`/`deletePayment`.

**Unit/route tests (no real DB needed):**
```bash
cd backend
npx vitest run src/__tests__/computePaymentSummaryCredit.test.ts
npx vitest run src/__tests__/receiptService.test.ts
npx vitest run src/__tests__/paymentReportingRoutes.test.ts
npx vitest run src/__tests__/studentCombinedPaymentSummary.test.ts
npx vitest run src/__tests__/tenantTime.test.ts
```

**Pass looks like:** `computePaymentSummaryCredit.test.ts` — `creditBalance` is `0` (not null, not negative) whenever `totalPaid <= totalCost`, rises/falls correctly as lessons are booked against a lesson-sum (no-override) enrollment, stays `0` under a fixed `totalCost` override even after full payment, is unaffected by a reschedule (same lesson list in, same list out), and is `null` only when `totalCost` itself is `null`. `receiptService.test.ts` — the same `(tenantId, paymentId)` pair always returns the same receipt number; two different payment ids (or the same payment id under two different tenant ids) return different numbers; format is always `BDP-` + 10 uppercase hex characters. `paymentReportingRoutes.test.ts` — every one of the 4 new routes 403s for an `instructor` role and 200s for `admin`; every query includes the caller's own `tenantId` and never another tenant's; `period-summary`/`export` 400 when `start`/`end` is missing, malformed, or `end < start`; `who-owes-you` rows are sorted by amount owed descending, carry a correct age bucket, and never omit the last-payment date/amount; the receipt endpoint 404s for an unknown payment id and never includes a lesson-level field. `studentCombinedPaymentSummary.test.ts`'s new 4th case — a DE-only student who paid $200 against a $150 cost shows `outstandingBalance: 0` AND `creditBalance: 50` (the overpayment-is-no-longer-hidden regression case). `tenantTime.test.ts`'s `tenantWeekBoundaries` cases match `tenantService.getTenantNow`'s own `weekStart`/`weekEnd` for the same inputs, including a case where the UTC day and the tenant's local day disagree.

**Real-database integration test (the 4 scenarios named in the task):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/paymentReportingRealDb.integration.test.ts
```
Without `TEST_DATABASE_URL` set, every case is an explicit no-op — same convention as the other `*RealDb.integration.test.ts` files. Each case creates its own fresh student/enrollment (not shared across the file), to avoid the cross-test contamination pattern found and fixed in `lessonServiceLastCompletedNoteRealDb.integration.test.ts` (§2.60).

**Pass looks like:** (a) a family who pays for two lessons and books exactly two shows `outstandingBalance: 0` and `creditBalance: 0` — no leftover credit, no false balance. (b) a family who pays their full package cost up front, then books lessons over time against the lesson-sum (no-override) path, shows `creditBalance` falling as each lesson is booked — asserted at three stages (before any lesson, after lesson 1, after lesson 2). (c) rescheduling a lesson (same cost, different date/time) leaves both `outstandingBalance` and `creditBalance` unchanged. (d) cancelling a lesson and then rebooking a replacement applies the existing payment to the new lesson with no double charge — the balance after rebooking matches the balance before cancellation, not a doubled amount.

**Frontend:**
```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx
npx vitest run src/components/payments/PaymentHistoryModal.test.tsx
npx vitest run src/pages/PaymentReceiptPrint.test.tsx
```

**Pass looks like:** `Payments.test.tsx` — the period summary panel renders its chips and 5 cards; a hostile-clock case (browser `TZ` set far from the tenant's own zone, e.g. `Pacific/Kiritimati`) still defaults to the tenant's own "this month" and resolves the "Today" chip to the tenant's today, never the browser's; the who-owes-you list shows its empty state with no outstanding balances, and clicking a row opens that student's existing payment history modal (there is no student-detail route in this app to navigate to); the "Paid, not yet scheduled" figure appears in both the table and card views only when positive; clicking "Export CSV" triggers a download (stubbing `HTMLAnchorElement.prototype.click` and `URL.createObjectURL`/`revokeObjectURL`). `PaymentHistoryModal.test.tsx` — "Applied to" shows the enrollment's program type only, never a specific lesson, and is absent when the payment has no resolvable program type; exactly one receipt button renders per row, and clicking it opens `/payments/:id/receipt` in a new tab. `PaymentReceiptPrint.test.tsx` — the page renders school name, receipt number, student, date, amount, method, "Applied to", and whichever of remaining balance/remaining credit is actually nonzero (never both, never a lesson-level claim).

**Playwright screenshots (light + dark, seeded data, requires both dev servers running):**
```bash
cd frontend
npx playwright test e2e-screenshots/payments-phase1.spec.ts
# payment-receipt.spec.ts is gone: see "Browser specs" in §2.94
```

**Pass looks like:** `payments-phase1.spec.ts` (4 tests) — the period summary + who-owes-you view and the student table's "Paid, Not Yet Scheduled" column each capture cleanly in both themes. `payment-receipt.spec.ts` (2 tests) — the printable receipt renders cleanly in both themes; the spec looks up a real payment id live via the Payments page's own History modal (searching for a student already known to have a confirmed payment) rather than hardcoding one, so it keeps working if seed data changes — don't "fix" a failure here by assuming the first alphabetical student has a payment; several don't.

**Known gaps, by design (not bugs):** per-lesson payment allocation ("Covers") is deliberately not attempted — the payment history and receipt show the enrollment and its running totals only, never a guess at which lesson(s) a payment paid for. `payments.related_lesson_ids` and `payments.invoice_id` already exist as columns but are read/written nowhere in the app, before or after this phase — see §39 for the phase-2 design question this raises.

### 2.64 Payments phase 1 review fixes: Outstanding figure agreement, CSV formula injection, thousands separators, default period

Four fixes found on a fresh-clone review of §2.63, covered here rather than folded silently into it so the before/after is traceable.

**1. The "Outstanding" figure now agrees everywhere.** The period panel's "Outstanding" card and the page's old "Total Outstanding" card could show two different numbers for the same tenant — the panel's SQL (`paymentReportingService.ts`'s `getPaymentPeriodSummary`) summed every enrollment tenant-wide with no join to `students`, while the page's own total (derived from `getAllStudents`) excludes archived students. An archived student with an unpaid enrollment balance inflated the panel's figure but not the page's. Fixed by joining `students` and filtering `archived_at IS NULL` in both `getPaymentPeriodSummary`'s balances query and `getWhoOwesYou` (same gap, same fix), matching `getAllStudents`' own scope exactly. The now-redundant "Total Outstanding" card was removed outright rather than kept as a second source of truth; "Collected This Month" was kept (it is period-chip-independent, always this calendar month, with its own month-over-month trend the panel doesn't have) and relabeled "Collected This Calendar Month (fixed, not the period chip above)" to disambiguate it from the panel's own period-scoped "Collected" card.

```bash
cd backend
npx vitest run src/__tests__/paymentReportingRoutes.test.ts
cd ../frontend
npx vitest run src/pages/Payments.test.tsx
```

**Pass looks like:** backend — `getPaymentPeriodSummary`'s and `getWhoOwesYou`'s SQL excludes archived students (verified against the real dev DB during this fix: a seeded archived student with a $150 unpaid enrollment, previously counted, is now correctly excluded). Frontend — `Payments.test.tsx`'s "Outstanding figure agreement" test asserts exactly one element on the page says "Outstanding" (the panel's card; no second "Total Outstanding" card exists to disagree with it).

**2. CSV export neutralizes spreadsheet formula injection.** A student name or reference number starting with `=`, `+`, `-`, `@`, a tab, or a carriage return would execute as a formula when the exported CSV is opened in Excel/Sheets/LibreOffice (e.g. a student named `=cmd|'/c calc'!A1`). Fixed by a new pure helper, `backend/src/utils/csvFormatting.ts` (`neutralizeFormulaInjection`/`csvCell`), prefixing a single quote whenever the first character is dangerous — applied before, not instead of, the existing RFC 4180 comma/quote/newline escaping.

```bash
cd backend
npx vitest run src/__tests__/csvFormatting.test.ts
npx vitest run src/__tests__/paymentReportingRoutes.test.ts
```

**Pass looks like:** `csvFormatting.test.ts` (17 tests) — every dangerous leading character is neutralized; a dangerous character appearing later in the string (not first) is left alone; ordinary names/reference numbers are untouched; formula-injection neutralization and RFC 4180 quoting compose correctly when a value needs both. `paymentReportingRoutes.test.ts`'s "formula injection guard" block exercises the full `GET /payments/export` route end-to-end with a dangerous student name and dangerous reference numbers, asserting the raw CSV response body contains the neutralized form and never the raw dangerous one.

**3. Money on the Payments page is thousands-separated.** `$2,490.00`, not `$2490.00`. A new shared helper, `frontend/src/utils/moneyFormat.ts` (`formatMoney`, via `Intl.NumberFormat`), replaced every hand-rolled `` `$${n.toFixed(2)}` `` across `Payments.tsx`, `PaymentModal.tsx`, `PaymentHistoryModal.tsx`, `PaymentPeriodSummaryPanel.tsx`, `WhoOwesYouList.tsx`, and `PaymentReceiptDocument.tsx`. The CSV export's own numeric cells are intentionally NOT run through this formatter — a spreadsheet import needs a plain decimal number, not a display-formatted string with thousands commas.

```bash
cd frontend
npx vitest run src/utils/moneyFormat.test.ts
```

**Pass looks like:** `moneyFormat.test.ts` (4 tests) — thousands separators appear above 999; always exactly two decimal places; zero and negative amounts format correctly; large amounts get multiple separators (`$1,234,567.89`).

**4. The period defaults to "This Month", not "All Time".** `Payments.tsx` now promotes `periodRange` from the initial `'all'` preset to `'this_month'` (with the tenant-resolved month's own start/end dates) the moment `tenantNow` becomes available — a one-time default via a `defaultPeriodApplied` flag, not a value that keeps re-asserting itself if the user picks a different chip afterward. "All Time" is unchanged as a selectable chip.

```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx
```

**Pass looks like:** the two new tests in the "payments-phase1: period summary panel" block — "This Month" is the selected chip (not "All Time") on initial render; after explicitly clicking "All Time", it stays selected and is not silently reverted back to "This Month". The existing hostile-clock "defaults to this month" query test (§2.63) still passes unchanged — the query itself always resolved to the tenant's month boundaries; what changed is that the chip now visibly reflects that as its own selected preset, not just the underlying query.

**Playwright screenshots were re-captured** after these fixes (`payments-phase1.spec.ts`, `payment-receipt.spec.ts`) — the summary screenshot now shows "This Month" selected, a single "$2,340.00" Outstanding figure (not two disagreeing numbers), and thousands-separated formatting throughout.

### 2.65 Payments actions: record payment from history, row-level actions, contact/record links, who-owes-you fetch-by-id fix

Covers `docs/ARCHITECTURE.md` §40. No changes to how `PaymentModal` creates, validates, or submits a payment — only new ways to reach it, plus a backend gap fix underneath.

**Backend (real-DB, proves the `getStudentById` paymentSummary fix):**
```bash
cd backend
npx vitest run src/__tests__/studentByIdPaymentSummary.test.ts
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/studentByIdPaymentSummaryRealDb.integration.test.ts
```

**Pass looks like:** `studentByIdPaymentSummary.test.ts` (3 mocked-query tests) — a single-student fetch (`GET /students/:id`) attaches a combined (BTW + DE) `paymentSummary` computed from the enrollment(s) already fetched, matching `computePaymentSummary`'s own math exactly (a $300 BTW cost with $100 paid shows `outstandingBalance: 200`); combining two programs sums correctly (BTW partially paid + DE paid in full combine to the right total); a student with zero enrollments returns `paymentSummary: undefined`, matching `combinePaymentSummaries(null, null)`'s own existing behavior — not a fabricated `'unknown'`-status object. The real-DB file (3 tests) proves the same three cases against actual Postgres rows, including a real overpayment (`creditBalance: 50`) via `paymentService.createPayment`. Without `TEST_DATABASE_URL`, every case in that file is an explicit no-op, same convention as every other `*RealDb.integration.test.ts` file.

**Frontend:**
```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx
npx vitest run src/components/payments/PaymentHistoryModal.test.tsx
npx vitest run src/pages/Payments.test.tsx
npx vitest run src/pages/Students.test.tsx
```

**Pass looks like:**
- `PaymentHistoryModal.test.tsx` — a "Take a payment" button appears in the header only when `onRecordPayment` is provided, and calls it on click; the summary strip shows Total Due/Total Paid/Outstanding from the same `paymentSummary` the rest of the page reads, and "Paid, Not Yet Scheduled" only when `creditBalance > 0`; `mailto:`/`tel:` links render for email/phone (and "No contact on file" when both are absent); "View student record" calls `onViewStudentRecord` with the student's id, and is absent when that prop is omitted.
- `WhoOwesYouList.test.tsx` — every row renders its own visible "Take a payment" button; clicking it calls `onRecordPayment` with that row and does NOT also call `onSelectStudent` (stopPropagation proven, not just asserted); clicking elsewhere in the row still calls `onSelectStudent`; the row remains keyboard-accessible (Enter triggers the same selection).
- `Payments.test.tsx` — "Take a payment" in the history modal closes it and opens `PaymentModal` for the same student (scoped queries avoid colliding with the page's own always-visible "Take a payment" toolbar button and `PaymentModal`'s own button/heading, which share that exact text); "View student record" calls `navigate('/students', { state: { openStudentId } })` (mocked via the same `useNavigate` override pattern `Signup.test.tsx` already uses); a "who owes you" row whose student is NOT in the loaded list is resolved via `studentsApi.getById`, and a failed fetch shows the "Could not load this student" error toast with no modal opening as a result.
- `Students.test.tsx` — (since §2.152 this link lands on `/students/:id`) a new `location.state.openStudentId` deep-link opens `StudentModal` for that student (exercised via both the cached-in-list and fetch-by-id paths of the pre-existing `handleSelectSearchedStudent`, which this deep-link reuses rather than reimplementing).

**Playwright screenshots (light + dark, seeded data — Benjamin Hayes, a real seeded student with a $290 outstanding balance and no payments on file, used throughout rather than a new fixture):**
```bash
cd frontend
# payments-actions.spec.ts is gone: see "Browser specs" in §2.94
```

**Pass looks like:** 3 scenarios × 2 themes = 6 screenshots. The history modal shows the "Take a payment" header button, the summary strip (Total Due/Total Paid/Outstanding), and the email/phone/"View student record" links. The "Who Owes You" panel shows each row's own "Take a payment" button alongside the age bucket and amount owed. Clicking a row's "Take a payment" button opens `PaymentModal` pre-filled with that exact student's name, email, and outstanding balance as the amount — **verify this screenshot visually**, not just via the route reaching 200: an early draft of this spec used an unscoped `getByRole('button', { name: /record payment/i }).first()`, which matched the page's own always-visible toolbar button first (same DOM-order pitfall the task's own text ambiguity warns about) rather than the row's button, and would have silently screenshotted an empty, unfilled payment form while still "passing." Scope this kind of query to the specific panel/row under test, not the whole page.

**Known gaps, by design (not bugs):** no refund or void action exists anywhere in this change — `PaymentHistoryModal`'s payment table has one reserved, empty column for this (phase 2), and nothing else was built toward it. No delete action was added either.

---

### 2.66 Payments adjustments: append-only refunds/voids, net paid everywhere, payment arrangement marker

Covers `docs/ARCHITECTURE.md` §41. Fills the "phase 2" gap §2.65 flagged (refund/void): the old in-place refund flip and the hard payment delete are both gone, replaced by append-only `payment_adjustments` rows plus a non-append-only payment arrangement marker on `enrollments`.

**Migration (run once, verified directly against Postgres before any application code was written against it):**
```bash
cd backend
npm run migrate
psql $DATABASE_URL -c "INSERT INTO payment_adjustments (tenant_id, payment_id, adjustment_type, amount, reason_code, created_by) VALUES ('<tenant>', '<payment>', 'refund', 10.00, 'other', '<user>');"  # should fail — note required for 'other'
psql $DATABASE_URL -c "UPDATE payment_adjustments SET amount = 1 WHERE id = '<some-id>';"  # should fail — append-only trigger
psql $DATABASE_URL -c "DELETE FROM payment_adjustments WHERE id = '<some-id>';"  # should fail — append-only trigger
```

**Pass looks like:** the INSERT with `reason_code = 'other'` and no `note` is rejected by the CHECK constraint; the UPDATE and DELETE are both rejected with `payment_adjustments is append-only: UPDATE/DELETE is not permitted` (the trigger, not just an app-layer check).

**Backend (mocked-query):**
```bash
cd backend
npx vitest run src/__tests__/adjustmentService.test.ts
npx vitest run src/__tests__/paymentAdjustmentRoutes.test.ts
npx vitest run src/__tests__/paymentReportingRoutes.test.ts
npx vitest run src/__tests__/paymentServiceCaseConversion.test.ts
```

**Pass looks like:** `adjustmentService.test.ts` (18 tests) — `derivePaymentAdjustmentStatus`/`computeNetPaid` cover paid/partly-refunded/refunded/voided and the legacy-status shortcut; `createAdjustment`'s transaction flow rejects `other` with no note before ever opening a transaction, 404s an unknown payment, 400s a non-`confirmed` payment, 400s a refund exceeding the remainder (both on the first refund and on a second refund after a partial one), a void always covers the full remaining amount regardless of what `amount` the caller sent, and a successful refund commits with the exact requested amount. `paymentAdjustmentRoutes.test.ts` (12 tests) — staff gets 403 on `POST /payments/:id/adjustments`, admin/owner get 201 on the full locked-payment→adjustments→insert→commit path, 400 when `adjustmentType`/`reasonCode` are missing, `DELETE /payments/:id` always 409s, and the arrangement set/clear routes are gated the same way (staff 403, admin success, 404 for an unknown enrollment). `paymentReportingRoutes.test.ts` and `paymentServiceCaseConversion.test.ts` — pre-existing tests updated for the new adjustments queries each reporting function now issues; the old id-only `refundPayment` unit test was removed (the function no longer exists — see `adjustmentService.test.ts` for the equivalent coverage under the new model).

**Backend (real-DB, the concurrency/trigger/legacy-data/date-boundary proof — these are the tests that actually matter for this phase):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/adjustmentServiceRealDb.integration.test.ts
```

**Pass looks like** (15 tests, explicit no-op without `TEST_DATABASE_URL`, same convention as every other `*RealDb.integration.test.ts` file):
- A partial refund followed by a second refund requesting more than the remainder is rejected, and the rejected attempt leaves no partial row behind.
- **Two concurrent refund requests against the same payment, together exceeding its remaining amount, cannot both succeed** — exactly one succeeds, the other is rejected, and the total adjusted never exceeds the payment amount. This is the one regression-proven by deliberately breaking the code first: temporarily removing the `SELECT ... FOR UPDATE` row lock and inserting an artificial delay between the balance check and the insert reproduced the real bug (both refunds succeeded, $140 adjusted off a $100 payment) before the lock was restored and reconfirmed to prevent it. If you want to see the failure yourself, comment out `FOR UPDATE` in `adjustmentService.createAdjustment`'s `SELECT` and re-run this one test — do not leave that change in place.
- A void always adjusts the full remaining amount (ignoring whatever `amount` was passed), even after a prior partial refund.
- Only a `confirmed` payment can be adjusted — a `pending` payment (inserted directly via SQL to manufacture the state) is rejected.
- The append-only trigger blocks a direct `UPDATE`/`DELETE` against `payment_adjustments`, asserted via a direct `pool.query` call against the real table (not through the service layer).
- Tenant isolation — a payment id belonging to a different tenant 404s.
- Balances, credit, and the period summary all reflect net paid (payment amount minus its adjustments), not the gross payment amount, after a refund.
- A legacy `status = 'refunded'` payment with zero adjustment rows is still treated as fully refunded (net paid 0) — proving the "never backfilled" legacy-data rule holds without any special-case SQL.
- The period summary's "Refunded" figure is counted by the ADJUSTMENT's own date, not the original payment's date — proven under a hostile clock (`TZ=Pacific/Kiritimati`, UTC+14), **and now at 5 different faked UTC hours** (02:00, 09:30, 10:30, 16:50, 23:50 — see "CI flake fixed" below for why the hour matters).
- The CSV export includes both the payment row and its adjustment row, with the adjustment row carrying the ORIGINAL payment's receipt number (an adjustment has no receipt number of its own).

Test cleanup for this one table has to work around the very trigger being tested: `fixtures/removePayments.ts` (since feat/payments-locked, §2.177) turns the triggers off for its own transaction only, with `SET LOCAL session_replication_role = 'replica'`, and no lock on the table. This is test-infrastructure-only — no application code does this anywhere, since the trigger's whole purpose is to block exactly this from everywhere else.

**CI flake fixed: the hostile-clock test itself was comparing two differently-shifted clocks.** The original test computed `adjustmentDateIso` via `new Date(adjustment.createdAt).toISOString().slice(0, 10)` and compared it against `getPaymentPeriodSummary`'s own Postgres-side `created_at::date` filter, expecting them to always agree. They don't, for a subtle reason specific to how `node-postgres` handles a `timestamp without time zone` column (`payment_adjustments.created_at`) under a hostile `process.env.TZ`:

1. `adjustmentService.createAdjustment` builds `created_at` in application code as `new Date()` (a real, TZ-agnostic UTC instant) — not via Postgres's own `now()`.
2. When `pg` serializes that JS `Date` as a parameter into a `timestamp without time zone` column, it writes a wall-clock string using the **Node process's own local TZ** (confirmed directly: under `TZ=Pacific/Kiritimati`, UTC+14, a real instant of `2026-11-27T17:11:27Z` gets written to the column as the literal text `2026-11-28 07:11:27` — a full calendar day ahead).
3. Postgres stores that string as-is (the column type carries no zone of its own) and its own `created_at::date` cast reflects exactly that written string — `2026-11-28` in the example above.
4. When the SAME process reads `created_at` back out, `pg`'s parser applies the identical (wrong) TZ assumption on the way in, so `adjustment.createdAt` round-trips back to the correct original UTC instant (`2026-11-27T17:11:27Z`) — internally self-consistent, but now disagreeing with what Postgres itself thinks the calendar date is, because step 2's write-side shift and step 4's read-side shift land on different representations (a wall-clock string vs. a UTC instant) that only agree before crossing a day boundary. This is why the bug only reproduced for a UTC hour past ~10:00 (this DB's own server-level default session timezone, confirmed via `SHOW timezone`, is `America/Los_Angeles`, UTC-8 — once the actual UTC instant resolves back far enough on its own date-line math, the Kiritimati round-trip above crosses into the previous or next calendar day relative to what Postgres recorded).

**Fix**: read the date Postgres itself recorded, directly from the database (`SELECT created_at::date::text FROM payment_adjustments WHERE id = $1`), instead of deriving it from a JS-side `Date` parse of the already-round-tripped `adjustment.createdAt`. Applied to both the original hostile-clock test and the CSV-export test right after it (same pattern, not itself broken today only because no sibling test currently leaves `process.env.TZ` in a bad state before it runs — fixed anyway, to not depend on that). A grep across the rest of `backend/src/__tests__/` for the same `new Date(....createdAt).toISOString().slice(0, 10)` pattern combined with a `process.env.TZ` mutation found no other instances; `tenantTimeHostileClock.test.ts` only *mentions* `process.env.TZ` in a comment (explaining why it deliberately does NOT mutate it at runtime) and was already correctly designed before this fix.

**Does the real app have the same problem? Yes — reported here, not fixed in this commit, per the task's own scope.** `backend/src/config/database.ts`'s `Pool` sets no `timezone`/`options` parameter at all, so the Postgres session's timezone is whatever the server defaults to (`America/Los_Angeles` on this dev database) — completely independent of the app's own `process.env.TZ` (confirmed: `backend/.env` sets `TZ=UTC`, and node-postgres/libpq never forwards a client's `TZ` to the Postgres session). That session-vs-process mismatch means `backend/src/services/paymentReportingService.ts` has several of the SAME risky `new Date(row.created_at).toISOString()`-style conversions in real (non-test) code, all reading a `timestamp without time zone` or bare `date` column back into a JS `Date` for display:
- `getPaymentReceiptData`'s `createdAt: new Date(a.created_at).toISOString()` (an adjustment's displayed timestamp on a receipt).
- `getPaymentsForExport`'s `date: new Date(row.created_at).toISOString().slice(0, 10)` (an adjustment row's displayed date in the CSV export) — this one is the most consequential, since the SQL filter that SELECTED the row already correctly used `pa.created_at::date`, so the exported date can disagree with the very date range the export itself claims to cover.
- `getWhoOwesYou`'s `oldestDate`/`lastPaymentDate` conversions (`new Date(row.oldest_date).toISOString().slice(0, 10)` etc.) — these read plain `date` columns (`lessons.date`/`payments.date`), which turn out to have the SAME exposure: a probe directly against this dev database confirmed a `date`-typed column parses to the wrong calendar day under a hostile process TZ too (`'2026-11-27'::date` round-tripped as `2026-11-26` under `TZ=Pacific/Kiritimati`), not just `timestamp without time zone` columns.

In production, this would only actually surface as a wrong displayed/exported date for requests served in whatever UTC-hour window corresponds to the Postgres session TZ crossing a calendar boundary relative to the app's own `TZ=UTC` clock (currently an 8-hour PST / 7-hour PDT gap, so roughly the first 7-8 hours of each UTC day) — a real, currently-live, low-frequency display bug, not a data-integrity issue (nothing is stored wrong; only each of these specific JS-side display/export conversions can show the wrong day). Flagged for a future fix; not touched in this commit, per the task's explicit scope.

**Frontend:**
```bash
cd frontend
npx vitest run src/components/payments/RefundDialog.test.tsx
npx vitest run src/components/payments/VoidDialog.test.tsx
npx vitest run src/components/payments/PaymentArrangementDialog.test.tsx
npx vitest run src/components/payments/PaymentRowMenu.test.tsx
npx vitest run src/components/payments/PaymentHistoryModal.test.tsx
npx vitest run src/pages/Payments.test.tsx
npx vitest run src/pages/PaymentReceiptPrint.test.tsx
npx vitest run src/components/students/StudentModal.test.tsx
npx vitest run src/utils/apiErrorMessage.test.ts
```

**Pass looks like:**
- `RefundDialog.test.tsx` (8 tests) — amount defaults to and is capped at the remaining amount, shows the already-refunded amount when nonzero, requires a note only for "Other", submits with the exact entered amount/reason/note.
- `VoidDialog.test.tsx` (7 tests) — no amount field; the submit button always states the full remaining amount; "Use Refund instead" closes this dialog and opens `RefundDialog`; note required only for "Other"; the reason list is the smaller void-specific subset.
- `PaymentArrangementDialog.test.tsx` (8 tests) — the toggle pre-fills from whether an arrangement is already set; the note field appears only when enabled; submitting calls set or clear depending on the toggle; "Last set" shows the date and, when available, who set it.
- `PaymentRowMenu.test.tsx` (5 tests) — Print receipt always renders; Refund/Void render only when their corresponding callback prop is provided at all (not merely disabled when absent); outside-click closes the menu.
- `PaymentHistoryModal.test.tsx` — role gating (admin sees Refund and Void in the row menu, staff sees neither, a fully-adjusted payment hides both regardless of role); status chips read the derived status (Paid/Partly refunded/Refunded/Voided), not the raw stored status; a partly-refunded payment shows a red indented sub-row with the reason, who, and amount; a voided payment's amount renders struck-through (disambiguated in the test from the summary strip's own unrelated `$100.00` via `.line-through` class matching, not just text content); the arrangement badge/"Set arrangement" button render correctly, including the "by {name}" setter name once resolved.
- `WhoOwesYouList.test.tsx` — a row with an arrangement set shows the amber "Payment arrangement" badge and hides the red age-bucket badge; a row without one shows the reverse.
- `PaymentReceiptPrint.test.tsx` — an adjusted payment shows its refund line in red with reason and a bold "Net paid" line; an unadjusted payment shows neither (renders exactly as before this phase).
- `StudentModal.test.tsx` — unaffected by behavior, updated only because its `Enrollment` fixtures now need the three new nullable arrangement fields to satisfy the type.
- `apiErrorMessage.test.ts` (4 tests) — the new shared error-message helper extracted during this phase to keep the lint warning budget from growing (four new dialogs' `onError` handlers all needed the same `err.response.data.error` extraction).

**Playwright screenshots (light + dark, 6 scenarios = 12 scenario screenshots + 1 auth setup = 15 tests total). Depends on hand-seeded live data documented in the spec's own top comment — not Playwright-seeded, so re-running cold requires recreating it first:**
```bash
cd frontend
# payments-adjustments.spec.ts is gone: see "Browser specs" in §2.94
```

Before running, recreate the live data the spec depends on (adjust ids/token for your own dev database):
```bash
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login -H "Content-Type: application/json" -d '{"email":"<owner-email>","password":"<password>"}' | jq -r .data.token)
curl -X POST http://localhost:4000/api/payments/<ava-mitchell-50-payment-id>/adjustments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"adjustmentType":"refund","amount":20,"reasonCode":"other","note":"Screenshot fixture"}'
curl -X POST http://localhost:4000/api/payments/<marcus-lee-100-payment-id>/adjustments -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"adjustmentType":"void","reasonCode":"entered_in_error"}'
curl -X POST http://localhost:4000/api/enrollments/381a06bf-fcb6-4740-9398-8ab0e817dc7d/payment-arrangement -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"note":"Paying $50/month until balance clears"}'
```

**Pass looks like:** the history modal shows Ava Mitchell's $50 payment with a red "Refunded - Other" sub-row for $20 and a "Partly refunded" chip; Marcus Lee's $100 payment shows a struck-through amount and a "Voided" chip; the Refund and Void dialogs render per the mockups described in §41; the arrangement dialog shows "Last set {date} by {name}"; the who-owes-you panel shows the amber "Payment arrangement" badge (not the red age-bucket badge) for Benjamin Hayes' enrollment; the receipt page for Ava Mitchell's payment shows the red refund line and a bold "Net paid: $30.00" line. **Verify the role-gating and struck-through states visually, not just via the route reaching 200** — this spec hit the same unscoped-selector pitfall §2.65 already warned about (`getByRole('button', { name: /view payment history/i })` matching `WhoOwesYouList`'s own row `aria-label` before the student table's button, opening the wrong student's modal) and a Playwright strict-mode violation (`getByText('Voided')` matching both the status chip and the "Voided - Entered by mistake" sub-row) — both were caught by inspecting the actual screenshot output, not by the test turning red.

**Backend gap found and fixed during this phase, confirmed by re-running the full backend suite afterward:** `studentService.ts`'s `activeEnrollment` projection gained `paymentArrangementSetAt/SetBy/Note` without the `ActiveEnrollmentSummary` type gaining matching fields, which crashed the dev server on restart with a TS2322 (not caught by a stale `tsc` run from earlier in the session — a reminder that `tsc --noEmit` needs re-running after every edit, not just once at the start). Fixed by updating the type; `npx tsc --noEmit` clean afterward, full backend suite (1008 tests) and the affected frontend suites re-run green before proceeding. A related, smaller gap (the arrangement dialog showing no setter name because `student.activeEnrollment` only carried a raw user id) was fixed the same session by adding a batched name lookup in `studentService.ts` — see §41 for detail.

**Known gaps, by design (explicit scope boundaries set by the task, not missed work):** no booking-time payment rule or quick-amount chips were added; no form-field changes were made beyond what this phase needed; no list/filter redesign; the payment arrangement marker keeps no history of its own prior settings (only the current state); no booking-rule behavior reads the arrangement marker anywhere — it is purely informational.

---

### 2.67 Payments adjustments review fix: `PUT /payments/:id` can no longer bypass the append-only model

Covers the `PUT /payments/:id` fix in `docs/ARCHITECTURE.md` §41's own "Gap found and fixed after initial review" subsection. A fresh-clone review of §2.66's branch found that `PUT /payments/:id` still let owner/admin/staff flip `amount`, `date`, `paymentMethod`, `status`, or `bsvTransactionId` directly on a confirmed payment — including setting `status` straight to `'refunded'` with no adjustment row. Fixed by locking those 5 fields once a payment is `confirmed`; `notes`/`referenceNumber` stay editable regardless of status, and `pending`/`failed` payments keep their prior free-edit behavior (nothing in this codebase has ever relied on this route to transition them — `markPaymentAsReceived` is the dedicated pending-to-confirmed route).

**Backend (mocked-query, route-level):**
```bash
cd backend
npx vitest run src/__tests__/paymentUpdateImmutability.test.ts
npx vitest run src/__tests__/paymentServiceCaseConversion.test.ts src/__tests__/tenantIsolation.test.ts src/__tests__/paymentCreateAuditColumns.test.ts
```

**Pass looks like:** `paymentUpdateImmutability.test.ts` (10 tests) — staff and admin both get 409 (identically — this is not a role gap) trying to change `amount`, `date`, `paymentMethod`, `status`, or `bsvTransactionId` on a confirmed payment, with the error message naming Void/Refund (or, specifically for `amount`, pointing at recording a new payment instead); a nonexistent payment 404s rather than 409ing even with a locked field in the request body; `notes` and `referenceNumber` still update with a 200 on a confirmed payment; a `pending` payment's `amount` and a `failed` payment's `status` can still be corrected, proving the pre-existing transition behavior for those two statuses is unchanged. The three pre-existing test files updated alongside this fix (`paymentServiceCaseConversion.test.ts`, `tenantIsolation.test.ts`, `paymentCreateAuditColumns.test.ts`) each had one `updatePayment(..., { amount: N })` call switched to `{ notes: '...' }` — those tests were asserting camelCase conversion, tenant filtering, and the `updated_by` column respectively, none of which are about the immutability rule, so decoupling them from a field that now 409s on a confirmed payment keeps each test asserting only what it says it does.

**Backend (real-DB):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/paymentUpdateImmutabilityRealDb.integration.test.ts
```

**Pass looks like** (7 tests, explicit no-op without `TEST_DATABASE_URL`): an amount change on a confirmed payment is rejected with `statusCode: 409` and the payment's amount is unchanged afterward (not partially applied); a status change to `'refunded'` is rejected the same way, proving the old refund-by-flip path is genuinely gone, not just fronted by a new error message; date, paymentMethod, and bsvTransactionId are each independently rejected; notes and referenceNumber both update successfully on a confirmed payment, with amount/status unchanged; a pending payment's amount and a failed payment's status can still be corrected; a payment id belonging to a different tenant 404s rather than 409ing (the pre-check's own tenant filter, not just the eventual UPDATE's). Numeric fields from Postgres come back as strings (`'100.00'`) — this file's own assertions coerce with `Number(...)` before comparing, per CLAUDE.md's numeric-coercion rule; this was caught on first run (`expected '100.00' to be 100`) and fixed before counting the file as passing.

**Frontend:** no new test file — `paymentsApi.update` was deleted from `frontend/src/api/payments.ts` entirely (confirmed via a repo-wide search that no component ever called it; the UI has never had an edit-in-place form for a payment). `npx tsc --noEmit` in `frontend/` is the only check this specific removal needs, and it's included in the full verification pass below.

**Playwright screenshots — force-added, now tracked:** the 14 screenshots from §2.66's spec (`history-refund`, `history-void`, `refund-dialog`, `void-dialog`, `arrangement-dialog`, `who-owes-you-arrangement`, `receipt-refund` × light/dark) were generated under `frontend/e2e-screenshots/__screenshots__/`, which `.gitignore` excludes by design (it's point-in-time visual output, not source) — so they were never actually in the `payments-adjustments` branch despite being referenced in §2.66 and the PR description. Fixed with `git add -f frontend/e2e-screenshots/__screenshots__/payments-adjustments-*.png`, the same force-add already used for every prior branch's own screenshots (`payments-actions-*`, `payments-phase1-*`, etc. — confirmed already tracked in `main` via `git log --diff-filter=A`). Verify any screenshot-producing branch actually committed its captures with:
```bash
git ls-tree HEAD -- frontend/e2e-screenshots/__screenshots__/ | grep <branch-prefix>
```
A route reaching 200 in CI proves nothing about whether its screenshot made it into the diff - only `git ls-tree` (or `git show --stat`) against the actual commit does.

---

### 2.68 Payment History modal layout: sticky Actions column, merged Type/Applied To and Reference #/Details columns, wider desktop modal, stacked cards on phone

Layout-only fix (no behavior or data change) in `PaymentHistoryModal.tsx` for a 9-column table (Date/Type/Method/Applied To/Amount/Status/Reference #/Notes/Actions) that pushed the Actions column's row menu (Print receipt/Refund/Void) off the right edge of the modal, forcing horizontal scroll to reach it.

- **Sticky Actions column**: `sticky right-0` on the header and every body cell (including each adjustment sub-row's own cell, so the column's background stays continuous down the table instead of showing a gap), with `bg-surface2` on the header (matching `thead`'s own background) and `bg-surface`/`group-hover:bg-surface2` on body cells (matching the row's own hover background) so scrolled content never shows through underneath it. Verified under actual horizontal scroll (not just "it fits at normal widths") by forcing a narrow 700px viewport, scrolling the table fully right, and screenshotting — the Actions column stayed pinned and opaque in both the payment row and the adjustment sub-row beneath it.
- **Reference # + Notes merged into one "Details" column**: `[referenceNumber, notes].filter(Boolean).join(' - ')`, single truncated line (`truncate` + a fixed `max-w-[12rem]`), full text available via the native `title` attribute on hover AND via keyboard focus (`tabIndex={0}` on the same element — a `title` alone is mouse-hover-only). Shows `-` when both are empty.
- **Type + Applied To merged into one "Type" column**: the existing payment-type label ("Lesson Payment") as the main line, with the enrollment's program type ("Driver Training") as a smaller second line underneath when present — nothing rendered for the second line when `programType` is absent (no more `-` placeholder, since the column no longer exists on its own).
- **Modal width**: `max-w-4xl` → `max-w-4xl lg:max-w-6xl`, so the now-7-column table fits without horizontal scrolling at 1280px and 1440px — verified live via Playwright screenshots at both widths (see below), not just by reading the Tailwind classes.
- **Phone-width stacked cards**: the table (`hidden sm:block`) and a parallel stacked-card list (`sm:hidden`) both render for every payment — a CSS-only toggle, not conditional rendering, so both markups exist in the DOM simultaneously and tests/screenshots must disambiguate by visibility or by scoping to whichever container the viewport actually shows (see below). Each card shows the date, type+program, method, amount, status chip, and row menu (always visible, not hidden behind a reveal gesture), with the merged Details line and any adjustment lines indented underneath — the same information the table row shows, not a reduced subset.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/payments/PaymentHistoryModal.test.tsx src/pages/Payments.test.tsx
```

**Pass looks like:** `PaymentHistoryModal.test.tsx` (29 tests) — the merged Type column shows the program type as a second line, never as its own "Applied To" column; every row's actions control (row menu) is present, counted separately for the table (one per row) and for the full page (table + card list combined, double the table's count — proving the card list independently renders its own actions control per row rather than just existing); the sticky Actions header/cells carry `sticky`/`right-0`/`bg-surface2`; a long note truncates in the Details cell but is fully readable via `title`, is reachable via keyboard focus (`tabIndex={0}`), and is prefixed with the reference number; an empty Details cell shows `-`. Every pre-existing assertion that used to target a single unambiguous element (row-menu triggers, status chip text, adjustment-line text, struck-through amounts) was re-scoped — either to `within(screen.getByRole('table'))` for row-menu/dialog interactions, or to `findAllByText`/`getAllByText` with a "length > 0" check for text that now legitimately renders twice — because jsdom doesn't evaluate the `hidden`/`sm:hidden` media-query classes that keep only one of the two parallel renderings visible in a real browser, so both copies are present in jsdom's DOM at once. `Payments.test.tsx`'s one touched test (reference-number-visible-in-history) now asserts the reference number appears in the merged Details column instead of a now-nonexistent dedicated "Reference #" header.

**Playwright screenshots (light + dark; 1280px + 1440px desktop table, plus one phone-width card layout = 6 screenshots, 7 tests total including auth setup):**
```bash
cd frontend
# payment-history-layout.spec.ts is gone: see "Browser specs" in §2.94
```
Creates its own self-contained fixture in `beforeAll` (a fresh student via direct API calls — `studentService.createStudent`'s default auto-enrolls a `driver_training` enrollment — then one confirmed `$150` cash payment with both a reference number and a long note, then a `$30` partial refund against it) rather than depending on another spec's hand-seeded data, so it can be re-run cold with no setup steps. Leaves the fixture student/payment/adjustment behind in the dev DB by design, matching this repo's other one-shot fixture-creating specs (e.g. `widget-day-closing-actions.spec.ts`).

**Pass looks like:** at both 1280px and 1440px, the Payment History modal shows all 7 columns with no horizontal scrollbar on the table, the long note visibly truncates with an ellipsis in the Details column, and the Actions column's row menu sits flush against the modal's own right edge; at the phone viewport (390×844), the table is absent and a stacked card renders instead, showing the status chip, amount, and row menu together with the indented refund sub-row beneath. **Verify by looking at the actual screenshots**, not just a green exit code — this spec hit the same class of issue §2.66/§2.67 already documented: `getByText(/Refunded -/)` matched twice (the table's hidden copy and the card list's visible one) and `.first()` alone wasn't enough to disambiguate since DOM order (table markup comes first), not visibility, decides which match `.first()` returns regardless of viewport width — fixed with `.locator('visible=true').first()` to filter down to whichever copy the current viewport actually renders.

---

### 2.69 Payment History modal layout review fix: header overflow at phone width, sticky-cell seam on adjustment rows

A review of §2.68's branch on a fresh clone found tsc/884 tests/build green and the desktop layout working, but flagged two cosmetic regressions, both checked at the exact widths/themes the review named:

1. **Header overflow at 360-390px.** "Set arrangement" and "Take a payment" overflowed past the modal's right edge and got clipped instead of wrapping, because the header was one non-wrapping `flex items-center justify-between` row. Fixed by letting the header's two halves (title+close, actions) stack below `sm` and go side-by-side at `sm`+, with the two action buttons switching to `justify-center` (full-width-looking, stacked) below `sm` and back to `justify-start` at `sm`+. The close button is intentionally duplicated - one copy in the title row (`sm:hidden`), one in the actions row (`hidden sm:block`) - so it's always reachable without introducing shared-element positioning logic; exactly one copy is ever visible at a given width.
2. **Sticky-cell seam on adjustment sub-rows.** The sticky Actions cell on a refund/void sub-row carried the same `bg-surface2/50` tint as its `<tr>`, stacking two translucent layers into a visibly darker patch than the rest of the row (a `position: sticky` element needs its own backdrop, so it couldn't just omit the background and inherit the row's). Fixed by moving the tint off the `<tr>` and onto every `<td>` in that row individually, including the sticky one - every cell now paints the exact same single layer, so nothing differs.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/payments/PaymentHistoryModal.test.tsx
```

**Pass looks like:** `PaymentHistoryModal.test.tsx` (28 tests total, +2 new since §2.68) — the adjustment sub-row's `<tr>` no longer carries `bg-surface2` directly, and every one of its `<td>`s (the sticky one included) carries the identical `bg-surface2/50` class; the header's "Set arrangement"/"Take a payment" buttons carry `justify-center`/`sm:justify-start`, and their shared wrapper carries `flex-col`/`sm:flex-row`; both close buttons exist in the DOM (one `sm:hidden`, one `hidden sm:block`) and either one calls the same `onClose`.

**Playwright screenshots (light + dark; desktop 1280px + phone 390px — same spec as §2.68, screenshots regenerated and re-tracked):**
```bash
cd frontend
# payment-history-layout.spec.ts is gone: see "Browser specs" in §2.94
```
Re-running the same `payment-history-layout.spec.ts` from §2.68 regenerates all 6 tracked screenshots (`git add -f` again afterward, since each run overwrites files already tracked from the previous commit — no new force-add is needed for files already in the tree, but worth confirming via `git status` that the regenerated bytes are actually staged before committing).

**Pass looks like:** at 360px and 390px, "Set arrangement" and "Take a payment" render as full-width stacked buttons below the title with nothing clipped past the modal's edge; at 1280px/1440px in both themes, the adjustment sub-row's background is visually uniform all the way across, including under the Actions column — **verify by looking at the regenerated screenshots directly**, the same lesson §2.66-§2.68 already learned about this component: a class-list assertion proves the fix's mechanism but not that it's actually invisible to the eye in both themes.

---

### 2.70 Payment History modal review fix: `PaymentRowMenu`'s dropdown clipped inside the table's overflow/sticky context

A review of the §2.68/§2.69 branch found `PaymentRowMenu`'s dropdown (Print receipt/Refund/Void) rendering as only a thin grey sliver when opened, with later rows' own backgrounds painting over whatever did show. Root cause: the menu was `position: absolute` inside the trigger's own `relative inline-block` wrapper, itself inside the table's `overflow-x-auto` scroll container and the sticky `right-0` Actions cell — two separate reasons the menu's real painted area got clipped or buried in the table's own stacking/clipping context, regardless of viewport size.

**Fix:** the menu is now rendered via `createPortal` straight into `document.body`, positioned with `fixed` from the trigger's own `getBoundingClientRect()` — right-aligned to the button, same as before, but computed from real viewport coordinates instead of an `absolute` offset inside a clipped ancestor. This is the exact same pattern already used by `TeamSettings.tsx`'s `MoreActionsMenu` for an identical class of problem — see `PaymentRowMenu.tsx`'s own doc comment for the full reasoning. New behavior added on top of that existing pattern, since the task asked for it explicitly:

- **Flips above the trigger** when there isn't room below it in the viewport (estimated against a fixed 136px menu height — this menu is always at most 3 short rows, so a real post-render measurement isn't needed to make the right call at any viewport size that matters).
- **Escape returns focus to the trigger button** after closing — without this, a keyboard user's focus would land on nothing once the menu unmounts.
- Outside click (checking both the trigger and the portaled menu), window resize, and scroll of the modal/table all close the menu, matching `MoreActionsMenu`'s own close-on-scroll behavior (a short-lived transient control, not something scrolled while staying open).
- `z-[60]`, not `z-50` — `PaymentHistoryModal`'s own backdrop+panel are `z-50`, so the menu needs to sit one layer above its own modal, not merely above the table.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/payments/PaymentRowMenu.test.tsx src/components/payments/PaymentHistoryModal.test.tsx
```

**Pass looks like:** `PaymentRowMenu.test.tsx` (9 tests, +4 new) — the open menu renders as a direct child of `document.body`, provably NOT a descendant of a `<table>` even when nested inside the exact `overflow-hidden`/`overflow-x-auto` shape `PaymentHistoryModal`'s own table uses; Escape closes the menu and returns focus to the trigger (`document.activeElement === trigger`); an outside click (a genuinely separate element, not a menu item) closes it; and — with `window.innerHeight` fixed at 400 and the trigger's own `getBoundingClientRect` mocked twice in the same test — the menu anchors from `top` when there's room below the trigger, and flips to anchor from `bottom` when there isn't. `PaymentHistoryModal.test.tsx`'s existing row-menu/dialog tests were updated: the trigger CLICK stays scoped to `within(screen.getByRole('table'))` (disambiguating which of the table/card-list's two parallel triggers to click), but every query for an already-OPEN menu's items (`Print receipt`/`Refund`/`Void`) switched from `within(table)` to plain `screen`, since those items are no longer a DOM descendant of the table at all once portaled.

**Playwright screenshots (light + dark; first row, last row flipped, single payment = 6 new screenshots, 13 tests total for this spec including the pre-existing layout screenshots):**
```bash
cd frontend
# payment-history-layout.spec.ts is gone: see "Browser specs" in §2.94
```
`payment-history-layout.spec.ts` gained a second fixture in `beforeAll` — a student with EIGHT confirmed payments, so the table's last row sits near the bottom of a normal 900px-tall viewport once scrolled into view via `scrollIntoView({ block: 'end' })`, which is the real condition the flip-above logic needs to fire, not a contrived one. The "first row" and "single payment" screenshots reuse the existing one-payment fixture; "last row" uses the new eight-payment one.

**Pass looks like:** on the first row, the menu opens below the trigger with Print receipt/Refund/Void fully legible and nothing clipped or painted over by rows beneath it. On the last of eight rows (scrolled to the bottom of the viewport), the menu visibly renders ABOVE the trigger instead of below — confirmed by looking at the actual screenshot, not inferred from a `style.top`/`style.bottom` assertion alone — with all three items still fully visible above the table's own bottom edge. With a single payment on file, the menu opens cleanly with no extra rows nearby to clip or obscure it. All three hold in both light and dark theme. Also manually verified live (not screenshotted, since a static image can't show it): pressing Escape while the menu is open closes it and visibly returns focus to the trigger button; clicking anywhere else in the modal closes the menu without triggering any of its actions.

---

### 2.71 Payment status reminder: informational-only credit check on lesson booking (payment-reminder-only; superseded the original per-tenant blocking toggle)

**A booking is never refused for missing payment, for any lesson including a student's first one.** The original version of this feature (a per-tenant toggle that blocked booking with a 409 when credit was short) was replaced by the owner with an always-visible, non-blocking reminder. See `docs/ARCHITECTURE.md` §43 (rewritten) and §49 for the full current design and the Payments-page status/balance bug (§2.78 below) found while doing this work.

**Backend (mocked-query, pure function + service level):**
```bash
cd backend
npx vitest run src/__tests__/paymentStatusService.test.ts
```

**Pass looks like:** `paymentStatusService.test.ts` (15 tests, renamed from `bookingEligibilityService.test.ts`, `allowed` renamed to `covered` throughout) — the same credit math as before (pay-per-lesson; sequential bookings until credit is exhausted; a third lesson at $0 credit reads as NOT covered, never rejected; cancel/no-show return cost to credit; a refund lowers net paid and reads as uncovered; a payment arrangement always reads as covered, returned before credit is computed at all; the package-priced/brand-new-enrollment conservative fallback; tenant isolation on every query) — now explicitly validating `covered: false` is purely informational, never an exception or a block.

**Backend (real-DB, proving bookings are NEVER refused):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school npx vitest run src/__tests__/paymentReminderOnlyRealDb.integration.test.ts
```

**Pass looks like** (10 tests, explicit no-op without `TEST_DATABASE_URL`): a first lesson books successfully with $0 paid; a second lesson books successfully with $0 credit, and `checkPaymentStatus` separately confirms `covered: false` for it; partially-paid, fully-paid, and payment-arrangement students all book successfully with the expected `covered`/`hasPaymentArrangement` status; `updateLesson` (reschedule) succeeds regardless of credit; no-show-then-rebook and cancelled-then-rebook both succeed at $0 credit; `tenant_settings.require_payment_before_booking = true` has zero effect on booking, proving the column is inert; `checkPaymentStatus` never reads another tenant's payments. This is the direct replacement for the old concurrency test (`bookingEligibilityConcurrency.integration.test.ts`, removed) — there is no longer a race to prove safe, since nothing is ever rejected.

**Route tests:** covered inline within the existing lesson-route test suites (every booking entry point ultimately calls `lessonService.createLesson`). `lessonServiceBookingEligibility.test.ts` (the old transaction/lock-mechanism test) was removed entirely — `createLesson`'s INSERT is a plain module-level `query()` call again, with nothing left to lock.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/scheduling/SmartBookingForm/__tests__/bookingPayment.test.tsx src/components/scheduling/SmartBookingForm/__tests__/bookingForm.test.tsx src/pages/Settings.test.tsx
```

**Pass looks like:** the payment part (§2.169) took the place of the reminder; a lesson can always be booked without a payment. `Settings.test.tsx` — the entire "Payments and booking" tab describe block (toggle, preview table) was removed; the tab itself no longer exists.

In a real browser: §2.169.

---

### 2.72 No-show lessons excluded from student cost (owner decision, follow-up to §2.71)

A `'no_show'` lesson's cost no longer counts toward a STUDENT's cost/balance/credit figure anywhere in the app - treated exactly like `'cancelled'`. The student already paid for it; the no-show fee stays a separate cash matter in `fee_flags`, untouched by this change. See `docs/ARCHITECTURE.md` §43's "No-show lessons excluded from student cost" subsection for the full design and the new shared `backend/src/utils/lessonCostFilter.ts` module.

**Backend (mocked-query, the two files updated for the new behavior):**
```bash
cd backend
npx vitest run src/__tests__/paymentStatusService.test.ts src/__tests__/computePaymentSummaryCredit.test.ts
```

**Pass looks like:** `paymentStatusService.test.ts` (renamed from `bookingEligibilityService.test.ts`)'s former "no_show is NOT excluded" regression test now asserts the opposite - a no-show lesson's cost returns to credit, proven identical to the same scenario with that lesson cancelled instead - plus a new test confirming an outstanding fee flag doesn't matter (the function has no `fee_flags` parameter at all, so it structurally can't read one). `computePaymentSummaryCredit.test.ts` gained a direct unit test asserting a no-show lesson is excluded from the lesson-sum `totalCost` derivation, with the no-show and cancelled scenarios producing an identical result.

**Backend (real-DB, the 3 `paymentReportingService.ts` sites - new file, nothing covered these before this fix):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school npx vitest run src/__tests__/paymentReportingNoShowRealDb.integration.test.ts
```

**Pass looks like** (5 tests, explicit no-op without `TEST_DATABASE_URL`): `getPaymentPeriodSummary`'s tenant-wide outstanding total shows `$0` for a student whose only unpaid-looking lesson is a no-show, not inflated by its cost; a student whose only lesson is a no-show does not appear in `getWhoOwesYou` at all (nothing left to owe once that lesson's cost is excluded); a student with both a real unpaid lesson and an unrelated no-show lesson shows the correct, lower `amountOwed` in `getWhoOwesYou` (the no-show's cost is not added on top); `getPaymentReceiptData`'s `enrollmentOutstandingBalance`/`enrollmentCreditBalance` exclude a no-show lesson's cost from the enrollment total; and a no-show lesson creates a real, independent `fee_flags` row (status `outstanding`) that has zero effect on any of the balance figures above - proving the fee and the credit exclusion are two genuinely separate numbers, not accidentally linked.

**Backend (instructor earnings, confirming no code change was needed):**
```bash
cd backend
npx vitest run src/__tests__/instructorEarningsNoShow.test.ts
```

**Pass looks like:** `getInstructorEarnings`'s own SQL still filters `l.status = 'completed'` exactly and was never widened to reference the new shared no-show exclusion - a no-show lesson was already excluded from instructor earnings before this fix (it was never `'completed'`), so this test passes with zero code changes to `instructorService.ts`, proving the pre-existing behavior was already correct.

**Frontend:** no code or test changes - confirmed by searching `frontend/src` for any component that independently re-filters lesson cost by status client-side (none found; every student-facing balance display renders a server-computed number only).

---

### 2.73 Record Payment form redesign (payment-form-v2)

`PaymentModal.tsx` rewritten to a two-step form (`'form' | 'confirmation'`): no default payment method (must be explicitly chosen, with an inline error on submit if missing), BSV/MNEE method chips hidden entirely (not shown-disabled) unless `enableBlockchainPayments` is on, quick-amount chips built from the student's real data, a same-day duplicate-payment warning, an overpay credit note, and a "Payment recorded" confirmation step with Print receipt/Record another/Done. All 4 existing entry points (Payments page toolbar, card/row "Add Payment", payment history modal, Who Owes You row, and the booking-eligibility banner) keep working unchanged - `PaymentModal`'s prop interface (`isOpen`/`onClose`/`student`) did not change. See `docs/ARCHITECTURE.md` §44 for the quick-amount FIFO-allocation design and the duplicate-check's deliberate server-side 24h-window approach.

**Follow-up fixes (same branch):** the chip labeled "Other" actually stored `payment_method: 'paypal'` (a real, pre-existing CHECK-constraint value, not invented), so an "Other" payment displayed as "PayPal" everywhere else in the app (history, receipts, period summary) - relabeled the chip itself to "PayPal" for an honest match, no new payment_method value and no backend change. Separately, the date field's default (`new Date().toISOString().split('T')[0]`) read the browser's own UTC clock, which is tomorrow's date in the evening across most of the US (e.g. 9pm Pacific = already past midnight UTC) - `EMPTY_FORM` now takes `tenantNow.today` (the same school-local "today" `Payments.tsx` already uses for its month boundaries, via the same `useTenant()` hook `PaymentModal` already calls) and threads it through both the initial form state and "Record another"'s reset, with no client-side date math at all.

**Backend (mocked-query, new):**
```bash
cd backend
npx vitest run src/__tests__/paymentQuickAmounts.test.ts src/__tests__/paymentQuickAmountsRoutes.test.ts
```

**Pass looks like:** `paymentQuickAmounts.test.ts` (12 tests) - a $0-lessons student gets every chip as `null`; with no payments at all every bucket shows its full lesson-sum cost; a partial payment covers the oldest completed lesson first, then the next, FIFO; enough payment to clear all completed debt partially covers the next scheduled lesson; a full credit clears every bucket; a `no_show` lesson's cost is excluded entirely from every bucket, same as `cancelled`; a package-priced enrollment's `totalCost` override drives `remainingCourse` independent of the lesson-bucket sum; every tenant-scoped query call includes `tenantId` in its params; a student outside the tenant 404s. `paymentQuickAmountsRoutes.test.ts` (7 tests) - staff/admin can reach both new routes (200), instructor is rejected (403, financial data is never instructor-visible), unknown student 404s, duplicate-check 400s when `amount`/`paymentMethod` query params are missing, and returns the correct `isDuplicate`/`amount` shape in both the match and no-match cases.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/payments/PaymentModal.test.tsx src/pages/Payments.test.tsx src/components/scheduling/SmartBookingForm/__tests__/bookingPayment.test.tsx
```

**Pass looks like:** `PaymentModal.test.tsx` (24 tests) - no payment method is selected by default and all 6 method chips, now Cash/Check/Card/Zelle/Venmo/**PayPal** (plus BSV/MNEE when enabled), render with `aria-pressed="false"` on open; submitting with no method shows "Please choose a payment method" and never calls `paymentsApi.create`; BSV/MNEE chips are absent from the DOM entirely (not just disabled) when `enableBlockchainPayments` is false, and selectable when true; the date field defaults to a mocked `tenantNow.today` even with the system clock faked to a different UTC date (and "Record another" resets to that same tenant-local date, not the browser clock) - the direct regression test for the UTC-date bug; quick-amount chips render each bucket's real amount/label from the mocked `getQuickAmounts` response, de-duplicating two chips that happen to share the same amount, covering a $0-lessons student (no chips), a fully-covered/credit student (no chips), and a response reflecting a `no_show` exclusion; the duplicate-payment warning shows and is dismissible without disabling submit; the overpay note shows the correct credit amount and is absent when the amount is within balance; the confirmation step shows "Payment recorded" with the right amount/method and does NOT call `onClose` until "Done" is clicked, "Record another" resets the form for the same student without closing, "Print receipt" opens `/payments/:id/receipt` in a new tab; the double-submission guard still disables the submit button mid-mutation; the student-selector dropdown (the one entry point with no preselected student, the Payments page's header "Take a payment" button) requires an explicit selection and is absent when a student IS preselected. `Payments.test.tsx` and the reminder's own tests (gone since §127) re-run unchanged and pass with zero new failures, confirming every other entry point and the banner's `onClose`-triggers-a-recheck contract survived the rewrite untouched.

**Playwright screenshots (light + dark; chips, validation error, duplicate warning, overpay note, confirmation, phone width — force-add with `git add -f`, confirm with `git ls-tree`):**
```bash
cd frontend
# payment-form-v2.spec.ts is gone: see "Browser specs" in §2.94
```
Uses this tenant's existing seed data (Benjamin Hayes has a real outstanding balance with completed/scheduled lessons) rather than creating new fixtures - the quick-amount chips are screenshotted from his real numbers.

**Pass looks like:** the form shows real quick-amount chips (e.g. "2 completed, unpaid · $290.00") with no method pre-selected, a "PayPal" chip (not "Other"), the date field defaulting to today in the dev machine's own local date, and an unclipped "Anything worth remembering" notes placeholder at phone width; submitting with an amount but no method shows the inline "choose a payment method" error; entering an amount/method combo already recorded today shows the gentle "already recorded today" warning with a working Dismiss link, submit still enabled; an amount far exceeding the balance shows "This will leave $X credit on account"; after saving, the confirmation step shows "Payment recorded", the amount, the method, and all three buttons; at phone width both the chip form and the confirmation step remain fully readable with nothing clipped. Verify by looking at the actual screenshots, not just a green exit code.

---

### 2.74 Payment and adjustment dates agree with the school's calendar (payments-dates-and-cards)

Two independent bug classes fixed in how every payment/adjustment timestamp is written and read - see `docs/ARCHITECTURE.md` §45 for the full root-cause writeup (confirmed by direct probes against a real Postgres instance, not assumed). Summary: (1) the connection pool now forces every session's Postgres `timezone` to UTC (`backend/src/config/database.ts`'s `options: '-c timezone=UTC'`) so every `timestamp without time zone` column's stored convention is unambiguously UTC everywhere, not dependent on whatever a given Postgres server's own `postgresql.conf` happens to say; (2) every date/timestamp read for display, grouping, or range-filtering now resolves the tenant-local calendar date **entirely in SQL** (`tenantLocalDateSql`/`tenantLocalTimestampSql`, `backend/src/utils/tenantTime.ts`) and reads the result back as `::text`, never as a JS `Date` `pg` would parse (confirmed: even a correctly-stored UTC value, read the normal way under a hostile Node process `TZ`, represents the WRONG instant - there is no JS-side fix for this).

**Backend (mocked-query, unchanged behavior proven via existing suites):**
```bash
cd backend
npx vitest run src/__tests__/adjustmentService.test.ts src/__tests__/paymentAdjustmentRoutes.test.ts src/__tests__/paymentReportingRoutes.test.ts src/__tests__/paymentCreateAuditColumns.test.ts src/__tests__/paymentCreateDeEnrollmentTarget.test.ts src/__tests__/paymentServiceCaseConversion.test.ts src/__tests__/feeFlags.test.ts
```

**Pass looks like:** all pre-existing tests pass with updated mock sequences only (an extra `getTenantSettings` query call now precedes `createAdjustment`'s/`createPayment`'s INSERT whenever a timezone-dependent default is needed) - no behavior change, same inputs/outputs as before this fix, confirming the rewrite preserved every existing contract.

**Backend (real-Postgres, hostile-clock - the actual proof this fix works):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/adjustmentServiceRealDb.integration.test.ts src/__tests__/paymentDatesHostileClockRealDb.integration.test.ts
```

**Pass looks like:** `adjustmentServiceRealDb.integration.test.ts` - `getPaymentPeriodSummary` counts a refund by the adjustment's own TENANT-LOCAL date boundary (not a bare UTC date) at 5 different UTC hours chosen to straddle the UTC-vs-America/Los_Angeles calendar-day boundary, all under a hostile `process.env.TZ`; plus a direct write-path regression proof that `created_at` lands within a few seconds of the real wall-clock instant even under that hostile TZ (confirming `createAdjustment`'s now()-in-SQL approach, not a JS `new Date()`, produced it). `paymentDatesHostileClockRealDb.integration.test.ts` (new file, 20 tests) - `getPaymentReceiptData`'s own payment date and refund-adjustment date, `getPaymentsForExport`'s CSV rows for both a payment and an adjustment, and `getWhoOwesYou`'s `lastPaymentDate`, all agree with the ground truth read directly from Postgres via the same `AT TIME ZONE` SQL pattern the fix itself uses, at the same 5 hostile hours. **Important nuance proven while writing these tests**: `createAdjustment`'s `created_at` is written via Postgres's own `now()` in SQL, which makes it structurally IMMUNE to `vi.setSystemTime()` - genuinely varying which calendar day gets stored for the adjustment-date tests required directly overwriting `payment_adjustments.created_at` after insert (a test-only operation, same disable-trigger pattern the suite's own cleanup already uses for this append-only table), not faking the clock before calling the service. `payments.date`, by contrast, IS genuinely faked by `vi.setSystemTime()` (its default comes from `paymentService.createPayment`'s own `tenantToday(timezone)` fallback, a plain JS computation using `new Date()` as its reference) - both mechanisms are used correctly in their respective tests, documented inline.

**Regression-proven, not just passing by luck:** the `getPaymentReceiptData` adjustment-date test was temporarily reverted to the old `new Date(a.created_at).toISOString().slice(0,10)` pattern mid-session - it failed at exactly 2 of the 5 hostile hours (09:30 and 10:30 UTC, the two where UTC and America/Los_Angeles land on different calendar days), confirming the test genuinely detects the bug class, not a coincidence. Restored and reconfirmed all 20 pass afterward.

**Frontend:**
```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx src/pages/Dashboard.test.tsx src/components/payments/PaymentHistoryModal.test.tsx
```

**Pass looks like:** `Payments.test.tsx` - the "Collected This Calendar Month" card now shows the server's own `net` figure (never a client-side sum of raw payment rows), the "$X collected, $Y refunded" breakdown line, and a direct regression test that a refund issued THIS month against a payment collected LAST month lowers only this month's net (last month's own figure is untouched) - all via a `mockPeriodSummaryByRange` helper that routes `paymentsApi.getPeriodSummary` to different mocked responses depending on which `[start, end]` it's called with, since the page now calls this endpoint 3 times (the period panel, the card's this-month query, its last-month comparison). `Dashboard.test.tsx` gained a new test confirming "Revenue This Month" shows the same server-derived net figure, not the old gross client-side sum. `PaymentHistoryModal.test.tsx` passes unchanged - its existing assertions don't pin an exact rendered date string, so switching from `new Date(...).toLocaleDateString()` to `parseLocalDate(...).toLocaleDateString()` required no test changes, only the underlying component fix.

**Playwright screenshots (light + dark; the "Collected This Calendar Month" card before/after a real refund, with its net figure and breakdown line, plus phone width — force-add with `git add -f`, confirm with `git ls-tree`):**
```bash
cd frontend
# payment-dates-and-cards.spec.ts is gone: see "Browser specs" in §2.94
```
Creates its own self-contained fixture in `beforeAll` (direct API calls): a fresh student with a $200 payment recorded today. Screenshots the card once before any refund, records a real $50 refund against that payment via the adjustments API, then screenshots the card again - confirmed live: net dropped from $2,587.00 to $2,537.00, refunded rose from $630.00 to $680.00, with the breakdown line correctly showing both.

**Pass looks like:** the "before" screenshot shows the card's net figure and breakdown line reflecting all of this tenant's existing refund activity (proving the card already accounts for refunds recorded before this spec ran, not just its own fixture); the "after" screenshot shows the net figure $50 lower and the refunded breakdown $50 higher than before; at phone width the card (net figure, breakdown line, and trend line) remains fully readable with nothing clipped. Verify by looking at the actual screenshots, not just a green exit code.

**Known, deliberately out-of-scope finding (not fixed, flagged for a future task):** `PaymentModal.tsx`'s quick-amount "Next lesson" chip label has the identical browser-timezone date-parsing bug just fixed in `PaymentHistoryModal.tsx` (`new Date(aPlainDateString).toLocaleDateString()`) - not fixed here because this task's own instructions explicitly protect the Record Payment form (payment-form-v2) from changes.

---

### 2.75 Timezone audit: the 24-hour cancellation window, scheduling conflicts, and ICS/Google Calendar events (timezone-audit)

A read-only audit for the same bug class §2.74 fixed in the payments area (a `date` column's Date-instance derived via `.toISOString().split('T')[0]`, justified by a now-disproven "pg always parses it as UTC midnight" premise), applied across lessons, scheduling/availability, the dashboard, fee-flags/notifications, ICS/Google Calendar sync, instructor earnings, reports, onboarding, and treasury. Found one repeated bug class at 9 backend sites plus roughly a dozen frontend display-only sites; fixed the ones affecting money, the 24-hour cancellation window, or a booking/which-day-it-appears-on decision (explicit scope) - see `docs/ARCHITECTURE.md` §46 for the full audit table and the complete list of deferred follow-ups.

**Backend (mocked-query, confirming no behavior change for existing callers):**
```bash
cd backend
npx vitest run src/__tests__/calendarFeedService.test.ts src/__tests__/googleCalendarSyncService.test.ts src/__tests__/feeFlags.test.ts src/__tests__/enrollmentCompleteAndIssueDeCertificate.test.ts src/__tests__/studentCompletion.test.ts src/__tests__/studentGuardianRequirement.test.ts src/__tests__/noServerLocalDateDerivation.test.ts
```

**Pass looks like:** all pre-existing tests pass with updated mock sequences and fixtures only (lesson `date` fixtures changed from `new Date(...)` objects to plain `YYYY-MM-DD` strings, matching the real SQL's new `::text` cast; an extra `SELECT date::text`/`SELECT to_char(now()...)` mock inserted wherever the real code now makes that call) - no behavior change, same inputs/outputs as before this fix. `noServerLocalDateDerivation.test.ts` (a pre-existing structural "Constraint B" test enforcing no server-local date derivation) has its allowlist updated to match the new, correct code - the now-removed `.toISOString().split('T')[0]` snippets in `schedulingService.ts`, `lessonService.ts` (two of three sites), and `calendarFeedService.ts` are gone from the allowlist entirely (the code no longer contains them), while `lessonService.ts`'s one remaining, genuinely-different case (a JS Date arriving from application code, not a database read) keeps its own documented allowlist entry.

**Backend (real-Postgres, hostile-clock AND DST - the actual proof these fixes work):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/timezoneAuditRealDb.integration.test.ts
```

**Pass looks like** (36 tests, explicit no-op without `TEST_DATABASE_URL`):
- **24-hour cancellation-fee window** (`lessonService.cancelLesson`) - at 5 hostile UTC hours chosen to straddle the UTC-vs-America/Los_Angeles calendar-day boundary, under a hostile `process.env.TZ`: a lesson 5 tenant-local hours from a faked "now" gets a fee flag; a lesson 48 hours out does not. Plus 2 DST tests (2026-03-08 spring-forward, 2026-11-01 fall-back): a lesson at a normal hour (9am) on either transition day, 5 hours from "now," still correctly gets a fee flag despite that day's own 1-hour UTC-offset shift.
- **Scheduling-conflict check** (`schedulingService.findAvailableSlots` + `lessonService.updateLesson`) - at the same 5 hostile hours: an existing lesson correctly blocks its own exact slot from appearing as available, and `updateLesson` correctly rejects (409) moving a different lesson into an already-occupied slot on the same tenant-local day. Plus 2 DST tests confirming the same-day conflict is still detected on both transition days.
- **ICS/Google Calendar event builder** (`calendarFeedService.buildLessonEventContent`, shared by both) - at the same 5 hostile hours, for both an 8:00 AM lesson and an 11:30 PM lesson (near the tenant-local midnight boundary, the case most likely to cross a UTC day boundary): the emitted `startInstant`/`endInstant` exactly match `zonedWallClockToUtc`'s own independently-computed expected instant. Plus 2 DST tests, each with an explicit proof that the test actually exercises the transition (asserts the UTC-instant gap between the DST day and the day before/after is exactly 23 or 25 hours, never a clean 24 - confirming the 1-hour offset shift is genuinely present in the test's own math, not accidentally cancelled out).

**Regression-proven, not just passing by luck:** each of the three fixes was temporarily reverted mid-session and the corresponding hostile-clock tests re-run - all 10 cancellation-window tests, all 5 scheduling-conflict tests, and all 10 ICS/Google tests failed with the exact expected wrong-day/wrong-instant symptom at every hostile hour (DST-day tests were unaffected by these particular reverts, as expected, since they don't involve a hostile process TZ). Each fix was then restored and the full 36-test file reconfirmed green.

---

### 2.76 Lesson student names: a lesson's own `studentName`, not a roster lookup (lesson-student-names)

**Bug:** the instructor's My Schedule page (`MyToday.tsx`), the staff weekly schedule (`InstructorWeeklySchedule.tsx`), the Dashboard, and the Lessons page all resolved a lesson's student name by looking the `studentId` up in a separately-fetched roster/students list (`studentsApi.getByInstructor` for My Schedule - that instructor's ACTIVE `driver_training` roster only; `studentsApi.getAll(1, 100)` for the weekly schedule; `studentsApi.getAll(1, 1000)` for Dashboard/Lessons). Any lesson whose student wasn't in that particular list - a covering instructor, a student reassigned to a different instructor after the lesson was booked, a completed/withdrawn enrollment, or (for the weekly schedule) simply a student past the first 100 rows - showed "Unknown Student" even though the lesson and its student both genuinely exist.

**Fix:** `getAllLessons`, `getLessonById` is unaffected (not in the task's named endpoint list; its one caller, `LessonDetailsPanel`, already fetches the student directly by id), `getLessonsByInstructor`, `getLessonsByStatus`, and `getLessonsByDateRange` (`backend/src/services/lessonService.ts`) now join `students` (tenant-scoped: `s.tenant_id = l.tenant_id`) and return `studentName` - the student's full name only, nothing else, so no extra student field (phone/email/address/balance) reaches an instructor-role response. The four frontend pages now prefer `lesson.studentName` (via a lessons-derived lookup in `MyToday.tsx`/`Dashboard.tsx`'s `getStudentName` closures, or directly off the lesson object in `InstructorWeeklySchedule.tsx`/`Lessons.tsx`, which already had the full lesson in scope at their call sites) and fall back to the roster lookup only if it's absent. `MyToday.tsx`'s now-unused `instructor-students` query (`studentsApi.getByInstructor`) was removed entirely.

**Backend (real-Postgres, proving the join, tenant isolation, and field minimization):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/lessonServiceStudentNameRealDb.integration.test.ts
```

**Pass looks like** (6 tests, explicit no-op without `TEST_DATABASE_URL`): each of the four list functions returns `studentName` for a lesson whose student's enrollment is assigned to a *different* instructor than the one on the lesson itself (the covering/reassigned case); a lesson never surfaces a student name belonging to a different tenant; and the returned row has no `studentPhone`/`studentEmail`/`studentAddress`/`studentBalance`/`phone`/`email`/`address` property anywhere on it.

**Regression-proven:** temporarily reverted the `JOIN students` additions and reran the file - all 6 tests failed with `studentName: undefined`, confirming the join (not some other code path) is what makes them pass. Fix restored, all 6 green again.

**Frontend (mocked, automated):**
```bash
cd frontend
npx vitest run src/pages/instructor/MyToday.test.tsx src/pages/Lessons.week.test.tsx
```

**Pass looks like:** `MyToday.test.tsx` has a new case asserting a lesson whose `studentId` is deliberately absent from any roster fetch still renders its real `studentName`, not "Unknown Student" (and the test file's `studentsApi.getByInstructor` mock/assertions were removed, since `MyToday.tsx` no longer calls it). `InstructorWeeklySchedule.test.tsx` has a new case with an empty `studentsApi.getAll` roster page and a lesson carrying `studentName` directly - the name (and initials) render correctly, with neither "Unknown Student" nor "??" appearing.

**Playwright screenshot (manual, on-demand, requires both dev servers running):**
```bash
cd frontend
npx playwright test my-schedule-student-name.spec.ts
```

Creates two fresh throwaway instructors (never touches a real seeded/user account's login or availability) and a fresh student whose enrollment is assigned to one of them, books the lesson with the *other* one, invites a brand-new login for that other instructor, and confirms `/my/today` shows the student's real name instead of "Unknown Student". Screenshot saved to `e2e-screenshots/__screenshots__/my-schedule-student-name-outside-roster.png`.

---

### 2.77 Payments list and history UX: renamed labels, click-to-sort, filter chips, phone search, running balance, Recorded by, Copy reminder/phone/Text (payments-list-and-history-ux)

**What changed, Payments page student table:**

- "Paid, Not Yet Scheduled" renamed to "Credit on account" everywhere it appears (table column header, card view label, and the Payment History summary strip) - same figure, no change to the underlying `creditBalance` computation.
- "Collected This Calendar Month (fixed, not the period chip above)" renamed to "Net collected this month" - same figure.
- A new "Last payment" column (amount + school-local date via `parseLocalDate`, or a dash) - derived client-side from the existing `payments` list already fetched for this page, same `getLastPaymentCreatedAt`-shaped reduce as before, now also keeping the amount.
- Sorting changed from a single dropdown (Name/Highest Balance/Payment Date Newest/Oldest) to click-to-sort column headers (Student, Balance, Credit on account, Last payment), each with an `aria-sort` attribute and a visible arrow icon reflecting direction. Default sort is Balance descending ("who owes the most first") - previously the default was Name A-Z with balance-sort as an opt-in dropdown choice. Sort column/direction persist in `sessionStorage` (`useSessionState`, same mechanism `viewMode` already used), not in the URL.
- Filter chips (All / Owes money / Has credit) - combine with the existing search box and status dropdown (AND, not OR). Persisted the same way.
- Search now also matches phone number, compared digits-only (`619-555-0100`, `(619) 555-0100`, and `6195550100` all match each other) - in addition to the existing name/email match.
- Every row is keyboard-focusable (`tabIndex={0}`, `role="button"`) with a visible focus ring and an Enter-to-open handler; every icon-only button has an `aria-label` naming the student it acts on (e.g. "Add payment for Jane Doe").
- Below `sm`, the table is replaced by a stacked card list (same bordered-row treatment `PaymentHistoryModal.tsx`'s own phone layout already used) and the per-row "Add payment"/"View history" actions open a bottom sheet (`PaymentRowActionsSheet.tsx`, new) instead of a small popover, which is awkward to hit precisely on a touch target at that width.
- Both the desktop table and the phone-width card list exist in the DOM at once (CSS media queries decide which is visible) - this is intentional (matching `PaymentHistoryModal.tsx`'s own established dual-render pattern for the identical table/card split), not a bug; test queries must scope through `within(screen.getByRole('table'))` or similar to avoid an ambiguous match in jsdom, which has no real viewport.

**What changed, Payment History window:**

- A running "Balance" column - the student's combined outstanding balance (summed across every enrollment they've ever had, same null-tolerant formula `studentService.combinePaymentSummaries` already uses) immediately AFTER each payment/refund/void, computed server-side in one chronological pass (`paymentReportingService.getPaymentHistoryRunningBalance`, new) ordered by each event's own `created_at` (a real UTC instant - the insertion order), never by the user-editable `payments.date` label, so two events recorded on the same school-local calendar day still resolve to one unambiguous order.
- A "Recorded by" column - the staff user who recorded the payment, from the existing `payments.created_by` column (same `LEFT JOIN users`/`createdByName` pattern `adjustmentService.ts` already used for an adjustment's own `created_by`).
- "Copy reminder" button - shown only when the student's outstanding balance is above zero. Copies "Hi {first name}, your balance with {school name} is ${amount}. ..." to the clipboard (first name falls back to the first word of `fullName` when `firstName` isn't on file; school name from `tenant.businessName`, already in context - no new fetch) and shows a 2-second "Copied" confirmation. No other personal data (never the student's email, phone, or id) is included in the copied text.
- "Copy phone" and "Text" (an `sms:` link) next to the student's phone number, when present - both use the exact stored phone string verbatim.

**Backend (real-Postgres, proving running-balance ordering and tenant isolation):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/paymentHistoryRunningBalanceRealDb.integration.test.ts
```

**Pass looks like** (5 tests, explicit no-op without `TEST_DATABASE_URL`): the balance drops by each payment's amount in chronological order; a refund raises the running balance back up and a void raises it back to the pre-payment balance; a payment, a refund, and a void that all land on the SAME calendar day still resolve to the correct order (by `created_at`); a different tenant's payments never leak into the running balance; and the final event's own balance agrees with the same `totalCost - netPaid` formula the Payments page table itself uses, independently recomputed in the test rather than trusting the function under test to grade its own homework.

`paymentOrderRealDb.integration.test.ts` (fix/small-things-2) proves the one order of payments, by date, then `created_at`, then id: every list, page by page, the export, "who owes you", the refunds on a receipt, and the balance beside each payment. The last balance is what the student owes.

**Regression-proven:** temporarily reverted `getPaymentHistoryRunningBalance` (the function didn't exist yet) and reran the file - all 5 tests failed with `TypeError: ... is not a function`, confirming the tests actually exercise the new function. Restored, all 5 green again.

**Frontend (mocked, automated):**
```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx src/components/payments/PaymentHistoryModal.test.tsx
```

**Pass looks like:** `Payments.test.tsx` (49 tests) covers the default balance-descending sort, each click-to-sort column and direction flip, each filter chip alone and combined with search/status, phone search with mismatched punctuation and bare digits, Enter-to-open on a focused row, accessible names on every icon-only button, the renamed labels, and the phone-width card list plus its bottom sheet (open, "Add payment", "View history"). `PaymentHistoryModal.test.tsx` (38 tests) covers the running balance and Recorded by columns (including a dash when `createdByName` is null, and an adjustment line's own balance being distinct from its parent payment's), "Copy reminder" appearing only when balance > 0 and copying the expected text (first name, school name, balance, nothing else) with the "Copied" confirmation, the `firstName`-missing fallback, and "Copy phone"/"Text" (including their absence when the student has no phone on file).

**Playwright screenshots (light + dark, seeded data, requires both dev servers running):**
```bash
cd frontend
# payments-list-and-history-ux.spec.ts is gone: see "Browser specs" in §2.94
```

Creates a fresh demo student with two payments and a refund (so the history window's running balance has more than one distinct value to show), then screenshots: the desktop table (light + dark), the "Owes money" filter chip applied, the Payment History window showing the running balance/Recorded by columns, the phone-width stacked card list, and the phone-width row-actions bottom sheet. Screenshots saved to `e2e-screenshots/__screenshots__/payments-list-table-desktop-{light,dark}.png`, `payments-list-filtered-owes-money.png`, `payments-history-running-balance.png`, `payments-list-phone-cards.png`, and `payments-list-phone-bottom-sheet.png`.

**Do not change (per task scope), confirmed untouched:** refund/void rules, payment immutability, the Record Payment form, the payment-before-booking check, lesson cost logic, fee flags, adjustment hashing.

---

### 2.78 Payments page: Balance $0.00 / Status "Unpaid" disagreement (payment-reminder-only, item 7)

A student could show a correct `Balance: $0.00` next to an incorrect `Status: Unpaid`, despite having already paid in full. Root cause and fix: see `docs/ARCHITECTURE.md` §49. In short, `computePaymentSummary` returns `paymentStatus: 'unknown'` (not `'paid'`) whenever the enrollment's `totalCost` isn't computable yet (no override, no lesson booked), even when `totalPaid` is positive - `Payments.tsx`'s `getPaymentInfo` used to collapse `'unknown'` straight to `'unpaid'` unconditionally. Fixed by deriving the displayed status from `totalPaid` in that one case instead (`'paid'` if `totalPaid > 0`, else `'unpaid'`) - the same few-line, shared-definition fix the task asked for, not a backend change.

**Frontend (mocked, automated):**
```bash
cd frontend
npx vitest run src/pages/Payments.test.tsx
```

**Pass looks like:** two new tests in the `'Payments page - balance/status agreement (payment-reminder-only, item 7)'` describe block - a student with `paymentStatus: 'unknown'` and `totalPaid: 260` shows "paid" (not "unpaid") next to a $0.00 balance; a student with `paymentStatus: 'unknown'` and `totalPaid: 0` (genuinely nothing paid yet) still correctly shows "unpaid". Both scoped via `within(row)` against the real `<table>`, matching this file's existing dual table/card-render convention.

---

### 2.79 Student date of birth is optional (student-dob-optional)

Creating a student never requires a DOB on any path; booking a lesson was already unaffected (lesson booking never read DOB in the first place - no code change needed for that rule); completion, certificate recording, and transcript generation are blocked with a `DOB_REQUIRED` error while DOB is unknown; an unknown DOB is treated as a minor everywhere age matters; a "Birth date missing" badge shows in both the Students list and `StudentModal`'s detail view; editing still allows adding/changing/clearing a DOB. See `docs/ARCHITECTURE.md` §50 for the full design, including the one real pre-existing bug found and fixed along the way (`StudentModal.tsx`'s guardian-required asterisk was incorrectly suppressed for an unknown-DOB student) and the one known gap left unfixed (the Students page's unified cross-type search overlay doesn't carry attention-flag data at all, by design, so the badge doesn't show there specifically).

**Backend (mocked-query):**
```bash
cd backend
npx vitest run src/__tests__/studentCreateDobOptional.test.ts src/__tests__/certificateService.test.ts src/__tests__/studentGuardianRequirement.test.ts src/__tests__/enrollmentCompleteAndIssueDeCertificate.test.ts src/__tests__/transcriptService.test.ts
```

**Pass looks like:** `studentCreateDobOptional.test.ts` (4 tests, replacing the old `studentCreateDobRequired.test.ts`, which tested the opposite, now-removed behavior) - a student is created successfully with no `dateOfBirth` at all, and separately with an empty string (both resolve to `null`); an adult-making DOB still requires an email; a minor DOB with no email still succeeds, unchanged. `certificateService.test.ts` gained 1 test - `recordCertificate` rejects with `{ statusCode: 400, code: 'DOB_REQUIRED' }` when the student has no DOB on file (its other 6 pre-existing tests were updated to mock the new DOB-on-file lookup query, not re-tested for new behavior). `studentGuardianRequirement.test.ts` gained 1 test - `markEnrollmentCompleted` rejects with the same code/status, checked BEFORE the guardian gate. `enrollmentCompleteAndIssueDeCertificate.test.ts` gained 1 test - same gate, same ordering, for the classroom-DE combined complete+certificate path. `transcriptService.test.ts` gained 1 test - `generateWithdrawalTranscript` rejects the same way.

**Backend (real-DB, new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/studentDobOptionalRealDb.integration.test.ts
```

**Pass looks like** (6 tests, explicit no-op without `TEST_DATABASE_URL`): a raw `INSERT` with no `date_of_birth` succeeds against the real schema (proving the column is nullable without needing a new migration); `createStudent` succeeds with no DOB, no email, and no guardian, and the resulting student has `needsGuardian: true`; that same DOB-less student's enrollment can book a lesson successfully; `markEnrollmentCompleted` rejects with `DOB_REQUIRED`, then succeeds once a DOB (and email, since it happens to make them an adult) is added via `updateStudent`; `generateWithdrawalTranscript` behaves the same way; `updateStudent` can also clear a DOB back to `null`.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/students/StudentModal.test.tsx src/utils/studentStatus.test.ts src/pages/Students.test.tsx
```

**Pass looks like:** `StudentModal.test.tsx`'s create-form describe block (replacing the old "date of birth required" block) - the DOB input is no longer `required`, and submitting with no DOB at all succeeds with no "date of birth is required" or "email is required for adult" message. A new `'DOB_REQUIRED errors'` describe block (4 tests) - completing an enrollment, recording a certificate, and generating a transcript each show "Add this student's date of birth to continue" (not a generic error) when the mocked API call rejects with `{ code: 'DOB_REQUIRED' }`; clicking the banner's "Go to Details tab" link switches tabs and the DOB field is visible. `studentStatus.test.ts`'s `getNeedsAttentionReasons` suite gained 2 tests - a DOB-less student gets exactly `['Birth date missing']` with no other issue; a student with a DOB on file never gets that reason; the existing "returns ALL applicable reasons" test was updated to include it alongside the others. `Students.test.tsx` gained 1 test - the badge renders on a DOB-less student's row and not on one that has a DOB, using the same shared mechanism as the existing "Needs guardian" test.

**Playwright screenshots (light + dark; badge, blocked-completion message - force-add with `git add -f`, confirm with `git ls-tree`):**
```bash
cd frontend
# student-dob-optional.spec.ts is gone: see "Browser specs" in §2.94
```

Creates its own self-contained fixture in `beforeAll` (one student via direct API call, no `dateOfBirth` field at all), then: creates a second student live through the actual admin form with the DOB field left blank (proving no "required" error blocks it); uses the Students list's "Needs Attention" filter (not the 2+ character search box, which overlays a separate, lighter-weight cross-type results component with no attention-flag data at all - see ARCHITECTURE.md §50) to find the fixture student and screenshot its "Birth date missing" badge; opens that student, navigates to Enrollments, clicks "Mark complete" → "Confirm complete", and screenshots the resulting "Add this student's date of birth to continue" banner with its "Go to Details tab" link.

**Pass looks like:** the badge renders inline with "Needs guardian"/"Ready to Book" on the real list row (not the search overlay) in both themes; the blocked-completion banner renders inside the green "Mark ... complete?" confirm box, in the same amber tone the pre-existing guardian-requirement warning already uses, in both themes. Verify by looking at the actual screenshots, not just a green exit code.

---

### 2.80 Email dates and times use the school's clock (email-dates-tenant-time)

Lesson reminder, confirmation, cancellation and invite emails print the lesson's date and time as the SCHOOL's wall-clock ("Thursday, December 31, 2026", "5:30 PM"), and reminder due times are stored as real UTC instants. See `docs/ARCHITECTURE.md` §51 for the design, the list of every email site checked, and the follow-ups found but not fixed.

**Unit / mocked (no database):**
```bash
cd backend
npx vitest run src/__tests__/emailDatesTenantTime.test.ts src/__tests__/emailNumericCoercion.test.ts src/__tests__/notificationProcessorEmailDates.test.ts src/__tests__/lessonInviteEmailDates.test.ts src/__tests__/lessonBookingNotificationQueue.test.ts src/__tests__/noServerLocalDateDerivation.test.ts
```

**Pass looks like:** `emailDatesTenantTime.test.ts` (the pure formatters, Pacific school) - an evening lesson that is already the next day in UTC prints the school date; both daylight-saving transition days keep their date; a 24h reminder for a 9:00 AM lesson is due 8:00 AM the day before across spring-forward and 10:00 AM across fall-back (24 real hours); the first slot after the spring-forward gap is due 1:00 AM; 12-hour time text handles midnight/noon and returns a malformed value unchanged. `emailNumericCoercion.test.ts` - `coerceFiniteNumber`/`coerceWholeMinutes` and all four email templates plus invite ICS/HTML/text format Postgres numeric strings (`"70.00"` → `$70.00`, `"120.00"` → `120 minutes`) identically to numbers, omit the Cost row/line identically for `"0.00"`, `0`, `""`, `null`, `undefined`, and non-numeric strings, and never throw or print `NaN` or `"120.00"`. `notificationProcessorEmailDates.test.ts` - all four notification types show "Thursday, December 31, 2026" and "5:30 PM" (never `17:30:00` or "January 1") in subject, HTML and text; a tenant with no timezone setting falls back to the default zone; the lesson query reads `l.date::text` and is scoped to the queue row's tenant; `getLessonDetails` coerces Postgres numeric strings (`cost`, `duration`, `vehicle_year`) into JS numbers at the boundary and booking confirmation formats `$70.00` or omits Cost for `"0.00"`/`0`/`""`/`null`/`undefined`. `lessonInviteEmailDates.test.ts` - the invite subject/body show the school date/time while only the `.ics` carries the UTC instant (`DTSTART:20270101T013000Z`); spring-forward day uses the PDT offset; numeric strings `duration: "120.00"` and `hours_required: "6.00"` render `120 minutes` (never `120.00`) and `Lesson: 2 of 3`. `lessonBookingNotificationQueue.test.ts` gained 1 test - each reminder's due time is bound as an ISO string through `utcTimestampParamSql`, never a `Date`. `noServerLocalDateDerivation.test.ts` now also scans the notification processor/queue service and email templates.

**Any-machine-timezone check (run once per zone; all must pass):**
```powershell
cd backend
foreach ($tz in 'UTC','America/New_York','Asia/Tokyo','Pacific/Kiritimati') {
  $env:TZ = $tz
  npx vitest run src/__tests__/emailDatesTenantTime.test.ts src/__tests__/emailNumericCoercion.test.ts src/__tests__/notificationProcessorEmailDates.test.ts src/__tests__/lessonInviteEmailDates.test.ts
}
```

**Real-DB (new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/emailDatesTenantTimeRealDb.integration.test.ts
```

**Pass looks like** (9 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` against that database first): booking a 5:30 PM lesson on 2099-07-15 for a Pacific school, with the process TZ forced to `Pacific/Kiritimati` (UTC+14), stores the reminder due times as `2099-07-15 00:30:00` (24h, student and instructor) and `2099-07-15 23:30:00` (1h); the invite email sent at booking reads "Wednesday, July 15, 2099 at 5:30 PM" with whole `120 minutes` (never `120.00`) and `DTSTART:20990716T003000Z`; booking a real priced lesson (`cost: 70`, `duration: 120`) and running `booking_confirmation` against the real Postgres `numeric` strings formats `$70.00` and `120 minutes` without throwing, while a real zero-cost lesson (`cost: 0` / `"0.00"`) omits the Cost line cleanly; the 24h, 1h and cancellation emails built from the real lesson row show the school date/time under the same hostile TZ; `getLessonDetails` returns `null` for another tenant; the pending-queue query returns only the due, unsent, not-exhausted row. The test mocks only the SMTP transport (`config/email`), never the database.

---

### 2.81 User names and the profile icon (user-profile-names)

The header shows the signed-in user's real name/email and an initials avatar with a menu (My profile, Log out); `/profile` lets any role edit their own name and phone and change their password; `PATCH /auth/me` updates only the caller's own name/phone; accept-invite collects and saves a name (old links still work); a gentle banner asks nameless users to add one; the Team page labels nameless members accurately. See `docs/ARCHITECTURE.md` §52.

**Backend (mocked-query):**
```bash
cd backend
npx vitest run src/__tests__/authProfileUpdate.test.ts src/__tests__/acceptInviteName.test.ts src/__tests__/acceptInvite.test.ts
```

**Pass looks like:** `authProfileUpdate.test.ts` - `PATCH /auth/me` trims and saves the caller's own name/phone (the UPDATE's parameters are the JWT's user id and tenant id, then the values) and returns the standard envelope with the refreshed user; apostrophe/accent/non-Latin and exactly-100-character names are accepted; phone is left alone when not sent and cleared by `null` or blank; every role (owner, admin, staff, instructor) may call it; a body carrying `email`, `role`, `tenantId`, `tenant_id`, `userId`, `id` or `membershipStatus` gets a 400 naming the field and runs no SQL; missing/empty/whitespace/null/non-string/101-character/control-character names and bad phones all 400 with no SQL; no token or a garbage token is a 401; a token for a tenant the user has no active membership in 404s (the SQL is asserted to be scoped by `m.tenant_id = $2` and `m.status = 'active'`). `acceptInviteName.test.ts` - the name is saved in the same UPDATE as the password with the `COALESCE(NULLIF(BTRIM(full_name), ''), $3)` guard (an existing name is never overwritten); **old-link fallback:** a body with only a token and password, or a blank name, still returns 200 with the name parameter `NULL` and the same four queries as before; an over-long or non-text name is a 400 before any SQL; `GET /auth/invite-info` returns only `{ email, fullName }`, rejects unknown/used/expired tokens, needs no login, and 400s without a token.

**Backend (real-DB, new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/userProfileRealDb.integration.test.ts
```

**Pass looks like** (8 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` against that database first): a user with no name sets their own name/phone and no other user, email or membership changes, and `GET /auth/me` reflects it; bodies carrying `email`/`role`/`userId`/`id`/`tenantId` are rejected and the database is untouched; a token for another tenant (**cross-tenant**) and a suspended membership both 404 and change nothing; phone can be cleared; a real invite accepted with a name saves it and login then returns it; an old-style accept (password only) works and leaves the name `NULL`; accepting never overwrites an existing account name.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/utils/userDisplay.test.ts src/components/layout src/pages/Profile.test.tsx src/pages/AcceptInvite.test.tsx src/pages/TeamSettings.test.tsx src/api/auth.test.ts
```

**Pass looks like:** `userDisplay.test.ts` - initials for ordinary, accented, apostrophe, hyphenated, single-name, non-Latin, very long and punctuation-led names; email-letter fallback; `?` for null/empty input, never a throw. `Header.test.tsx` (now `layout/accountMenu.test.tsx`, §2.141) - real name and email shown; never "Admin User" and the old `localStorage` keys are ignored; empty name falls back to the email (not repeated); initials in a round button (the old dead icon is gone); the menu opens with My profile (`/profile`) and Log out, closes on Escape/outside click/choosing an item, reports `aria-expanded`; the instructor layout shows the same identity, avatar menu and banner. `ProfileNameBanner.test.tsx` - shows for null/empty/whitespace names, gone once a name exists, dismissible for the session, hidden on `/profile` and when signed out. `Profile.test.tsx` - editable name/phone vs read-only email/role/school; save sends trimmed values (or `null` for a blank phone) then refreshes the auth context; empty name refused client-side; server errors shown; max lengths mirror the server; change password uses the existing endpoint, checks length/confirmation first, shows the server's message for a wrong current password. `AcceptInvite.test.tsx` - required name field sent with the password, blank refused, pre-fill from the invite lookup (without overwriting what was already typed), form still usable if the lookup fails, server error shown, no lookup without a token. `TeamSettings.test.tsx` - "Invited, not signed up yet" / "Name not set" / name-over-email, with no "Pending User" left. `auth.test.ts` - a wrong current password does not log the user out, any other 401 still does.

**Playwright screenshots (light + dark, desktop 1280x800 + phone 390x844; FAKE users only, against a LOCAL scratch database - force-add with `git add -f`, confirm with `git ls-tree`):**
```powershell
# 1. a scratch database + a backend/frontend pointed at it (never a shared database)
cd backend
$env:DB_NAME='bdp_profile_shots'; node database/run-all-migrations.js; node database/run-seed.js
$env:PORT='4100'; $env:ALLOWED_ORIGINS='http://localhost:5273'; $env:FRONTEND_URL='http://localhost:5273'
npx ts-node src/index.ts                     # leave running
# 2. in another terminal
cd frontend
$env:VITE_API_URL='http://127.0.0.1:4100/api/v1'; npx vite --port 5273 --strictPort   # leave running
# 3. in a third
cd frontend
$env:E2E_BASE_URL='http://localhost:5273'; $env:E2E_API_URL='http://127.0.0.1:4100/api/v1'
npx playwright test user-profile-names
```

The spec invites a named staff member (accepts with a name), a nameless instructor (accepts the old-link way) and leaves one invite pending, then checks and screenshots: the header avatar/menu, My profile (including saving and the header updating without a reload), the banner in the instructor layout, the accept-invite name field, and the Team labels. **Run it against a freshly started backend** - the spec makes about five calls to the credential-limited `/auth/login` and `/auth/accept-invite` per run (limit 10 per 15 minutes per IP, in memory), so repeated runs or a failing run's retries trip the limiter. **Pass looks like:** 20 tests pass; look at the screenshots - the menu fits at phone width, the avatar/banner/labels are readable in both themes.

---

### 2.82 Invites cannot take over an existing account (invite-no-password-overwrite)

An invite for an email that already has an account never sets that account's password and only activates the membership when the person is signed in as that account; brand-new invitees work exactly as before; an admin cannot reset the password of an account that also belongs to another school; `POST /users` refuses an existing email. See `docs/ARCHITECTURE.md` §53.

**Backend (mocked-query):**
```bash
cd backend
npx vitest run src/__tests__/inviteExistingAccount.test.ts src/__tests__/acceptInvite.test.ts src/__tests__/acceptInviteName.test.ts src/__tests__/resetUserPassword.test.ts src/__tests__/userPasswordHashLeak.test.ts
```

**Pass looks like:** `inviteExistingAccount.test.ts` (20 tests) - for an existing account the service never issues an `UPDATE users` (no password, no name) and nothing the caller supplied reaches the database; no session = 401, a different signed-in user = 403 (even one from the invite's own school), a password-less account with an active membership elsewhere = 409, a concurrent double-activation = 400, expired and already-used tokens are rejected before any account lookup; a brand-new account still sets its password with the guarded `password_hash IS NULL` update with nobody signed in, 400 without a password, and loses a password race safely; over HTTP, a stale/garbage `Authorization` header does not break a brand-new invitee's link; `GET /auth/invite-info` returns exactly `email`, `existingAccount`, `fullName` (name withheld for an existing account); `createUserAndAddToTenant` 409s for an existing email after a single id-only lookup. `resetUserPassword.test.ts` gained 403 cases (account also in another school, including a merely pending membership). `userPasswordHashLeak.test.ts`'s old "upsert an existing user" case now asserts the 409 and that no name/hash leaks. The two accept tests were updated for the extra account-state query.

**Backend (real-DB, new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school \
  npx vitest run src/__tests__/inviteTakeoverRealDb.integration.test.ts
```

**Pass looks like** (9 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` first): **the attack** - an admin invites a victim's email and accepts with their own password: unauthenticated 401, signed in as the attacker 403, the victim's password hash is byte-identical, a real `POST /auth/login` with the OLD password still returns 200 and with the attacker's password 401, and the membership stays `invited`; another school's admin signed in cannot accept (cross-tenant, 403); the real owner signed in via a real login accepts, the membership activates and the password/name are untouched; a used link cannot be replayed and an expired one is refused; a password-less account with an active membership elsewhere is a 409 and stays password-less; a brand-new invitee still gets a password and name with nobody signed in; an admin cannot reset (403) the password of an account that also belongs to another school but can still reset a teammate who belongs only to their school; `POST /users` with an existing email (even upper-cased) is a 409 that leaks no name and attaches nothing. Run against the pre-fix code, 8 of the 9 fail (verified).

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/pages/AcceptInvite.test.tsx src/pages/Login.test.tsx
```

**Pass looks like:** `AcceptInvite.test.tsx` - for an existing account the page shows "You already have an account. Sign in to join this school." with no password/name fields; **Sign in to join** goes to `/login` with the invite link (token included) as the return target; signed in as the invited email (any letter case) **Join this school** calls accept with the token only; signed in as a different account shows the mismatch and **Sign out** with no join button; nothing actionable while the session is loading; the server's refusal is shown. The brand-new-invitee tests are unchanged except for the auth mock. `Login.test.tsx` - sign-in returns to the previous page **with its query string** and still handles a plain path and no `from`.

---

### 2.83 Notification routes are scoped to the caller's school and role-gated (fix/notifications-tenant-scoping-and-roles)

Every `/notifications` route is role-gated per route; processing, retrying and marking a queued email only ever touch the caller's own school's rows. See `docs/ARCHITECTURE.md` §54.

**Backend (mocked DB, real Express app):**
```bash
cd backend
npx vitest run src/__tests__/notificationRoutesTenantScoping.test.ts src/__tests__/lessonBookingNotificationQueue.test.ts src/__tests__/lessonReviewTransitions.test.ts src/__tests__/notificationProcessorEmailDates.test.ts
```

**Pass looks like:** `notificationRoutesTenantScoping.test.ts` (11 tests) - an instructor gets 403 on `GET /queue`, `GET /history`, `POST /process`, `POST /:id/retry` and `POST /test`, and no service or queue query runs; staff get 200 on `/queue` (scoped to their tenant) and `/process` (`processQueue` is called once with the caller's tenant id and the pending-rows SQL filters `WHERE tenant_id = $1`), and 403 on retry and test; `POST /notifications/not-a-uuid/retry` is a 400 before any query; retrying a notification id that belongs to another school is a 404 `Notification not found`, the lookup is bound to `[id, callerTenantId]`, and no UPDATE is issued. `lessonBookingNotificationQueue.test.ts` - `/history` still returns 200 for an admin (now with the `requireRole` membership lookup mocked first), and the booking-email lookups read `WHERE id = $1 AND tenant_id = $2` with the tenant id bound. `lessonReviewTransitions.test.ts` - the cancellation-email lookups are tenant-scoped the same way.

**Backend (real-DB, new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/notificationTenantScopingRealDb.integration.test.ts
```

**Pass looks like** (3 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` against that database first; two fake schools, SMTP mocked): `processQueue(A)` sends only A's due email and marks it `sent`, while B's due row is byte-identical afterwards (compared as `row_to_json`); retrying B's notification id as school A rejects with a 404 and B's row is unchanged with no email sent; `markNotificationSent`/`markNotificationFailed` called with the wrong tenant change nothing, and the same calls with B's own tenant do update it (pending/1 attempt, then sent/2 attempts). Run against the pre-fix code, all 3 fail (verified), along with 10 of the 11 route tests (the staff-on-`/queue` case is a positive control that passed before too) and the 3 new lookup/membership assertions in the updated files.

**Windows note:** run Vitest from a path with an **uppercase** drive letter (`cd C:/Users/...`). From a lowercase `c:/...` working directory every file fails at load with `TypeError: Cannot read properties of undefined (reading 'config')` (the setup file's `dotenv` import resolves twice) - an environment issue, not a test failure.

---

### 2.84 Go-live scripts store and print UTC (fix/go-live-bootstrap)

`npm run signup:invite` and `npm run bootstrap:tenant` connect with a UTC session like the app, and the CLI prints UTC text. See `docs/ARCHITECTURE.md` §55; the full go-live procedure is `docs/OPERATIONS.md` §7.

**Backend (mocked):**
```bash
cd backend
npx vitest run src/__tests__/signupInviteCli.test.ts
```

**Pass looks like:** the existing generate/list/revoke cases, plus: `listCodes` formats `created_at`/`expires_at`/`used_at`/`revoked_at` with `to_char(..., 'YYYY-MM-DD"T"HH24:MI:SS"Z"')` and decides status with `expires_at > NOW()`; `buildCliClientConfig` returns the five `DB_*` settings with `options: '-c timezone=UTC'`; `scriptClientConfig` does the same and `bootstrap-first-tenant.js` connects through it (no inline `new Client({...})`).

**Backend (real-DB, new file):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/goLiveScriptsUtcRealDb.integration.test.ts
```

**Pass looks like** (3 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` first): with `PGOPTIONS` forcing a Pacific default for any connection that sets no options (the file first checks the simulation really yields `America/Los_Angeles`), a generated 3-day code stores `created_at` = UTC now and `expires_at` = UTC now + 3 days (within a minute) and prints that same value; `list` shows a code that expired 2 hours ago as `expired` and prints UTC ISO strings; a school created through the bootstrap's connection settings has UTC `tenants.created_at`, `tenant_settings.onboarding_completed_at` and `users.created_at`. With the UTC option removed from both configs, these 3 plus the 2 connection-setting unit tests fail (480 minutes off on a Pacific simulation; an expired code listed as `active`).

**Manual end-to-end (the go-live dry run, local throwaway database only):** create an empty database, `npm run build`, `npm run migrate` twice (8 applied, then 0), `npm run bootstrap:tenant` with fake `TENANT_*`/`OWNER_*` values (the password prompt needs a real terminal), start the backend against that database on a spare port and log in as the owner (200; wrong password 401), then `npm run signup:invite -- generate`, use the code on `POST /signup` (201; reuse 400), and `list` (shows `used`, UTC times).

---

### 2.85 Health check, instructor-hours writes, migration runner UTC (fix/health-check-and-small-fixes)

See `docs/ARCHITECTURE.md` §56.

**Backend (mocked + real-DB):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/healthCheck.test.ts src/__tests__/availabilityWritesRealDb.integration.test.ts src/__tests__/migrationRunnerUtcRealDb.integration.test.ts
```

**Pass looks like** (8 tests; the two real-DB files are explicit no-ops without `TEST_DATABASE_URL`; run `npm run migrate` against that database first): `GET /health` answers 200 with `database: "healthy"` after exactly one `SELECT 1` (no lookup of `users` or the demo account), and 503 with `database: "unreachable"` when the query fails, without echoing the error. Against the real migrated database, `POST /availability/instructor/:id` returns 201 and stores the slot (a `notes` field is ignored), `PUT /availability/:id` returns 200 and stores the change, a `notes`-only `PUT` is a 400 "No fields to update" (not a 500), and `POST /availability/instructor/:id/schedule` returns 200 with exactly the new days active. The migration runner's source sets `options: '-c timezone=UTC'`, and the real runner, run against a new throwaway database it creates and drops (needs CREATE DATABASE permission) with `PGOPTIONS` simulating a Pacific-default server, records every migration with `applied_at` within minutes of UTC now. Against the pre-fix code all 8 fail (verified): the hours calls with 500, `/health` with 200 while the database is down, the runner 480 minutes off.

**Manual:** with the backend running, open `http://localhost:4000/health` - expect `"database": "healthy"` and HTTP 200. Stop Postgres (or point `DB_PORT` at a closed port) and reload - expect HTTP 503 and `"database": "unreachable"`.

---

### 2.86 Instructor-hours routes: role gates and all-or-nothing schedule replace (fix/availability-roles-and-transaction)

See `docs/ARCHITECTURE.md` §57. No instructor-role screen reads or edits hours, so all seven hours routes are owner/admin/staff only.

**Backend (mocked + real-DB):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/availabilityRoutesRoles.test.ts src/__tests__/availabilityScheduleTransactionRealDb.integration.test.ts
```

**Pass looks like:** `availabilityRoutesRoles.test.ts` (45 tests) - for each of `GET /availability/all`, `GET`/`POST /availability/instructor/:id`, `POST .../schedule`, `PUT .../week`, `PUT`/`DELETE /availability/:id`: an instructor gets 403 for another instructor's hours **and** for their own, a viewer gets 403, and no service function runs; owner, admin and staff each get the route's success status (200, or 201 for create); a stale instructor JWT whose membership is now staff is allowed; a malformed id is 400 for an admin; a route outside the hours gate (the settings read - originally the time-off read, gated later in §2.87) is not role-gated. `availabilityScheduleTransactionRealDb.integration.test.ts` (4 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` first) - with two existing slots, a replace whose second entry has start time `25:99` fails and the original two slots are still active and unchanged with no extra rows, both via the service and via the real HTTP route as an admin; a valid replace leaves exactly the new slots active; 25 failing replaces then a normal read still answers (no leaked connections). Against the pre-fix code 24 fail (all 21 "403" cases and 3 of the 4 real-DB cases - the old code wipes the hours).

**Manual:** sign in as an instructor and confirm My Today / My Students / My Profile work as before (they never call hours routes). Sign in as staff and confirm Scheduling → instructor → Availability → **Save Week** still saves.

---

### 2.87 Scheduling settings and time-off gates, and time validation (fix/availability-remaining-gates)

See `docs/ARCHITECTURE.md` §58.

**Backend (mocked + real-DB):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/availabilityRemainingGates.test.ts src/__tests__/availabilityRemainingGatesRealDb.integration.test.ts src/__tests__/availabilityRoutesRoles.test.ts
```

**Pass looks like:** `availabilityRemainingGates.test.ts` - `PUT /availability/settings` is 403 for instructor, staff and viewer and 200 for owner and admin (including the onboarding wizard's `{ bufferTimeBetweenLessons }` save); `GET /availability/settings` is 200 for every role; the four time-off routes are 403 for instructor and viewer and succeed for owner/admin/staff; every time-carrying write (create/update slot, replace schedule, save week, create/update time off) answers 400 `Invalid time for <field>. Use 24-hour HH:MM, for example 09:30.` for `25:99`, `abc`, `12:60`, `9.30`, `930`, `24:00` without reaching the service, and succeeds for `09:30`, `9:30`, `23:59:59`; `''` on create-time-off still works, `''` on update is a 400 mentioning `send null`, `null` clears; a schedule entry missing a time, a non-list `schedule` and a non-object `days` entry are 400; a non-working week day's leftover times are ignored; an instructor gets 403 (not 400) even with a bad time. `availabilityRemainingGatesRealDb.integration.test.ts` (3 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` first) - a new mid-onboarding school's owner saves settings (stored), its staff get 403 (unchanged) but can read, and time off with `25:99` is a 400 with no row while a valid one is stored (reason must be an allowed code such as `personal`). With the change reverted, 75 fail.

**Manual:** as the owner of a new school, finish the onboarding wizard's defaults step - it saves. As staff, Settings is not reachable (unchanged) and the Scheduling page's Time Off list still loads. As an instructor, My Today / My Students / My Profile work as before.

**Known issue at the time (since fixed, see §2.88):** the Time Off form's free-text **Reason** only saved when it was exactly one of the allowed lowercase codes.

---

### 2.88 Time-off Reason dropdown and server-side reason check (fix/time-off-reason-dropdown)

See `docs/ARCHITECTURE.md` §59.

**Backend (mocked + real-DB):**
```bash
cd backend
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/timeOffReasons.test.ts src/__tests__/timeOffReasonsRealDb.integration.test.ts
```

**Pass looks like:** `timeOffReasons.test.ts` - the backend list is exactly `vacation, sick, personal, training, maintenance, holiday, other` and equals the values in `frontend/src/utils/timeOffReasons.ts`; creating time off accepts each (201) and answers `Invalid reason. Choose one of: vacation, sick, personal, training, maintenance, holiday, other.` (400, nothing saved) for `Vacation`, `Sick leave`, `''`, `null`, a number or no reason; `" vacation "` is saved as `vacation`; updating with only `isApproved` still works, each code is accepted, `Vacation`/`Sick leave`/`''`/`null` are 400. `timeOffReasonsRealDb.integration.test.ts` (3 tests, explicit no-op without `TEST_DATABASE_URL`; run `npm run migrate` first) - every code saves and is stored as sent, `pg_constraint` shows the CHECK allows exactly the list, and the free-text values are 400 with nothing stored. With the change reverted, 13 fail.

**Frontend (mocked, jsdom):**
```bash
cd frontend
npx vitest run src/components/scheduling/TimeOffManager.test.tsx
```

**Pass looks like** (19 tests): Reason is a labelled, required dropdown starting on "Choose a reason" (disabled) followed by Vacation, Sick, Personal, Training, Vehicle maintenance, Holiday, Other; choosing each sends its lowercase value; Submit with no choice sends nothing (browser validation), and a direct form submit shows "Please choose a reason for the time off."; a server rejection message is shown; stored values show their labels. With the change reverted, 18 fail.

**Playwright screenshots (light + dark, desktop 1280x800 + phone 390x844; local scratch stack with the fake seed data only):**
```powershell
# 1. a scratch database + a backend/frontend pointed at it (never a shared database)
cd backend
$env:DB_NAME='bdp_reasons_shots'; node database/run-all-migrations.js; node database/run-seed.js
npm run build
$env:PORT='4100'; $env:ALLOWED_ORIGINS='http://localhost:5273'; $env:FRONTEND_URL='http://localhost:5273'
node dist/index.js                           # leave running
# 2. in another terminal
cd frontend
$env:VITE_API_URL='http://127.0.0.1:4100/api/v1'; npx vite --port 5273 --strictPort   # leave running
# 3. in a third
cd frontend
$env:E2E_BASE_URL='http://localhost:5273'; $env:E2E_API_URL='http://127.0.0.1:4100/api/v1'
npx playwright test time-off-reason-dropdown
```

**Pass looks like:** 4 tests pass (each run adds one fake time-off row). Screenshots in `frontend/e2e-screenshots/__screenshots__/time-off-reason-{form,saved}-{desktop,phone}-{light,dark}.png` show the dropdown readable in both themes and the saved row labelled "Vehicle maintenance". (Regenerated in §2.89: the saved row now shows the entered dates, e.g. Sep 1, 2099 - Sep 2, 2099; the first set showed them a day early.)

**Manual:** Scheduling → pick an instructor → Time Off → **+ Request Time Off**. Reason starts on "Choose a reason"; Submit without choosing is blocked; choose "Vehicle maintenance" and submit - the row appears with that label.

---

### 2.89 Time-off dates show the day that was entered, in every time zone (fix/time-off-date-display)

See `docs/ARCHITECTURE.md` §60 (and §46 for the frontend-wide audit).

**Frontend (mocked, jsdom) - run in both zones:**
```powershell
cd frontend
foreach ($tz in 'America/Los_Angeles','Pacific/Auckland') {
  $env:TZ = $tz
  npx vitest run src/components/scheduling/TimeOffManager src/__tests__/noBrowserLocalDateDerivation.test.ts
}
```

**Pass looks like:** in both zones, `TimeOffManager.hostileClock.test.tsx` (10 tests; it also switches the zone itself per block and first asserts the switch is real - UTC midnight Sep 1 is the 31st in Los Angeles and the 1st in Auckland) shows time off entered as Sep 1-2 as **"Sep 1, 2099" / "Sep 2, 2099"** (never "Aug 31"), from the API's `"2099-09-01T00:00:00.000Z"` shape and from a plain `2099-09-01`; Jan 1 / Dec 31 stay on their day; rows sort newest-first (Sep 3, Sep 2, Sep 1). `TimeOffManager.test.tsx` (§2.88) still passes, and the structural scan now includes `TimeOffManager.tsx` with no allowlisted lines. With the old `TimeOffManager.tsx`, the 4 Los Angeles display/sort tests fail showing `Aug 31, 2099 / Sep 1, 2099`; the Auckland ones pass either way (east of UTC the old code happened to be right).

**Manual:** with your computer's time zone set to a US zone, Scheduling → pick an instructor → Time Off → add Sep 1-2 (any year, any reason) → the row shows Sep 1 to Sep 2.

---

### 2.90 Date decisions: age, permit expiry, day-count alerts, "this month", archive months (fix/date-decisions)

See `docs/ARCHITECTURE.md` §61.

**Frontend (mocked, jsdom) - run in each zone:**
```powershell
cd frontend
foreach ($tz in 'America/Los_Angeles','Pacific/Auckland','UTC') {
  $env:TZ = $tz
  npx vitest run src/__tests__/dateDecisions.hostileClock.test.tsx src/utils/studentStatus.test.ts src/utils/studentStatus.hostileClock.test.ts src/utils/turning18.test.ts src/__tests__/noBrowserLocalDateDerivation.test.ts
}
```

**Pass looks like:** `dateDecisions.hostileClock.test.tsx` (28 tests; it also switches between Los Angeles and Auckland itself and fakes only `Date` to the school's day) - a student born 2008-12-02 is 17 on 2026-12-01 and 18 on 2026-12-02, with the turning-18 alert off then on; an unknown school today gives no age; Feb 29 counts from Mar 1; a permit expiring 2026-12-01 is not flagged on Dec 1 and is "Permit expired - urgent" on Dec 2; a cancelled lesson 14 days ago is flagged ("Cancelled lesson 14 days ago") and 15 days ago is not; a last completed lesson 13 days ago is not flagged and 14 days ago is ("14 days since last lesson"); 60 days since the last lesson is Needs Attention and 61 is Inactive ("No activity for 61 days"); enrolled 7 days ago with no lessons is not flagged and 8 days ago is; the Instructors page's "Lessons This Month" for September counts Sep 1 and Sep 30 but not Aug 31 (shows **2**); the Archive's Sealed tab shows September records under **September** and August records under **August**. The other files still pass in every zone, and the structural scan covers the newly added files. With the five source files reverted, 16 fail - in Los Angeles at least one edge per fix; the day-13/14 gap edge fails in Auckland.

**Manual (computer set to a US time zone):** a student whose birthday is tomorrow shows as a minor today; a student with a permit expiring today is not flagged "Permit expired"; Instructors → "Lessons This Month" includes a completed lesson dated the 1st; Archive → Sealed Archive shows each month's records under that month's name.

---

### 2.91 Display-only date fixes: next-lesson chip, DE completion, hire dates, void default, last payment (fix/date-display)

See `docs/ARCHITECTURE.md` §62.

**Frontend (mocked, jsdom) - run in each zone:**
```powershell
cd frontend
foreach ($tz in 'America/Los_Angeles','Pacific/Auckland','UTC') {
  $env:TZ = $tz
  npx vitest run src/components/payments/PaymentModal.test.tsx src/components/students/StudentModal.test.tsx src/pages/Instructors.test.tsx src/pages/Certificates.test.tsx src/pages/Payments.test.tsx src/__tests__/noBrowserLocalDateDerivation.test.ts
}
```

**Pass looks like:** every existing test in those files still passes, plus the `(fix/date-display)` blocks (24 tests; each switches between Los Angeles and Auckland itself and first proves the switch): the Record Payment "Next lesson" chip for a Sep 1 lesson reads **"Next lesson (Sep 1)"** (ISO and plain date input); the student record reads **"Completed on Sep 1, 2026 - Acme Driving School"**; Instructors shows **"Hired 9/1/2020"**; Certificates' **Record void** form defaults its Date to **2026-09-01** (the school's today) even with the browser clock pinned to 7pm Sep 1 in Los Angeles / 9am Sep 1 in Auckland, when the browser's UTC date is Sep 2 / Aug 31; Payments shows a payment created at 7:30pm Pacific on Aug 17 as **8/17/2026**. With the five screen files reverted, 8 fail (all Los Angeles cases; in Auckland the void default and last payment). Separately, an instructor with no hire date shows no "Hired" line and the page still renders (1 test; on main it shows "Hired Invalid Date").

**Manual (computer set to a US time zone):** Record Payment for a student with a lesson booked on the 1st shows "Next lesson (... 1)"; an instructor's hire date and a student's external DE completion date show the day entered; after 5pm, Certificates → Record void shows today's date, not tomorrow's; a payment recorded this evening shows today's date under "Last payment".

### 2.92 Mobile scroll model: one scroll area, no stuck scrolling (fix/mobile-scroll)

See `docs/ARCHITECTURE.md` §63.

**Automated:**
```powershell
cd frontend
npx vitest run src/components/layout/scrollModel.test.tsx
```
**Pass looks like:** 5 tests.
- **Layouts (4 tests):** for AppLayout and InstructorLayout, the shell is `fixed inset-0` (never `h-screen`/`100vh`) and `<main>` is `overflow-y-auto overscroll-contain`. All 4 fail on the old `h-screen` layouts.

  The bare pair never works: Tailwind emits `.max-h-[90vh]` after `.max-h-[90dvh]`, so 90vh always wins. To check the built CSS, run `npm run build`, then search `dist/assets/*.css`. The `.max-h-\[90vh\]{max-height:90vh}` rule must come before `@supports (height:100dvh){...max-height:90dvh}`.

**Phone check (local only, never production):**
1. Make a throwaway local database: create it, then run `npm run migrate` and `node database/run-seed.js` with `DB_NAME=<throwaway>`.
2. Start the backend from `backend/`:
   ```bash
   DB_NAME=<throwaway> PORT=4100 ALLOWED_ORIGINS=http://<LAN-IP>:5273 FRONTEND_URL=http://<LAN-IP>:5273 node dist/index.js
   ```
3. Start the frontend from `frontend/`:
   ```bash
   VITE_API_URL=http://<LAN-IP>:4100/api/v1 npx vite --host --port 5273
   ```
4. On a phone on the same Wi-Fi, open `http://<LAN-IP>:5273`. Sign in with the seed's fake admin, or with a seed instructor for the instructor layout.

Then try on iPhone (Safari and Brave) and on Android. Check these screens:
- Students list
- a long student record popup
- Payments table
- Lessons calendar and day view
- Smart Booking
- the side menu
- Login
- Accept invite

On each one:
- Scroll top to bottom several times. A swipe should never stall partway.
- Start swipes on tables and inside popups. A popup scrolls only itself, and the page behind it doesn't move.
- Rotate the phone once.
- Check that the last item on each page can be reached above the browser toolbar.

Afterwards, stop both servers, drop the throwaway database, and confirm ports 4100 and 5273 are free.

**Result (2026-12-02, Rob, iPhone, Safari and Brave): passed.**
- Every screen on the list scrolls properly, with no stuck swipes.
- Swipes starting on tables, including Payments, don't stick sideways, so the `overflow-x-auto` table wrappers were left unchanged. (Since §2.155 they also have `overscroll-x-contain`.)
- No Android phone was tested.

### 2.93 Login sessions: 12-hour tokens, sign out everywhere (fix/session-tokens)

See `docs/ARCHITECTURE.md` §64.

**Backend, real database.** Use a throwaway local Postgres set to UTC, with `npm run migrate` applied first (including `009_user_token_version.sql`):
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/sessionTokensRealDb.integration.test.ts src/__tests__/sessionTokenLifetime.test.ts
```
**Pass looks like:** 21 tests.

`sessionTokensRealDb` (15 tests):
- Every issued token carries `tv` = the user's `token_version`.
- A token signed 13h ago with a 12h life gets 401, and the same token minted now works.
- A token without `tv` gets 401.
- **Logout:** after logout, both of the user's tokens (two "devices") get 401, including on tenant data (`/students`). A fresh HTTP login works.
- **Password change:**
  - A wrong current password is a 401 "Current password is incorrect" and cancels nothing.
  - A real change makes both old tokens 401. The `data.token` in the response works, the old password no longer logs in, and the new one does.
- **Admin password reset:** the member gets 401 and the admin keeps working.
- **Deactivate:** `PATCH {status:'suspended'}` gives the member 401 and the admin keeps working. `users.status = 'inactive'` also gives 401.
- **Membership removed directly in the database:** that school's token gets 401, and a token for their other school still works.
- **Removed through the API:** all their tokens get 401, and signing in again lands in their remaining school.
- **Admin downgraded to instructor directly in the database:** the same token gets 403 on `GET /users`, and `GET /instructors` drops `driversLicenseNumber` (the instructor view), so `req.user.role` came from the database. `/auth/me` says instructor.
- **Role changed through the API:** the member gets 401. The admin making the change keeps working, and the admin's `token_version` is still 0.
- **Re-sending the same role/active status** signs nobody out.
- **Cross-tenant:** a validly signed token for a school the user isn't in gets 401 on `/auth/me` and `/students`, never data.
- **Accept-invite (optionalAuthenticate)** with a cancelled token is answered by the route as signed out ("Sign in to join this school"), not refused by the middleware. With a good token it is accepted. A brand-new invitee holding a cancelled token can still accept.

`sessionTokenLifetime` (6 tests):
- With `JWT_EXPIRE` unset, a token is good at 11h59m and refused at 12h01m.
- authenticate takes role/instructorId from the session lookup.
- A refused session and a bad signature both get the generic 401.
- A database failure is a 500, not a 401.
- optionalAuthenticate never rejects.

**Proof:** with the database check taken out of `authenticate` and the default put back to `7d`, **16 of these 21 fail**.

**Frontend:**
```bash
cd frontend
npx vitest run src/api/client.sessionEnded.test.ts src/api/auth.test.ts src/contexts/AuthContext.test.tsx src/pages/Login.sessionEnded.test.tsx
```
**Pass looks like:**
- **API client:** a refused token clears credentials, signs the tab out and sets the login notice. A wrong current password on change-password clears nothing. Login and logout 401s, and 401s for requests with no token, set no notice.
- **Change password:** stores the fresh token, and keeps the old one if the server sends none.
- **Logout:** calls the API while the token is still stored, clears storage even when the API fails, and clears a leftover notice.
- **Session-ended event:** signs the user out at once.
- **Login page:** shows "Your session ended. Please sign in again." once after a 401 sign-out, not on an ordinary visit, and hides it when the user submits.
- **Proof:** with main's `client.ts`, `auth.ts`, `AuthContext.tsx` and `Login.tsx`, 8 fail.

**Fake-database tests:** files that `vi.mock('../config/database')` get a token-trusting session check from `src/__tests__/setup.ts`. Their queued mock answers stay in order, and they behave as before. A new real-database test needs nothing extra. A hand-signed token in one must include `tv: 0` for a freshly inserted user.

**Manual check (local only, never production):**
1. Sign in as the same user on a phone and on a PC.
2. Log out on the phone.
3. On the PC, click anything that loads data. The PC is sent to the login page with "Your session ended. Please sign in again."
4. Sign in again on both.
5. Change the password on the PC. The PC stays signed in, and the phone's next action signs it out with the same message.
6. As an owner, suspend or remove a team member who is signed in elsewhere. Their next action signs them out.

### 2.94 Local test environment: `npm run local-env` (chore/local-test-env)

One command starts a complete **local** copy of the app with fake data rich enough to test every feature, on this PC and on phones on the same Wi-Fi. It never touches production: every seeding step refuses a database that is not on this computer.

**Before the first run:** Postgres is running locally, `backend/.env` has your local `DB_HOST`/`DB_USER`/`DB_PASSWORD`, and `npm ci` has been run in `backend` and `frontend`.

**Commands (from `backend/`):**

| Command | What it does |
|---|---|
| `npm run local-env` | **Fresh every time.** Drops and recreates the `bdp_local_test` database, runs all migrations, loads the standard seed and then the full fake data (`src/scripts/seedLocalTestData.ts`), builds the backend, and starts the backend (port 4100) and frontend (port 5273). Prints the URL, every login, and the team-invite and school-signup links. |
| `npm run local-env -- --keep` | Reuses `bdp_local_test` and everything you changed in it. Migrations still run (safe to repeat) and nothing is re-seeded. Prints the same logins and links as the run that created it. |
| `npm run local-env -- --stop` | Stops servers left running by an earlier run (for example if its window was killed). |
| `npm run local-env -- --clean` | Drops `bdp_local_test` and exits. |

Press **Ctrl+C** to stop both servers. The database is kept, so `--keep` can reuse it.

**Safety:**
- **Local databases only.** It refuses unless `DB_HOST` is localhost, 127.0.0.1 or ::1, `NODE_ENV` is not `production`, and the database name starts with `bdp_local_`. `npm run seed` and the full-data script refuse the first two on their own (`database/seedGuard.js`). Each refusal prints a clear message and exits non-zero before connecting.
- **Your files are not edited.** Settings are overridden for its own run only: `DB_NAME`, `PORT`, `ALLOWED_ORIGINS`, `FRONTEND_URL`, `JWT_EXPIRE=12h` and `NODE_ENV=development`. Your `.env` files are never changed.
- **Email and SMS are off.** Every `SMTP_*` and `TWILIO_*` setting is blanked, and `SMTP_HOST` points at this computer's closed port 9. (A blank host would fall back to smtp.gmail.com.) So no message can leave the machine. The backend prints `Email: OFF - SMTP_USER/SMTP_PASS are not set, so no email will be sent.` at startup. Booking still queues notifications (visible in the app); they just never send.
- **All data is fake.** Emails are `@example.com`, and phones are 555 numbers.

**Logins** (printed by the command):

| Role | Email | Password | School / notes |
|---|---|---|---|
| Admin | `admin@example.com` | `AdminPassword123!` | Budget Driving School |
| Owner | `owner@example.com` | `LocalTest123!` | Budget Driving School |
| Staff | `staff@example.com` | `LocalTest123!` | Budget Driving School |
| Viewer | `viewer@example.com` | `LocalTest123!` | Budget Driving School |
| Instructor | `marcus.webb@example.com` | `InstructorPass123!` | Instructor A. License expires in 20 days. |
| Instructor | `renee.okafor@example.com` | `InstructorPass123!` | Instructor B. License expired 10 days ago. Vacation in 2 weeks. |
| Instructor | `devon.ashby@example.com` | `InstructorPass123!` | Instructor C. Classroom (driver education) teacher. Was off sick yesterday. |
| Staff in 2 schools | `two.schools@example.com` | `LocalTest123!` | Belongs to both schools. Signs in to Budget Driving School (the oldest membership). |
| Owner, 2nd school | `coastline.owner@example.com` | `LocalTest123!` | Coastline Driving Academy. Starts in the onboarding wizard. |

Also printed:
- the **team invite link** (`new.hire@example.com`, staff);
- a one-use **new-school signup link** (`/signup#code=...`).

**Coverage checklist (feature, then the account or student that exercises it):**

| Feature | Use |
|---|---|
| Role-based menus and permissions | Sign in as each role above. A viewer and an instructor see less. Instructors get the My Schedule / My Students / My Profile layout. |
| Team: invite, accept, roles, suspend, remove, reset password | Owner or admin → Team. The pending invite is `new.hire@example.com`, and the printed invite link accepts it. |
| Sign out everywhere / session ended (§2.93) | Any login on a phone and a PC. |
| New-school signup and onboarding wizard | The printed signup link, or `coastline.owner@example.com` |
| Cross-school isolation | `coastline.owner@example.com` sees only Coastline's 1 student. `two.schools@example.com` is in both schools. |
| Today's schedule / My Schedule | Ava Mitchell and Marcus Lee have lessons **today** (weekdays only, because the seed instructors work Mon–Fri) |
| Upcoming lessons, booking, Smart Booking | Ava Mitchell, Mia Torres, Priya Anand, Jordan Vance; Olivia Martin and Benjamin Hayes (next week) |
| Ready to book (no upcoming lesson) | Marcus Lee (after today), Leo Whitfield |
| Completed / cancelled / no-show lessons | Nora Quinn (2 completed, 1 cancelled); Diego Fuentes and Priya Anand (no-show) |
| No-show fee flags ($50 outstanding) | Diego Fuentes, Priya Anand |
| Minor without a guardian (needs attention) | Chloe Ramirez, Owen Castillo |
| Guardians; siblings sharing a guardian | Most minors. Victoria and Penelope Simmons share one guardian. |
| Turning 18 soon | Theo Grant (in 10 days) |
| Learner permit expiring / expired | Priya Shah (expires in 20 days); Amelia Price and Ella Wallace (expired) |
| Behind-the-wheel completed | With a certificate: Ethan Brooks, Ruby Sandoval. Without one: Naomi Frasier (adult). |
| Withdrawn | Julian Ortiz, Caleb Nguyen, Benjamin Hayes (original enrollment) |
| Classroom driver education: cohorts, attendance, make-ups | Weekday Cohort A: Noah Kim (2/4), Emma Castillo (4/4, awaiting certificate), Isabella Ruiz (completed + certificate), Mason Perry (missed day 4, needs a make-up). Devon's Cohort: Zoe Anderson. Not in a cohort: Lily Nakamura. |
| Online driver education | Aiden Foster (12 h, in progress), Grace Bennett (completed, awaiting certificate), Lucas Ferreira (completed + certificate) |
| Dual program / DE discount | Olivia Martin (internal DE, discount applies), Benjamin Hayes (external DE, no discount), Charlotte Reed (both completed, both certificates), Henry Coleman (BTW + DE in progress) |
| Certificates: worklists, issued log, void | Emma Castillo and Grace Bennett are ready to issue. 6 issued. Serial `LT-VOID-0001` is a voided blank. |
| Archive, archive worklist, hold | Archived: Ella Wallace (permit expired), Jack Sullivan (DE completed last year) - each pays what is owed first, since archiving needs a settled balance (§2.99). Held: Amelia Price. |
| Dropped students, Balance box, Refund credit, Credits to refund (§2.99) | Paige Prepaid (prepaid $120 cash + $80 Zelle, dropped before any lesson: $200 credit to refund). Owen Owes (2 completed lessons, $50 paid, dropped: still owes, Write off offered). Both show under the **Dropped** chip and on Archive as "waiting on a refund" / "waiting on an unpaid balance". |
| Payments: methods, balances, history | Cash, credit, debit, check, Zelle and Venmo across students. Unpaid: Samuel Ward, Layla Cook. Partial: Victoria Simmons. |
| Payment arrangement | Samuel Ward ("Pays $50 every other Friday") |
| Refund / voided payment | Ryan Fisher ($50 refund on $300); Layla Cook (one duplicate payment voided) |
| Instructor license alerts | Marcus Webb (expiring), Renee Okafor (expired) |
| Instructor time off | Renee Okafor (vacation in 2 weeks), Devon Ashby (sick yesterday) |
| Availability, service areas, vehicles | Standard seed: 3 instructors Mon–Fri 9–5 (Devon also Saturdays), 3 vehicles |
| Notification history | Bookings made by the data script queue notifications (never sent) |

**Cannot be fully tested locally:**
- Google Calendar sync (needs real Google OAuth credentials).
- Real email and SMS delivery (deliberately off).
- The blockchain/treasury features (disabled by design, so their routes return 501).
- Railway-specific behavior.

**Pass looks like:** the command ends with the **LOCAL TEST ENVIRONMENT IS RUNNING** box.
- Every printed login signs in, with the role shown above.
- The invite link opens the accept-invite form for `new.hire@example.com`, and the signup link opens the signup form with a valid code.
- `--keep` reuses the data (no re-seed) and prints the same logins.

**Automated:** `backend/src/__tests__/seedGuard.test.ts` (11 tests).
- The guard allows localhost, 127.0.0.1, ::1 and an unset host, and refuses non-local hosts and `NODE_ENV=production`. The `bdp_local_` prefix is enforced when required.
- `npm run seed`, the full-data script and `npm run local-env` are each started as real processes against `DB_HOST=db.invalid` and against `NODE_ENV=production`. Each exits non-zero with **REFUSED** before connecting.
- The process tests also point at a closed port and a database that doesn't exist, so even a missing guard could never write anything.
- With main's unguarded `run-seed.js`, its 2 process tests fail.
- `isEmailConfigured` drives the "Email: OFF" line. It needs host, user and password (see §2.95).

#### Browser specs (chore/one-browser-config)

`frontend/e2e-screenshots/` has the Playwright specs, `frontend/playwright.config.ts` is their only config. They run by hand, not in CI, with `npm run local-env` running. From `frontend/`:

```bash
npx playwright test student-menu --trace off          # one spec, by a part of its name
npx playwright test payments --trace off              # every spec with "payments" in its name
npx playwright test --project booking-phone           # one project; most are named after their spec
npx playwright test --list                            # what there is
```

- `E2E_CHROMIUM=/path/to/chrome` uses that browser instead of Playwright's download. `E2E_BASE_URL` is another address than `http://localhost:5273`. Specs that look in the database want `E2E_DB_URL` or `PGPASSWORD`.
- Many specs **write**: start **each spec** on a fresh copy (one after the other on the same copy, about five of them fail on each other's students), and first load the spec's own `*-fill.sql` where its header says so.
- `roles-model` needs the clock of Los Angeles after 9 AM, `collect-for-colleague` before 9 PM: a lesson of today must have started, or not yet.
- A new spec that signs in by itself gets a line in `SPECS` in the config. Without one it is in `signed-in`, which signs in once as the admin.

**Not all green yet** (December 31, each on a fresh copy, in Chromium):

| Spec | What fails |
|---|---|
| `side-by-side` | 9 of 17: a link to a lesson is 22px high, under 44 |
| `fit-the-screen` | 2 of 50: a month of 4 weeks scrolls 2 to 20px at 1280x593 |
| `home-phone` | the long names at 320px scroll sideways |
| `my-look`, `only-a-person`, `forms-leaving`, `booking-phone`, `certificate-inventory` | 1 test each |
| `instructor-access` | the phone's Home, where it looks for the old buttons; 7 tests after it don't run |
| `number-cards` (the tests that write) and `roles-model` | want a lesson of today that has started |
| `signup-onboarding-e2e` | wants its own database `e2e_signup_test`, not `npm run local-env` |

**Gone, because they failed on main and looked at a screen that is gone.** Older sections still tell what they showed.

| Spec | Failed on | Covered now by |
|---|---|---|
| `audit-column-and-lessons-row` | the History column of the old Students table | `new-lessons.spec` (List), `side-by-side.spec` |
| `balance-placement` | the old window of a student; the student page took its place (§108) | `BalanceBox.test`, `StudentModal.test`, `student-menu.spec` |
| `certificate-completion-dates` | two evening completions that no fill script makes | §2.134 (backend) and `Certificates.test` |
| `certificates` | a student who is not in the fake data; pictures only | `certificate-inventory.spec`, `Certificates.test` |
| `drop-student-balance-box` | the old window of a student | `BalanceBox.test`, `DropStudentDialog.test`, `student-menu.spec` |
| `instructor-service-areas` | an instructor who is not in the fake data | `only-a-person.spec`, `whoTeaches.test`, `moreWindows.test` |
| `investigation-fixes` | students who are not in the fake data; pictures only | `new-lessons.spec`, `home-phone.spec` |
| `lesson-details-panel` | the old window of a lesson; pictures only | `LessonDetailsPanel.test`, `glass-windows.spec` |
| `lesson-details-panel-v2` | students who are not in the fake data; pictures only | `LessonDetailsPanel.test`, `glass-windows.spec` |
| `lesson-edit-performance-blur` | the old window of a lesson; pictures only | `everyWindow.test`, `tokens.test` |
| `lesson-edit-scroll-trace` | the old window of a lesson; it measured and checked nothing | nothing: it was a measurement |
| `lesson-history-cap` | the old Students table | `LessonHistoryTimeline.test` |
| `lessons-left-edge-flush` | the old Lessons table; pictures only | `new-lessons.spec` (List) |
| `mark-complete-no-reason` | the old Students table; pictures only | `StudentModal.test` |
| `modal-shell-chrome` | the old "Add student" button; pictures only | `fit-the-screen.spec`, `scrollModel.test` |
| `payment-dates-and-cards` | the old card "Collected This Calendar Month"; pictures only | `payments-all-time.spec`, `Payments.test` |
| `payment-form-v2` | the old search box on Payments; pictures only | `PaymentModal.test`, `booking-payment.spec` |
| `payment-history-layout` | a refund without a method, which the server refuses since §73; pictures only | `PaymentHistoryModal.test`, `payments-locked.spec` |
| `payment-receipt` | the old search box on Payments; pictures only | `PaymentReceiptDocument.test`, `PaymentReceiptPrint.test` |
| `payments-actions` | the old search box on Payments; pictures only | `PaymentHistoryModal.test`, `PaymentRowMenu.test` |
| `payments-adjustments` | the old search box on Payments; pictures only | `PaymentHistoryModal.test`, `PaymentArrangementDialog.test`, `approvals.spec` |
| `payments-list-and-history-ux` | a refund without a method, which the server refuses since §73; pictures only | `Payments.test`, `PaymentHistoryModal.test` |
| `ready-to-complete-eligibility` | the old Students table; pictures only | `finish-by-hours.spec` |
| `reset-password-flow` | the button that moved into the menu; and on a development server React starts the reset twice, so its password was sometimes the older one | `TeamSettings.test`, `team-more-actions-menu.spec` |
| `student-completed-status` | the old Students table; pictures only | `side-by-side.spec`, `studentCards.test` |
| `student-dob-optional` | the old "Add student" button and chips | `StudentModal.test` |
| `student-modal-attention-summary` | the old Students table; pictures only | `StudentModal.test`, `side-by-side.spec` |
| `student-record-certificate-date` | three students that no script makes | §2.135 (backend) and `StudentModal.test` |
| `students-status-column` | the old Students table; pictures only | `side-by-side.spec`, `student-menu.spec` |
| `students-top-of-page-colors` | the old chips; pictures only | `number-cards.spec`, `tokens.test` |
| `table-layout-cohesion` | the old Students table; pictures only | `side-by-side.spec` |
| `today-widget-dashboard-lessons-parity` | the old "Today" button with a number; pictures only | `number-cards.spec` |

### 2.95 Email off is safe: no treasury errors, no stale reminders, no Gmail fallback (fix/email-off-safe)

See `docs/ARCHITECTURE.md` §65. No migration (stale rows use the existing `cancelled` status).

**Backend.** Use a throwaway local Postgres set to UTC, with `npm run migrate` applied first:
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/emailOffSafe.test.ts src/__tests__/emailOffSafeRealDb.integration.test.ts
```
**Pass looks like:** 25 tests. Only the SMTP library (`nodemailer`) is mocked. `config/email` runs for real off `SMTP_*` variables, and the database is real.

`emailOffSafe.test.ts` (12 tests):
- With no `SMTP_*` variables the host is `''` (no `smtp.gmail.com` fallback) and email is OFF. Any one of host/user/password missing means OFF; all three means ON. `createEmailTransporter` refuses while off.
- `SMTP_PASSWORD` without `SMTP_PASS` gives exactly one warning naming the rename, never the value. No warning when `SMTP_PASS` is set or neither is. `index.ts` prints the warnings.
- `lessonInviteService` with email off: no lesson lookup, no transport, returns `false`. User and password without a host also sends nothing.
- `treasuryService.createTransaction` with BSV off returns `null` and runs no query.

`emailOffSafeRealDb.integration.test.ts` (13 tests):
- **Email off:**
  - `processQueue` leaves due rows byte-for-byte unchanged (`pending`, `attempt_count` 0), even after 4 runs.
  - `retryNotification` changes nothing and returns `'email_off'`.
  - User and password without a host still builds no transport.
- **Stale (email on):**
  - A pending 24h reminder for a lesson yesterday is never sent: it becomes `cancelled` with `Expired: ...`, no attempt counted.
  - A booking confirmation only 10 minutes late is expired once the lesson has started.
  - A 24h reminder 2 hours late is expired though the lesson is ahead.
  - A current 1h reminder for a lesson 2 hours ahead in Pacific time **is sent**. Read as UTC that lesson would look past, so this proves the school timezone is used.
  - A fresh cancellation notice for a started lesson is sent, and a 2-hour-late one is expired.
  - A manual retry of a stale reminder returns `'expired'` and sends nothing.
- **Treasury:**
  - Booking a $75 lesson with BSV off logs no treasury error.
  - Sending a notification with BSV off logs no treasury error.
  - With BSV on, the fee insert fails (no table) and the row stays `sent` with no error.

**Proof the tests catch the bugs:** with main's versions of the changed source files and these test files, 22 of 25 fail. Each email-off and stale case fails because `sendMail` was actually called (or the row became `sent`). The booking case fails on the logged `relation "treasury_transactions" does not exist`. All 13 real-database tests fail on main. The 3 that pass on main are config cases whose behavior didn't change: `SMTP_USER` missing, `SMTP_PASS` missing, and all three set.

**Updated existing tests:**
- `ledger.test.ts`: `NoopLedgerService.recordTreasurySplit` no longer calls `createTransaction`.
- `seedGuard.test.ts`: a host is now required.
- The `config/email` mocks in five files gained `isEmailConfigured: () => true`.
- `notificationProcessorEmailDates.test.ts` stubs the three `SMTP_*` variables.

### 2.96 Instructor Earnings works without the treasury table (fix/instructor-earnings-no-treasury)

See `docs/ARCHITECTURE.md` §65 ("Instructor earnings").

**Backend.** Use a fresh throwaway local Postgres set to UTC, with `npm run migrate` applied first:
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/instructorEarningsRealDb.integration.test.ts
```
**Pass looks like:** 6 tests. They call the real route through the app, with nothing mocked.
- **Completed lessons only:** $75.00 + $120.50 + $60.00 gives `{ totalLessons: 3, grossEarnings: 255.5, totalFees: 0, netEarnings: 255.5 }`, as numbers. Scheduled, cancelled and no-show lessons (with large costs) are not counted.
- **Date range:** inclusive on both ends, with start only, end only, and an empty range (zeros).
- **No lessons:** an instructor with none gets all zeros.
- **Other school or unknown id:** another school's instructor id gets **404** "Instructor not found" with no data, and so does an unknown id.
- **School B:** its own request sees only its own lesson.

**Proof:** with main's `instructorService.ts`/`instructorController.ts`, all 6 fail with a 500 caused by `relation "treasury_transactions" does not exist`.

**Manual:** on a freshly migrated database (e.g. `npm run local-env`), open `/payments/by-instructor`. **Pass:** it loads, with the lessons taught and their value.

### 2.97 Student delete never destroys records (fix/student-delete-safe)

See `docs/ARCHITECTURE.md` §66.

**Backend, real database.** Use a fresh throwaway local Postgres set to UTC, with `npm run migrate` applied first:
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/studentDeleteRealDb.integration.test.ts
```
**Pass looks like:** 29 tests. Each blocked case counts rows in 15 tables before and after (students, enrollments, lessons, payments, payment adjustments, certificates, DE attendance, cohort membership, fee flags, invoices, payment plans, lesson invites, follow-ups, converted leads, guardian links), and they must be identical.
- **Deleted:** a brand-new student made through `createStudent` (student + its one empty enrollment).
- **Sibling sharing a guardian:** the typo sibling and their link go. The guardian row and the other sibling (with their link) are unchanged.
- **409 `STUDENT_HAS_RECORDS_CANNOT_ARCHIVE`, nothing deleted:**
  - a lesson of each status (completed, scheduled, cancelled, no-show), or lessons plus a payment
  - a payment, or a voided payment (the adjustment is kept too)
  - a void certificate, cohort membership, DE attendance, or a fee flag
  - an enrollment that is withdrawn, reopened, has manual hours, external DE, a payment arrangement, or `inactive` status
  - an invoice, payment plan, follow-up, converted lead, archive hold, archive seal, or lesson invite
- **409 `STUDENT_HAS_RECORDS_CAN_ARCHIVE`:** a completed enrollment with a certificate.
- **404:** another school's student (their rows unchanged), and an unknown id.
- **Lock:** another session inserts a payment and holds it uncommitted. The delete waits (still pending after 300 ms), then returns 409 once that session commits, and the payment and student survive.

**Proof:** with main's `studentService.ts`, 25 of the 29 fail. Lessons, payments, invoices and the rest are erased: the promise resolves instead of rejecting. Certificate, adjustment and converted-lead cases throw a raw foreign-key error instead of a 409. The 4 that pass on main are the deletable, sibling and 404 cases. On `npm run local-env` with main's code, `DELETE /students/:id` as the owner returned 200 for a student with 2 lessons and 1 payment, and all three rows were gone. For a student with a certificate it returned a bare 500.

**Backend, mocked:** `npx vitest run src/__tests__/studentDeleteRoles.test.ts`. **Pass:** 6 tests. Instructor, staff and viewer get **403** and no transaction starts. Owner and admin pass the gate. A blocked student returns 409 with the exact message and `code`, and no `DELETE` statement runs. With `requireRole` removed from the route, the 3 role tests fail.

**Frontend:** run under `TZ=UTC` and `TZ=America/Los_Angeles`:
```bash
cd frontend
npx vitest run src/components/students/DeleteStudentDialog.test.tsx src/pages/Students.test.tsx
```
**Pass:**
- **Confirm step:** "Permanently delete this student? This can't be undone." Nothing is sent before "Delete permanently" is clicked.
- **409, can archive:** the server message plus **Archive instead**, which calls archive and closes.
- **409, cannot archive:** the Withdraw guidance plus **Open student record**, and no Archive button.
- **Other errors:** a 403 or network error is shown, not swallowed. A failing archive is shown, and the dialog stays open.
- **Delete action:** hidden for staff and viewer.

**Manual (`npm run local-env`):**
1. Sign in as `owner@example.com`.
2. Add a student, then delete them from the Students list. **Pass:** they're gone.
3. Delete a student with lessons. **Pass:** the dialog explains why not, offers **Open student record** (which lands on the Enrollments tab), and the student and their lessons are still there.
4. Delete a completed student. **Pass:** **Archive instead** archives them (they move to `/archive`).
5. Sign in as `staff@example.com`. **Pass:** there is no Delete action.


### 2.98 Close out student (feat/student-close-out)

See `docs/ARCHITECTURE.md` §67. **Superseded in part by §2.99:** the action is now called **Drop student** in the UI, the dialog no longer offers Keep owed / Write off or archives, and money is settled afterwards from the Balance box. The checks below that expect a write-off or an archive *during* the close-out, the "Closed out" wording, or `CloseOutDialog` describe the old behaviour; §2.99 lists what replaced them.

**Backend, real database.** Use a fresh throwaway local Postgres set to UTC, with `npm run migrate` applied first:
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/closeOutRealDb.integration.test.ts src/__tests__/closeOutReasons.test.ts
```

**Pass looks like:** 34 + 3 tests.

Close-out:
- **Full close-out:** every active enrollment is withdrawn with `close_out_id`. Future lessons are cancelled and past lessons are unchanged. The student is not archived, also when nothing is owed; archiving afterwards is a step of its own.
- **Seal:** recomputing it gives the stored hash. The payload contains no name, email, phone or note.
- **Future vs past at school-local midnight:** for a Los Angeles school and an Auckland school, a lesson a few minutes after "now" on the school clock is cancelled, and one a few minutes before is kept.

Balances and write-offs:
- **Keep owed:** the student is not archived and is listed in Who owes you, including a package student with no completed lesson. A later payment reaches the closed-out enrollment, settles it, and the student moves onto the worklist.
- **Write off:** the amount is exactly the remainder. Its own reason is required, and Other needs a note.
- **Balance re-check:** a stale `expectedOutstanding` gets 409 `BALANCE_CHANGED`.
- **Payment arriving mid-close-out:** another session holds an uncommitted payment. The close-out waits, then returns `BALANCE_CHANGED`, and nothing is written.
- **Lessons changed:** a lesson booked after the preview gets `LESSONS_CHANGED`.
- **Standalone write-off and reversal:** a reversal is a new row, and the original is unchanged. The database refuses `UPDATE`/`DELETE` and a bad reversal (wrong amount, double reversal, cross-enrollment). Reversal is refused while the student is archived.
- **Never writes off future lessons:** the preview and the write-off exclude the cost of lessons being cancelled.
- **All balance sites agree:** list, record, Who owes you, preview and payment history agree (BTW 170, total 270, preview 270 − 100).

Fees and notifications:
- **Fee flags:** none by default; only the ticked lessons get one.
- **Notices:** one instructor notice per lesson, reminders cancelled, and no per-lesson student email.
- **Notify student:** one `close_out_summary` row, sent through `processQueue` as a single email with "Monday, March 1, 2027"-style dates, the name escaped, and no reason. A duplicate record never emails.

Archive:
- **Worklist:** a withdrawn student is absent on day 89 and listed on day 90, at the school-local midnight edge. A mixed or active enrollment keeps the student off. An owing student is never listed, and the count and totals match (210).
- **Restore** works.

Delete, roles and validation:
- **Delete §66:** close-outs and write-offs block deletion. The 409 carries `meta.canCloseOut`.
- **HTTP:** instructor, staff and viewer get 403 on close-out, write-off and reverse. Another school's student or write-off gets 404. A bad body gets 400.

**Proof (each check put back to the old or naive behaviour, one at a time; every one is caught):**
1. Future lessons judged by calendar date: the midnight tests fail.
2. No balance re-check under lock: the mid-close-out payment test fails.
3. Cancelled lessons' cost kept in the balance: the never-writes-off-future test fails.
4. Worklist lists owing students: the keep-owed tests fail.
5. Archived while owed: keep-owed fails.
6. Withdrawn date taken as the UTC date: 89 vs 90 fails.
7. Old payment target (active DE only): the later-payment test fails.
8. Old Who owes you filter: the package-student test fails.
9. Automatic fee flags: the fee test fails.
10. A student email per lesson: the notices test fails.
11. Delete ignores close-outs: the §66 test fails.

**Backend, full suite:** run under `TZ=UTC` and under `TZ=America/Los_Angeles`. With the test database above:
- **UTC:** 1663 pass.
- **Los Angeles:** the same three files fail on clean main too, because they assume a UTC process clock: `tenantTimeHostileClock`, `inviteTakeoverRealDb` (expired invite) and `migration006RealBackfill`. Nothing else fails.

**Frontend:** run under `TZ=UTC`, `TZ=America/Los_Angeles` and `TZ=Pacific/Auckland`:
```bash
cd frontend
npx vitest run src/components/students/CloseOutDialog.test.tsx src/components/students/DeleteStudentDialog.test.tsx \
  src/pages/Archive.test.tsx src/utils/studentStatus.test.ts src/components/payments/PaymentHistoryModal.test.tsx
```
**Pass:**
- **Dialog summary:** withdrawals, "Cancel 2 upcoming lessons", past lessons kept, "Keep $150.00 owed" and "Not archive the student yet", with lesson dates shown as sent.
- **Dialog validation:** a reason is required, and Other needs a note.
- **What the dialog sends:** keep owed sends what was shown. A late-fee box appears only inside the window and starts unticked. Write-off needs its reason.
- **Notify:** off by default, and hidden for a duplicate or when there is no email.
- **`BALANCE_CHANGED`:** shows the message and reloads the summary.
- **Delete dialog:** **Close out instead** appears only with `meta.canCloseOut` and a handler.
- **Archive:** row texts, plus "2 students waiting on an unpaid balance" linking to /payments.
- **`getCloseOutLabel`:** "Closed out - owes $150" / "Closed out - Moved away".
- **Payment history:** write-off and reversal rows with Balance, and Total Due includes the written-off amount.

**Rule: route tests use the real frontend payload.** Every HTTP test for a route a screen calls must send the body that screen sends, copied from the component and its `frontend/src/api/*` call, including explicit `null`s, empty arrays and `0`. "Keep owed" shipped broken because the route tests sent no `writeOffReasonCode`, while the dialog sends `writeOffReasonCode: null`, which the optional validator rejected. The `real payload:` tests in `closeOutRealDb.integration.test.ts` cover every close-out route this way:
- close-out with Keep owed (nulls), with nothing owed (`0`, `[]`), and with Other, write-off, a late fee and notify;
- the write-off and reversal from the panel (`note: null`) and the write-offs list;
- delete with no body.

Before the fix, the three Keep-owed payloads failed with *"Invalid writeOffReasonCode"*. `validateOneOf.test.ts` covers the validator itself: null and missing are "not provided", while `''` and anything else is a 400.

**Close out is offered only when available:** `closeOutAvailable` on the record and the list equals the preview's `available` for an active student (yes), and for completed, closed-out and old-style-withdrawn-then-closed-out students (no). That last student's close-out is shown on the record. `CloseOutPanel.test.tsx` hides the button when it's unavailable or the role can't close out.

**Student actions menu and Who owes you** (frontend; run under `TZ=UTC` and `TZ=America/Los_Angeles`):
```bash
cd frontend
npx vitest run src/pages/Students.test.tsx src/pages/Payments.test.tsx   src/components/students/StudentModal.test.tsx src/components/students/CloseOutPanel.test.tsx
```
**Pass:**
- **Students list, table and card views alike:**
  - **Menu by role:** now in `studentMenu.test.tsx` (§2.168).
  - **One menu per student:** no loose Edit, Book or Delete icons.
  - **Delete:** opens the confirm, and a 409 is shown. **Close out** opens the dialog.
  - **Keyboard:** Enter opens on Edit; ↓, End and wrap-around move focus; Escape closes and refocuses the trigger.
  - **375px phone:** the menu stays inside the screen, the trigger is 40px and the rows are 44px.
- **Record header:** Close out shows only for owner/admin when available, and opens the dialog.
- **Who owes you:** no menu for other roles. A still-enrolled student gets Record payment and Close out; a closed-out student gets Record payment and Write off. Write off sends `{ reasonCode, note: null, expectedOutstanding: <student total> }`.
- **Backend (real DB):** Who owes you flags match the server's own rules, and the write-off of `studentAmountOwed` is accepted.
- **`ActionMenu.test.tsx`:** the menu stays open and re-anchors when the page scrolls with the trigger still on screen (this failed under the old close-on-any-scroll), and closes once the trigger scrolls off. An outside tap closes it; choosing an item runs it and closes; no items renders nothing.
- **`studentStatus.test.ts` / `Students.test.tsx`:** a withdrawn, uncompleted DE enrollment is "Withdrawn"; a closed-out DE-only student reads "Closed out" in the list, not "hours logged".

**Manual (`npm run local-env`), as `owner@example.com`:**
1. Open a student with past and future lessons and a balance. Choose **Close out** in the record's header (or from the list's ⋯ menu), pick a reason, and read the summary. **Pass:** the numbers match the record.
2. Confirm with Keep owed. **Pass:** the student shows "Closed out - owes $X" on Students and Payments and in Who owes you. The future lessons are cancelled and the past ones unchanged. Archive shows "1 student waiting on an unpaid balance".
3. From the record, use **Write off $X**. **Pass:** the balance is 0, payment history shows the write-off row, and the student appears on the Archive worklist as "Closed out ... - balance settled".
4. **Reverse** the write-off. **Pass:** the amount is owed again, and both rows are kept.
5. Try to delete a student with lessons. **Pass:** the dialog lists the blockers and offers **Close out instead**.
6. In both list views, open a student's ⋯ menu. **Pass:** what ARCHITECTURE.md §126 says. Delete a just-created typo student. **Pass:** it is gone.
7. In Payments → Who owes you, open the ⋯ menu. **Pass:** Close out for a still-enrolled student, and Write off for a closed-out one (this removes them from the list).
8. At a 375px width, open the menu in both views. **Pass:** it stays inside the screen and an item can be tapped.
9. Sign in as `staff@example.com`. **Pass:** the list menus have no Mark complete, Waive, Drop student or Delete; the record has no Close out; Who owes you has no ⋯ menu, only Record payment.

Note: the login limiter allows 10 sign-ins per 15 minutes per IP, so a scripted click-through should sign in once per role.


### 2.99 Drop student + Balance box (feat/drop-student-balance-box)

See `docs/ARCHITECTURE.md` §67, "Drop student + Balance box". Migration `011_refund_method.sql`.

**Backend, real database.** A fresh throwaway local Postgres set to UTC, `npm run migrate` applied first (also check a database migrated to `010` and then upgraded, so `011` applies on top of existing data):
```bash
cd backend
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/dropBalanceRealDb.integration.test.ts src/__tests__/closeOutRealDb.integration.test.ts \
  src/__tests__/closeOutReasons.test.ts src/__tests__/userFacingText.test.ts
```
**Pass:**
- **Unknown cost after a drop:** a student who prepaid $200 and was dropped before any lesson shows $200 credit (not "unknown"). The same enrollment while still active stays unknown; a completed one with no cost stays unknown and is refused archiving with `BALANCE_UNKNOWN`.
- **The drop never archives or writes off:** with money owed, with credit, and with nothing either way. `amount_written_off` is 0 and `archived` is false. An old client's `balanceAction: 'write_off'` gets 400. A stale `expectedCredit` gets 409 `BALANCE_CHANGED`.
- **Refund credit:** the exact dialog payload. A $120 + $80 split across two payments; a partial refund leaves the rest as credit; over a payment's remaining amount, over the enrollment's credit, or a payment of another enrollment → 400; another school's student or payment → 404; staff, instructor and viewer → 403; bad method, bad reason, Other without a note, a payment named twice → 400; an archived student → 409. Double submit, sequential and concurrent: exactly one succeeds `[201, 400]`, and the credit is never refunded twice.
- **Refund method:** each new refund row stores its method; older rows stay NULL.
- **Credits to refund** (`GET /payments/credits-to-refund`): the row shape, owner/admin/staff only (instructor and viewer 403), archived students excluded.
- **Archive, all students:** a completed student who owes → 409 "Still owes $X: record a payment or write it off first." → write off → archive 200. A completed student holding credit → 409 "You owe them $X credit: refund it first." → refund → archive 200. A write-off on an active student → 409. The worklist counts `waitingOnBalance`, `waitingOnRefund` and `waitingOnUnknownBalance`.
- **Lifecycle filter:** `GET /students?status=` returns only that status, paginated in SQL, with `statusCounts` (active 2, dropped 2, completed 1, archived 1 in the fixture), and every row's `lifecycleStatus` matches the filter (JS and SQL agree). No `status`: old behaviour, no counts. A bad `status` → 400.
- **`userFacingText.test.ts`:** no "Close out" / "Closed out" in any backend source outside a comment.

**Backend, full suite (TZ=UTC):** 1711 pass, against both a fresh database and one upgraded from `010`.

**Frontend** (run under `TZ=UTC` and `TZ=America/Los_Angeles`):
```bash
cd frontend
npx vitest run src/components/students/DropStudentDialog.test.tsx src/components/students/BalanceBox.test.tsx \
  src/components/payments/RefundCreditDialog.test.tsx src/pages/Payments.test.tsx \
  src/components/payments/RefundDialog.test.tsx src/pages/Students.test.tsx src/pages/Archive.test.tsx \
  src/userFacingText.test.ts
```
**Pass:**
- **Drop dialog:** sends exactly `{ reasonCode, note: null, expectedOutstanding, expectedCredit, expectedFutureLessonIds, lateFeeLessonIds: [], notifyStudent: false }`. The money line reads "Owes you $150.00" / "You owe them $200.00 credit" / "Balance settled", plus "Settle it any time from the Balance box." No write-off or archive choice. Late-fee boxes start unticked; Notify is off and hidden for Duplicate record.
- **Balance box:** nothing without money history, and nothing for instructor or viewer. Owner/admin: Refund credit when there is credit, Write off when dropped/completed and owing. Staff: Record payment and History only. Archived: the balance with History only.
- **Refund credit dialog:** prefills newest-first up to the credit ($120 + $80), shows "Refunding $X of $Y credit" per enrollment, disables Save over a cap, at $0 or for Other without a note, sends the exact payload (blank rows left out), and keeps the dialog open with the server's message on an error.
- **Credits to refund:** rows with status and amount; ⋯ is Refund credit + Open student for owner/admin, Open student only for staff; hidden when empty.
- **Refund dialog:** "Refunded by" defaults to the payment's own method and is sent as `refundMethod`.
- **Students:** the first request is `status=active`; the four chips show the server counts; picking Dropped asks for `status=dropped` from page 1. Menus and the record header say **Drop student**; the delete dialog offers **Drop instead**.
- **Archive:** "N students waiting on a refund" links to /payments; the unknown-balance count shows.
- **`userFacingText.test.ts`:** no "Close out" text in any frontend source outside a comment.

### 2.100 Balance chip, Balance box on Enrollments, "Paid ahead" (fix/balance-placement)

See `docs/ARCHITECTURE.md` §67, "Balance chip, Balance box on Enrollments, 'Paid ahead'".

**Backend, real database** (`TZ=UTC`, `TEST_DATABASE_URL` as in §2.99):

```bash
cd backend
npx vitest run src/__tests__/dropBalanceRealDb.integration.test.ts
```

**Pass:**

- **Credits to refund over HTTP:** only the dropped student is listed; an active student with $30 credit is not. The same active student with `?studentId=` still returns `{ lifecycleStatus: 'active', credit: 30 }` (Refund credit stays available). The list size equals the Archive worklist's `waitingOnRefund` count.
- **Completed with credit:** listed as `completed` until refunded, then gone.
- **Credits to refund access:**
  - Instructor and viewer get 403 on the list and on `?studentId=`, with no data.
  - Staff get 200 on both.
  - Another school's `studentId`, or a made-up one, is 404 for owner, admin and staff.
- **Balance chip data:**
  - Staff get `balance` on `GET /students/:id`.
  - An assigned instructor gets the record with no money field at any depth (no `enrollments[].paymentSummary`), and the same holds on `GET /students` and `GET /students/instructor/:id`.
  - Another school's id is 404 for owner, staff and instructor.
  - An instructor membership not linked to an instructor record gets `[]` from `GET /students`.

**Frontend** (run under `TZ=UTC` and `TZ=America/Los_Angeles`):

```bash
cd frontend
npx vitest run src/components/students/StudentModal.test.tsx src/components/students/BalanceBox.test.tsx src/pages/Students.test.tsx
```

**Pass:**

- **Status chip:** "Active" / "Dropped" / "Completed" / "Archived" with tones default / warning / success / info. On the Students page it has the same label and text colour as that status's list filter chip. Shown for an instructor (no money access).
- **Balance chip:** "Owes $150.00" (danger), "Credit $200.00" (warning) for dropped and completed, "Paid ahead $75.00" (neutral) for active, "Balance unknown" (warning), "Settled" (muted). The accessible name is e.g. "Balance: owes $150.00, open balance". There is no chip without money history and none for an instructor. Both chips stay in the header on every tab.
- **Balance box:** not on the Details tab; first on the Enrollments tab. Clicking the chip opens Enrollments and focuses the box.
- **"Paid ahead":** an active student with credit reads "Paid ahead $75.00", never "You owe them", and owner/admin still get Refund credit. Dropped, completed and archived students keep "You owe them $X credit".

### 2.101 Instructor data access (fix/instructor-data-leaks)

See `docs/ARCHITECTURE.md` §68.

**Backend, real database** (`TZ=UTC`, `TEST_DATABASE_URL` as in §2.99):

```bash
cd backend
npx vitest run src/__tests__/instructorDataAccessRealDb.integration.test.ts
```

**Pass** (5 tests; the fake school has two instructors and two students, each with a priced BTW enrollment, a lesson, a payment, a payment arrangement and a priced DE enrollment):

- **Instructor, assigned student:** `GET /students/:id/enrollments` gives 200 with both enrollments and their progress, and no money field at any depth (`totalCost`, `paymentSummary`, `paymentArrangement*`, `amount`, ...).
- **Instructor, unassigned student:** 403, no data. An instructor login not linked to an instructor record also gets 403.
- **Another school's student id:** 404, no data, for owner, admin, staff and instructor.
- **Owner, admin and staff:** unchanged. `totalCost` 300 / 75, `paymentSummary.totalPaid` 120, and the arrangement note are all present.
- **`GET /students/status/active`:** 404 for owner, staff and instructor (the route is removed).

Run against the code before the fix, the first, second and fifth tests fail.

**Click-through (Playwright, against `npm run local-env`):**

```bash
cd frontend && npx playwright test instructor-access
```

`e2e-screenshots/instructor-access.spec.ts` is read-only. It runs at 375px and 1280px:

- **Instructor Marcus Webb:**
  - My Schedule: opens today's lesson details.
  - Students: opens his first student, then Past students.
  - My Profile.
  - Every API call succeeds, nothing calls `/students/status/`, no `$` appears, and there's no sideways scroll at 375px.
- **Owner:** Ava Mitchell's Enrollments tab loads with no failed calls.

**Pass:** 4 passed. §2.102 extended this spec. It now runs 6 tests, and the owner test also covers staff.

**One profile (feat/instructor-profile, docs/ARCHITECTURE.md §28).**

```
cd frontend && npx vitest run src/pages/instructor/MyProfile.test.tsx src/pages/Profile.test.tsx src/App.routes.test.tsx
```

`MyProfile.test.tsx` has 43 tests: the school's record, each state of the license and the credential, everything Google Calendar and the calendar link can do and say, the look, the name and the password, that X, Escape and Back ask before something typed is lost, and that the link and a password are never in a log, an address or on the page. On the code before this change 42 fail. `App.routes.test.tsx` has `/profile` for each role.

By hand, on a phone (390) and a laptop (1366), as an instructor:

1. The round button, **My profile**: the same page as the **Profile** tab. **My look** opens the look there. The address `/profile` leads there too.
2. **Name and password**: type something, then press X, Escape and Back. Each asks. Change the password: this device stays signed in, another one is signed out.
3. **Other calendar apps**: make a link, copy it, make a new one (it asks). The old link stops working.
4. Google Calendar needs the setup of §2.53. Cancel on Google's page: you are back on Profile, and it says so.
5. **Sign out**.
6. As the owner, a staff member and a viewer, open **My profile**: nothing has changed.

**The Today page and who can be called (feat/instructor-today, docs/ARCHITECTURE.md §28).**

```
cd backend && TEST_DATABASE_URL=... npx vitest run src/__tests__/lessonContactRealDb.integration.test.ts
cd frontend && npx vitest run src/pages/instructor/MyToday.test.tsx src/utils/instructorDay.test.ts everyWindow ActionMenu
```

`lessonContactRealDb` puts marked words in everything that must stay hidden and looks for them in the answer; it covers a covering instructor, an adult, under 18, no date of birth, turning 18 today in the school's zone, no phone, 90 and 91 days after the lesson, cancelled, no-show, given to somebody else, another instructor, another school, and the office's answer. What such an instructor sees of the last note and the hours is in `noteHistoryRealDb` (§2.105).

By hand, on a phone (390) and a laptop (1366), as an instructor with a lesson that is on, one that ended, one later and one of yesterday that was never marked:

1. Today opens with the next lesson in the big card. During the lesson it says "Now, until ...", with Finish lesson, Didn't show up and Cancel lesson.
2. **Call** on a student under 18 asks who: the student or the guardian. On an adult it calls directly. Also for a student they only cover once: that card has the ring and "Last time" too (since feat/note-history).
3. **Directions** opens the maps app with the pickup address.
4. **Finish lesson**, type a note, press Back: it asks before the note is lost. Finish. The lesson is under Done today with its note, and **Edit note** changes it.
5. **Mark** on the amber lessons: Didn't show up asks first; Cancel lesson needs a reason.
6. Press another day, **Next week** and **This week**.
7. As the owner, open the same instructor's schedule: nothing there has changed.

**Students, and one student (feat/instructor-students, docs/ARCHITECTURE.md §28).**

```
cd frontend && npx vitest run src/pages/instructor/MyStudents.test.tsx
```

The list, the next lesson, who can be called, Past students, every fact that was on the page before (a current and a past student), each permit state, what is left out when it isn't known, somebody else's student, the laptop, fees and Paid to me, the lessons with them, a past student with and without contact, and that the requests are the ones of before.

By hand, on a phone (390) and a laptop (1366), as an instructor with a student under 18, an adult and a past student:

1. **Students** lists yours, each with the next lesson with you, or "No lesson with you booked".
2. Open one. Press Back: the list is where it was. Reload on the student: the same student.
3. **Call** in the list asks who, for a student under 18. **Directions** opens the maps app.
4. **Past students**, open one, Back twice.
5. Sign in as another instructor and open the address of that first student: "This student isn't on your list".
6. **Paid to me** on a fee: it moves to **Settled fees**. As the owner, undo it on the student's page: it is owed again.
7. On the laptop, choose another student with the keyboard: they open beside the list.

**Whose students they are (fix/instructor-students-by-lessons, docs/ARCHITECTURE.md §28).**

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run instructorStudentsByLessons lessonContact noteHistory
```

`instructorStudentsByLessonsRealDb` makes everything as a school does, by booking and marking through the API, and never writes `assigned_instructor_id` except for the one old student who has only that. 1, 90, 91, 365 and 366 days; every state of the program; a substitute, two instructors, a lesson moved or corrected; field by field what is sent; who is refused; late at night in Los Angeles and the day the clocks change; and 300 past students with as many queries as 10. On the code before it, 36 of the 42 fail.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`): two instructors and the owner, 390 and 1366, light and dark, 320 with 200% text, each list compared with the database. It **writes**, and puts its own fake students back before each test (`students-by-lessons-fill.sql`):
```
cd frontend && PGPASSWORD=<your local password> npx playwright test students-by-lessons --trace off
```

By hand: book a first lesson for a new student, and sign in as its instructor. **Pass looks like:** the student is in **Students**. Mark that lesson as a no-show with nothing else booked: the student is gone from the list.

---

### 2.102 Instructor permissions (fix/instructor-permissions)

See `docs/ARCHITECTURE.md` §69.

**Deny-by-default meta-test (mocked database):**

```bash
cd backend && npx vitest run src/__tests__/studentRoutePermissions.test.ts
```

It walks `app._router.stack`, nested routers included, and collects every `/students*` route (29 today). It has 3 tests:

- **Sanity:** the walk finds the routes, including `GET /students/:id` and `POST .../fee-flags/mark-paid`.
- **Rule before handler:** no route lacks a `requireRole`/`allowAnyRole` rule, and each rule runs before the final handler.
- **Instructor allow-list:** instructors reach exactly `GET /students`, `/students/:id`, `/students/:id/enrollments`, `/students/:id/guardians` and `/students/instructor/:instructorId`, and no write.

A new `/students` route added without a rule fails the second test.

**Backend, real database** (`TZ=UTC`, `TEST_DATABASE_URL` as in §2.99):

```bash
cd backend && npx vitest run src/__tests__/instructorPermissionsRealDb.integration.test.ts
```

**Setup.** Two schools. Each school has:

- an instructor linked to the instructor login, plus a second instructor;
- an owner and a staff user;
- four students: assigned, unassigned, archived and archive-held.

Each student has a priced BTW enrollment with a payment arrangement, a lesson, a $120 payment, a linked primary guardian and a $40 fee flag.

**Pass (5 tests):**

- **Writes:** each of the 20 instructor writes in ARCHITECTURE §69 returns 403, and an md5 fingerprint of every row of every tenant table in both schools is identical before and after. Each request sends the real frontend payload (StudentModal form data, the link, enroll and archive bodies).
- **Instructor reads:**
  - the archive lists and `GET /students/:id/fee-flags` return 403;
  - the guardians of a student who isn't theirs (§28) return 403, and another school's return 404;
  - their own student's guardians return 200.
- **No money:** `GET /students`, `/students/:id`, `/students/instructor/:id?includeHistory=true` and `/students/:id/enrollments` have no price, balance or payment-arrangement key at any depth, and still contain their own student.
- **Owner and staff, unchanged:**
  - the archive lists and fee flags (amount 40) still return;
  - guardians are present;
  - `enrollments[0].totalCost` is 300;
  - the arrangement note and balance are present.
- **Staff writes:** staff pass the role gate on all 20 writes. A business-rule 403 is still allowed, for example record-payment when the tenant's fees are paid to the instructor.

**Run against the old code** (routes, controllers and middleware stashed), 5 of the 8 new tests fail:

- the meta-test's rule and allow-list tests;
- writes (`PUT /students/:id` returned 200 and changed `students`);
- instructor reads;
- no money.

The meta-test's sanity check, owner and staff unchanged, and staff writes pass both before and after.

Ten existing mocked-database route tests now queue `mockRoleLookup('staff')` from `mocks/database.ts` first, because the routes they call run `requireRole`'s membership query before the handler. Where a test asserted "no query on a 400", it now asserts exactly one query, the role lookup.

**Click-through (Playwright, against `npm run local-env`):**

```bash
cd frontend && npx playwright test instructor-access
```

It runs at 375px and 1280px:

- **Instructor Marcus Webb:** every screen and check from §2.101.
- **Owner and staff:**
  - Ava Mitchell's fee flags and Enrollments tab load (Balance box and enrollment actions present).
  - Every Archive tab (Ready to Archive, Held, Sealed Archive) finishes loading.
  - The students list, fee-flags, enrollments and three archive calls each return 200, and no call fails.

**Pass:** 6 passed.

### 2.103 Permissions for the rest of the API, viewer read-only (fix/permissions-rest-of-api)

See `docs/ARCHITECTURE.md` §70.

**Deny-by-default meta-test for the whole API (mocked database):**

```bash
cd backend && npx vitest run src/__tests__/apiRoutePermissions.test.ts
```

It replaces `studentRoutePermissions.test.ts` from §2.102 (same file, renamed). It walks every route the running app registers (185), including routes on the app itself and treasury's router-wide gate. It has 5 tests:

- **Sanity:** at least 180 routes, including samples from students, fee flags, treasury, auth, users and `/health`.
- **Rule before handler:** no route lacks a rule, and each rule runs before the final handler.
- **Public list:** exactly 8 public routes. An empty rule that is not marked public fails.
- **Instructor allow-list:** exactly 31 routes: own account, tenant, own lessons and lesson actions, the 5 student reads from §69, own profile, calendar feed and Google, plus the 9 guardian, enrollment and fee-flag reads still open for the follow-up PR.
- **Viewer non-GET allow-list:** exactly logout, `PATCH /auth/me`, change-password and the 4 booking-check POSTs.

**Backend, real database** (`TZ=UTC`, `TEST_DATABASE_URL` as in §2.99):

```bash
cd backend && npx vitest run src/__tests__/permissionsRestOfApiRealDb.integration.test.ts
```

**Setup.** Two schools. Each school has:

- two instructors (mine and theirs) and a vehicle;
- an owner, a staff user, a viewer and an instructor login;
- an assigned and an unassigned student, each with a priced enrollment, a scheduled lesson (cost 100, discount 10), a payment, a guardian and a fee flag.

The test raises `RATE_LIMIT_MAX_REQUESTS` for itself only, because it sends several hundred requests. Every request sends the real frontend payload for vehicles, instructors, lessons, classroom and dashboard.

**Pass (6 tests):**

- **Viewer writes:** every non-GET route outside the viewer allow-list returns 403. An md5 fingerprint of every tenant table in both schools is identical before and after.
- **Instructor:** every route outside the instructor allow-list returns 403, and nothing changes.
- **Own checks:** each of these returns 403 for another instructor's item:
  - lesson complete, no-show and cancel;
  - lesson list;
  - feed status and setup;
  - Google connect, status, disconnect and resync;
  - profile read and edit.

  Another school's lesson cancel returns 404. Nothing changes.
- **Instructor own items:** their own lesson list, `/instructors/me` and own feed status return 200, and completing their own lesson returns 200. No `cost`, `deDiscountApplied` or `hourlyRate` key appears at any depth. The lesson is reset afterwards.
- **Owner and staff unchanged:** lesson cost 100 and earnings 200 still return. Staff `POST /vehicles` returns 201 and staff `PUT /lessons/:id` returns 200.
- **Viewer reads:** viewer reads still work (lesson cost 100), and find-slots is not refused by the role gate.

**Existing tests updated for the intended change:**

- `instructorDriversLicenseStripping`: GET /instructors and /instructors/:id now return 403 for an instructor.
- `onboardingRoutes`: the instructor gets 403; a new test checks a viewer gets 200.
- `availabilityRoutesRoles` and `availabilityRemainingGates`: settings read is 403 for an instructor and 200 for a viewer.
- `financialAdminRouteRoleGating`: its guard now uses the calendar feed status.
- `sessionTokensRealDb`: a downgraded admin now gets 403 on GET /instructors.

**Run against the old code** (app code stashed), 16 of 196 new and updated tests fail:

- 4 of the 5 meta-tests;
- 3 driver's-licence stripping tests;
- the onboarding, availability-settings (×2) and session-downgrade tests;
- 5 of the 6 real-database tests.

The viewer-reads test passes before and after. On the old code, "owner and staff unchanged" fails only as a side effect: the viewer walk had already created a vehicle, so staff `POST /vehicles` hit the duplicate plate and returned 500.

**Frontend (Vitest):**

- `Dashboard.test.tsx`: as a viewer, reads render (schedule, Completed Today, alerts), with no write button and no Revenue card. `paymentsApi.getAll`, `getPeriodSummary` and `getGettingStartedCounts` are never called. The empty day has no "Schedule a Lesson", and an admin still sees every button.
- `TodaysScheduleWidget.test.tsx` was removed together with the widget (chore/unused-code): no page has shown it since §104 and §28 gave Home and the instructor's Today their own.

Against the old `Dashboard.tsx` and `TodaysScheduleWidget.tsx`, 3 of the 4 new frontend tests fail: the two viewer Dashboard tests and the `readOnly` widget test. The admin "unchanged" test passes before and after.

**Click-through (Playwright, against `npm run local-env`):** the same spec as §2.102, `npx playwright test instructor-access`, at 375px and 1280px, adds:

- **Viewer (`viewer@example.com`):** the Dashboard loads and the lessons, students, instructors and alerts calls return 200. It has no Student, Schedule, Payment, Complete, No-show, Cancel, Dismiss or Correct button, no revenue, and no sideways scroll. Profile loads. No call fails.
- **Staff:** the Dashboard keeps its booking, student and payment buttons (since §2.142 "Add a student", "Take a payment", "Book a lesson", and no revenue request), and no call fails.
- **Owner:** the fake school's owner has not finished onboarding, so "/" shows the set-up wizard. It loads with no failed call. "Finish later" would write, and the spec is read-only.

**Pass:** 12 passed. The spec signs in 4 users per run, and the login limiter allows 10 per 15 minutes. Restart `npm run local-env` between repeated runs.

### 2.104 Permissions PR B: role-change sessions, viewer fields and sidebar, last instructor reads, instructor fee flags, cancel reason (fix/permissions-pr-b)

See `docs/ARCHITECTURE.md` §71. Backend real-database tests use `TZ=UTC` and `TEST_DATABASE_URL` as in §2.99. The test database needs migration 012.

**Backend:**

- `sessionTokensRealDb.integration.test.ts`: "staff demoted to instructor by the owner (Team page payload)". The owner sends `PATCH /users/:id { role: 'instructor' }`. The old token then gets 401 on `/vehicles`, `/lessons`, `/students` and `/payments`. A fresh sign-in has role instructor and gets 403 on `/vehicles`.
- `instructorDriversLicenseStripping.test.ts`, "instructor personal fields: removed for a viewer, kept for the office":
  - viewer list: no license, DOB or address fields;
  - viewer by id: the same;
  - owner, admin and staff still get every field.
- `apiRoutePermissions.test.ts`: the instructor allow-list drops the 5 guardian reads and the 3 enrollment reads (23 routes).
- `permissionsRestOfApiRealDb.integration.test.ts`:
  - **Step 1, guardian and enrollment reads:** 403 for an instructor; 200 for owner, staff and viewer.
  - **Step 1, withdrawal transcript:** owner, admin and staff only (viewer and instructor 403). `payment-status` is called with `?lessonCost=100`, as the frontend sends it.
  - **"instructor fee flags":** two fresh flags, a late cancel of 40 and a no-show of 25. The owner waives the second through the API with a private reason.
    - The instructor's own list has exactly the trimmed keys. The waived flag shows `status: 'waived'` and `waivedOn`, with no reason text and no waived-by.
    - Another instructor's id → 403.
    - The instructor can't waive, record a payment or mark paid (403).
    - Owner, admin and viewer get every field.
    - Staff → 403 on this route and 200 on `/students/:id/fee-flags`.
    - Another school's instructor id → an empty list.
- `cancelReasons.test.ts`: the backend values, the frontend values and the migration's CHECK agree. Only `instructor_or_school` waives the fee.
- `cancelReasonRealDb.integration.test.ts` (new; fee window 24h, fee 50, America/Los_Angeles; lesson times built in SQL from the school's "now"):
  - instructor, "student asked", 3h ahead → a "Late cancellation" flag for 50, the reason stored, no cost in the response;
  - instructor, "school cancelled", 3h ahead → no flag, the reason stored;
  - 5 days ahead, either reason → no flag;
  - an instructor sends no reason, `null` or `'weather'` → 400, and the database is unchanged;
  - another instructor's lesson → 403, unchanged;
  - viewer → 403, unchanged;
  - staff with the office payload `{ allowCorrection: false }` → a flag as before, `cancel_reason` null;
  - a correction to completed clears the reason.
- `lessonReviewTransitions.test.ts`: the expected cancel UPDATE params gain the reason (`null`).

**Frontend (Vitest, in UTC and America/Los_Angeles):**

- `Sidebar.test.tsx` (now `layout/pageList.test.tsx`, §2.141), "links by role": a viewer sees only Dashboard (school and independent), and owner, admin and staff still see the office links.
- `MyToday.test.tsx`, "Cancel asks why":
  - Cancel opens the dialog;
  - "Cancel lesson" is disabled until a reason is picked;
  - each reason sends its value;
  - "Keep lesson" sends nothing;
  - a server error is shown in the dialog.
- `api/lessons.cancel.test.ts`: the exact request bodies. The office sends `{ allowCorrection }`, the instructor sends `{ allowCorrection, cancelReason }`.
- `LessonHistoryTimeline.test.tsx`: a cancelled lesson shows its reason; with no reason, no line is shown.

**Run against the old code** (main's versions of the changed app files, new tests kept):

- **Backend, 15 of 67 failed:**
  - the cancel params;
  - the instructor allow-list;
  - the 2 viewer personal-field tests;
  - 5 cancel-reason tests (the student-requested flag and stored reason, school-cancelled no flag, outside the window ×2, 400 without a reason);
  - the instructor walk;
  - the 2 Step 1 tests;
  - 3 fee-flag tests.

  These pass before and after:
  - the staff-demotion test, so (a) needed no change;
  - another instructor's cancel → 403;
  - viewer cancel → 403;
  - the office cancel being unchanged;
  - a correction clearing the reason;
  - the instructor "can't waive" test.
- **Frontend, 10 of 38 failed:** the instructor cancel body, 2 viewer sidebar tests, 2 history reason tests and 5 MyToday dialog tests.

**Click-through (Playwright, against `npm run local-env`):**

- `npx playwright test cancel-reason` (new, **writes**):
  - **375px:** Marcus Webb's Cancel opens the dialog. Both reasons are offered, "Cancel lesson" is disabled until one is picked, there is no sideways scroll, and "Keep lesson" leaves the lesson in place.
  - **1280px:** cancel with "Instructor / school cancelled". The request body is `{ allowCorrection: false, cancelReason: 'instructor_or_school' }` and the response is 200. Exactly one lesson is now cancelled with that reason, and the instructor's fee-flag count is unchanged.
  - No call fails. The run cancels a lesson, so restart local-env before running it again.
- `npx playwright test instructor-access`: the viewer tests also open the sidebar (the menu on phone) and check that its only link is Dashboard.

**Pass:** cancel-reason 2 passed, instructor-access 12 passed.

### 2.105 Roles model: five roles, fee "Paid to me" and "Owed to you", role history, audit log, after-lesson note (feat/roles-model)

See `docs/ARCHITECTURE.md` §72. Backend real-database tests use `TZ=UTC` and `TEST_DATABASE_URL` as in §2.99. The test database needs migrations 013 and 014.

**Every version of an after-lesson note (feat/note-history, migration 018).**

```
cd backend && TEST_DATABASE_URL=... npx vitest run src/__tests__/noteHistoryRealDb.integration.test.ts src/__tests__/noteVersionsMigrationRealDb.integration.test.ts
cd frontend && npx vitest run src/components/lessons/NoteHistory.test.tsx everyWindow
```

- `noteVersionsMigrationRealDb`: the file itself, in a schema of its own in a database of its own (§1.10): no lesson, no note, one version, several, cleared, a deleted user, a note without a line, 4,000 lessons, a second run, and its rollback note.
- `noteHistoryRealDb`: what adds a version and what doesn't, two people at once, what the database refuses, each role and another school, removing a text, no text in a new `audit_log` line, and what a covering instructor sees.

By hand: as the instructor, change a note twice and clear it. As staff, open that lesson: "Note cleared on ... by ...", and "Earlier versions (2)" opens below it. As a viewer: neither. As the owner, "Remove text" asks first and needs a reason; afterwards the text is gone for everybody.

**Backend:**

- `apiRoutePermissions.test.ts`:
  - "every role against every route matches the pinned matrix (fixtures/routeRoleMatrix.txt)". It is the permissions matrix: for each route, whether each of the five roles passes the route's rule. A changed rule changes the fixture, so it shows up in review.
  - "the role model (§72)": owner-only settings and onboarding; staff locked out of users, settings, earnings, instructor pay/create/delete/service areas, waivers, refunds, write-offs, certificate issue/void, payment edits and treasury; staff keep the front desk; the instructor's only writes are their own lessons and their own "Paid to me".
  - The instructor allow-list gains "Paid to me" and the note edit.
- `invitedMemberRealDb.integration.test.ts` (19, fix/team-and-calendar-answers), an invited person before they accept:
  - the four answers have exactly the allowed fields, and the same ones for an email with an account and for a new one; no field of the invitation link in any `/users` answer; after accepting, name and phone are on the Team page;
  - a status is refused and the row stays the same; role and instructor can change;
  - removing the invitation or changing it leaves `token_version` and the session at the other school alone; for an active member it still goes up;
  - at the same moment as accepting: the test holds the row while it is being accepted, for each of the four changes, and lets accepting and removing meet twenty times. With the decision taken from the read before it, three of these fail.
  - By hand: invite somebody new and somebody from a second school (both rows show only the email), resend, change the role, remove one, accept the other. The one from the second school stays signed in there.
- `removeWhileAcceptingRealDb.integration.test.ts` (6, fix/remove-while-accepting), in a database of its own: the change is held back until accepting is done, so this order comes every time. Removed, given another role, and suspended while being made active again: it works, and `role_history` and `audit_log` have both steps. An admin whose target became an admin in the meantime, or who is no longer an admin: 403, nothing changed. Without the second try all six give a 500.
- `ownersStayRealDb.integration.test.ts`: the owner count and the change are one step. Removing, another role and suspending, in every pair, with the order forced; three owners; two schools; somebody who became an owner after the checks; the only owner.
- `membershipOnceMore.test.ts`: a removal or a change is made a second time only after `role_history_ends_after_it_starts`, never a third time, never after another error, and the last owner is looked at again.
- `userServiceOwnerRules.test.ts`: an admin cannot change, suspend, promote to, create or remove an admin, or touch an owner (403, no write); an admin still changes staff ↔ instructor; the owner changes an admin to staff.
- `resetUserPassword.test.ts`, `userResendInvite.test.ts`: an admin → 403 on an owner's or another admin's account.
- `instructorCreate.test.ts`, `paymentUpdateImmutability.test.ts`, `onboardingRoutes.test.ts`: staff → 403 on instructor create and payment edits; admin → 403 on onboarding complete.
- `feeFlags.test.ts`:
  - the payee is stored in the INSERT;
  - no code path writes `cleared`;
  - Mark paid: school payee → one payment; instructor payee → `paid_to_instructor` with method, date and who, logged, no payment record, one transaction; 400 without method/date for either (§2.180);
  - completing a lesson doesn't touch fee flags.
- `rolesModelSchemaRealDb.integration.test.ts` (new, the database rules):
  - `role_history`:
    - one open row per new member;
    - a role change closes one row and opens another in the same statement, logged old → new with the actor;
    - closing works once;
    - `ended_at` before `started_at` fails;
    - changing role/start/granted_by/user/school fails;
    - DELETE and TRUNCATE fail;
    - two open rows fail;
    - removal closes the row.
  - `audit_log`: **an UPDATE fails**; DELETE and TRUNCATE fail; INSERT works.
  - `users.identity_id`: every user has one, all different; UPDATE fails; reuse fails (UNIQUE).
  - Migration 014's backfill rule, run as written, in a database of its own (§1.10; on the shared one it deadlocked with a lesson that was being corrected): payment-linked → school, others → the setting. Payee is required, `instructor`/`school` only, and `paid_to_instructor` is allowed only on an instructor-payee flag.
- `rolesModelRealDb.integration.test.ts` (new, real routes with the frontend payloads; one school with owner ×2, admin ×2, staff, viewer and two instructors, each with students):
  - **Owners and admins:** an admin cannot change, suspend, remove, reset, invite or create an owner or admin (403, every school table unchanged); the owner's change is recorded in `role_history` and logged.
  - **Settings:** admin → 403 on settings and onboarding with nothing changed; admin → 200 on availability settings (the Settings page payload) and on notification retry.
  - **Staff:** → 403 on the whole list above, with nothing changed; they still record a payment (PaymentModal payload) and edit an instructor's phone but never pay; staff `GET /instructors/:id` has no pay fields.
  - **The instructor's view of a student:** exactly the SHOW keys at any depth, with no hidden value anywhere; the home address only when it is the pickup; a student who isn't theirs (§28) → 403 on the record, guardians and enrollments; office roles unchanged.
  - **Fees:**
    - the payee is fixed at creation (changing the setting later changes neither the flag nor what the instructor sees);
    - "Paid to me" on their own flag → 200 and logged, with no undo for the instructor or staff, and undo by admin logged;
    - **another instructor's flag → 403** (nothing changes);
    - a school-payee flag → 403;
    - missing method/date → 400;
    - **completing the next lesson no longer clears a flag**;
    - office Mark paid for both payees;
    - waive is owner/admin only, and the instructor sees "waived" + date only.
  - **"Owed to you":** a fee from a substitute lesson for a student on another instructor's roster is listed with `studentPhone` while outstanding; "Paid to me" → 200 with one audit row; `studentPhone` is null afterwards; the student's record stays 403; a school-payee flag on the same lesson never appears; the office copy has no `studentPhone`.
  - **Earnings:** the instructor's own copy has lessons/hours/rate/own flags and no price, gross, net or revenue anywhere; another instructor's → 403; staff and viewer → 403.
  - **After-lesson note:**
    - complete with a note → saved and logged, with the booking note untouched;
    - another instructor's lesson → 403;
    - day 6 → 200 and logged, day 8 → 403;
    - a lesson that isn't completed → 403;
    - office roles cannot write it but can read it;
    - the last note goes to the student's own instructor only (§28).
- `sessionTokensRealDb.integration.test.ts` (kept from #63): a role change ends the user's sessions.
- `permissionsRestOfApiRealDb.integration.test.ts`: the instructor fee-flag whitelist gains `studentPhone` (set while outstanding, null once waived).
- `instructorPermissionsRealDb`, `studentDeleteRealDb`, `dropBalanceRealDb`: fixtures insert `payee`, and the instructor's earnings carry no money field.

**Frontend (Vitest, in UTC and America/Los_Angeles):**

- `MyStudents.test.tsx` (rewritten since for the new page, §2.101):
  - the SHOW/HIDE fields;
  - the owes-you line and the Paid to me dialog (method required, sends `{ method, paidOn }`);
  - fee history labels;
  - "Owed to you": an off-roster student's fee with a `tel:` link and no way into the record, Paid to me saves; settled rows show status, no phone and no button, with outstanding first; hidden when nothing is owed.
- `MyToday.test.tsx`:
  - the complete dialog (no note → `null`, a typed note trimmed, "Not yet" sends nothing);
  - owes-you only on the student's next lesson;
  - the note can be edited while editable and not after;
  - "Recently completed".
- `Students.test.tsx`, `StudentModal.test.tsx`:
  - Mark paid through `MarkFeesPaidDialog` (method and date for either payee, §2.180);
  - staff get no Waive;
  - Record payment follows the flag's payee;
  - fee history with who marked it;
  - Undo for owner/admin only.
- `TeamSettings.test.tsx`: Change role only for the owner; an admin gets no actions on owner/admin rows; the invite role list by role.
- `Settings.test.tsx`: an admin sees General read-only with the note, and Scheduling editable.
- `Certificates.test.tsx`, `Instructors.test.tsx`, `InstructorModal.test.tsx`, `Sidebar.test.tsx`: what staff don't see, and that owner/admin still do.

**Run against the old code** (a worktree of main at ef5e6c2 with its own `npm ci`; a database built from main's 12 migrations; the new and changed tests copied in):

- **Backend, 50 of 233 failed** (run before the "Owed to you" test and the `studentPhone` whitelist change were added; both depend on this branch too):
  - apiRoutePermissions 6;
  - feeFlags 8;
  - userServiceOwnerRules 5;
  - rolesModelRealDb 24 of 28;
  - 1 each in dropBalanceRealDb, instructorCreate, onboardingRoutes, paymentUpdateImmutability, resetUserPassword, userResendInvite and studentDeleteRealDb.
  - instructorPermissionsRealDb and permissionsRestOfApiRealDb failed in `beforeAll` (no `payee` column), and rolesModelSchemaRealDb didn't load (no migration 014).
  - These pass before and after: instructorOwnershipAuthorization, inviteExistingAccount, inviteTakeoverRealDb, lessonReviewTransitions and tenantIsolation.
- **Frontend, 29 of 406 failed:**
  - MyStudents 8 of 9;
  - MyToday 6;
  - Students 4;
  - StudentModal 3;
  - TeamSettings 3;
  - 1 each in Certificates, Instructors, InstructorModal, Settings and Sidebar.
  - hostileClock and CohortRoster pass on both (only an auth mock was added).

**Click-through (Playwright, against `npm run local-env`):**

- `npx playwright test roles-model` (new, **writes**), every role at 375px and 1280px, with no failed API call:
  - owner: General editable, invite offers Admin;
  - admin: General read-only with the note, Scheduling editable, no Admin in the invite list;
  - staff: no Revenue from lessons/Treasury/Settings links, Certificates without record/void, Instructors without Add or Hourly Rate, no Waive, and the Mark paid dialog opens;
  - viewer: no Settings;
  - instructor at 375px: "Owed to you" lists Diego Fuentes' $50 Nov 30 no-show (he has no assigned instructor; Marcus taught that lesson) with his phone. Diego isn't on the roster and `GET /students/:id` is 403. The Paid to me dialog needs a method, and the Complete dialog asks for a note ("Not yet").
  - instructor at 1280px: marks Diego's fee Paid to me with Zelle (200), after which the row reads "Paid to you … (Zelle)" with no phone or button; completes a lesson with a note, sent trimmed (200).
- `instructor-access` now allows money only in the instructor's own fees ("Owed to you", "Owes you $N" and, since §2.178, "Please collect $N for ..."). `cancel-reason` is unchanged.
- The standard seed (`001_budget_driving_school.sql`) now sets `payee` on its fee flag the way the backfill would. Without it, `npm run local-env` failed on migration 014's NOT NULL.

**Pass:** roles-model 10, instructor-access 12, cancel-reason 2.

**Follow-ups in the same PR:**

- `rolesModelRealDb`, "'marked by': a waived_by / instructor_paid_marked_by pointing at another school's user returns no name…": checks both reads that carry `markedByName` (the student's fee history and the instructor's fee list, as owner).
  - Another school's user gives null, and their name appears nowhere in the body.
  - This school's owner gives their name.
  - A removed staff member (membership deleted, `role_history` kept) still gives their name.
  - It fails without the fix: it returned the other school's user's name.
- `migration006RealBackfill.integration.test.ts` no longer races other files.
  - The migration's unscoped `UPDATE … WHERE onboarding_completed_at IS NULL` used to commit across the whole test database. It could mark another file's not-yet-onboarded school as onboarded mid-test.
  - Each test now runs inside one transaction that is always rolled back, so the exact statement still runs but nothing is committed. Since fix/test-table-locks also in a database of its own (§1.10), so it holds no other file's rows either.
  - A new third test proves another connection never sees the change.
- Full backend suite (TZ=UTC, real database), 3 runs in a row: 185 files and 1820 tests passed each time.

**Clearing a fee says what happens (fix/clearing-fees).**

```
cd frontend && npx vitest run src/pages/clearingFees.test.tsx src/components/payments/PaymentModal.test.tsx
```

- `clearingFees.test.tsx`: waiving or paying in the open record takes "Fee due" away without closing it; every place that clears a fee has every screen that shows one read again (`refreshFeeViews`); the notice in Record Payment for one fee, two fees and either payee; who sees it; the reason under a gray "Mark paid"; a save that fails; a double press.
- By hand, at 390px and 1366px, with a student who has an unpaid fee:
  1. Open the record, waive the fee. "Fee due" goes at once.
  2. Record a normal payment. The notice says the payment doesn't clear the fee. Type an amount, press "See fee", close it: the amount is still there.
  3. In the fee's window "Mark paid" is gray and says "Choose how it was paid."
  4. Compare `fee_flags.resolution_status` with the screen after each step.

### 2.106 Approvals: request -> approve, payments void never delete, certificates prepare -> approve (feat/approvals)

See `docs/ARCHITECTURE.md` §73. Backend real-database tests use `TEST_DATABASE_URL` as in §2.99; the test database needs migration 015.

**Backend:**

- `approvalsRealDb.integration.test.ts` (new, real routes with the frontend payloads; two schools):
  - a staff refund request changes nothing until an owner approves; it then happens once, and both the request and the approval are logged;
  - a decline changes nothing and needs a reason, and its line in `audit_log` doesn't have the typed text;
  - staff approving or declining -> 403 with the database unchanged; viewer and instructor -> 403 on every approvals route;
  - one pending request per record and type (409); another school's request is invisible (404);
  - an owner/admin direct action is logged with requester = approver and kept out of the lists;
  - a request approved after its payment changed -> 409 `RECORD_CHANGED` with both versions, then 200 with `confirmSnapshotHash`, `reconfirmed = true`;
  - a voided payment is out of totals and balances and kept in history; no hard-delete path remains (`DELETE /payments/:id` -> 409, and a static scan finds no `DELETE FROM payments` in the services);
  - correction = void + linked new payment; write-off and credit refund requests; fee waivers (instructor-payee -> 403 for staff);
  - certificates: setting off -> staff can't issue (403) but can prepare; setting on -> staff issue, logged; only the owner can change the setting (admin -> 403);
  - a program withdrawn while a request waits, and a request from before that rule: `withdrawnNoCertificateRealDb.integration.test.ts` (§2.46);
  - void + reissue keeps both records, the void keeps its serial and reason, the fingerprint is reproducible from salt + canonical bytes, and the database guards refuse delete, edit and a second void.
  - Teardown clears the guarded tables with `SET LOCAL session_replication_role = 'replica'` (no table lock) and does not retry: no test locks a whole table on the shared database any more (§1.10). The first version used `ALTER TABLE ... DISABLE TRIGGER` and deadlocked about 1 run in 3 in the full suite.
- `canonicalCertificate.test.ts` (new): a pinned canonical string of version 1, SHA-256 and salted fingerprint; the same record gives the same bytes in any field-building order; repeat calls are identical; any covered field change changes the hash; NFC; a non-`YYYY-MM-DD` date throws; no field could hold personal data. Passes under `TZ=UTC` and `TZ=America/Los_Angeles`.
- `apiRoutePermissions.test.ts` and `fixtures/routeRoleMatrix.txt`: the 6 approvals routes (O A S), certificate issue (O A S, staff gated in the service), `void-issued` and `correct` (O A).
- `certificateService.test.ts`, `enrollmentCompleteAndIssueDeCertificate.test.ts`, `paymentAdjustmentRoutes.test.ts`, `rolesModelRealDb`, `studentDeleteRealDb`: updated for the new query order, the guarded certificates table and the direct-action path; responses and error wording unchanged.

**Frontend (Vitest, in UTC and America/Los_Angeles):**

- `Approvals.test.tsx` (new): owner approves; decline needs a reason; `RECORD_CHANGED` shows both versions and approves with the current hash; staff see only their own requests with the decline reason and no Approve; staff with the setting on get "Certificates to approve".
- `components/approvals/requestMode.test.tsx` (new): Refund, Void, Correction and Write-off in request mode each send one `POST /approvals` with every key present and never call the direct endpoint.
- `Certificates.test.tsx`: staff prepare (the request payload, nothing recorded); setting on -> direct record; the "Waiting for approval" chip; owner void + reissue; staff request void; the void/reissue pair by serial.
- `BalanceBox.test.tsx`: staff "Request credit refund" / "Request write-off" open the dialogs in request mode.
- `Sidebar.test.tsx`: the Approvals link for office roles with its count; none for instructor or viewer.
- `Settings.test.tsx`: the owner turns on "Staff can issue certificates"; an admin sees it disabled.

**Run against the old code** (worktrees of main at 5adbe64, the new and changed tests copied in):

- Backend: `approvalsRealDb` 14 of 15 failed (only "no hard-delete path" passed: `DELETE /payments/:id` already returned 409); `canonicalCertificate.test.ts` failed to load (module missing); `apiRoutePermissions` 4 failed (pinned matrix, staff lists, approvals routes, certificate issue). The changed `rolesModelRealDb` certificate test passes on both.
- Frontend: 14 failed (Certificates 6, Sidebar 5, Settings 2, BalanceBox 1); `Approvals.test.tsx` and `requestMode.test.tsx` failed to load (page and modes missing).

**Suites:** backend 187 files / 1846 tests pass under UTC (4 full runs in a row after the teardown fix). Under `TZ=America/Los_Angeles` the same except 2 existing tests that assume a UTC process clock (`tenantTimeHostileClock`, `migration006RealBackfill`); they fail the same way on main (the backend `.env` pins `TZ=UTC`). Frontend 106 files / 1333 tests pass in both zones. tsc, lint (0 errors, no new warnings) and both builds clean.

**Click-through (Playwright, against `npm run local-env`):** `npx playwright test approvals` (new, **writes**; restart local-env before running again), 375px and 1280px:

- staff: "Request refund" from the payment history menu opens the request dialog and sends one `POST /approvals` (201, every key present); My requests shows it waiting, no Approve; the sidebar count; Certificates offers "Prepare for review", never Record void;
- owner: Waiting for approval; decline needs a reason (200); approve a void (200); a refund whose payment changed -> 409, the "When asked / Now" table, "Approve as it is now" -> 200 with the hash; Decided shows both; the voided payment stays in the student's history with `netPaid` 0; Settings > Features "Staff can issue certificates" off and editable;
- admin: the Approvals page; the setting is disabled;
- instructor and viewer: no Approvals link; `/approvals` bounces;
- no failed API call except the one expected 409, and no sideways scrolling at 375px.

`roles-model` (§2.105) passes again on the same data: 12 of 12. Its instructor test had pinned "No-show, Nov 30", but the fake data books that lesson 9 days before today, so it now matches any "No-show, Mon D" date.

**Pass:** approvals 10, roles-model 12.

### 2.107 Certificate inventory: stock batches, hand out, worksheet, reconcile, DL 803 (feat/certificate-inventory)

See `docs/ARCHITECTURE.md` §74. Backend real-database tests use `TEST_DATABASE_URL` as in §2.99. The test database needs migration 016.

**Backend:**

- `certificateSerial.test.ts` (new, unit): parsing keeps the prefix and leading zeros, and typed input is trimmed and upper-cased. The other cases:
  - a range needs the same letters and digit count and must not run backwards;
  - the 500 cap;
  - the overlap rules (same prefix, numbers meet, whatever the form type or digit count);
  - "next N" in order.
- `certificateStockRealDb.integration.test.ts` (new, real routes with the frontend payloads; two schools):
  - **Receiving:** preview, then receive, gives one row per form. An overlapping batch gives 409. Batch and serial rows refuse delete and edit at the database. The "issued before this app" option marks only the chosen forms.
  - **Hand out and return:** hand out is DL 400D only (400 for B/C). Returning works. A stale `expectedVersion` gives 409 `SERIAL_CHANGED` and nothing moves. A multi-form request with one bad form changes none.
  - **Worksheet:**
    - Issued goes through the existing certificate path. It is direct for owner/admin, and a request for staff with the setting off (the form stays with the instructor until it is approved).
    - Voided is direct for staff even with the setting off.
    - Still with instructor changes nothing.
    - A form not held by this instructor gives 409 `SERIAL_NOT_ASSIGNED` until confirmed.
    - An incomplete enrollment gives 400, and it is never auto-completed.
    - A used, lost or pending-approval form gives 409.
  - **Two people at once:** exactly one wins.
  - **Existing certificate routes:**
    - issuing from the worklist with an in-office serial marks it issued;
    - a pre-BDP or wrong-form serial is refused;
    - voiding an issued certificate voids its form, and a blank void voids an in-office form;
    - an online DE certificate takes a DL 400C serial from office stock.
  - **Lost/stolen:** owner only (admin, staff, viewer and instructor get 403). It needs a date and a note, and it is final.
  - **Reconcile:** each batch adds up after every kind of change. The 45-day flag is off at 45 days and on at 46, counted in the school's time zone.
  - **DL 803:** student data only for issued forms. The CSV header is fixed and formula cells are guarded. Viewer and instructor get 403.
  - **Viewer:** stock and serials come back with no `studentName` key, and every write gets 403. The instructor's `GET /mine` shows only their own forms, with no DOB, permit, address or salt.
  - **Tenancy:** another school's batch, serial or instructor gets 404.
  - **Existing-certificates report:** read-only, and the database is unchanged afterwards.
- `apiRoutePermissions.test.ts` and `fixtures/routeRoleMatrix.txt`: the 16 stock routes. `permissionsRestOfApiRealDb`: `GET /certificate-stock/mine` is on the instructor allow-list.
- `certificateService.test.ts` and `enrollmentCompleteAndIssueDeCertificate.test.ts` (mocked queries): one extra mocked response for the new stock lookup, with call indexes shifted. Responses and error wording are unchanged.

**Frontend (Vitest, in UTC and America/Los_Angeles):**

- `api/certificateStock.test.ts`: numeric fields are coerced, and the worksheet payload carries every key (explicit `null`s).
- `CertificateStockSection.test.tsx`: the reconcile line and "Adds up". The held-too-long banner and day chips. Receive shows the count before saving. Hand out and return send `expectedVersion`. Lost/stolen is owner only. The Student column shows only when the key is present.
- `WorksheetSection.test.tsx`: Issued / Voided / Still. DOB and permit are read-only and need the tick. The hours warning. "Enter another serial" asks to confirm a form not held by this instructor. Nothing is said of a scan.
- `MyCertificates.test.tsx`: the forms they hold, held too long first and in amber, waiting for approval, each recorded state, no forms, serial numbers digit by digit, and that the page has nothing to press.
- `HeldTooLongAlert.test.tsx`: the office alert links to the Stock tab. The viewer's links to `/certificate-stock`.
- `Certificates.test.tsx`, `Sidebar.test.tsx`, `Header.test.tsx`, `scrollModel.test.tsx`: router and tenant wrappers, plus the viewer "Certificate stock" item.

**Run against the old code** (main at daa8690, with the new backend tests copied in): all 51 new backend tests failed. The frontend tests were written alongside the screens, not before them.

**Suites:**

| Suite | Time zone | Result |
|---|---|---|
| Backend | UTC | 189 files, 1897 tests pass |
| Backend | America/Los_Angeles | Same, except the 2 existing UTC-clock tests listed in §2.106; they fail on main too |
| Frontend | UTC | 111 files, 1361 tests pass |
| Frontend | America/Los_Angeles | 111 files, 1361 tests pass |

tsc and both builds are clean. Lint has 0 errors, and its warnings equal main's (backend 141, frontend 111).

**Click-through (Playwright, against `npm run local-env`):** `npx playwright test certificate-inventory` (new). It **writes**, so restart local-env before running it again. It needs `E2E_DB_URL` pointing at `bdp_local_test`; the spec refuses any other database. It runs at 375px and 1280px:

- **owner:**
  - Receive DL 400D CS7000001–CS7000012: "Check count" shows "Add 12 forms" before saving; two forms are issued on paper before this app; the POST carries every key. A DL 400C batch is added through the API.
  - Hand 4 to Marcus Webb.
  - One hand-out is backdated 50 days, directly in the local database with version + 1, which the guard allows. Home's "Needs you" row reads "Marcus Webb (1)" and its Open button opens the Stock tab, which shows "1 over 45 days".
  - The worksheet:
    - an in-office serial asks to confirm; a pre-BDP one is blocked ("already issued before this app");
    - Issued to Marcus Lee, with the DOB from the record, "0 of 6" hours, the under-hours warning and the tick;
    - Voided with a reason and the returned tick;
    - two Still;
    - result: "1 issued, 1 voided, 2 still with the instructor", and the certificate is in the log.
  - Lost/stolen: the button stays disabled until the "final" box is ticked, and the DMV reminder shows. Both batches "Add up".
  - DL 803 shows student data only on the issued row.
  - Owner onboarding is not finished in the fake data, so the spec clicks "Finish later" before the Dashboard.
- **admin:** Receive and Hand out, the Student column, no lost/stolen checkboxes.
- **staff:** Hand out and no Receive. The worksheet says Issued goes for approval and voids are recorded straight away.
- **viewer:** the row on Home opens `/certificate-stock`. It is read-only, with no buttons, no Student column and no student names.
- **instructor:** Certificates shows the forms held, "Held for 50 days. Please hand in your worksheet." and what the office recorded. There is no button, and no DOB or permit is shown.
- Every API call succeeds, and nothing scrolls sideways at 375px.

The first run's screenshots showed two display bugs, now fixed and covered by tests:

- "issued before bdp" was lower-cased; `inSentence` now changes only the first letter;
- hours showed as "0.00 of 6.00"; `studentBtw` now turns the numeric strings into numbers at the API boundary.

**Pass:** certificate-inventory 14 of 14 on fresh data.

### 2.108 Student details from the worksheet, and shared student date rules (feat/worksheet-student-details)

See `docs/ARCHITECTURE.md` §74, "Student details from the worksheet" and "Student date rules, shared". No migration.

**Backend:**

- `worksheetStudentDetailsRealDb.integration.test.ts` (new, real routes; two schools). It sends the frontend's worksheet entry, with `studentChanges` null or only the changed keys, and the student page's full edit form.
  - **Filling blanks:** a blank DOB and all three permit fields are saved on the student and the certificate is recorded. Nothing is copied onto the certificate or the serial. One audit line lists the four column names, the serial and the instructor, and never a value.
  - **Correcting:** only `learner_permit_number` is saved and logged.
  - **Unchanged values** (`null`, or the same values, with spaces trimmed) are neither saved nor logged.
  - **Refusals with nothing saved:** each case gives a 400 naming the form (`error` and `meta.serialNumber`), and the whole-tenant snapshot is unchanged, including a second, valid form in the same worksheet:
    - an impossible date or a non-ISO date;
    - an expiration before the issue date, or an issue date after the expiration;
    - a DOB that makes the student an adult with no email;
    - an empty or `null` value (a clear);
    - any other field, e.g. email.
  - **Certificate refusal:** a refused certificate (training not complete) after a valid student change also saves nothing.
  - **Bad permit dates already on file:** the DOB can still be filled.
  - **Approval path:** staff with "Staff can issue certificates" off have their fields saved while the certificate goes for approval. Owner and admin can do this too.
  - **Blocked roles:** viewer and instructor get 403 on the worksheet and on the student summary, and the database is unchanged.
  - **Another school:** a worksheet naming another school's student gives 404, and both schools are unchanged.
  - **Student page, `PUT /students/:id`:**
    - a bad date gives a 400 (it used to be a 500);
    - the permit order is checked when either date changes;
    - a student with bad dates on file can still have other fields edited;
    - still no audit line.
- `studentDateRules.test.ts` (new, unit): real calendar dates, the format check, and the order check (only on a change, same day allowed, missing date skipped).
- `studentUpdateDateOfBirth.test.ts` and `studentEmailOptional.test.ts` (mocked): `updateStudent` now reads the current row with one light query instead of `getStudentById`, so their mocked query sequence is shorter. The assertions are unchanged.
- `certificateStockRealDb`: the entry helper sends `studentChanges: null`, as the screen now does.

**Frontend (Vitest, in UTC and America/Los_Angeles):**

- `WorksheetSection.test.tsx`:
  - a filled field shows its value with "Edit"; a blank one is an input;
  - Edit opens an input holding the value;
  - only changed values are sent, never an empty or unchanged one, and non-Issued forms send `null`;
  - a refused save shows the error on that form only and keeps the typed values;
  - the student summary is read again after a save.
- `api/certificateStock.test.ts`: `studentChangesFrom`, and the entry key list with `studentChanges`.

**Run against the old code** (main at 286f385):

- Backend: `worksheetStudentDetailsRealDb` had 9 of 13 fail. The 4 that pass are guards that must hold both before and after: unchanged values, another school, other fields still editable, and no audit line from the student page. `studentDateRules.test.ts` failed to load (module missing).
- Frontend: 4 of 8 `WorksheetSection` tests failed.

**Flaky test found and fixed (test only).** One full run in 8 failed "corrects an existing value". The audit line rightly includes the form's serial. The per-run serial prefix is random letters, so when it ended in "I" the serial contained `I0000002` and matched the "no permit number in the log" check. The check now looks at the logged values without the serial list. A run with the prefix forced to end in "I" passes 13 of 13.

**Suites:**

| Suite | Time zone | Result |
|---|---|---|
| Backend | UTC | 191 files, 1917 tests pass (8 full runs before the test fix, 1 failure in run 7 as described; 2 runs after it) |
| Backend | America/Los_Angeles | 1902 pass, 14 skipped, 1 fail: the existing UTC-clock test listed in §2.106 (`migration006RealBackfill`), which fails the same way on main |
| Frontend | UTC | 111 files, 1366 tests pass |
| Frontend | America/Los_Angeles | 111 files, 1366 tests pass |

tsc, lint (0 errors, warnings equal to main's) and both builds are clean.

**Click-through (Playwright, against `npm run local-env`):** `npx playwright test worksheet-student-details` (new). It **writes**, so restart local-env before running it again. It runs at 375px and 1280px:

- **staff, desktop:** Marcus Lee has a DOB on file and no permit. The DOB shows with Edit, and the three permit fields are blank inputs. An expiration before the issue date gives a 400. The error shows on that form ("... Nothing was saved."), the typed values stay, and the student is unchanged. After fixing the date, the save gives 200 ("1 sent for approval", the setting is off), and the student record has all three permit fields.
- **owner, phone:** the saved values show with Edit, and Edit opens an input. Nothing scrolls sideways.
- **viewer and instructor, both sizes:** no worksheet and no student fields.

`certificate-inventory` (§2.107) passes again on fresh data, 14 of 14. Its check for the old "Date of birth (record)" label now looks for "Edit date of birth".

**Pass:** worksheet-student-details 4 of 4, certificate-inventory 14 of 14.

### 2.109 Nightly encrypted backups (feat/nightly-backups)

See `docs/ARCHITECTURE.md` §75 and `docs/OPERATIONS.md` §8. No app code changed; the backend and frontend suites run unchanged.

**CI job "Backup Image Dry Run"** (`.github/workflows/ci.yml`, runs on every push/PR). It uses only test data: Postgres 18 with `npm run migrate` + `npm run seed` (`bdp_src`) and a migrated-only copy (`bdp_schema`), an `age` key generated inside the job, a local folder standing in for R2, and `ops/backup/test/hc_receiver.py` standing in for Healthchecks.io. No secrets, no Railway, no R2.

1. **ShellCheck**: `backup.sh`, `lib.sh` and every test script, with no findings.
2. **Dry run**: the real entrypoint dumps, checks, encrypts and "uploads". The test then checks the uploaded file is an age file with no readable dump data, decrypts it with the test key, restores it with `pg_restore` 18 into a scratch database, and compares exact row counts in every table. It also checks the log has only started / size / key / finished lines, that `/start` and success pings arrived, and that no file is left in the work folder.

   **Go-live database** (fix/backup-sanity-no-students): `bdp_golive` is a copy of `bdp_schema` with one tenant, one user and one owner membership, and zero students. That's the shape production has after `migrate` + `bootstrap:tenant`. The backup must pass (exit 0, upload, success ping, no secrets in the log). Its dump must be at least twice `DEFAULT_MIN_BYTES` (read from the image's `backup.sh`), and it must decrypt and restore with identical row counts in every table.
3. **Naming**: `backup_keys` at 12 UTC instants (just after midnight UTC, both sides of LA midnight in PST and PDT, both DST change days, New Year), plus two full runs with `BACKUP_NOW_EPOCH`. 2026-12-01 00:30 UTC gives `daily/2026-11-30` and no monthly copy; 2027-01-01 10:00 UTC gives both `daily/2027-01-01` and `monthly/2027-01`.
4. **Failures**: each must exit non-zero, log `FAILED at step: X`, send `/fail` with that step and no success ping, leave the work folder empty, and print no secret. The cases: database unreachable (`connect`); `sanity` with the reason checked in the log: no tables at all (`core tables missing`), migrated but zero schools, a school but no users (`database has no school or no users`), and school + owner but an empty `schema_migrations` (`database has no applied migrations`); `pg_dump` "succeeds" with an empty file, with 64 KiB of zeros, with a real dump cut off at 60%, or with a real dump that has 2 KiB of table data zeroed near the end (`check`; this last one passes the size and `--list` checks and is caught only by the full read); no recipient (`config`); invalid recipient (`encrypt`); S3 endpoint unreachable and destination not writable (`upload`); `pg_dump` reporting 17 and a real Postgres 17 server (`version-check`); a `*.proxy.rlwy.net` URL (`config`).
5. **Healthchecks.io down**: the backup still finishes with exit 0 and logs a warning.

**Pass:** "Result: N passed, 0 failed" at the end of the job log (the PR description has the full output).

**Not covered by CI** (checked by the owner after setup, OPERATIONS.md §8.2 step G7 and §8.4): the real R2 upload with the bucket-scoped token, Railway's cron trigger, and decrypting with the real private key.

### 2.110 Backend dependency security refresh (fix/backend-lockfile-security)

See `docs/ARCHITECTURE.md` §76.

**`backend/src/__tests__/compressedBodyCrash.test.ts`** runs the real app on a local port and sends raw requests to the unauthenticated `POST /api/v1/auth/login`, with a 50 ms pause between chunks:

1. gzip frame, 64 KiB of zero bytes, then 128 KiB of other bytes. **This is the crash.** With body-parser 1.20.3 the test fails on an uncaught `Z_DATA_ERROR`, which would have stopped a real server.
2. gzip frame + trailing bytes in one chunk.
3. gzip frame, then trailing bytes in a later chunk.
4. A gzip frame that decodes to over 1 MB, then trailing bytes.

Each must get a 4xx, with no uncaught exception, and the next plain request must still get its normal 400. Two more checks: malformed uncompressed JSON gets 400, and an ordinary error with no `expose` still gets a generic 500.

**Written first and run against the old code** (old lockfile, old `errorHandler`): all four failed. Case 1 failed on the uncaught `Z_DATA_ERROR`; 2-4 got 500. With the new lockfile only, case 1 passed and 2-4 still got 500. With the `errorHandler` change, everything passes.

**Pass:** the file passes, and the full suite passes under `TZ=UTC` and `TZ=America/Los_Angeles`, apart from the three files that assume a UTC process clock, which fail under Los Angeles on clean main too (§2.98: `tenantTimeHostileClock`, and the real-database `inviteTakeoverRealDb` and `migration006RealBackfill`).

**Running locally on Windows:** start vitest from a path with an upper-case drive letter (`C:\...`, e.g. PowerShell's `Set-Location 'C:\...'`). From `c:\...` (lower case) vitest loads itself twice and every file fails with "Vitest failed to find the runner" or "Cannot read properties of undefined (reading 'config')". Separately, with `core.autocrlf=true` the fixture `fixtures/routeRoleMatrix.txt` is checked out with CRLF line endings, so "matches the pinned matrix" in `apiRoutePermissions.test.ts` fails locally on every branch. It passes in CI (Linux, LF).

### 2.111 Safe post-login return path (fix/safe-return-path)

See `docs/ARCHITECTURE.md` §77.

- **`frontend/src/utils/safeReturnPath.test.ts`:** 6 kept paths (including a query string, an encoded space and `/login-help`) and 27 rejected ones:
  - double slash, no leading slash, `javascript:`, `https://`;
  - backslash raw or `%5C`/`%5c`;
  - `://` in the query;
  - tab, newline, space, U+00A0, NUL, DEL;
  - `%09`, `%0a`, `%0D%0A`, `%00`, `%7f`;
  - `/login` with a slash, query or hash.
  
  Non-strings are rejected too.
- **`frontend/src/pages/Login.returnPath.test.tsx`:** the real `LoginPage` with `location.state.from` built as ProtectedRoute builds it. It tests both redirect paths: already signed in (falls back to the role's landing page, `/my/today` for an instructor) and after submitting the form (falls back to `/`).
  - Unsafe paths: `/\evil.com`, `/%5Cevil.com`, `/%5cevil.com`, `//evil.com`, `https://evil.com`, `/\tevil`, `javascript:alert(1)` and `/login` all fall back.
  - Safe paths: `/payments/123/receipt?x=1`, `/settings` and `/accept-invite?token=abc123` pass through unchanged.
- **Written first, run against the old code:** 16 of the 23 Login tests failed, every unsafe path in both modes plus the instructor fallback. `/login` already fell back in the signed-in mode, through a second redirect. The helper test failed because the helper didn't exist yet.

**Click-through** (Playwright, `vite preview` build, local `bdp_local_test` database, 375px and desktop). Each case opens the link while logged out, is bounced to `/login`, and signs in.
- **Deep link `/payments/<id>/receipt?x=1`:** lands on that page, query included.
- **Crafted links `/\evil.com`, `/%5Cevil.com`, `//evil.com`:** land on `/`. These reach Login as `/`, because of App.tsx's catch-all route.
- **Route-matching `/payments/%5Cevil.com/receipt` and `/payments/%5C%5Cevil.com/receipt`:** reach Login with their own path and land on `/`.
- **Result:** 12/12. No navigation ever left the site.

The login limiter allows 10 attempts per 15 minutes per IP and counts successful logins. Run the two viewports separately, or restart the local backend between runs: the counter lives in memory.

**Pass:** both files pass; the full frontend suite passes under `TZ=UTC` and `TZ=America/Los_Angeles`.

### 2.112 bcrypt 6 (fix/backend-bcrypt-6)

See `docs/ARCHITECTURE.md` §78.

**`backend/src/__tests__/bcryptUpgradeCompat.test.ts`** (8 tests):

- Two hashes made once with bcrypt **5.1.1** are committed as fixed strings, one `$2b$` and one `$2a$`, both cost 10. Each still verifies with its password through `authService.verifyPassword`, and refuses a wrong password and an empty one.
- `authService.hashPassword` makes a 60-character `$2b$` hash with cost 10 (`bcrypt.getRounds`). The hash verifies, and a wrong password fails. The stored bcrypt 5 hashes have the same cost.
- `POST /api/v1/auth/login` for an existing user whose `password_hash` is the bcrypt 5 hash. The request sends the real login payload, `{ email, password }` (Login.tsx → AuthContext → `authApi.login`). The right password gets 200 with a token, `tenantId` and the user, and no hash in the response. A wrong password gets the generic 401 and no membership lookup.

**Written first and run against the old code** (bcrypt 5.1.1): all 8 pass. They guard against a regression, so after the upgrade they must still pass unchanged, and they do.

**Pass:** the file passes, and the full backend suite passes under `TZ=UTC` and `TZ=America/Los_Angeles` against a freshly migrated throwaway database (`TEST_DATABASE_URL` set, so the real-database files run too). Expected exceptions: `apiRoutePermissions`'s pinned matrix fails locally on Windows (CRLF, §2.110), and under Los Angeles only, `tenantTimeHostileClock` and `migration006RealBackfill` fail (§2.98, §2.110). Each of these fails the same way on clean main.

**Check the production tree:** `npm ls @mapbox/node-pre-gyp tar minimatch brace-expansion --omit=dev --all` (from `backend`) prints `(empty)`.

### 2.113 Vite 6 and the frontend served by Caddy (fix/frontend-vite-6)

See `docs/ARCHITECTURE.md` §79 and `docs/OPERATIONS.md` §9.

**`frontend/scripts/check-static-server.mjs <base-url> [--api-origin <origin>]`** checks a running frontend server over HTTP. It uses Node built-ins only and sends only GET and HEAD requests, so it is safe against production. It runs 38 checks:
- `/` is the app shell with `Cache-Control: no-cache`, and HEAD works.
- `/settings`, `/payments/<id>/receipt`, `/students?tab=all` and `/index.html` return the same shell, uncached.
- The hashed `/assets/*.js` and `*.css` that `index.html` references are served with the right type, `public, max-age=31536000, immutable`, `nosniff`, and gzip when asked.
- A missing `/assets/*.js` is a 404, not the shell, and is not cached as immutable.
- The security headers listed in ARCHITECTURE §79 are present, and Caddy's own `Server` header is removed. Railway's edge adds `Server: railway-hikari` in production, which is allowed (changed in fix/backend-node-24: the check used to require no `Server` header at all, so it could never pass behind Railway).
- The CSP is report-only, and its `connect-src` contains `'self'` and the API origin (default: the production backend).
- Seven traversal or dotfile paths (`/../package.json`, `/%2e%2e/...`, `/..%2f...`, `/assets/../../...`, `/assets/..%2f..%2fCaddyfile`, `/.env`, `/.git/config`) never return a file from outside `dist/`.
- `/health` is 200.

**Written first and run against the old setup** (`vite preview --host 0.0.0.0 --port 4173`, Vite 6 build): 24 passed, 14 failed. The failures were the six security headers, the two CSP checks, the two asset `Cache-Control` and two asset `nosniff` checks, and the missing asset (200 with the app shell). Against Caddy with `frontend/Caddyfile`: 38 passed, with `BDP_API_ORIGIN` set and with the production default.

**CI** (Frontend Build & Type Check, after the build) does the following:
1. Downloads Caddy 2.11.9 for Linux from the official release and checks it against the published SHA-512.
2. Fails if `caddy fmt` would change `frontend/Caddyfile`, or if the file contains `{{` (Railpack renders it as a Go template).
3. Runs `caddy validate`, serves `dist/` with the Caddyfile on port 4173, and runs the checker. On failure it prints Caddy's log.

The frontend job now runs on Node 24, the same major as production's frontend build.

**Running Caddy locally (Windows)** (no Docker needed):
1. Download `caddy_<version>_windows_amd64.zip` and `caddy_<version>_checksums.txt` from github.com/caddyserver/caddy/releases.
2. Check the zip's SHA-512 against the checksums file (`Get-FileHash -Algorithm SHA512`).
3. Keep the binary outside the repo.
4. From `frontend`, after `npm run build`:
   ```powershell
   $env:BDP_DIST_DIR = (Resolve-Path dist).Path -replace '\\','/'
   $env:BDP_API_ORIGIN = 'http://localhost:4100'
   & <path>\caddy.exe run --config Caddyfile --adapter caddyfile
   node scripts/check-static-server.mjs http://localhost:4173 --api-origin http://localhost:4100
   ```

**Click-through** (Playwright, Chromium, 375×812 and 1366×900): Caddy 2.11.9 on port 4173 served a production build with `VITE_API_URL=http://localhost:4100/api/v1`. The data was the fake `bdp_local_test` database from `npm run local-env`. Its servers were stopped, and the backend was started again on 4100 with the same overrides plus `ALLOWED_ORIGINS=http://localhost:4173`.

The script did these, in order:
1. Logged in through the real form as `admin@example.com`.
2. Loaded `/students`, `/lessons` and `/payments`.
3. Loaded `/settings`, then reloaded it.
4. Loaded `/payments/<a real payment id>/receipt`, then reloaded it.
5. Followed the in-app link to Students (through the menu on the phone).

It recorded every console message, page error and HTTP response of 400 or above.

- **Result:** 14/14 per viewport. Every document was `no-cache`, and both deep links stayed on their URL after the reload.
- **CSP report-only messages: none** on any of these screens, at either width. No console errors, no page errors, no 4xx or 5xx.
- **The listener was proven to work:** on the same server, a deliberate `fetch` to an origin outside `connect-src` and an inline `<style>` each produced a "report-only" console message.

**Pass:**
- The checker passes against the local Caddy and in CI.
- tsc, lint (0 errors) and build are clean.
- The full frontend suite passes under `TZ=UTC` and `TZ=America/Los_Angeles`.
- After merge, the checker passes against `https://budget-drive-production.up.railway.app` (OPERATIONS §9).

### 2.114 Backend on Node 24 (fix/backend-node-24)

See `docs/ARCHITECTURE.md` §80 and `docs/OPERATIONS.md` §10. No backend code changed, so no new test file was written. The proof is the existing suite, run on both Node versions against the same kind of throwaway database.

**Setup.** Node 20.20.2 (what production ran) and Node 24.24.0 were each downloaded from nodejs.org and checked against its `SHASUMS256.txt`, and kept outside the repo.

Each full run used a freshly created and migrated local database `bdp_local_node24`, with `TEST_DATABASE_URL` set so the real-database files ran too. The environment matched CI: only `DB_*`, `TEST_DATABASE_URL` and `TZ` were set; nothing else came from `backend/.env`. Vitest was started from `C:\` (upper case, §2.110).

**Node 20.20.2 (before):**

| `TZ` | Result | Failing files |
|---|---|---|
| `UTC` | 1,930 of 1,931 pass | `apiRoutePermissions` pinned matrix (CRLF, local only) |
| `America/Los_Angeles` | 1,915 pass, 14 skipped | the same, plus `tenantTimeHostileClock` and `migration006RealBackfill` (§2.98/§2.110) |

**Node 24.24.0 (after), with `npm ci` reinstalled on npm 11.21.3 and `NODE_OPTIONS=--trace-deprecation`:** the same counts and the same failing files in both time zones. No deprecation warnings.

**Also on Node 24.24.0:**
- tsc clean.
- Lint: 0 errors, 141 warnings (the limit is 142).
- `npm run build` OK.
- `npm run migrate` applies 001-016 to an empty database.
- bcrypt hashes and verifies, loading `prebuilds/win32-x64/bcrypt.node` (no compile).
- `node --trace-deprecation dist/index.js` starts: `/health` is `UP`, the database is `healthy`, `Email: OFF`, and there's no deprecation warning.

**Compatibility scan** (repeatable, from `backend`, with `semver` from the tree): every `engines.node` in `package-lock.json` is checked with `semver.satisfies('24.24.0', range)`. 351 packages declare one, and all accept 24.24.0.

**CI:** the Backend Build & Type Check and Backup Image Dry Run jobs now run Node 24, as the frontend job already did. In PR #86's run, all three jobs printed `node: v24.24.0`, and the backend job passed 193 of 193 test files. The log has no `DEP0040` (punycode), `DEP0169` (url.parse) or `EBADENGINE` lines. The deprecation warnings had come from `actions/setup-node@v4` itself, now `@v7`.

**Pass:**
- The backend suite on Node 24 matches Node 20, file for file. The only failures are the three listed above, all local-only or LA-only.
- All three CI checks pass on Node 24.
- After merge, the backend's build log shows `node │ 24.x.x │ package.json > engines > node (24.x)`, and `/health` is `UP` (OPERATIONS §10).

### 2.115 Dependency catch-up and Dependabot setup (chore/dependency-catch-up)

See `docs/ARCHITECTURE.md` §81 and `docs/OPERATIONS.md` §11.

**Setup.** Everything ran on Node 24.24.0 / npm 11.21.3, checked against nodejs.org's `SHASUMS256.txt` and kept outside the repo. The databases were fresh local **Postgres 18.7** ones (port 5433), with `TEST_DATABASE_URL` set so the real-database files ran. Only `DB_*`, `TEST_DATABASE_URL` and `TZ` were set, as in CI, and vitest was started from `C:\` (upper case, §2.110).

**Baseline first.** Untouched `main` (4e77cf0) was checked out in a separate git worktree, `npm ci`'d and run the same way, so before and after are directly comparable.

**New tests:**
- **`backend/src/__tests__/googleAuthInvalidGrantContract.test.ts`** (3 tests). It uses the real `google-auth-library` `OAuth2Client`, with `endpoints.oauth2TokenUrl` pointed at a local HTTP server.
  - Google's real 400 `{"error":"invalid_grant",...}` makes `getAccessToken()` reject with `invalid_grant` in the message, which `googleCalendarService` relies on.
  - A 503 doesn't mention it.
  - A 200 returns the new token.

  It passes on both the old (11.2.0 / gaxios 7.3.1) and new (11.4.1 / gaxios 8.4.0) trees. It guards the gaxios 8 bump and future ones; `googleCalendarService.test.ts` mocks the error text.
- **`backend/src/__tests__/rateLimiterNoDeprecation.test.ts`.** Importing `middleware/rateLimiter.ts` emits no `DeprecationWarning` / `WRN_ERL_*` warning. It has its own file because Node warns once per process. **Written first:** it failed on the default import with express-rate-limit 8.7.6, and passes with `import { rateLimit }`.
- **`SmartBookingForm.test.tsx`**, new test "clearing the cost leaves the box empty (not "0") and counts as $0.00". After updating, the existing test "preserves an explicitly-entered cost..." failed with `expected '099' to be '99'` (user-event 14.6.15). **Written first:** both failed on the old `ConfirmStep`, and both pass with the fix.

**Results, backend:**

| Run | `main` (before) | This branch (after) |
|---|---|---|
| tsc | clean | clean |
| Lint | 0 errors, 141 warnings | 0 errors, 141 warnings |
| Build / `migrate` (001-016 on an empty database) | OK | OK |
| Tests, `TZ=UTC` | 1,930 of 1,931 | 1,934 of 1,935 |
| Tests, `TZ=America/Los_Angeles` | 1,915 pass, 14 skipped | 1,919 pass, 14 skipped |
| `DeprecationWarning` lines (`--trace-deprecation`) | not run | 0 (78 before the `rateLimit` fix) |

The only failures are the same on both sides:
- `apiRoutePermissions`'s pinned matrix (CRLF, local only, §2.110);
- under LA only, `tenantTimeHostileClock` and `migration006RealBackfill` (§2.98, §2.110).

**Results, frontend:**

| Run | `main` (before) | This branch (after) |
|---|---|---|
| tsc | clean | clean |
| Lint | 0 errors, 111 warnings | 0 errors, 111 warnings |
| Build | OK | OK |
| Tests, `TZ=UTC` | 1,427 of 1,427 | 1,428 of 1,428 |
| Tests, `TZ=America/Los_Angeles` | 1,427 of 1,427 | 1,428 of 1,428 |

**Click-through** (Playwright 1.66 Chromium, 375×812 and 1366×900):
- **Setup:**
  - fake data from `npm run local-env` on Postgres 18;
  - the built backend on port 4100, with local-env's overrides (email and SMS off) plus `ALLOWED_ORIGINS=http://localhost:4173`, started with `--trace-deprecation`;
  - a production build (`VITE_API_URL=http://localhost:4100/api/v1`) served by Caddy 2.11.9 with `frontend/Caddyfile`. Caddy was downloaded from the official release and checked against its SHA-512.
- **`check-static-server.mjs`:** 38 passed, 0 failed.
- **Backend startup log:** `Email: OFF`, and no deprecation warning.
- **The script did these, in order:**
  1. Logged in as `admin@example.com`.
  2. Read the sidebar links from the page, after the feature-flagged ones had loaded, and clicked each one, opening the menu first on the phone. There were 14: `/`, `/students`, `/instructors`, `/vehicles`, `/lessons`, `/scheduling`, `/certificates`, `/archive`, `/instructor-earnings`, `/payments`, `/approvals`, `/notifications`, `/notification-history`, `/settings`. Each check: the URL matched, there was no error boundary, and the page had content.
  3. Opened `/payments/<id>/receipt` directly and **reloaded** it: 200, `no-cache`, same URL, receipt shown.
  4. Opened **Students → More actions → Book lesson** → **Find available instructors** → the first instructor → the first slot → Confirm. In the cost box it pressed Ctrl+A and Backspace, typed `99`, then closed without booking.
- **Result:** 19/19 at each width. Cost box: `150` → cleared `""` → `99`, button "Confirm Booking - $99.00". No CSP report-only messages, no console errors or warnings, no HTTP response of 400 or above.
- **Same cost-box steps on `main`'s build** (same Caddy and backend): cleared **`"0"`**, typed **`"099"`**, at both widths. So the bug is real in a browser, not only in user-event.

**Config checks:**
- `.github/dependabot.yml` validates against SchemaStore's `dependabot-2.0.json`.
- Both workflows validate against `github-workflow.json`.

In each case a deliberate typo (`applies-to: version-update`, `workflow_dispach`) was rejected, which proves the validator checks.

**`npm-audit-summary.mjs`,** run on:
- the real `npm audit --omit=dev --audit-level=high --json` output for both packages: exit 1, listing nodemailer and react-router (the expected first result, OPERATIONS §11.2);
- a moderate-only report: exit 0;
- an npm error report (`ENOLOCK`): exit 1;
- a non-zero npm exit with nothing high: exit 1;
- a missing file: exit 1.

The workflow itself first runs after merge: Actions → **Dependency Audit** → **Run workflow**.

**Pass:**
- The backend matches `main` file for file, plus the new tests.
- The frontend passes in full under UTC and LA.
- The three CI checks are green.
- The click-through is 19/19 at both widths.

### 2.116 node-cron 4 (chore/node-cron-4)

See `docs/ARCHITECTURE.md` §82. Backend only, with no UI change, so there is no click-through.

**New file `instructorLicenseCron.test.ts`** (6 tests). `node-cron`'s `schedule` is replaced by a recorder, and the database, tenant settings and license check are mocked.
- The default expression is `0 8 * * *`, it passes `cron.validate`, and no `timezone` is passed, so it runs on the server clock.
- `INSTRUCTOR_LICENSE_CRON_SCHEDULE` overrides the expression.
- Calling the recorded handler with a v4-style context object runs `runInstructorLicenseCheck` once per tenant, each with `tenantToday(<that tenant's timezone>)`.
- A failing tenant doesn't stop the others, and a database error doesn't throw out of the handler.
- `stopInstructorLicenseCron()` calls the task's `stop()`.
- The real v4 scheduler (`createTask` + `getNextRuns(2)`, with the same expression and options) gives the next two runs at 08:00 on the server clock, on different days. This is v4 API, so it was added after the upgrade. It passes under `TZ=UTC` and `TZ=America/Los_Angeles`.

The first five tests were written first and passed on node-cron 3.0.3, then on 4.6.0 with no change to the job.

**Startup:** `node dist/index.js` against a fresh `npm run local-env` database (dropped afterwards) logged `Initializing instructor license expiry cron job` and `Instructor license expiry cron job started successfully`, and `/health` was `UP`.

**Pass:**
- The backend suite matches `main`, plus the new file. The only failure is the `apiRoutePermissions` pinned matrix (CRLF, local only).
- tsc and build are clean, and lint shows 0 errors with 141 warnings (the limit is 142).
- The three CI checks are green.

### 2.117 nodemailer 10 (chore/nodemailer-10)

See `docs/ARCHITECTURE.md` §83. Backend only, with no UI change, so there is no click-through.

**New file `emailTransportNodemailer.test.ts`** (5 tests). `config/email` and nodemailer both run for real. `createTransport` records its options and returns nodemailer's own **stream transport**, which builds the complete MIME message without opening a socket.
- With `SMTP_*` set, `createEmailTransporter()` passes `{ host, port: 587, secure: false, auth }` to `createTransport`. `SMTP_SECURE=true` with port 465 passes `secure: true`.
- `verifyEmailConnection()` against a real SMTP transport on `127.0.0.1:9` (closed) returns `false` and doesn't throw.
- The lesson invite (`sendLessonInviteForLesson`) renders with:
  - the right envelope, `From`, `To` and RFC 2047 subject;
  - text, html and `text/calendar; method=REQUEST` parts;
  - an `.ics` attachment that decodes to a `VCALENDAR` with `METHOD:REQUEST`.
- A `notificationProcessor` email (`retryNotification`, booking confirmation) renders with text and html parts to the queued recipient.

The test was written first and passed 5/5 on nodemailer 7.0.13, then 5/5 on 10.6.7 with no app change. One difference showed up: 7's stream transport ignored `newline: 'unix'` (fixed in 8.0.11), so the test normalizes line endings. This only affects the stream transport, never SMTP.

**Byte-for-byte check** (a scratch script outside the repo): the invite shape and a plain reminder were rendered through the stream transport, with `Message-ID`, `Date` and the MIME boundaries normalized. Output on 7.0.13 and 10.6.7 was identical (same size, same SHA-256).

Email OFF is unchanged and still covered by `emailOffSafe*.test.ts`. The built server started with `Email: OFF`.

**Pass:**
- The backend suite matches `main`, plus the new file. The only failure is the `apiRoutePermissions` pinned matrix (CRLF, local only).
- tsc and build are clean, and lint shows 0 errors with 141 warnings (the limit is 142).
- The three CI checks are green.
- After both this PR and the react-router PR are merged, the weekly Dependency Audit is green (OPERATIONS §11).

### 2.118 react-router 7 (chore/react-router-7)

See `docs/ARCHITECTURE.md` §84.

**New file `App.routes.test.tsx`** (8 tests) renders the real `AppRoutes` (now exported from `App.tsx`) under a `MemoryRouter`. Only `useAuth`, `useTenant`, the two layout shells and four page bodies are stubbed. The routes, `ProtectedRoute`, `RequireRole`, the catch-all and `LoginPage` with `safeReturnPath` are real.
- **Signed out:**
  - `/settings` goes to `/login`, remembering `/settings`.
  - `/payments/p-1/receipt?print=1` goes to `/login`, remembering the path and query.
  - An unknown URL goes to `/` and then `/login`.
- **Signed in:**
  - `/login` with `from=/settings` returns to Settings.
  - The receipt deep link renders with its `:id` and no app shell.
  - An unknown URL goes to the dashboard.
  - Staff opening `/settings` are sent to `/`.
  - An instructor is sent to `/my/today`.

**Order:**
1. The test was written and passed 8/8 on 6.30.6.
2. The v7 future flags were turned on, and the full suite passed on 6.30.6 under UTC and LA.
3. Then came 7.18.8 (with the `future` prop removed): the full suite passed, 114 files and 1,436 tests, under `TZ=UTC` and `TZ=America/Los_Angeles`.

`npm audit --omit=dev` on the frontend is 0 vulnerabilities. Before, on 6.30.6, it had GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg, GHSA-7m2v-44vx-v55w (moderate) and GHSA-x8j4-g9rr-8j87 (high).

**Click-through** (Playwright, Chromium, 375×812 and 1366×900), on the setup of §2.113:
- Caddy 2.11.9 (the official Windows release, SHA-512 checked) on port 4173 served a production build with `VITE_API_URL=http://localhost:4100/api/v1`, using `frontend/Caddyfile`.
- The backend ran on 4100 against a fresh `npm run local-env` database, with local-env's overrides (email and SMS off) plus `ALLOWED_ORIGINS=http://localhost:4173`. The database was dropped afterwards.
- `check-static-server.mjs` passed 38/38 against it first.

The script did these, in order:
1. Opened `/settings` signed out (the shell came back 200 `no-cache`) and landed on `/login`.
2. Signed in through the real form as `admin@example.com` and was **returned to `/settings`**.
3. Clicked all 14 sidebar links (through the menu on the phone), checking the URL and that each page rendered.
4. Pressed browser **Back**.
5. Reloaded `/settings`.
6. Opened `/payments/<a real id>/receipt` and reloaded it (200, `no-cache`, same URL, receipt shown, no sidebar).
7. Opened an unknown URL, which went to `/`.
8. Logged out through the account menu (landed on `/login`, token cleared).
9. Opened `/payments` signed out, which went to `/login`.

- **Result:** 24/24 per viewport.
- **No** console errors or warnings, **no** CSP report-only messages, **no** HTTP 4xx/5xx.

**Pass:**
- The frontend suite passes under UTC and LA.
- tsc and build are clean, and lint shows 0 errors with 111 warnings (the limit is 112).
- The three CI checks are green.
- The click-through is 24/24 at both widths.
- After merge, the Dependency Audit is green.

### 2.119 ESLint 10 and typescript-eslint 8, flat config (chore/eslint-10)

See `docs/ARCHITECTURE.md` §85. This is a lint-config change only: no app code changed, so there's no click-through.

**Parity check** (repeatable): run ESLint with `-f json` on `main` (ESLint 8, a temporary worktree) and on this branch (ESLint 10), each with its package's lint command. Then compare the reports by relative file, line and rule.

| | Files linted | Errors | Warnings | Findings only in old | Findings only in new |
|---|---|---|---|---|---|
| Backend | 334 / 334 | 0 / 0 | 141 / 141 | none | none |
| Frontend | 409 / 409 | 0 / 0 | 111 / 111 | none | none |

Before the pinned defaults (ARCHITECTURE §85), the new versions added 12 errors and 3 warnings on the backend, and 2 errors and 2 warnings on the frontend.

**Rules still fire:** code piped in on stdin (never written to the repo) gave:
- a conditional `useState` → `react-hooks/rules-of-hooks` error;
- `const x = require(...)` → `no-var-requires` error, in both packages;
- `: any` → `no-explicit-any` warning.

**Also:**
- **Backend:** tsc and build clean. The full suite matches `main` (the only failure is the CRLF `apiRoutePermissions` matrix, local only).
- **Frontend:** tsc and build clean. The full suite passes under UTC and LA.
- **Audit:** the full `npm audit` (dev included) leaves only `@bsv/sdk` (moderate, backend).

**Pass:**
- `npm run lint` is 0 errors and within the caps (142 backend, 112 frontend) in both packages.
- The three CI checks are green.

### 2.120 Number boxes show what was typed (fix/number-input-display)

See `docs/ARCHITECTURE.md` §86 for the 21 boxes and the shared `NumberInput`.

**Automated, written first and run on the old code.** Each box: clear it, type, check that the box shows exactly the typed text, submit, and check the number sent. Money boxes use `99`, `12.5`, `12.50` and `0.50`; hours use `99` and `7.5`; whole numbers use `99`.

| Test file | Boxes | Failed on the old code |
|---|---|---|
| `common/NumberInput.test.tsx` (new) | the component: typing, fallback on leaving, blank zero, limits, outside updates, `undefined`, props | new file |
| `payments/RefundDialog.test.tsx` | refund amount; empty → button disabled | `0.50` (showed `.50`) |
| `payments/CorrectionDialog.test.tsx` (new) | corrected amount; empty → button disabled | `0.50` |
| `payments/PaymentModal.test.tsx` | payment amount; empty → "Amount must be greater than 0" | `0.50` |
| `instructors/InstructorModal.test.tsx` | hourly rate | `0.50` |
| `students/StudentModal.test.tsx` | training hours; empty → 0 on leaving | `99`, `7.5` (box showed `0`) |
| `lessons/LessonDetailsPanel.test.tsx` | cost; empty → 0 on leaving | all four (box showed `0`) |
| `certificates/stock/CertificateStockSection.test.tsx` | hand-out count; empty → 1; 150 → 100 | `99` (box showed `1`) |
| `pages/Settings.test.tsx` | all 14: 28 typed cases on General and 3 on Scheduling, plus empty → the old fallback for each | all 31 typing cases (box showed `6`, `30`, `150`, `90`, `120`, `1`, `0`, `50`, `24`) |

The "empty box" cases passed on the old code too: they pin the saved value, which did not change.

**Full suite:** 1525/1525 under UTC and LA. tsc, build and lint are clean (111 warnings, as on `main`).

**Click-through** on the production build served by Caddy (`frontend/Caddyfile`), on fresh `npm run local-env` data, signed in as the owner, at 375×812 and 1366×900. Every box was cleared with select-all and Backspace, then typed into. The script records the request the app sent and reads the value back from the server.
- **Settings, General:** all 11 boxes typed (including `7.5`, `12.50`, `12.5`, `0.50`, `99`) and saved. The request carried those numbers, the server stored them, and the boxes show them after a reload. An emptied Default Lesson Cost shows `150` once you leave it.
- **Settings, Scheduling:** all 3 boxes typed, saved and shown after a reload.
- **Record payment:**
  - Empty stays empty and is refused ("Amount must be greater than 0"), with nothing sent.
  - `12.50` / `0.50` showed as typed and were sent as 12.5 / 0.5.
- **Correct payment:**
  - Empty stays empty with the button disabled.
  - `99` / `12.50` were sent, and the new payment is on the student.
- **Refund:**
  - Empty stays empty with the button disabled.
  - `12.5` / `0.50` showed as typed, the button read "Refund $12.50" / "Refund $0.50", and the server stored refunds of 12.5 / 0.5.
- **Instructor hourly rate:** `45.50` / `12.5` were sent and stored.
- **New student training hours:** `99` / `7.5` were sent and stored.
- **Edit student training hours:** `7.5` / `12` show and are sent. The server ignores the value on update; that is existing behaviour, not changed here.
- **Lesson cost:** `12.50` / `99` were sent and stored.
- **Certificate hand-out:** `12` / `3` drive the next-forms lookup. `150` shows `100` once you leave the box, and the lookup asks for 100. Nothing was handed out.
- **Result:** 61/61 at each width. No console errors or warnings, no HTTP response of 400 or above.

**Pass:** the tests above pass, and at each width the click-through shows and saves exactly what was typed.

### 2.121 Training hours on edit, "not set" hourly rate, Settings zeros (fix/112-followups)

See `docs/ARCHITECTURE.md` §87 for the rules and the per-field decisions.

**Automated, written first and run on the old code.** Route tests send the real frontend payload: StudentModal's whole edit form, InstructorModal's whole form, and Settings > General's whole form.

| Test file | What it proves | On the old code |
|---|---|---|
| `studentTrainingHoursRealDb.integration.test.ts` (new, real Postgres) | changed hours saved on the active BTW enrollment, with the rest of the edit; the list and `GET` return them as `activeEnrollment.hoursRequired`; no `hoursRequired` sent leaves them alone; certificate on file → 409 and nothing saved; the same number with a certificate saves; no active program → 409 and nothing saved; a finished program's or DE-only student's shown number saves as unchanged; only the active enrollment changes; another school's student → 404 | saving, both 409s and the active-only case failed (hours stayed 6, status 200) |
| `instructorHourlyRateNotSet.test.ts` (new) | edit with the box emptied (0 or null) stores NULL; a real rate is stored as typed | 0 was stored as 0 |
| `settingsNumberFloors.test.ts` (new) | `PUT /tenant/settings` and `PUT /availability/settings`: each "0 not valid" field is a 400 naming the box, nothing saved; window 0 and buffer 0 save; several broken boxes in one message; the onboarding body | 16 of 19 failed (0 was accepted) |
| `students/StudentModal.test.tsx` | edit sends changed hours only; untouched or retyped hours are not sent; a 409 shows the server's reason and keeps the form open; an adult's box shows their program's hours | unchanged/retyped sent `hoursRequired`; the 409 was an unhandled rejection; the adult saw the default |
| `instructors/InstructorModal.test.tsx` | the "not set" note; emptied or 0 sends null on edit and create; a real rate is sent as typed | null cases sent 0; no note |
| `pages/Settings.test.tsx` | General: each "0 not valid" box shows 0, Save is refused with its message under the box and by Save, nothing sent; window and DE discount save 0; fixing a box clears its message; the fee message points to the window. Scheduling: buffer 0 saves and a saved 0 loads as 0; duration and max students refused | every refusal case (0 was swapped for the fallback and saved); buffer 0 reloaded as 30 |

The #112 tests that pinned the old fallbacks (an empty box shows 150/24/…) now pin the new rule.

**Full suites:** backend all pass except the known Windows line-ending matrix test (real-DB tests included, against a local Postgres). Frontend 1538/1538 under UTC and LA. tsc, build and lint are clean (backend 141, frontend 111 warnings, as on `main`).

**Click-through** on the production build served by Caddy, on fresh `npm run local-env` data, signed in as the owner, at 375×812 and 1366×900. The script reads what the app sent and what the database stored.
- **Settings, General:** the 9 "0 not valid" boxes, emptied (375) or typed 0 (1366), all show 0. Save sends nothing; each message shows under its box and in the "Not saved:" line; each box is marked invalid. Typing 95 clears that box's message. Late Cancellation Window 0 is sent, stored 0, and shows 0 after a reload. The window's description explains 0.
- **Settings, Scheduling:** duration 0 and max students 0 are refused with their messages, and nothing is sent. Buffer 0 (the "None" chip at 375, typed at 1366) is stored 0 and reloads as 0 with "None" selected.
- **Instructor rate:** the note shows. 45.50 is stored as 45.50. Emptied (375) or typed 0 (1366), it is sent as null and stored NULL, and the Instructors list shows N/A.
- **Edit Student hours:**
  - On an active program, the box opens with the hours on file. A changed value (7.5 / 8.5 / 10.5) is sent, gets 200, and is stored on the active enrollment; reopening shows it.
  - An edit that leaves the box alone doesn't send it, and saves.
  - Finished program: a change is refused with the reason, and the form stays open with the typed value. Editing anything else still saves.
  - Certificate on file (one issued certificate added to one student in the local database): refused with the reason.
- **Result:** 45/45 at each width. The only console errors and failed responses are the two deliberate 409 refusals: the browser's own "Failed to load resource" line and the app's existing `Update student error` log.

**Pass:** the tests above pass; at each width, 0 saves where it is valid and is refused with a clear message where it isn't, an empty rate is "not set", and Edit Student's hours save and show.

### 2.122 Test environment for staff practice (feat/staging-env)

See `docs/ARCHITECTURE.md` §88 for the design, and `docs/OPERATIONS.md` §12 for the runbook.

**Automated, written first and run on the old code.**

| Test file | What it proves | On the old code |
|---|---|---|
| `appEnv.test.ts` (new) | `APP_ENV` unset, empty, a typo or `production` → production. `staging`/`development` recognised (case and spaces ignored). `[TEST] ` added only in staging, and only once | module missing |
| `googleCalendarTestPrefix.test.ts` (new) | a synced event's title starts `[TEST] ` in staging only. Production's title is unchanged. An update keeps a single prefix | staging titles had no prefix |
| `googleCalendarService.test.ts` | the instructor's calendar is named `[TEST] <school> - Driving Lessons` in staging, unchanged otherwise | staging case failed |
| `stagingSeedGuard.test.ts` (new) | refuses with `APP_ENV` unset or `production`; with Railway's environment not `staging`; with `PRODUCTION_DB_HOST` unset; when `DB_HOST`, `PGHOST` or the `DATABASE_URL` host matches it (case-insensitive, comma list); when the database holds any school but the practice school; with a short or missing seed password. The wipe description names the school and counts | module missing |
| `stagingGoogleCleanup.test.ts` (new) | each connection's calendar is deleted; a revoked token (`reconnect_required`) is skipped and reported; 404/410 is "already gone"; 503 is "not configured"; another error is "failed" and the rest still run; the report lists each | module missing |
| `components/common/EnvironmentBanner.test.tsx` (new) | staging: the bar's text, `[TEST]` title, the banner-height variable. Production: nothing rendered, title and variable untouched | component missing |
| `App.environmentBanner.test.tsx` (new) | the whole `App` at `/login`: the bar in staging, none in production | no bar in staging |
| `contexts/TenantContext.test.tsx` | the school's tab title gets `[TEST] ` in staging only | staging case failed |
| `scripts/check-static-server.mjs` | production: no `X-Robots-Tag`, robots.txt is the app shell (40 checks). `--staging`: `X-Robots-Tag: noindex, nofollow` on the page and an asset, robots.txt disallows all (41 checks). CI runs both | n/a (checker) |

**Seed and reset, locally.** Use a throwaway database: `npm run local-env` always loads the standard seed, so create an empty one by hand and drop it afterwards. Run from `backend` after `npm run build`, with `APP_ENV=staging`, `PRODUCTION_DB_HOST=<any other host>`, `STAGING_SEED_PASSWORD` set and `DB_NAME` set to the throwaway database:
1. `npm run staging:seed`: prints counts, the lessons by day (relative to the school's today) and the logins.
2. `npm run staging:seed`: again, refused ("already loaded").
3. `npm run staging:seed -- --reset` twice: the wipe description, the 10-second wait, the Google cleanup report, `16 newly applied`, then the same counts as step 1.
4. Refusals, each `exit 1` and "Nothing was written":
   - `APP_ENV` unset;
   - `PRODUCTION_DB_HOST` equal to `DB_HOST`;
   - `PRODUCTION_DB_HOST` unset;
   - `RAILWAY_ENVIRONMENT_NAME=production`;
   - a database holding another school.

Result (Dec 18, LA): 1 school, 7 logins, 3 instructors, 11 students, 24 lessons, 11 payments, 2 adjustments, 1 approval waiting, 1 late-cancel fee owed to the instructor, 75 forms, 1 certificate issued, and the same after each reset. A run with `STAGING_TIMEZONE=Pacific/Honolulu` showed the "later today" lesson. All five refusals refused.

**Click-through** on the Caddy build with `VITE_APP_ENV=staging` and `BDP_NOINDEX=true`, at 375×812 and 1366×900. On the login page and after each of the 7 logins, the bar is at the top, the header sits below it, the tab title starts `[TEST]`, and `X-Robots-Tag` is present. Instructors land on My Schedule and the others on the Dashboard. On a phone the sidebar drawer opens below the bar. The production build at both widths: no bar, no `[TEST]`, no `X-Robots-Tag`, no gap. Note: at the time, 10 logins from one machine within 15 minutes tripped the login limit, so the local backend was restarted between rounds. Since §2.123 successful logins don't count.

**Pass:** the tests above pass; the seed is repeatable and refuses everywhere but staging; the bar shows in staging only.

### 2.123 Sign-in and API rate limits (fix/login-rate-limits)

See `docs/ARCHITECTURE.md` §89 for the rules and numbers. Earlier sections' notes that "the login limiter allows 10 sign-ins per 15 minutes per IP" (and the advice to restart the backend between click-through runs) no longer apply: successful sign-ins don't count.

**Automated, written first and run on the old code.** `loginAndApiRateLimits.test.ts` (new) drives the real app and the real login code over a mocked database. Each test starts with fresh counters, and client addresses come through `X-Forwarded-For`.

| Test | On the old code |
|---|---|
| 11 different staff sign in from one address: all 200 | failed (11th was 429) |
| one person signs in 30 times in a row: all 200 | failed |
| 10 wrong passwords for one email → 11th attempt (right password) 429 with the new message | failed on the message only |
| email case and spaces count as the same account | passed |
| one email blocked; a colleague on the same address still signs in | failed |
| successful sign-ins in between don't hide failures | passed |
| spray: 30 failures across 30 emails answered (401), the 31st 429 | failed (11th was 429) |
| the spray cap is per address: another address still signs in | passed |
| accept-invite: 10 failures answered, 11th 429, sign-in still works | failed (shared counter) |
| 12 failed sign-ins don't use up the invite budget | failed |
| API (`RATE_LIMIT_MAX_REQUESTS=5`): two signed-in users at one address each get 5 | failed |
| API: a signed-in user's budget follows them to another address | failed |
| API: requests without a token are limited per address | passed |
| API: forged tokens (wrong secret, a new user id each time) share the address budget | passed |
| API: expired tokens share the address budget | passed |
| API: a signed-in user doesn't use up the signed-out budget of their address | failed |
| no express-rate-limit configuration error or warning (`ERR_ERL_*`, e.g. the IPv6 key check) | n/a (new) |

Also changed: `rateLimiter.test.ts` (the 11th failed attempt for one email is 429, replacing "the 11th login of any kind"), and `rateLimiterNoDeprecation.test.ts` (the new limiter names).

**Full suite:** backend 2020 passed; the only failure is the known Windows line-ending matrix test (no routes changed). tsc, build and lint clean (141 warnings, as on `main`).

**Pass:** an office signs in freely; one account's wrong passwords and a spray across accounts are both refused; invites have their own counter; signed-in users have their own API budget.

### 2.124 Google Calendar resync uses the school's today (fix/google-sync-tenant-today)

See `docs/ARCHITECTURE.md` §90.

**Automated, written first and run on the old code.** `googleCalendarUpcomingTenantDay.test.ts` is new. It fakes the clock, and its mocked database applies the query's own date filter: `CURRENT_DATE` is the UTC date, as on Railway's Postgres. The test records which lessons the per-lesson sync looks up. It was run under `TZ=UTC` and `TZ=America/Los_Angeles`, with the same results in both.

| Test | On the old code |
|---|---|
| 5 pm Pacific (01:00 UTC the next day): yesterday's lesson is left out; later today's and tomorrow's are synced | failed (today's later lesson was skipped) |
| 5 pm Pacific: the query's today is Dec 19 (Pacific), not Dec 20 (UTC) | failed |
| Auckland, 00:30 on Dec 20 (UTC still Dec 19): yesterday's lessons there are not synced | failed (they were) |
| 9 am Pacific, when both dates agree: today and later are synced | passed |
| no timezone set: the app default (Los Angeles) is used | failed |
| reads only this school's settings and this instructor's lessons | failed (no settings read) |

`googleCalendarSyncService.test.ts`: the two existing backfill tests now queue the settings read before the lessons query.

**Full suite:** backend 2026 passed. The only failure is the known Windows line-ending matrix test. tsc, build and lint are clean (141 warnings, as on `main`).

**Pass:** a resync at any hour includes all of the school's today and nothing from its yesterday.

---

### 2.125 Phase 1 polish (fix/phase1-polish)

See `docs/ARCHITECTURE.md` §91.

**Automated, written first and run on the old code.** The bodies are the screens' own: StudentModal's whole form (empty strings, `initialEnrollment`), the with-guardian body, the enrollment panel's `{ programType, hoursRequired }` and `{ hoursRequired, permit: undefined, externalDeCompleted: undefined }`, and Settings > General's whole form.

| File | What | On the old code |
|---|---|---|
| backend `trainingHoursBounds.test.ts` (new) | all 6 routes: 0, -2, 'abc', '', true, 200.5, 600 refused with the message and nothing saved; 6, 7.5, 0.5, 200, '8' accepted; undefined/null pass; '8' reaches the service as 8; an edit without the field is not checked; Settings default hours over 200 refused | 44 failed |
| backend `noShowFeeOff.test.ts` (new) | Settings $0 saves, negative refused; no-show with $0 or no settings row: no fee record; $50: one $50 record; late cancel $0: none, $50: unchanged; close-out `lateCancellationFeeApplies`; settings save never touches `fee_flags` | 6 failed |
| backend `schedulingMaxStudents.test.ts` (new) | -3, 0, 2.5 refused; 1, 3, 10 save | 2.5 failed |
| backend `settingsNumberFloors.test.ts` | updated: $0 fee now saves; -1 is refused | - |
| backend `paymentReportingNoShowRealDb.integration.test.ts` (real Postgres, runs in CI) | updated: its school had no settings row, so its no-show used to get a $0 flag. It now sets a $30 fee and checks the flag is $30 and still doesn't change the balance | failed in CI on the first push (0 flags), as intended by "no fee set = no flag" |
| frontend `Settings.test.tsx` | $0 fee saves with "$0 = no fee" shown; default hours 600 refused; max students "-3", "-", "-12": no crash, message, Save refused; "100000": 10 example lessons; loading state, then the saved value; the buffer box never shows anything but the saved value; missing buffer = 15 ⭐; load error message; "2 hours" / "1.5 hours" | 11 failed (the "100000" case took two minutes, drawing 100,000 lessons) |
| frontend `formatHours.test.ts` (new) | 6, "6.00", "6.50", "6.25", 1.333, 0, "30.00", fallbacks | module missing |
| frontend `StudentModal.test.tsx` | empty/0, -2, 250 hours refused before sending; 200 accepted; edit to 0 refused; "6.00" on file shows 6 and an unrelated edit sends no hours; a 409 refusal shows the reason with no console error; a 500 is still logged; Enroll in BTW hours 0, -1, 250: message and button disabled, 8 sent; online DE "12.50" hours shown as 12.5 | 11 failed (the 500 case passed: it was already logged) |
| frontend `StudentProgressCard.test.tsx`, `Classroom.test.tsx`, `studentStatus.test.ts` | "6.00" / "4.50" / "12.50" / "30.00" from the API shown as 6 / 4.5 / 12.5 / 30 | 3 failed |

**Found by the click-through, then tested first:** Edit Student still showed "6.00" for a student with no active program, because the school default arrives as "6.00" and NumberInput keeps text that already reads as the value. Two `StudentModal.test.tsx` cases, "the school default arrives as "6.00"" (new student and edit), failed, then passed once `defaultHoursRequired` was coerced.

**Full suites:** backend 2124 passed. The only failure is the known Windows line-ending matrix test. Frontend 1589 passed under `TZ=UTC` and `TZ=America/Los_Angeles`. tsc and builds are clean, and lint is unchanged (backend 141, frontend 111 warnings).

**Manual click-through:** on a fresh `npm run local-env` database at 375px and desktop, 25 of 25 checks passed:

- Settings $0 fee saves, and "$0 = no fee" is shown.
- The scheduling preview with "-3" stays up, shows its hint, and Save is refused.
- The buffer only ever shows the saved value on load.
- Lesson length reads "(2 hours)".
- Edit Student shows 6, not "6.00". 0 and 250 hours are refused, and a server refusal is shown with no app console error.
- Through the API, a no-show with the fee at $0 makes no fee record, and at $25 makes one.

**Pass:** each of the six behaves as above, and a fee above $0 behaves exactly as before.

### 2.126 Follow-ups to Phase 1 polish (fix/118-followups)

See `docs/ARCHITECTURE.md` §92.

**Automated, written first and run on the old code.**

| File | What | On the old code |
|---|---|---|
| frontend `Settings.test.tsx` | nothing saved (`settings` null): fee 0 with the "no fee is saved" hint, window 0, DE discount 0, $50 / 24h chips not selected; saved '0.00' shows 0 and the hint; first load shows "Loading general settings", no fee box. Guards: the other boxes keep 6/120/150/1/30/90; saved '50.00'/24/'5.00' show 50/24/5 with no hint; a later refresh keeps the form | 3 failed, 3 guards passed |
| backend `stagingPracticeFee.test.ts` (new) | fee 0 or negative: no practice fee and a note; 25: one $25 fee; already flagged: none | module missing |

The guardian row's layout can't be measured in jsdom, so it is covered by the click-through below.

**Seed, end to end** on throwaway local databases (`APP_ENV=staging`, a fake `PRODUCTION_DB_HOST`):

- Old code, `STAGING_CANCEL_FEE=0`: one "Late cancellation" fee flag of $0.00.
- New code, `STAGING_CANCEL_FEE=0`: 0 fee flags, and the note "STAGING_CANCEL_FEE is $0 (fee off)...".
- New code, default ($25): one $25.00 flag, as before.

**Full suites:** backend 2130 passed. The only failure is the known Windows line-ending matrix test. Frontend 1595 passed under `TZ=UTC` and `TZ=America/Los_Angeles`. tsc and builds are clean, and lint is unchanged (backend 141, frontend 111 warnings).

**Manual click-through** on a fresh `npm run local-env` database at 375px and desktop:

- Edit Student, Ethan Brooks's guardian row: email, phone, picker and Unlink don't overlap, stay inside the row, and the row doesn't scroll sideways. On the old code the phone width failed all three (desktop passed); now 6 of 6 pass.
- Settings > General, 18 of 18 pass: saved values (50 / 24 / 5) shown with no hint; typing 0 shows the hint; $0 saved and reloaded shows 0 and the hint; the original fee saved back; with `GET /tenant/settings` answering 404 (the server's "nothing saved") the boxes read 0 / 0 / 0 with the hint; a slow first load shows the loading state, then the saved fee.

**Pass:** the General tab never shows a fee the server won't charge, the seed makes no fee at $0, and the guardian row reads cleanly at 375px.

---

### 2.127 Instructor calendar content, re-sync and departures (feat/calendar-event-content)

See `docs/ARCHITECTURE.md` §93.

**Automated, written first and run on the old code: backend 36 of 45 failed, frontend 5 failed.** The 9 backend tests that passed on the old code are guards: nothing private in the text, no disconnect while active, a refused note does nothing, a sync failure never fails the request, the office note line, no "Last lesson" line when there is none.

| File | What |
|---|---|
| backend `calendarEventContent.test.ts` (new, 19) | pure builder: minor with guardians (primary first, max 2, name-only), minor without a guardian, adult, unknown DOB, minor turning 18 by the school's today; hours/lessons/completed progress with "6.00" strings; "Lesson N" only when set; office note; "Last lesson (date, first name)"; forbidden content |
| backend `calendarEventContentRealDb.integration.test.ts` (new, 7, real Postgres) | guardians from `student_guardians` with another school's link excluded; "Lesson 3 · 4 of 6 hours done"; previous note by another instructor, not the older one; nothing private in the event text; the ICS batch; James saves a note → Maria's upcoming Google event is rewritten; `getSyncableConnectionRow` and the feed refuse suspended or inactive instructors |
| backend `calendarDetailsRealDb.integration.test.ts` (19, real Postgres, a made-up Google), `calendarDetailsCron.test.ts` (3) | how long an event keeps the student's details (fix/calendar-events-privacy): booked, 90 and 91 days ago, cancelled, no-show; the calendar link the same; older events cleaned in small groups, and twice is safe; Google down, busy, silent or closed; an event somebody took out stays out; cancelled and booked again, also while the job runs; each school's own day; the log without names |
| backend `googleCalendarStudentResync.test.ts` (new, 4) | inactive-instructor guard; re-sync each upcoming lesson to its own instructor from the school's today; runs for one student don't overlap; a failure is logged |
| backend `lessonServiceStudentCalendarResync.test.ts` (new, 6) | complete / no-show / cancel / note save trigger the re-sync (note only after COMMIT); a refused note doesn't; a failing re-sync never fails the request |
| backend `instructorLeavesCalendar.test.ts` (new, 9) | deactivate, on leave, delete, membership suspended, membership removed → feed token revoked and Google disconnected; reactivating or an unlinked membership → nothing; a failing disconnect is logged, not thrown |
| frontend `ConfirmStep.noteForInstructor.test.tsx` (new), `LessonDetailsPanel.test.tsx`, `MyToday.test.tsx` | "Note for the instructor" label + hint linked by `aria-describedby`; the after-lesson note hints |

Existing calendar tests were updated for the new guard name and query order. The "Lesson #N of M" tests from §2.62 became "no estimate" tests.

**Full suites:** backend 2179 passed (with the real-database files, like CI). The only failure is the known Windows line-ending matrix test. Frontend 1599 passed under `TZ=UTC` and `TZ=America/Los_Angeles`. tsc and builds are clean, and lint is unchanged (backend 141, frontend 111 warnings).

**Click-through** on a fresh `npm run local-env` database:

- API and ICS, 14 of 14 pass:
  - Mia Torres (a minor): "Guardian: Rosa Torres, ..." and "2 of 6 hours done".
  - Ava Mitchell (an adult): "0 of 2 lessons done", and no emergency line since none is on file.
  - A note saved by Marcus shows as "Last lesson (Dec 6, Marcus): ..." on the next lesson.
  - Renee set inactive: her feed answers 404 and the token is revoked.
  - Marcus's login suspended: his feed answers 404. Both were reactivated afterwards.
- UI at 375px and 1280px, 22 of 22 pass: the lesson panel and booking Confirm step show "Note for the instructor" with the calendar hint; Marcus's Complete dialog and edit-note box show "The office and the student's next instructor see this."; there is no sideways scroll on any of these screens.

Not covered locally: real Google. Check in staging (OPERATIONS §12.9). There also: cancel a lesson, and look that the event of a no-show has the name and the time, and no phone, address or note.

**The calendar link: who is given it, and a new one for everybody (fix/team-and-calendar-answers).**

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run src/__tests__/calendarLinkRealDb.integration.test.ts src/__tests__/calendarLinksRenewedRealDb.integration.test.ts
```

- `calendarLinkRealDb` (16): no link anywhere in the answer of the list, one record, adding, updating (with what InstructorModal sends) and `/instructors/me`, for each role that has them; the status with the address for owner, admin, staff and the instructor's own login, without it for a viewer, 403 for another instructor.
- `calendarLinksRenewedRealDb` (3): migration 020 itself, in a database of its own (§1.10). Every link is `NULL`, and every other value of every table is as it was, `updated_at` too. The old address answers 404, a new one can be made and works, and a later change of an instructor still gets its date.

By hand, at 390px and 1366px: as the instructor, Profile, "Other calendar apps", "Make my link", copy it and open it: a calendar file. As the office, the same in the instructor's window under "Calendar Integration".

---

### 2.128 @bsv/sdk 4 and dotenv 18 (chore/deps-bsv-dotenv)

See `docs/ARCHITECTURE.md` §94.

**Automated, written first:**

| File | What | Result |
|---|---|---|
| backend `dotenvQuiet.test.ts` (new, 3) | every `dotenv.config()` call in `src/`, `database/` and `tools/` passes `quiet: true`; loading `config/env` and `config/database` prints no dotenv line; a missing `.env` (as on Railway) is silent and leaves `process.env` alone | dotenv 18 without the fix: 2 of 3 failed. dotenv 16: the scan failed (no `quiet` yet), the rest passed |
| backend `walletServiceSdkCompat.test.ts` (new, 3) | testnet/mainnet addresses from a WIF; `sendSats` fully offline (fake `fetch`, Node `http`/`https` refused) builds payment + OP_RETURN + change, the SDK's interpreter accepts the signature, one broadcast to the testnet ARC; insufficient funds broadcasts nothing | 3 of 3 pass on 4.3.0. On 1.10.4, run under vitest's ESM build, the broadcast had no HTTP client, so 1 failed (nothing reached a network) |

**Production path** (scratch script, throwaway local database, built `dist`, `NODE_ENV=production`, started from a folder with **no `.env`**):

- **This branch: 10 of 10 pass.**
  - Migrations run, with no dotenv line.
  - The 6 modules that reach the SDK load from `dist`: walletService, treasuryService, Ledger index, BsvLedgerService, NoopLedgerService and treasuryController.
  - CommonJS `sendSats` works offline, with ARC reached via `fetch`.
  - `dist/index.js` starts and `/health` answers 200.
  - No dotenv line and no secret value appear in any output.
- **Dependabot #123 as-is: 4 failed.** "◇ injected env (0) from .env" was printed twice at server start, and once each for the migration and module-loading runs.

**Full suite:** backend 2185 passed (real-database files included). The only failure is the known Windows line-ending matrix test. tsc and build are clean, and lint is unchanged (141 warnings). `npm audit` (backend): 0 vulnerabilities.

**dependabot.yml:** checked against SchemaStore's `dependabot-2.0` schema (with ajv from `node_modules`). The new file and main's both validate, and a deliberately wrong `update-types` value is rejected.

---

### 2.129 Backend Smoke Start (CI, ci/backend-smoke-start)

A fourth CI job, **Backend Smoke Start** (`smoke` in `.github/workflows/ci.yml`), proves on every PR that the built server starts as production runs it (OPERATIONS §11.1).

It also runs `.github/scripts/what-changed.test.sh`: 24 small throwaway pull requests that show when a PR counts as "documents only" (OPERATIONS §11.1) and that everything else, anything unclear included, runs in full.

**What it runs:**

1. A PostgreSQL 18 service container, `npm ci`, and `npm run build`.
2. Throwaway secrets, random and masked: `JWT_SECRET` and the Google Calendar values, so `env.ts`'s Google checks run as in production. The database password is a fixed CI value. Email is off.
3. `npm run migrate`, then `node tools/smoke-start.js`.

`NODE_ENV=production` is set only on the last two steps; on `npm ci` it would skip TypeScript.

**`backend/tools/smoke-start.js`** starts `node dist/index.js` and polls `GET /health`. After a 200 it waits 2 s, then sends SIGTERM. It fails, and prints the server's stderr and the last 60 lines of stdout (secret values redacted), when:

- no 200 arrives within 60 s (`SMOKE_TIMEOUT_SECONDS`);
- the server exits early;
- anything at all is printed to stderr;
- the server doesn't exit 0 within 15 s of SIGTERM;
- a secret it was given appears in its output.

**Run it locally:** build, then run it from `backend/` with the server's variables set and a throwaway local database. Set `SMOKE_CWD` to an empty folder so your own `backend/.env` isn't read. On Windows the graceful shutdown can't be caught, so the exit-code check is skipped there.

**Checked locally** on a throwaway database, before CI:

| Case | Result |
|---|---|
| normal start | pass: /health 200 in 1.6 s, nothing on stderr |
| `JWT_SECRET` empty | fail: "exited before /health answered", stderr shows "Missing required environment variable: JWT_SECRET" |
| wrong database password for the server | fail after the timeout: last answer 503 `"database":"unreachable"`, stderr shows the auth errors |
| `APP_ENV=prodution` (typo) | fail: "printed to stderr", shows the APP_ENV warning |

**In CI:**

- **#131: green.** The first run was red for a real reason in the job itself: `NODE_ENV=production` on `npm ci` skipped TypeScript (exit 127). After the fix, the job took **40 s** in total. /health answered in 0.5 s, followed by "Shutting down gracefully... HTTP server closed... Database connections closed".
- **Deliberate break, throwaway draft PR #132** (branch `tmp/smoke-start-break-demo`, closed and deleted): `index.ts` required a module that doesn't exist. tsc, lint and the unit tests don't see it. Backend Build & Type Check, Frontend and Backup stayed green, and **Backend Smoke Start failed** with "the server exited before /health answered (code 1)" and `Cannot find module './config/this-module-does-not-exist'`. Run: https://github.com/rapolan/budget-drive/actions/runs/50933212519

---

### 2.130 @types/node follows Node 24 (chore/types-node-24)

Replaces Dependabot #128 (`@types/node` 20 → 26, backend). Both packages move from `@types/node` ^20.14.10 (installed 20.19.43) to ^24.19.5, the Node major we run. `dependabot.yml` ignores `@types/node` >= 25 in both npm entries (OPERATIONS §11.1, §11.4).

- **Type check:** the backend needed no change. The frontend had one error: `CertificateStockSection.test.tsx` used `Array.prototype.at`, which `@types/node` 20 declared globally. Version 24 leaves it to TypeScript's `lib`, and ours is ES2020. The test now reads the last call by index. `lib` stays ES2020 to match the build target.
- **Runtime unchanged:** `dist` built from main and from this branch is byte-identical, for both the backend (564 files) and the frontend (3 files). Type packages don't change emitted code.
- **Backend start:** `tools/smoke-start.js` on a throwaway local database (production env, no `.env`) passes: /health 200, nothing on stderr. Startup output can't differ, since `dist` is identical.
- **Full suites:**
  - Backend 2185 passed; the only failure is the known Windows line-ending matrix test.
  - Frontend 1599 passed under `TZ=UTC` and `TZ=America/Los_Angeles`.
  - tsc is clean in both packages, and lint is unchanged (141 / 111 warnings).
  - The frontend build and the Caddy checker run in the Frontend Build & Type Check job.
- **dependabot.yml:** valid against SchemaStore's `dependabot-2.0` schema. A misspelled key in either new ignore entry is rejected.

---

### 2.131 vitest 5 and @vitest/coverage-v8 5, backend (chore/vitest-5)

Replaces Dependabot #129 (vitest 4.1.12 → 5.1.2) and #134 (@vitest/coverage-v8 4.1.12 → 5.1.2).

**Why both failed CI:** each moved only one of the pair. `@vitest/coverage-v8` 4.1.12 requires `vitest` exactly 4.1.12, and the other way round. So `npm ci` stopped with `ERESOLVE` in every job that installs backend packages: Backend Build, Backend Smoke Start and the Backup Image Dry Run. No test ever ran. Moving both together installs cleanly.

**No test or config change needed.** Results compared test by test (JSON reports, real database, as in CI):

| | main (vitest 4) | this branch (vitest 5) |
|---|---|---|
| test files | 217 | 217 |
| tests | 2186 | 2186 |
| passed / failed / skipped / todo | 2185 / 1 / 0 / 0 | 2185 / 1 / 0 / 0 |
| the one failure | the known Windows line-ending matrix test | the same |

- 191 test titles are worded differently. vitest 5 prints string values in `test.each` titles without quotes or `\'` escapes, and fits 2 more characters before a "…". With that taken into account, all 2186 tests match one to one, with no status changes.
- **Coverage** (`npm test` runs it): both versions measure the same 140 files. Statements 81.25 % on both. Lines 81.87 % (v4) vs 81.86 % (v5). The report still goes to `coverage/`. Note: vitest writes no coverage report when a test fails unless `--coverage.reportOnFailure`; that's the same in 4 and 5.
- Other vitest 5 breaking changes we checked:
  - mocks are cleared before each test;
  - an un-awaited async assertion fails the test;
  - `vi.mock` must be at the top level;
  - the config file isn't looked up in parent folders;
  - Node 22+ is required.

  None changed a result.
- **Built app:** `dist` is byte-identical to main's (564 files, same hash). Test tooling never reaches the build. tsc is clean and lint is unchanged (141 warnings).
- **dependabot.yml:** new `backend-vitest-major` and `frontend-vitest-major` groups send these majors as one PR. Valid against SchemaStore's `dependabot-2.0` schema, and a wrong `update-types` value is rejected.

---

### 2.132 Calendar follow-ups and one log line per request (fix/calendar-followups-log-noise)

ARCHITECTURE §95. The new tests were written first and run against the old code: **19 of 41 failed**, every one on the behaviour being added; the 22 that passed were the cases that should not change.

| File | New tests | Failed on old code | What they prove |
|---|---|---|---|
| `instructorLeavesCalendar.test.ts` | role instructor → staff / admin / viewer closes Google and the feed; to instructor, same role, or staff → admin closes nothing; a failing disconnect never fails the change | 4 | Team page payload `{ role }` |
| `lessonServiceStudentCalendarResync.test.ts` | updateLesson re-syncs the student on another date, another time, another instructor; not on the same slot re-confirmed or a details edit; a failing re-sync never fails the move | 3 | real payloads: SmartBookingForm's reschedule (`scheduleFields`, no `studentId`) and LessonDetailsPanel's details edit |
| `httpLogging.test.ts` (new) | /health is exactly one info line; a 401, a 404 and a bad-JSON 400 are one warn line each, nothing at error, no stack; a failed sign-in is one `Sign-in failed` warn line with `j***@school.example`, never the email or password; the ICS feed token and Google's `code`/`state` never appear; a 5xx is an error line with the stack; `logger.error` with an `AppError(404)` becomes a warn line without a stack | 9 | supertest through the real middleware chain, every console method and stdout/stderr captured |
| `portInUseMessage.test.ts` (new) | names the port and PORT, no `taskkill` or other platform command; index.ts uses it | 2 | |
| `dotenvQuiet.test.ts` | `tools/local-env.js` is among the calls found; the finder matches every way dotenv is loaded, and not other modules | 1 | |

Changed to the new behaviour, for the reasons stated:
- `logRedaction.test.ts`: the "sanity" test expected `console.error` on a failed login. It now expects one `Sign-in failed` warn line and nothing at error, and the password check covers every console method.
- `apiRoutePermissions.test.ts`: the matrix fixture is read with `split(/\r?\n/)`. On a Windows checkout (`core.autocrlf`), CRLF line endings made the "known Windows line-ending matrix test" fail locally (§2.130, §2.131). CI was never affected.

**Results:**
- Backend: **2205 passed, 4 skipped, 0 failed** (217 files), against the local test database.
- tsc and build are clean. Lint has 0 errors and 135 warnings (was 141, under the cap of 142).
- The frontend is untouched.

**Before/after log samples:** the built app (`dist/app.js`, `NODE_ENV=production`) on a local database, main against this branch, with GET /health and an unsigned GET /api/v1/students. /health went from 5 writes to 2: the one line, plus the pool's one-time "Database connected". The 401 went from 6 writes (an `API Error` error line, a 10-line stack, two "HTTP Response" lines and a morgan line) to 1 warn line. The samples are in the PR.

---

### 2.133 TypeScript 6, backend and frontend (chore/typescript-6)

ARCHITECTURE §96. Replaces Dependabot #138. No test changes: this is a compiler and config change, so the evidence is that everything still compiles, emits the same, runs and passes.

- **Emitted code:** the backend was built from the same sources with 5.9.3 (main's tsconfig) and 6.0.3 (the new one). All 284 `.js` and `.d.ts` files are byte-identical, and the 284 source maps differ only in their recorded source path. Comparing against a separate main checkout instead shows 8 "different" files, but those are only Windows checkout line endings inside SQL template strings. The frontend's JS and CSS bundles are byte-identical to main's; `index.html` differs only in checkout line endings.
- **tsc:** clean in both packages, with no `ignoreDeprecations`.
- **Lint:** 0 errors in both; backend 135 and frontend 111 warnings, unchanged. typescript-eslint 8.76 raised no unsupported-version warning.
- **ts-node 10.9.2:**
  - a type-checked run and a `--transpile-only` run both work;
  - the dev server (`ts-node src/index.ts`, as nodemon runs it) answered /health 200 in 10 s on the local dev database;
  - seedGuard's ts-node run of `seedLocalTestData.ts` passes in the suite.
- **Smoke start** (`tools/smoke-start.js`): built `dist` on a fresh local throwaway database (16 migrations), production env and no `.env`. /health 200 in 1.1 s, nothing on stderr, clean shutdown; the database was dropped afterwards. Run from a copy without `backend/.env`: with the developer's `.env` present, its own SMTP warning goes to stderr, which CI never has.
- **Suites** (JSON reports, run one after another):
  - backend 2205 passed, 4 skipped, 0 failed (2209), against the local test database;
  - frontend 1599 passed, 0 skipped, 0 failed under both `TZ=UTC` and `TZ=America/Los_Angeles`.
- **Caddy checker:** runs in the Frontend Build & Type Check job (Caddy isn't installed locally). The served files are byte-identical to main's.

### 2.134 Certificate completion dates are the school's day (fix/certificate-completion-dates)

ARCHITECTURE §97.

**Real database, two schools** (`backend/src/__tests__/certificateCompletionDatesRealDb.integration.test.ts`, 21 tests). Each test is an explicit no-op without `TEST_DATABASE_URL`. Schools: Los Angeles and New York. Each completion is a completed online DE enrollment, so it appears on both the BTW and DE worklists:

| Stored `completed_at` (UTC) | Los Angeles | New York |
|---|---|---|
| 2026-12-22 01:30 | 2026-12-21 | 2026-12-21 |
| 2026-12-22 06:30 | 2026-12-21 | 2026-12-22 |
| 2026-07-16 00:30 (summer time) | 2026-07-15 | 2026-07-15 |
| 2026-12-21 17:00 (morning: no change) | 2026-12-21 | 2026-12-21 |
| 2027-01-01 01:00 (New Year) | 2026-12-31 | 2026-12-31 |

It also checks:
- the printed certificate says "December 21, 2026" and "December 31, 2026";
- `issue_date` and `date_of_birth` don't shift;
- both lists keep the real-time order (three completions on the same LA day);
- every date is `YYYY-MM-DD`;
- the attendance-complete row shows its last class day unshifted;
- the under-18 check: born 2008-12-22, completed on the evening of the 21st (LA) → listed; at 1:00 AM on the 22nd → not listed; a leap-day birthday and a missing date of birth → listed;
- the Classroom page's completed online list;
- one school never sees the other's rows, and the other school's certificate returns 404.

Run it three times; every answer must be identical:

```
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school TZ=UTC \
  npx vitest run src/__tests__/certificateCompletionDatesRealDb.integration.test.ts
# then again with TZ=America/Los_Angeles and TZ=Pacific/Kiritimati
```

**Pass looks like:** 21 passed under each zone.

**Failing first, on main's code:**
- under `TZ=UTC`, 16 of 21 failed. Each date came back as the UTC instant (e.g. `2026-12-22T01:30:00.000Z`), and the certificate said "December 22, 2026".
- under `TZ=Pacific/Kiritimati`, the issue date also printed as "December 20, 2026", and the under-18 check listed the student who was already 18.
- the under-18 cases passed on main's code under `TZ=UTC`: the answers are unchanged.

**Mocked unit tests changed** (to the new query shape; none weakened or removed):
- `certificateService.test.ts`:
  - the BTW worklist rows now carry `completion_date` and `age_at_completion` (the age moved into SQL) instead of `completed_at` and `date_of_birth`;
  - the DE worklist and certificate detail now read tenant settings first, so the settings answer is queued first;
  - new assertions check that the SQL resolves the day in the school's zone, and that `readyAt` / `completedAt` are the plain day.
- `classroomOnlineDe.test.ts`: settings queued first; `completedAt` is now the school's day.
- Frontend `Certificates.test.tsx` and `Classroom.test.tsx`: fixtures now send `YYYY-MM-DD`, the real payload shape, instead of an ISO instant.

**New frontend tests** (`Certificates.test.tsx` and `Classroom.test.tsx`, 5 tests):
- the "Completed" text and the default issue date equal the date the server sent, on the BTW form and on both DE forms (completed, and 4/4 attended);
- a record with no date shows none and leaves the issue date empty;
- the Classroom completed list shows the day as sent.

The frontend rendered a `YYYY-MM-DD` string correctly before this change too. These tests pin the behaviour; the failing-first proof is the backend test above.

**Suites:**
- backend:
  - 2230 passed, 0 failed, 220 files, against the local database;
  - `npm test` without a database: 2226 passed, 4 skipped.
- frontend: 1604 passed under both `TZ=UTC` and `TZ=America/Los_Angeles`.
- tsc, lint (0 errors) and build are clean in both packages.

**Click-through** (local fake data, 375 px and desktop):
- an evening completion shows the school's day on both worklists;
- the issue date pre-fills with that day;
- record the certificate, then view and print-preview it: "Completed" shows the school's day.

### 2.135 The student record's "Record certificate" pre-fills the school's day (fix/student-record-certificate-date)

ARCHITECTURE §97.1.

**Real database, two schools** (`backend/src/__tests__/studentRecordCompletionDateRealDb.integration.test.ts`, 14 tests). Each test is an explicit no-op without `TEST_DATABASE_URL`. Calls `enrollmentService.getEnrollmentsForStudent`, the read behind `GET /students/:id/enrollments`:

| Stored `completed_at` (UTC) | Los Angeles | New York |
|---|---|---|
| 2026-12-22 01:30 | 2026-12-21 | 2026-12-21 |
| 2026-12-22 06:30 | 2026-12-21 | 2026-12-22 |
| 2026-07-16 00:30 (summer time) | 2026-07-15 | 2026-07-15 |
| 2026-12-21 17:00 (morning: no change) | 2026-12-21 | 2026-12-21 |

It also checks:
- a completed driver education enrollment gets its school day, and an active, not-completed one gets `null`; the order (by `created_at`) is unchanged;
- a row marked completed with no `completed_at` gets `null`;
- `completedAt` and every other column equal a plain `SELECT *` of the same rows;
- one school asking for the other school's student gets an empty list.

Run it three times; every answer must be identical:

```
TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/driving_school TZ=UTC \
  npx vitest run src/__tests__/studentRecordCompletionDateRealDb.integration.test.ts
# then again with TZ=America/Los_Angeles and TZ=Pacific/Kiritimati
```

**Pass looks like:** 14 passed under each zone.

**Failing first, on main's code** (`TZ=UTC`): 11 of 14 failed, with `completionDate` undefined. The 3 that passed are the zone report, "every other column unchanged" and the tenant check, which guard what must not change.

**New frontend tests** (`StudentModal.test.tsx`, 3 tests). The fixture sends the real payload: `completedAt` as the UTC instant string `2026-12-22T01:30:00.000Z` and `completionDate: '2026-12-21'`:
- behind-the-wheel: the issue date pre-fills `2026-12-21`, and pressing Record sends `issueDate: '2026-12-21'`;
- driver education (online): the issue date pre-fills `2026-12-21`;
- `completionDate: null` leaves the issue date empty, even with `completedAt` set.

On main's code all three failed under both `TZ=UTC` and `TZ=America/Los_Angeles`, receiving `2026-12-22` (and `2026-12-22` instead of empty).

**Mocked unit tests changed** (setup only: the tenant-settings answer is now queued before the enrollments SELECT, and a settings answer is added where the student has no enrollments; no assertion changed or removed):
- `enrollmentClassroomAttendance.test.ts` (4 tests)
- `enrollmentWasMinorAtCompletion.test.ts` (3 tests)
- `studentProgressAttachment.test.ts` (7 tests in `GET /students/:id`)
- `studentByIdPaymentSummary.test.ts` (3 tests)
- `studentCreate.test.ts` (2 tests)
- `studentEmailOptional.test.ts` (shared create sequence)
- `studentPickupAddress.test.ts` (2 tests)

Some of these still passed under the new order before their setup was fixed. Their checks happened not to depend on the swapped answer. They were reordered anyway so every queued answer means what its comment says.

**Suites:**
- backend: 2244 passed, 0 failed, 221 files, against the local database; `npx vitest run` without a database: 2240 passed, 4 skipped.
- frontend: 1607 passed under both `TZ=UTC` and `TZ=America/Los_Angeles`.
- tsc, lint (0 errors) and build are clean in both packages.

**Click-through** (local fake data, 375 px and desktop; `frontend/e2e-screenshots/student-record-certificate-date.spec.ts`, against `npm run local-env -- --keep`):
- Setup: fake students completed at 5:30 PM on 2026-12-21 in the Los Angeles school (stored `2026-12-22 01:30` UTC). Remy Prefilltest and Rowan Recordtest are behind-the-wheel; Sam Sunsetde is online driver education.
- Students → Completed → All → open the student → Enrollments → Record certificate: the issue date shows 12/21/2026, for both programs, at both widths.
- Record Rowan's certificate with the default date: the badge says "Certificate issued" and the stored issue date is 2026-12-21. On the Certificates page, View certificate shows "Completed: December 21, 2026" and "Issued December 21, 2026".
- The spec writes a certificate (certificates can't be deleted). Add a fresh fake student before running it again.

### 2.136 Payments "All Time" totals and export (fix/payments-all-time)

**What changed:** ARCHITECTURE.md §98. On the Payments page, All Time showed and exported only this month, a half-filled Custom range was completed with a month boundary, and a failed load showed `$0.00`.

**New backend test, real database:** `paymentAllTimeRealDb.integration.test.ts` (34 tests; skipped without `TEST_DATABASE_URL`). Two fake Los Angeles schools. School A has payments in 2019, last month and this month, a refund made in a later month than its payment (and at 03:00 UTC on the 1st, still last month for the school), a void, a pending payment and a legacy `refunded` payment. It checks:
- each dated period against numbers worked out by hand;
- All Time collected, refunded, net and by-method equal the sum of the three periods, and hand-worked numbers;
- Outstanding and Paid, Not Yet Scheduled are the same for All Time and This Month;
- the All Time CSV holds every row and adds up to the All Time totals; its name is `payments-all-time.csv`;
- neither school sees the other's money, in the totals or the CSV;
- the 400 cases on both routes: no dates, one date, `all=true` with a date, `all=yes`, `all=false`, empty, sent twice;
- instructor and viewer get 403 for All Time, as for a dated period;
- today's legacy-refund rule, pinned as a measured fact (ARCHITECTURE §98, "Found, not fixed").

```
TZ=UTC TEST_DATABASE_URL=postgres://postgres:<password>@localhost:5432/<throwaway_db> \
  npx vitest run src/__tests__/paymentAllTimeRealDb.integration.test.ts
```

**Failing first, on main's code:** 11 of 34 failed: the 5 All Time tests, and 6 refusals where a wrong `all` was ignored and the dates answered with 200. The 23 that passed include every hand-worked dated number, which is what shows that dated answers did not change.

**New frontend tests:** `Payments.allTime.test.tsx` (16 tests). The HTTP client is mocked, not `paymentsApi`, so they check the parameters that leave the browser:
- the page opens on This Month and never asks for all time on the way;
- All Time sends `all=true` with no dates, for the totals and the export; the file name is right;
- going back to This Month shows this month's figures; "Net collected this month" doesn't move;
- Custom with no date, one date or an end before the start sends nothing, says why, and turns Export off; complete, it sends exactly those dates;
- loading shows dashes; a failure shows a message and Retry with no amount; a real zero shows `$0.00`; a failed export shows the toast.

On main's code 12 of 16 failed. No existing test was changed.

**Suites:**
- backend: 2278 passed, 0 failed, 222 files, against the local database.
- frontend: 1623 passed under both `TZ=UTC` and `TZ=America/Los_Angeles`.
- tsc, lint (0 errors) and build are clean in both packages.

**Click-through** (local fake data, 375 px and desktop; `frontend/e2e-screenshots/payments-all-time.spec.ts`, against `npm run local-env`). First add two old fake payments to the Budget Driving School in `bdp_local_test`, on any enrollment: $210.50 check, `confirmed`, dated 2019-03-15, and $80 check, `refunded`, dated 2019-06-01. The spec opens each downloaded CSV, adds it up and compares it with the screen:
- This Month, All Time and a complete Custom range: the CSV's Collected, Refunded and Net equal the cards;
- All Time collects more than This Month; Outstanding and Paid, Not Yet Scheduled are the same;
- Custom half filled, then back to front: the message shows, Export is off and nothing is sent;
- a blocked summary request: the error and Retry show with no amounts, and Retry then loads the figures; a blocked export: the toast shows.

---

### 2.137 New shared look, light and dark (redesign PR 1)

**What changed:** ARCHITECTURE.md §99. Main buttons use the `action` pair, the school color became a contrast-adjusted accent, printing always uses the light tokens, and the server checks the school color.

**New tests:**
- `utils/accentColor.test.ts`: the six presets plus `#FACC15`, `#F9A8D4`, `#ffffff`, `#000000` and invalid input, in both modes. Text on the tint is at least 5:1; on `surface` and `appbg` at least 4.5:1.
- `__tests__/tokens.test.ts`: reads `index.css` and measures the action pair, the three text tokens and every status pair at 4.5:1, the three `strong` pairs at 4.5:1 at rest and on hover, `edge-strong` at 3:1, words on the glows (§2.141), the `-rgb` companions, that no dark token applies in print, and which form boxes the dark-mode base rule covers.
- `contexts/accentTheme.test.tsx`: the accent follows a theme change and a school color change.
- `__tests__/solidPrimaryWithWhite.test.ts`: fails if any source file pairs a solid `bg-primary`, or a `bg-status-*-text`, with `text-white`.
- `common/Button.test.tsx`, and four Branding tests in `Settings.test.tsx` (a half-typed code can't be saved; a bad stored color can be replaced).
- Backend, real database (skipped without `TEST_DATABASE_URL`): `schoolColorRealDb.integration.test.ts` (11 tests). `#3`, `red`, `#12345G` and a number give 400 and leave the row alone; a valid color saves; absent is unchanged; admin gets 403; a second school is unaffected.

**Failing first, on main's code:** 8 of the 11 backend tests, and 30 frontend tests. The status-color and form-box tests came in a follow-up commit; 24 of them failed on the commit before it, where the guard listed 21 places.

**Existing tests changed** (the look they pinned is what changed; each now checks the selected state's new class, `bg-accent-soft`): `LessonsCalendarView.hostileClock`, `SetupStep`, `Payments`, `Payments.allTime`, `Settings`. None was removed.

**Suites:**
- backend: 2289 passed, 0 failed, 223 files, against the local database.
- frontend: 1759 passed, 126 files, under both `TZ=UTC` and `TZ=America/Los_Angeles`.
- tsc, lint (0 errors) and build are clean in both packages.

**Click-through** (local fake data, 375 px and desktop, light and dark; `frontend/e2e-screenshots/shared-look.spec.ts`, against `npm run local-env`): owner, staff and instructor pages, then Dashboard and booking with `#1E40AF` and `#FACC15`. The spec takes the screenshots and fails on sideways scrolling, clipped button text, or a window's button that can't be reached. One overflow is allowed by name because main has it too: the student record at 375 px (125 px).

**By hand:** in dark mode, open a certificate, a payment receipt and a DL 803 and use the browser's print preview: dark words on white paper.

### 2.138 My look: each person's own light/dark and color (redesign PR 2)

**What changed:** ARCHITECTURE.md §100. Frontend only.

**New tests (43):**
- `App.myLook.test.tsx` (32): the whole app over a fake server (`test/lookApp.tsx`). Two people on one browser; nothing saved; settings refresh by focus and interval; a new school color; Match my device; reload while the sign-in check runs; sign-out; bad, blocked and old storage; another tab; the Branding messages; the card for all five roles; header button and card in step; keyboard; no network request.
- `__tests__/lookStart.test.ts` (11): `public/look-start.js` gives the same theme as `utils/myLook.ts` for good and bad stored values, on a light and a dark device; no inline script; print keeps the school's color.

**Failing first, on main's code:** 28 of the 32 in `App.myLook.test.tsx`. The 4 that pass there guard behavior main already had (three bad-value cases and opening without a session token). `lookStart.test.ts` can't load there: the files it tests are new.

**Existing tests changed:** only the setup of `contexts/accentTheme.test.tsx`. It chose light or dark through the old `theme` key, which is now removed; it uses `my_look:<id>` instead. Its checks are the same.

**Screenshot specs changed:** 51 files in `e2e-screenshots/` also set the `theme` key. They now set the browser's own light/dark, which Match my device follows.

**Suites:** frontend 1802 passed, 128 files, under both `TZ=UTC` and `TZ=America/Los_Angeles`. tsc, lint (0 errors) and build are clean. No backend file changed.

**Click-through** (local fake data, 375 px and desktop): `frontend/e2e-screenshots/my-look.spec.ts`, against `npm run local-env`. It walks the card in light and dark with Violet and `#FACC15`, owner then staff then owner again, an instructor by keyboard, a reload with the app's code held back (already dark), and a receipt printed from dark mode. It fails on sideways scrolling and on targets under 44 px.

**By hand:** open the app in two tabs as the same person and change the look in one; the other follows. Switch the device between light and dark while on Match my device.

---

### 2.139 One browser, two people (fix/shared-browser-session)

**What changed:** ARCHITECTURE.md §101. Frontend only.

**New tests:** `App.sharedBrowser.test.tsx` (54), the whole app over a fake server (`test/lookApp.tsx`, which now gives out readable tokens and records whose token each request carried). "Another tab" is a change to localStorage, with or without its event:
- payment, booking and certificate, filled in through the real forms, are never sent once someone else signed in, with and without a storage event. Three control tests prove the same clicks do send them otherwise;
- the message: alone on the page, one focused button, no names; Continue loads the new person; noticed on focus, pageshow, visibilitychange or a late answer; another school counts;
- the same person's newer token interrupts nothing, and a request refused with the old one is repeated once;
- a session removed elsewhere; a late 401, a logout, a wrong password on the sign-in page and both change-password answers leave the new person's session alone;
- same tab, no reload: owner to instructor, owner to another school's staff, instructor to instructor, each while loading, refused and answered, with every change of the screen recorded; late answers; a save made offline; return page, filters and title;
- sign-in, sign-up (also while signed in), both kinds of invite, password reset and change, the Google Calendar return; a browser that blocks storage still opens the public pages.

**Failing first, on main's code:** 40 of the 53 tests written before the fix. The 13 that pass there are the three controls, the same person's newer token (2), the ways in and out (7) and one owner-to-instructor case. The blocked-storage test was added during review.

**Existing tests changed:** one line of setup in `App.myLook.test.tsx`, "going straight from one person to another". It swapped the stored session under a signed-in page and pressed Save, which is the bug fixed here. It now calls what sign-up calls. Its checks are the same.

**Suites:** frontend 1856 passed, 129 files, under both `TZ=UTC` and `TZ=America/Los_Angeles`. tsc, lint (0 errors) and build are clean. No backend file changed.

**Click-through** (local fake data, two real tabs, 375 px and desktop): `frontend/e2e-screenshots/shared-browser.spec.ts`, against `npm run local-env`. Owner then staff and staff then owner, with tab 1 told and not told; sign-out then sign-in with every answer 2 seconds late; a real password change in tab 2 while tab 1 carries on.

**By hand:** open the sign-in page in two tabs. Sign in as the owner in the first and start a payment. Sign in as staff in the second. The first shows the message; Continue opens the staff dashboard, and Payments has no new payment.

### 2.140 Pickup ZIP: read the ZIP, not the street number (fix/pickup-zip)

**What changed:** ARCHITECTURE.md §102. Ranking and labels only.

**New tests:**
- `backend/src/__tests__/zipCodeParity.test.ts` (53): one table of 22 addresses through **both** the backend and the frontend `extractZipCode`; every pair of 52 prefixes scored the same by both; 919/920/921 neighbors both ways; 922 unchanged; every pair outside the three new San Diego pairs scores exactly as the frozen old neighbor table did, including all of Los Angeles.
- `schedulingRanked.test.ts` (+3): with a 5-digit street number in the last lesson's pickup address, the nearby instructor ranks above the farther one; a street number alone falls back to the home ZIP; the set of offered times is identical with and without previous pickup addresses.
- `frontend/src/utils/__tests__/zipCode.test.ts` (+12) and `SmartBookingForm.test.tsx` (+3): changing the typed address to one with no ZIP falls back to the student's saved ZIP, then to none (search disabled); a ZIP from the previous address never stays.

**Failing first, on main's code:** backend 22 (16 addresses, 4 San Diego, 2 ranking); frontend 10 (7 in `zipCode.test.ts`, 3 in the form). The rest pass on both, by design: the unchanged addresses, the "same times" check and "nothing else changed".

**Existing tests changed:** none.

**Click-through** (local fake data, 375 px and desktop): `frontend/e2e-screenshots/pickup-zip.spec.ts`, against `npm run local-env`. Books Olivia Martin at "12345 Poway Rd, Poway, CA 92064". The search is for 92064; with the address "10500 Main St, Poway" it is for their saved 90002, not 92064.

**By hand:** book for a student, press Change, choose "Another place" and type "12345 Poway Rd, Poway, CA 92064": the times are found. Nothing is said about the ZIP unless there is none at all.

### 2.141 The app frame: rail, bar, More, sheet, titles, font (redesign PR 3)

**What changed:** ARCHITECTURE.md §103. Frontend only.

**New tests:**
- `layout/frame.test.tsx` (118): `linksBefore.json` was recorded from the **old** sidebar, header, instructor tabs and account menu for 5 roles × 2 tenant types × every mix of the 3 feature flags (80 rows). The rail with More and the account menu, and the bar with the sheet, must each reach exactly those pages; the one difference is the dead bell for instructors and viewers. Also: item order, names, More and sheet open/close/Escape/focus return, keyboard use, the Approvals count and dot, Book by role, the bar and the on-screen keyboard.
- `common/PageHeader.test.tsx` (3): the title, what is optional, and that no page in the frame writes its own `<h1>`.
- `__tests__/tokens.test.ts`: words on the glows at 4.5:1 for 135 colors in both modes, at the middle of each and between them; the glass tokens and their fallbacks; the font file, its license, no outside address, and the documents' font.
- `App.sharedBrowser.test.tsx` (+4): with More, the account menu, the sheet or the booking form open, the guard still replaces the whole page.

**Failing first, on the old code:** 65 of `frame.test.tsx`. The reach tables pass on both for owner, admin and staff, by design.

**Tests moved from the old header and sidebar** (intent kept):
- `Header.test.tsx` → `layout/accountMenu.test.tsx`: every case, now run twice (rail and phone).
- `Sidebar.test.tsx` → `layout/pageList.test.tsx`: every case, with More opened; "Dashboard" reads "Home", and the type label reads as More shows it ("Driving School", "Independent Instructor").
- `scrollModel.test.tsx`: the same checks for rail and bar, plus: nothing else in the shell scrolls, the shell starts below the TEST bar, the glow takes no clicks.
- `test/lookApp.tsx`: who is signed in is read from the avatar; light/dark is pressed in the account menu.

**Browser checks** against `npm run local-env` (fake data): the `my-look`, `shared-browser`, `roles-model`, `approvals` and `instructor-access` specs use the new menus through `e2e-screenshots/frame.ts`.

**By hand:**
1. At 1366x768: every rail item; More with the mouse, then with Tab, Enter and Escape; the avatar menu. Make the window 420px tall: the list scrolls, the avatar stays.
2. At 375px: scroll each page to its end; the last button is above the bar. Tap the avatar, then Book. Type in a search box on a real phone: the bar goes away and comes back.
3. Print a certificate, a receipt and a DL 803 sheet: same font and layout as before.

---

### 2.142 Home from 1024px: the week, a day, to mark, needs you (redesign PR 4 and 6)

**Automated** (`cd frontend && npx vitest run src/pages/Dashboard src/components/home src/utils/homeDay src/hooks/useSchoolClock`):

- `Dashboard.test.tsx`: title and counts, buttons by role, booking in place, no instructors, failed loads, no revenue shown or requested.
- `Dashboard.calendar.test.tsx`: the strip and its counts (also over New Year), picking days and weeks, midnight, open times (also against Lessons), the panel and rescheduling on another day, the next day from 1600px and no request for it below that, roles, other time zones, slow answers.
- `NeedsYou.test.tsx`: 0 to 10 rows, "more" and its focus, urgent rows.
- `Dashboard.marking.test.tsx`: To mark equals the Review Queue page; each action's call, dialog, fee sentence, refresh, failure and double click; Correct.
- `Dashboard.needsYou.test.tsx`: every warning for owner, admin, staff and viewer, with its count and destination; no refused call.
- `Dashboard.hostileClock.test.tsx`: a wrong browser clock and zone, midnight with Home open, both daylight-saving days.
- `homeDay.test.ts`, `useSchoolClock.test.tsx`, `DayGrid.test.tsx`, `StudentSearch.test.tsx`: states to the minute, lanes, hours, 15-minute lessons, 20 lessons; the clock; the grid; search by name, phone, email and keyboard.

They run on `src/test/homePage.tsx`, a fake server that refuses a viewer what the real one refuses.

**Click-through** (local fake data only; it writes, and moves the fake school to a time zone where it is 1 PM; run it once in 15 minutes, or the API's request limit leaves pages empty):

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test new-home --trace off
```

The test itself runs `new-lessons-busy-week.sql` (5 instructors, 18 lessons today, one at 7 PM) and then `new-home-busy-day.sql` (an expired license, a permit, requests). Owner, staff and viewer are opened in light and dark at 375, 768, 1024, 1366x768, 1600x900 and 1920x1080; another day and an empty day too. A very light, a strong and a very dark school color are checked. The phone's own click-through is §2.148. **Pass looks like:** 13 passed: at 1366 the day needs no sideways scroll and both lists end inside the window, no refused call, no revenue request, no sideways page scroll, targets of 44px, text of 4.5:1, no state word cut off.

**By hand:** open Home as the owner on a laptop. Click another day: its name stands in the card, the title stays on today, and **Today** brings you back. Click an open time: the booking form has that instructor, day and time. Mark a lesson as a no-show: the dialog names the student, the time and the fee; the row goes, the block reads "No-show", and "No-show follow-up" appears. Open a completed lesson and use **Correct**. Sign in as the viewer: the same day, and nothing to press but Open.

---

### 2.143 Lessons: day, week, month and list (redesign PR 5a)

**Automated** (`cd frontend && npx vitest run src/pages/Lessons src/utils/lessonsCalendar`):

- `Lessons.week.test.tsx`: saved views, Sunday-to-Saturday weeks over daylight-saving changes, a month end, New Year and a leap day in six browser time zones with a wrong browser date, 22 weeks in a row without a skipped or repeated day, the school's day against a wrong browser zone, past and future weeks with more than 50 lessons, inactive and unknown instructors, overlaps, 7 PM, Sunday (always first: with a lesson, with only hours, with neither, and when today is Sunday or Saturday), an empty week, loading and failure; open times (past, buffer, time off, no hours, failed call, viewer).
- `Lessons.day.test.tsx`: the day grid, booking from an open time, and every action in the panel for owner, admin, staff and viewer: call, dialog, refresh, failure, double click.
- `Lessons.more.test.tsx`: phone (seven day buttons, the search button, the switch: §2.166), links, keys, Month (more in §2.147), and List's week and groups.
- `Lessons.test.tsx`, `Lessons.hostileClock.test.tsx`: List's rows, and what the panel offers from them.
- `lessonsCalendar.test.ts`: the week rule for every day of three years in five browser time zones, the pickup city and the rules for open times.

They run on `src/test/lessonsPage.tsx`, a fake server that refuses a viewer what the real one refuses.

Backend, needs `TEST_DATABASE_URL`: `lessonDateRangeHostileClockRealDb.integration.test.ts` asks for a range with the server in several time zones; the first and last day must be exact, and another school's lessons never appear.

**Click-through** (local fake data only; it writes, and moves the fake school to a time zone where it is 1 PM; restart the backend between runs, or the API's request limit leaves pages empty):

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test new-lessons --trace off
```

`new-lessons-busy-week.sql` makes 5 instructors, 99 lessons Sunday to Saturday, saved hours (two instructors also work Sunday), one time off and one 7 PM lesson. `lessons-list-fill.sql` adds 1,240 lessons for List (§2.145). The tests run one after another and stop at the first failure; three fail since older changes, so choose with `--grep` or `--grep-invert` until they are corrected: the two "viewer" ones look for "Needs you" on a phone, which Home no longer has there, and "book from an open time" waits for a time that isn't offered after its cancellation. **Pass looks like:** the others passed, Month's among them (§2.147): seven days from Sunday at every size, day buttons at least 44px wide, names and states in full from 1366px, next week's Sunday open only for the two who work it; no refused call, no sideways page scroll, targets of 44px (24px for the week's one-line lessons), text of 4.5:1, a normal week inside 1366x768 without scrolling; then a lesson booked from an open time, marked, cancelled and rescheduled, with the calendar following.

**Tests moved from the removed parts** (intent kept):
- `LessonsCalendarView.test.tsx`, `LessonsCalendarView.hostileClock.test.tsx`, `InstructorWeeklySchedule.test.tsx`, `InstructorWeeklySchedule.hostileClock.test.tsx`: instructor filter, session, today, month and week by the school's clock, scroll to today, names beyond the first page → `Lessons.week.test.tsx` and `Lessons.more.test.tsx`.
- `Lessons.hostileClock.test.tsx`, "Today's Lessons" box → the number on today's heading, same file.
- Browser specs `calendar-instructor-filter`, `day-detail-modal-glass`, `weekly-view-scroll-to-today` → `new-lessons.spec.ts`. `today-widget-denominator`, `today-widget-now-vs-upcoming`, `widget-day-closing-actions` photographed the widget on Lessons; its rules stay in `TodaysScheduleWidget.test.tsx`.

**By hand:** open Lessons on a laptop. Press the right arrow key a few times quickly: the dates in the top row always match the lessons shown. Open Day, click a lesson, close it with X: the focus is back on that lesson. Press ? for the keys.

### 2.144 Booking safety: no double bookings, only bookable times (fix/booking-safety)

**Automated, backend** (needs `TEST_DATABASE_URL`, a migrated throwaway local database):

```bash
cd backend && npx vitest run bookingRaceRealDb openTimesRealDb bookingWhileDroppedRealDb
```

- `bookingRaceRealDb.integration.test.ts`: 20 rounds each of two requests at the same moment: the same booking twice, one instructor with two students, one student with two instructors, one car (picked, or left to the server), a reschedule against a new booking, and two edits of one lesson. Always one lesson and one 409. Then: nothing shared, both booked; 30 at once without a deadlock or a used-up pool; a failure at the last step leaves no lesson, no change and no lock; a refused booking sends nothing; two schools never block or see each other.
- `openTimesRealDb.integration.test.ts`: started times, time off, buffer, dates and daily maximum, with the server in five time zones. In a busy week around each daylight-saving change, the offered times are exactly those the booking check accepts.

**Automated, frontend:** `cd frontend && npx vitest run bookingForm`: a double tap on a new and on a moved lesson, and trying again after a failure.

**By hand** (local fake data):
1. Lessons, "Book a lesson": pick a student and a time, then double click the final button. **Pass looks like:** one lesson in the calendar, and one `POST /lessons` in the browser's network tab.
2. Open the same time for the same instructor in two windows, and book in both. **Pass looks like:** the second says the time is taken.
3. Give an instructor approved time off tomorrow from noon. **Pass looks like:** the booking form offers no afternoon time with them tomorrow.

### 2.145 Lessons List: search every lesson (redesign PR 5b)

**Automated, backend** (needs `TEST_DATABASE_URL`, a migrated throwaway local database):

```bash
cd backend && npx vitest run lessonSearchRealDb apiRoutePermissions
```

`lessonSearchRealDb.integration.test.ts`: two schools with the same names never see each other's lessons, by search, instructor or counts; roles; every 400; `%`, `_`, `\` and a quote mark; two words across student and instructor; both date ends; the order around today; pages with many lessons at the same time; just before and after midnight in Los Angeles with the server in UTC; archived students, inactive instructors; the search is never logged; `GET /lessons` unchanged.

**Automated, frontend:** `cd frontend && npx vitest run src/pages/Lessons` (also with `TZ=America/Los_Angeles`)

- `Lessons.list.test.tsx`: a lesson beyond the first 50, one request after fast typing, a slow old answer, back to page 1, the date filter with the browser in other time zones, paging, every action the rows had, roles, empty and failed states, the phone rows.
- `Lessons.listBooking.test.tsx`: the list refreshes after booking and rescheduling.

**Click-through** (setup and warnings as in §2.143; restart the backend first):

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test new-lessons --trace off --workers 1 --grep "List"
```

**Pass looks like:** 5 passed, pictures in `e2e-screenshots/__screenshots__/new-lessons/list-*.png` and `render-list*.png`.

**Browser specs changed:** the Lessons parts of `audit-column-and-lessons-row`, `lessons-walkthrough-fixes` and `table-layout-cohesion` photographed the History column and the row icons, which are gone → the "List" tests in `new-lessons.spec.ts`. The specs that opened a lesson with "Edit lesson" now click the student's name.

**By hand:** open Lessons, List. Type a student's name and part of the instructor's. **Pass looks like:** only their lessons, also years old. Open one, close it: the search is still there.

### 2.146 Correcting a lesson: one fee, no double booking (fix/lesson-corrections)

**Automated, backend** (needs `TEST_DATABASE_URL`, a migrated throwaway local database):

```bash
cd backend && npx vitest run lessonFeeCorrections lessonCorrectionBooking
```

- `lessonFeeCorrectionsRealDb.integration.test.ts`: back and forth with and without waiving; 20 no-shows at once and two corrections at once, one fee; every fee status; a late-cancellation fee and then a no-show; $0; both payees; who may send `waiveFee` and when; a waiver that fails leaves everything as it was; the audit line; another school's lesson.
- `lessonCorrectionBookingRealDb.integration.test.ts`: refused for the same instructor, student and car; lessons that only touch are fine; 20 rounds of a correction against a new booking, never both; an edit can't set a status; notes still save; no locks left.

**Automated, frontend:** `cd frontend && npx vitest run corrections useLessonStatusActions` (also with `TZ=America/Los_Angeles`)

- `Lessons.corrections.test.tsx`: every sentence of the dialog for owner, admin and staff, from Day, Week and List; waiting, failing and trying again; a double click; a 409 that stays.
- `Dashboard.corrections.test.tsx`: the same from Home. `useLessonStatusActions.test.tsx`: what is refreshed after a mark.

**By hand** (local fake data):
1. Lessons, open a past lesson, "Correct", "No-show". Then "Correct" again, "Completed". **Pass looks like:** a ticked box "Also waive the unpaid $50 no-show fee". Confirm it, open the student, Progress. **Pass looks like:** the fee is under "Fee history" as waived, with your name, and "Fee due" is gone.
2. The same with the box unticked. **Pass looks like:** the lesson is completed and one fee is outstanding.
3. The same as staff. **Pass looks like:** no box, only "The $50 no-show fee stays unpaid. An owner or admin can waive it."
4. Cancel a lesson, book another student at that time with the same instructor, then correct the first to "Completed". **Pass looks like:** the dialog stays open and says who already has a lesson, and when.

**The logbook, and a finished lesson is closed** (feat/lessons-in-the-logbook)

Automated (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run lessonLogbook`. Every kind of change, by the office and by the instructor, writes exactly one right line; nothing changed or a second press writes none; a line that fails undoes the change; marked names, phones, addresses and notes are in no line; another school; two people at once; every field on every finished status is refused.

By hand (local fake data):
5. Book a lesson, move it to another time, change its price, complete it, and correct it to "No-show". Then:
   ```sql
   SELECT a.created_at, u.email, a.action, a.old_value, a.new_value
   FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
   WHERE a.subject_type = 'lesson' ORDER BY a.created_at DESC LIMIT 10;
   ```
   **Pass looks like:** five lines, `lesson.booked`, `lesson.moved`, `lesson.details_changed`, `lesson.completed` and `lesson.corrected`, with your account, and no name, address or note in them.
6. Open a completed lesson, change its note and save. **Pass looks like:** it saves, and the line says only `"changed": ["notes"]`.
7. Open a scheduled lesson in two windows. Complete it in one, then change its price in the other and save. **Pass looks like:** "This lesson is completed, so only its note can be changed here. To change what happened, use Correct." The price is what it was.

### 2.147 Lessons Month: busy, to mark, room to book (redesign PR 5c)

**Automated** (`cd frontend && npx vitest run src/pages/Lessons.month solidPanels lessonsCalendar`, also with `TZ=America/Los_Angeles`):

- `Lessons.month.test.tsx`: months of 4, 5 and 6 weeks and what is asked for; days of the month before and after; "Feb 1", and December into January; lessons, to mark, open; the same open number as Week for each day and filter; each condition of "Full" missing in turn, and "None left" when only today's times are over; open times loading and failing; past days; how full a day is, on a laptop and on a phone (each level and its limits, cancelled and no-show, today's passed times, the month before and after, time off, one instructor, midnight, loading, failed, viewer, after booking, cancelling, a car change and coming back to the page); one request per sheet and none for a month left less than a minute ago; the key; a Sunday when one instructor works; owner, admin, staff and viewer; opening a day and coming back; fast clicks with slow answers; four browser time zones just before and after the school's midnight; the phone, which asks for open times in the month only; the screen reader label.
- `solidPanels.test.tsx`: nothing in the lesson panels and dialogs has a see-through background.
- `lessonsCalendar.test.ts`: `monthSheet` for ten years in three browser time zones; `dayFullness` with whole numbers around a quarter.
- `src/__tests__/tokens.test.ts`: the bars at least 3:1 and their words 4.5:1, for every school color; in light mode nearly full lighter than full and well apart from it, also as seen without red or without green.

**Click-through** (setup and warnings as in §2.143; `lessons-month-fill.sql` fills three months):

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test new-lessons --trace off --workers 1 --timeout 240000 --grep "Month"
```

Start the local copy with `RATE_LIMIT_MAX_REQUESTS=100000`. **Pass looks like:** all passed: three months at 320, 375, 768, 1024, 1366 and 1920px, light and dark, without sideways scroll, weak text or a refused call; every month inside 1366x768; no row moves when the open times arrive; Week counts the same; months of four, five and six weeks with bars inside their day, 3:1, and a gap on every day that isn't full; 200% text; a very light, a strong and a very dark school color. Pictures: `e2e-screenshots/__screenshots__/new-lessons/month-*.png`, `render-month-*.png`, and `full-*.png` (`-gray` is without colors: the full days must still stand out).

**By hand:** open Lessons, Month. Click a day with "2 open". **Pass looks like:** Day shows two dashed open times. Press Month: the same month is back. Press the right arrow key a few times quickly: the month's name always belongs to the numbers under it.

### 2.148 Home on a phone: now, to do, the rest, and marking one after another (redesign PR 6b)

**Automated** (`cd frontend && npx vitest run src/pages/Dashboard.phone src/hooks/useSamePlace src/utils/homeDay`):

- `Dashboard.phone.test.tsx`: order of the page; every state and start time in one group; 1, 4 and 7 lessons at a time, different end times, midnight as an end; nothing now, nothing left, no lessons, failed loads; a lesson starting and ending and midnight with the page open, with the focus and the open lines; To do with 0, 5 and 10 rows, urgent rows, a failed part, Dismiss; the next day (tomorrow, by name, a week ahead, over New Year, none, failed); a Sunday with the browser in three other time zones; the search with results, none and failed, and Add a student; owner, admin, staff and viewer.
- `Dashboard.phoneMarking.test.tsx`: six in a row, Skip, each choice with its confirmation and fee sentence, a failed save, a lesson marked by somebody else (known, and found out by the server), a double tap on every button, Close, Escape and Back, also during a save, the counts, and where the focus goes. A tap outside does nothing since §2.175.
- `useSamePlace.test.tsx`: Back and the Home link bring the same place, with the browser's own history.

**Click-through** (local fake data only; it writes). Start the local copy with `RATE_LIMIT_MAX_REQUESTS=100000`, or the API's request limit leaves pages empty:

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test home-phone --trace off
```

It sets the pictures' day of 18 lessons with the school's clock in the morning, at midday and in the evening, and an empty day, each at 320, 375, 390, 430 and 768, light and dark, closed and with every line open. **Pass looks like:** 10 passed: no refused call, no request for open times or revenue, no sideways scroll, targets of 44px, text of 4.5:1, nothing cut off, also with text twice as large; at 390x844 Now and two rows of To do stand above the bar; six lessons marked one after another, with real double taps.

**By hand**, on a real phone:
1. Tap **Find a student**. **Pass looks like:** the keyboard comes up by itself, the results stand above it, and you can scroll and tap them.
2. Tap **Mark**, choose Completed and confirm, then press the phone's Back button. **Pass looks like:** the panel closes, you are still on Home, and one lesson fewer is to mark.
3. Scroll down, tap a row of To do, then go back. **Pass looks like:** the page is where you left it.

### 2.149 Students as cards: the next step first (redesign PR 7a)

**Automated, backend** (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run studentOverviewRealDb`

- Every step and every pair where two fit; the shared cases (`fixtures/nextStepCases.json`); attention on and off; fee only, credit, unknown balance, no history; 14, 60 and 61 days; the 7-day grace; a school of 120 where the only no-show is the oldest student; counts equal to what the filters return; paging; midnight in Los Angeles; roles and money; another school; every 400; `GET /students` unchanged.

**Automated, frontend:** `cd frontend && npx vitest run src/pages/Students nextStepCases` (also with `TZ=America/Los_Angeles`)

- `studentNextStep.test.ts` (backend, no database): Finish on each of 400 days after the last lesson, and no later call from `nextCallOf`.
- `Students.cards.test.tsx`: each button and color with its words, the Call panel, filters, sections, Show more, links from Home, List, the remembered view, roles, empty and failed, browsers in other time zones, focus. `Students.test.tsx`: every older action. `nextStepCases.test.ts`: the same cases against `computeStudentStatus`.

**By hand** (local fake data, more than 50 active students):
1. Open Students. **Pass looks like:** cards, amber ones first, and at 1366x768 three rows of four.
2. Click "To pay". **Pass looks like:** the list has as many students as the number on the button.
3. Press **Call** on a no-show. **Pass looks like:** for a minor the guardian's number is first, and there is no "Dismiss". Press "Mark as contacted": the panel closes, the card moves without a reload, and a message says when the student is back on the list.
4. Press **Pay**, record the full amount, Done. **Pass looks like:** the card is under "On track" and says "Paid".
5. Press **Finish**. **Pass looks like:** nothing happens until you confirm.
6. Choose List, leave the page and come back. **Pass looks like:** still the list. On a phone there is no switch, only cards.
7. Click anywhere else on a card, close the student. **Pass looks like:** the same place on the page.

**Finish stays until the program is marked complete (fix/finish-stays)**

`cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run finishStays studentNextStep studentOverviewRealDb`, and `cd frontend && npx vitest run nextStepCases studentStatus Dashboard.needsYou`. The situations (13, 14, 60, 61 and 200 days; permit; cancelled; missed; owes; fee; missing details; another school; an hour short; an adult; suspended) are "all hours done ..." and the lines after it in `fixtures/nextStepCases.json`, for both sides. `finishStaysRealDb`: dismissing, "Mark as contacted", paying, marking complete and reopening through the routes, and the numbers against the lists.

By hand, as the owner, with a 16-year-old who has a guardian, owes nothing and has 6 of 6 hours, the last lesson more than 60 days ago:
1. Open Students. **Pass looks like:** the card is under "Ready to finish", on top, says "Ready to finish" in plain words, and the button is a green **Finish**. Not in "Quiet", not in "Follow up", also with an expired permit.
2. Open Home. **Pass looks like:** the student is not under "to follow up", and the number there is the number on "Follow up" in Students.
3. Press **Finish** and confirm. **Pass looks like:** gone from Active, listed under Completed.
4. Reopen the program in the full record. **Pass looks like:** **Finish** is back.
5. The same with a no-show follow-up open. **Pass looks like:** **Call**; after "Mark as contacted", **Finish**, and the message names no day.

**A lesson nobody marked comes first (feat/mark-on-students)**

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run lessonsToMark studentOverviewRealDb studentNextStep reviewQueue pageNumbers
cd frontend && npx vitest run markOnStudents nextStepCases studentStatus Dashboard.needsYou
```

- The situations are "not marked: ..." in `fixtures/nextStepCases.json`, for both sides. There `over: true` is a lesson of today that is over, and `followUp: true` a student who is in Follow up although the step is mark.
- `studentStatus.ts` takes the school's time (HH:MM) as its last argument: whether a lesson of today is over depends on it.
- `lessonsToMarkRealDb`: the pill, the list, its pages and the Review Queue name the same students, also a dropped, completed and archived one; before, during and after a lesson in three time zones and around midnight; marked each way; too late; who sees what; two schools.
- `markOnStudents.test.tsx`: the words, the three views, the pill, one and three lessons, one skipped, a double press, somebody faster, a lesson that ends while the page is open, a viewer.

By hand, as the owner, with a 16-year-old who has 4 of 6 hours and a lesson a few days ago that nobody marked:
1. Open Students. **Pass looks like:** the card is the first of "Next step", yellow, "Dec 27 not marked yet" with **Mark**. "To mark 1" is right after "Active". Not in "To book".
2. Open the student. **Pass looks like:** the yellow line has the day and time, with **Mark lesson**, and "Next lesson" says "None booked".
3. Open a second tab, mark the lesson there as a no-show, then press **Mark**, **Completed**, **Mark completed** in the first. **Pass looks like:** "Somebody already marked this lesson as a no-show. Nothing was changed.", and behind it the student is to call.
4. Book a lesson that ends in two minutes, and leave Students open. **Pass looks like:** the card turns yellow by itself.
5. Sign in as a viewer. **Pass looks like:** the same words, no **Mark** and no "To mark".

**Ready to finish, everywhere (feat/finish-student)**

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run finishStays studentNextStep studentOverviewRealDb
cd frontend && npx vitest run finishStudent FinishWindow badgeMoment Dashboard.needsYou Student Students.cards studentCards
```

- `finishStaysRealDb`: `ready` after the last lesson for each role, with everything that can come first, for two students of one day, and when it can't be worked out; `toFinish`, the group and `step=finish`, also with a search and pages; what follows (`finishing`); another school; a lesson corrected afterwards.
- `finishStudent.test.tsx`: the card after the last lesson, the group, the pill and the student's page. `FinishWindow.test.tsx`: what it says for each kind of student, a refusal, finished in another tab, a double press.

By hand, as staff, with a minor who has 2 of 3 lessons done, the last one today, a guardian and nothing to pay:
1. Mark the last lesson completed on Home. **Pass looks like:** one window with "All 6 hours are done" and **Finish program**, with the badge above it. Press Done.
2. **Pass looks like:** Home says "1 student ready to finish"; Students has "Ready to finish 1" on top and "To finish 1"; the student's page has **Finish program** as its main button and "Book a lesson" in the "…" menu.
3. Add a fee. **Pass looks like:** all of that is gone. Mark it paid: it is back.
4. Press **Finish program** and read the question, then confirm. **Pass looks like:** gone from all three places without a reload, and listed under Completed.
5. Sign in as a viewer, and as an instructor. **Pass looks like:** nothing of it.

**"Mark as contacted" clears the notice (fix/contacted-clears-notice)**

`cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run studentContactedRealDb`: a no-show 0, 3 and 13 days ago with no, one and two alerts, before and after the 7 days, with a lesson booked; the other reasons; expired permit; unpaid fee; a save that fails halfway saves nothing; another school, viewer and instructor; around midnight and the clock change in Los Angeles. With the old button 20 of the 31 fail.

In a real browser, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env -- --keep`). It **writes**, and puts its own ten fake students back before each test (`contacted-fill.sql`):

```bash
cd frontend && PGPASSWORD=<your local password> npx playwright test contacted --trace off
```

**Pass looks like:** 75 passed: owner, admin and staff at 390 and 1366px, each press compared with the database.

By hand:
1. Mark a lesson as a no-show and open that student. Press "Mark as contacted" once. **Pass looks like:** the amber line is gone, also after a reload, and the student is gone from "Follow up" and from Home.
2. Do the same for a student with an expired permit. **Pass looks like:** "Permit expired … Contacted today." without a button, also after a reload.

---

### 2.150 A program is completed once (fix/complete-once)

**Automated, backend** (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run completeOnceRealDb`

- Completing again leaves date, person, reason and hash as they were; two requests held at the same row give one write and the same answer; a withdrawal at the same moment wins; complete, reopen, complete gives a new date; withdrawn, suspended and inactive are refused; birth date, guardian, roles and another school as before. With the old service, 7 of the 13 fail.

**Automated, frontend:** `cd frontend && npx vitest run src/pages/Students.cards src/components/students/StudentModal`

- A double click sends one request for "Finish program" (all three places), "Mark as contacted" and "Dismiss no-show follow-up" (from the "…" menu), and after a failed request the button works again. Both clicks are sent inside one `act`, before React redraws: with two separate clicks the old code passes too.

**By hand** (local fake data, as owner):
1. Open Students in two tabs. In both, press **Finish** on the same student, so both ask to confirm. Confirm in the first, then in the second. **Pass looks like:** both close without an error, and the completion on the student's Enrollments tab is still the first one.
2. Double-click **Finish program** with the browser's network panel open. **Pass looks like:** one `complete` request.
3. Open a student's Enrollments tab in two tabs. Withdraw in the first; in the second choose Mark complete and confirm. **Pass looks like:** "This program was withdrawn, so it can't be marked complete."

---

### 2.151 Finish next to Book for adults (feat/students-adult-finish)

**Automated:** `cd frontend && npx vitest run src/utils/studentCards src/pages/Students.cards` (also with `TZ=America/Los_Angeles`)

- `studentCards.test.ts`: who gets both buttons and who doesn't, for each role; the 18th birthday; the line, the ring and the words for Progress; minors as before.
- `Students.cards.test.tsx`: on a laptop card, a phone card and in the List: Cancel sends nothing, Confirm sends one request for behind the wheel (also for a student in both programs, also on a double click), Book opens booking, neither opens the student. No amber row in the List. The "…" is 44px on a phone.

**By hand** (local fake data): an adult with completed lessons in the last two weeks, none scheduled, nothing owed.
1. As owner, open Students. **Pass looks like:** "2 lessons done, none booked", a ring with only "2", and **Finish** and **Book**.
2. Press **Finish**, then Cancel. **Pass looks like:** nothing changed. Press it again and confirm: the student is under Completed.
3. Sign in as staff. **Pass looks like:** the same words, only **Book**.
4. Choose List. **Pass looks like:** no amber rows; the reason or the amount, and Call or Pay, are amber. Adults have words under Progress, minors a bar.
5. Open it at 320px. **Pass looks like:** no sideways scrolling, and nothing covers anything.

---

### 2.152 A student's own page (feat/student-page)

**Automated, backend** (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run studentOverviewRealDb apiRoutePermissions permissionsRestOfApi`

- `GET /students/:id/overview` gives the same row as the list, for every case of the shared table; completed, archived and dropped students; another school's id, an unknown id and an instructor's non-student are a 404; no money for a role that doesn't see it.

**Automated, frontend:** `cd frontend && npx vitest run src/pages/Student src/pages/Payments.back src/pages/Lessons.day src/components/layout src/App.routes` (also with `TZ=America/Los_Angeles`)

- `Student.test.tsx`: the line under the name for every kind of student, the three answers, what needs attention, every part, who sees which button and which money, loading and failure of each part, a double click on a saving button, what is read again afterwards, the way back, and the phone.
- `Payments.back.test.tsx` and `Lessons.day.test.tsx`: Back from a student is the same search, and the same day.
- `frame.test.tsx`: the page's own bar takes the place of the usual one and gives it back.

**By hand** (local fake data, `npm run local-env`):
1. On Students choose a filter, press "Show more", scroll down and click a name. **Pass looks like:** the student's page, from the top. Press Back: the same filter, as far down, the focus on that student.
2. Open Priya Anand. **Pass looks like:** next lesson, "$270 credit" with "$50 no-show fee not paid" in amber, and Deepa Anand with Text and Call. "See fee" opens the fee dialog.
3. Open Nora Quinn as owner. **Pass looks like:** an amber line "Lesson cancelled …". Press "Mark as contacted": the line goes and **Finish** appears in Next lesson. As staff there is no Finish.
4. Take a payment. **Pass looks like:** the new balance and the payment, without reloading.
5. On a phone open Contact and address, then press the phone's Back. **Pass looks like:** the student again, not the list. "Take payment" and "Book a lesson" cover nothing at the end of the page.
6. Open `/students/` with an id that doesn't exist. **Pass looks like:** "This student wasn't found" and "Go to Students".
7. Open Ella Wallace (archived). **Pass looks like:** "Archived" under the name, and no payment or booking button.

### 2.153 One part of a student at a time (feat/student-edit-parts)

**Automated, backend** (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run studentEditPartsRealDb`

- With the bodies the panels really send: two people change the phone and the address of one student and both are kept; every field, dates included, emptied with `null` and nothing else moved; the reasons for an adult without an email, permit dates in the wrong order and hours locked by a certificate; owner, admin and staff can, viewer and instructor get 403; another school's student is a 404.

**Automated, frontend:** `cd frontend && npx vitest run src/pages/Student src/utils/studentCards src/hooks src/components/lessons/LessonDetailsPanel` (also with `TZ=America/Los_Angeles`)

- `Student.edit.test.tsx`: only what changed is sent, field by field; nothing changed sends nothing; a student read again overwrites nothing typed; every refusal with what was typed still there; double click, failure and trying again; every way out, the phone's Back too; guardians; who can edit; the four small fixes.
- `studentCards.test.ts`: the ring of completed and dropped students. `useVisibleArea.test.tsx`: what a phone's keyboard leaves free.

**By hand** (local fake data, `npm run local-env`):
1. Open Priya Anand as owner in one browser and as staff in another. Open Contact and address in both. Change the phone in one and save, then the street in the other and save. **Pass looks like:** both new values on the page, and "Contact and address saved".
2. Change something, then press X, Escape, and on a phone Back. **Pass looks like:** "Leave without saving?" each time; a press outside does nothing. "Keep editing" has everything still there.
3. Open Victoria Simmons, Contact and address, Edit Gary Simmons. **Pass looks like:** it says that Gary is also the guardian of Penelope Simmons.
4. Add a guardian with the phone of someone on file. **Pass looks like:** the question whether to link to them or create a separate record. Nothing is linked before you choose.
5. In Permit and DMV put the expiration before the issue date and save. **Pass looks like:** the reason under the date, and the date still there.
6. On a real phone open Notes and tap in the text. **Pass looks like:** Save stays above the keyboard.
7. Open Naomi Frasier. **Pass looks like:** a full green ring with a check mark. Ella Wallace (archived) has no "Book a lesson" in "…".
8. On a phone 320px wide open a booked lesson. **Pass looks like:** Complete, No-show and Cancel lesson all on the screen.

---

### 2.154 The second emergency contact, and the full record saves only what changed (fix/second-emergency-contact)

**Automated, backend** (needs `TEST_DATABASE_URL`): `cd backend && npx vitest run secondEmergencyContactRealDb caseConversion studentEmailOptional`

- `secondEmergencyContactRealDb`: looks at the **answer**, not only at the database. A second contact is saved and read back under the right names from every route that returns a student; the whole form's data sent back keeps it; only the phone changes; notes and address by two people are both kept; emptied is really empty. A taken email is a 409 with the reason on create and update, also for two saves at the same moment, and another school may use it. An instructor gets no emergency contact on any instructor route, under old or new names. It is in no log.
- `caseConversion`: digits, several digits, no digits, and every column of every migration there and back.

**Automated, frontend:** `cd frontend && npx vitest run src/components/students src/pages/Student` (also with `TZ=America/Los_Angeles`)

- `StudentModal.edit.test.tsx`: the full record sends only what changed, field by field; nothing changed sends nothing; emptied is `null`; a refusal keeps what was typed.
- `Student.edit.test.tsx`: the second contact added and emptied in the panel; the taken email at its field.

**By hand** (local fake data, `npm run local-env`), at 375px and 1366px:
1. Open Owen Castillo, Contact and address, Edit, "Add a second emergency contact". Fill in a name and phone and save. **Pass looks like:** both emergency contacts on the page, also after a reload.
2. "…", "Full record", "Save Changes" without changing anything. **Pass looks like:** the form closes, and the second contact is still on the page after a reload.
3. Open the full record in one browser. In another, change the notes and save. Now change the street in the first and save. **Pass looks like:** both changes on the page.
4. In Contact and address type another student's email and save. **Pass looks like:** "Another student already has this email" under the field, without a name.
5. Empty the second contact's three fields and save. **Pass looks like:** it is gone from the page, and the first one is still there.

---

### 2.155 A swipe in the middle of the screen goes nowhere (fix/swipe-back)

**Automated:** `cd frontend && npx vitest run src/pages/swipeBack src/__tests__/noSwipeNavigation` (also with `TZ=America/Los_Angeles`)

- `swipeBack.test.tsx`: on each of the seven pages a quick slide to the right in the middle, on what filters it, on its table and on a dialog over it goes nowhere, and what was typed is still there. The menu is there on a phone, and Back where the page has one. The browser's Back closes a panel first, asks about unsaved changes, and then leaves.
- `noSwipeNavigation.test.ts`: no code goes anywhere from a touch, and every row that slides sideways keeps the slide at its end.

**In a browser with touch**, at 320px and 375px (Chromium's own swipe is switched off, see ARCHITECTURE.md §114):
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test swipe-back --trace off
```
**Pass looks like:** 22 passed.

**By hand on a real iPhone (Safari) and a real Android phone (Chrome).** Only this shows what the phone itself does. Before each step open Home and then the page, so that there is a page to go back to.
1. Students: slide the filter pills to the end, on past it, back to the start and on past that, quickly and slowly. **Pass looks like:** still Students.
2. Instructors and Vehicles: the same with the table. **Pass looks like:** still the same page.
3. On all seven pages slide a finger to the right from the middle of the screen, once short and quick and once nearly across it. **Pass looks like:** still the same page. If the long one goes back, it is the phone's browser: note the phone and the browser.
4. Vehicles, Add Vehicle, type a make, and slide to the right over the form. **Pass looks like:** the form is open, with the make.
5. Swipe from the left edge of the screen (Android: with gesture navigation on). **Pass looks like:** one page back, not two.
6. Open a student, Contact and address, Edit, change the phone and swipe from the edge. **Pass looks like:** "Leave without saving?".
7. Scroll Students up and down, also with the finger starting on the pills. **Pass looks like:** the page scrolls as before.
8. Pull down at the top of Students. **Pass looks like:** the same as before this change.

---

### 2.156 Students: Side by side (feat/students-side-by-side)

**Automated:** `cd frontend && npx vitest run src/pages/Students.sideBySide src/pages/Student src/hooks/useSamePlace` (also with `TZ=America/Los_Angeles`)

- `Students.sideBySide.test.tsx`: the switch and the 1200px, who opens, click and keys, ten fast Down presses, a slow answer that comes too late, booking under "To book", the way back, deleting, filters, search, failures, the roles, and that a double click sends one request.
- `useSamePlace.test.tsx`: a page never gets what another one kept, and a visit to another page doesn't push it out.

**In a browser**, with fake data:
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test side-by-side --trace off
```
**Pass looks like:** 17 passed. It checks 1200, 1366 and 1920px, light and dark, as owner and staff: nothing scrolls sideways, the page has no scrollbar of its own, everything can be tapped and read in every school color. It also prints how many requests one student and ten fast Down presses cost.

**By hand:**
1. Students at 1366px, Side by side. **Pass looks like:** the first student is open.
2. Click a row and hold Down. **Pass looks like:** the row and the name move at once, the rest comes when you let go.
3. "To book", then book the open student. **Pass looks like:** they leave the list, the count is one less, and they are still open.
4. "Open the full page", then Payments in the menu, then Back twice. **Pass looks like:** the same student and the same place in the list.
5. Make the window narrower than 1200px and wide again. **Pass looks like:** Cards, then Side by side with the same student.
6. With a screen reader: Down in the list. **Pass looks like:** it says who is open, and the focus stays in the list.

**Searching an answer as text (backend).** A test that says "no fee and no 150 in this answer" searches `answerText(body)` (`__tests__/fixtures/answerText.ts`), not `JSON.stringify(body)`: a random id such as `827eb875-fee3-...` has "fee" in it. Only values that are nothing but an id or a time are left out; names of fields and everything else stay.

---

### 2.157 Every form asks before typed work is lost (feat/forms-ask-before-leaving)

**Automated:** `cd frontend && npx vitest run src/pages/formsAskBeforeLeaving src/pages/Students.forms src/hooks` (also with `TZ=America/Los_Angeles`)

- `formsAskBeforeLeaving.test.tsx`: every form with X, Cancel, Escape and Back, untouched and changed; a save that is on its way, that failed and that worked; the names and the focus; the steps of booking; a reload.
- `Students.forms.test.tsx`: over the Students page, with its filter, and Side by side while the window gets narrower.
- `useBackCloses.browser.test.tsx`: a Back that comes before the router has drawn the form.

**In a browser**, with fake data:
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test forms-leaving --trace off
```
**Pass looks like:** 64 passed. Every form at 375px and 1366px as owner and staff, with the browser's own Back and a reload, and every page in the menu from Students, Lessons and Home and back. It books four lessons.

**By hand on a real iPhone (Safari) and a real Android phone (Chrome).** Open Home first, then the page.
1. Vehicles, Add Vehicle, Back (iPhone: swipe from the left edge). **Pass looks like:** the form is closed and Vehicles is still there.
2. The same, but type a make first. **Pass looks like:** "Leave without saving?". "Keep editing": the make is still there. Back again, "Leave": closed, still on Vehicles.
3. The same as 2, but on the question go back twice quickly. **Pass looks like:** still on Vehicles. If the page is left, note the phone and the browser.
4. Students, a filter, Book on a student, choose a time, Continue. Back, Back. **Pass looks like:** the times with yours still picked, then the question. The filter is as it was.
5. Book a lesson to the end, then Back. **Pass looks like:** closed, no question, one lesson.
6. Take a payment, type a note, and tap each way to pay. **Pass looks like:** easy to hit. X asks.
7. Add a student, add a guardian, Back. **Pass looks like:** the question.
8. Open a form, reload the page, open the form again, Back once. **Pass looks like:** the form is closed and the page is still there. Back once more goes to Home.
9. Type something in a form and reload. **Pass looks like:** the browser asks (Safari on an iPhone may not; that is Safari).
10. Open a student, Contact and address, Edit, change the phone, Back. **Pass looks like:** as before, "Leave without saving?".

### 2.158 Booking opens on the open times (feat/booking-new-look)

**Automated:** `cd frontend && npx vitest run src/components/scheduling src/utils/bookingTimes` (also with `TZ=America/Los_Angeles`)

- `requestBodies.test.tsx`: what is sent for a search, a new lesson and a moved one, at 375px and 1366px, held against requests recorded from the form before this one (moving names no car since §2.159, and no kind and no unchanged price since §2.160).
- `bookingForm.test.tsx`: everything the form does, on the fake school of `src/test/studentsPage.tsx`: opening, weeks, a late answer, a taken time, no ZIP, the details, an older lesson of another kind, the permit, a double tap, booked, moving, a clicked time, Back and Escape, a reload, the clock changes, New Year, and browsers in other time zones.
- `bookingTimes.test.ts`: the rules on their own.
- Every way in (Book, a student, Book again, Reschedule, a clicked time) as owner, admin and staff: `App.sharedBrowser`, `Dashboard.calendar`, `Lessons.day`, `Lessons.list` and `Students.forms`.

**In a browser**, with fake data:
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test new-booking --trace off
```
**Pass looks like:** 14 passed. A crowded week at six sizes, light and dark: nothing slides sideways, buttons are 44px high, text is 14px or more and 4.5:1, edges 3:1, and the bar covers no time. Then a lesson booked, another one, and one moved, compared with what the server saved. It writes one student and two lessons for each of two sizes.

**By hand on a real iPhone (Safari) and a real Android phone (Chrome):**
1. A student, "Book a lesson". **Pass looks like:** open times at once. Scroll to the end: the bar covers no time.
2. Pick a time, Continue, tap the note. **Pass looks like:** the keyboard doesn't hide what you type, and "Book without payment" can be reached.
3. Back. **Pass looks like:** the times, with yours still picked. Change, then Back: only the details close.
4. Tap "Book without payment" twice, fast. **Pass looks like:** "Lesson booked", and one lesson on the student's page.
5. "Book another". **Pass looks like:** the same student, days after the first one.
6. Move a lesson. **Pass looks like:** what is booked now at the top, and the instructor above the button before you press it.
7. Text at its largest in the phone's settings. **Pass looks like:** nothing slides sideways.
8. The Book button, and type a phone number. **Pass looks like:** the student, however the number is typed.

### 2.159 Only times that have a car, and a moved lesson keeps one (fix/booking-needs-a-free-car)

**Automated**, on the test database: `cd backend && TZ=UTC npx vitest run bookingCarsRealDb`

- A school with 3 instructors and 2 cars: **every** time the search offers is booked and undone, one at a time, and all must be accepted. The same for moving. The reverse: a time left out because of cars is refused by booking.
- Own cars, busy or not; only inactive cars; no cars; a mix; cancelled and no-show lessons; end to start; every kind of overlap; an inactive instructor's lesson; another school's cars.
- Moving: the car kept, changed, an own car, none free (nothing is changed), a lesson without a car, a school without cars, the panel still taking a car off.
- The last car wanted twice at the same moment: two bookings, a booking and a move, two moves. One wins.
- The number of queries is the same for two days and for two weeks.

**Automated**, the form: `cd frontend && npx vitest run src/components/scheduling/SmartBookingForm` (also with `TZ=America/Los_Angeles`). "the server refuses a time" in `bookingForm.test.tsx`: the words, seen and read out once, the refused time gone, others at that time stay, the next open day, the note kept, a clicked time. `requestBodies.test.tsx`: moving sends no `vehicleId`.

**By hand**, with the practice school (`cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`) and two windows:
1. Window 1: book a student, pick a time, type a note, stop before "Book without payment". Window 2: book other lessons at that time until both cars are in use. Window 1: "Book without payment". **Pass looks like:** amber under the header, "Nothing was booked. No car is free at that time. Pick another time." That time is gone and the note is still there.
2. Pick another time and book. **Pass looks like:** the message is gone, "Lesson booked", and the lesson has a car.
3. Move a lesson that has a car. **Pass looks like:** it still has one in its details.
4. In a lesson's details, take the car off and save. **Pass looks like:** no car.

### 2.160 A moved lesson keeps its price, and a lesson has one kind (fix/moved-price-one-lesson-kind)

**Automated**, on the test database: `cd backend && TZ=UTC npx vitest run lessonPriceAndKindRealDb`

- A $70 lesson in a $150 school, moved with a new day, length, instructor and pickup, and twice in a row: $70 each time, and the student's balance is the same. Also with a drivers ed discount.
- A new price and 0 are saved.
- Every wrong kind is refused, on a new lesson and on a saved one, and nothing is saved. The kind a lesson has may be repeated.

**Automated**, the app: `cd frontend && npx vitest run src/components/scheduling src/components/lessons src/utils/bookingTimes src/pages` (also with `TZ=America/Los_Angeles`). `bookingForm.test.tsx`: the price box when moving (its own price, typed, typed and put back, emptied, 0), and no kind to choose. `requestBodies.test.tsx`: moving sends no `lessonType`, and `cost` only when it was changed. `LessonDetailsPanel.test.tsx`: no kind to choose, none sent, and an older one named.

**In a browser**, with fake data:
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test moved-price --trace off
```
**Pass looks like:** 4 passed (375px and 1366px, light and dark). Each books a lesson at $70, moves it twice, moves it with a price of $85 and saves a note in its details, and holds the saved lesson against what it should be each time. It writes one student and one lesson.

**By hand**, with the practice school:
1. Move a lesson that has another price than the school's. **Pass looks like:** no words about the price, and the old price in its details afterwards.
2. Again, and in Change, More, type another price. **Pass looks like:** "The price will be ... It is ... now." Type the old one: the words go.
3. Empty the price box and tap somewhere else. **Pass looks like:** the old price is back.
4. Open a lesson's details, More details. **Pass looks like:** the lesson number and the cost, and no kind.

### 2.161 After a booking or a move, the page opens at its start (fix/start-of-page-after-booking)

**Automated:** `cd frontend && npx vitest run startOfPage frame` (also with `TZ=America/Los_Angeles`). `startOfPage.test.tsx`: every way out after a booking and without one, a second booking given up, a refused one, a move, Side by side, a dialog that stays open, another page, and `useSamePlace` letting go. jsdom doesn't scroll by itself, so the proof is the next one.

**In a browser**, with fresh fake data:
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend && npx playwright test --project start-of-page --trace off
```
**Pass looks like:** 82 passed, in about 2 minutes (WebKit about 3). At 390px and 1366px, on every page the form opens from: scroll down, close without booking (the place is the same), book, close, and once everything has loaded the page is at 0. Every place that is drawn after the form is gone is looked at, so a jump would show. It also checks that the focus moves once, to the heading, without a ring after a tap or a click; that "Lesson booked" is said once; and that the view, the day and the filters are the same. Then moving, Side by side at 1366px and 1920px, "Book another lesson", answers that take a second, and a scroll by hand meanwhile. It writes 60 students and more, and a lesson or two for each test: use a fresh copy.

`--project start-of-page-webkit` runs the same in Safari's engine, after `npx playwright install webkit`. Start each run on a fresh copy.

**By hand on a real iPhone (Safari) and a real Android phone (Chrome):**
1. A student with a few lessons. Scroll to the end, "Book a lesson", book, Done. **Pass looks like:** the student's name at the top, at once, with no jump.
2. The same, and leave "Lesson booked" with a swipe from the edge (Android: also the Back button). **Pass looks like:** the same.
3. Students, scroll far down, Book in the bar, book, Done. **Pass looks like:** the start of Students, also a few seconds later.
4. Lessons, another week or month, scroll down, book, Done. **Pass looks like:** the start of Lessons, with the same week or month.
5. Scroll down, open the form, and close it without booking. **Pass looks like:** nothing has moved.
6. Book, "Book another", then close. **Pass looks like:** the start of the page.
7. A student, Lessons, Reschedule, move it, then close Lessons. **Pass looks like:** Lessons stays open where it was, and the student's page under it is at its start.
8. Done, and scroll down at once with your finger. **Pass looks like:** the page stays with your finger.
9. With VoiceOver or TalkBack: book, Done. **Pass looks like:** the page's title is read, and swiping right goes on from there.

---

### 2.162 Only behind-the-wheel lessons count as driving (fix/only-driving-counts-as-driving)

**Automated:** `cd backend && npx vitest run drivingHours` with `TEST_DATABASE_URL` set (19 tests, a real database). One test reads the same student in the list, on their page, in the record, the lesson panel, the worksheet, the checklist, the calendar note and the transcript, and compares them. Another runs the office's query out of ARCHITECTURE.md §121. In the frontend: `npx vitest run src/pages/Student.test.tsx bookingForm LessonDetailsPanel studentCards LessonHistoryTimeline StudentProgressCard`.

**In a browser.** The app can't make such a lesson, so put one in the LOCAL database, never anywhere else. **Naomi Frasier** in the seed has one (Road test prep). For a minor:
```sql
UPDATE lessons SET lesson_type = 'classroom' WHERE id = '<a completed lesson of a minor>';
```
1. Open the student. **Pass looks like:** the older lesson says "classroom" and under it, in grey, "Doesn't count toward driving hours". The other lessons say nothing new. The hours are without it.
2. Students. **Pass looks like:** the ring is without it, and the card offers Book, not Finish, if the student is short.
3. Click the lesson in Lessons. **Pass looks like:** the same grey sentence beside its kind.
4. Certificates, Record from worksheet, choose the student. **Pass looks like:** the hours without it, and "Completed hours are under the 6 required. Check before issuing.". The form can still be recorded.
5. The student's balance. **Pass looks like:** the same as before the change: the lesson is still charged.

---

### 2.163 Done when the hours are done (fix/finish-goes-by-hours)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run finishByHours drivingHours computeStudentProgress lessonInvite`. **Frontend:** `npx vitest run studentCards Student.test Students.cards bookingForm LessonDetailsPanel StudentModal FinishDialog StudentProgress progressCalculation`.

**In a real browser:** the words on the cards, the list, Side by side, the page and the record; the warning; a long name with money owed at 375px; and that the text stays inside the circle at every size, also with 200% text.
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/finish-by-hours-fill.sql
npx playwright test finish-by-hours --trace off
```

**By hand**, with a minor at a school with 2-hour lessons:
1. Three completed 1-hour drives. **Pass looks like:** 3/6 hours in the circle, "3 lessons done, 2 to go", Book, no Finish.
2. Open the student. **Pass looks like:** the last row under Lessons is "Lesson 4", "3 more hours to book".
3. A student's page, Programs, Edit, "Mark completed". **Pass looks like:** first, in amber, "Mia has 3 of 6 driving hours." and "A minor can't get the DMV certificate before 6 hours."; the button says "Finish with 3 of 6 hours". Cancel.
4. Book a lesson. **Pass looks like:** "2 lessons left, 3 hours" at the top; after a 2-hour lesson "1 lesson left to book, 1 hour".
5. Give the student six hours. **Pass looks like:** a full green circle, "All hours done", Finish.
6. An adult. **Pass looks like:** as before, with the small word "done" in the circle.

---

### 2.164 Hours from another school (feat/hours-from-another-school)

**Automated, server** (`TEST_DATABASE_URL` set, a real database with migration 017): `cd backend && npx vitest run otherSchoolHours studentOverview computeStudentProgress`. **Frontend:** `npx vitest run Student.hoursElsewhere Student.test StudentProgressCard WorksheetSection certificateStock nextStepCases progressCalculation`.

**In a real browser:** the page, the form, the question before removing and the worksheet at 375 and 1366px, light and dark; the same total everywhere; the keyboard alone; 200% text.
```
cd backend && RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/hours-elsewhere-fill.sql
npx playwright test hours-elsewhere --trace off
```

**By hand**, with a minor at a school with 2-hour lessons, one of them done:
1. Student's page, Lessons, "Add hours from another school". **Pass looks like:** 2 hours, nothing chosen, nothing ticked, "4 of 6 hours after this. 2 more to do."
2. "Add 2 hours" without filling in anything. **Pass looks like:** each box says what it needs; nothing is saved.
3. Fill it in and save. **Pass looks like:** 4/6 in the circle, "1 lesson done here, 1 to go", the entry above the lessons, "Lesson 2" with "2 more hours to book", and the line in History.
4. The same again. **Pass looks like:** "These hours are already here."
5. Remove. **Pass looks like:** "Remove these 2 hours?" with "... then has 2 of 6 hours."; after "Remove" 2/6, and both lines in History.
6. Sign in as a viewer. **Pass looks like:** the entry, without buttons.
7. Certificates, Worksheet, for a completed student with an entry. **Pass looks like:** "4 hours here, 2 at Golden State Driving School", then "6 of 6", no warning.

---

### 2.165 The archive seals what really happened (fix/archive-seal-real-hours)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run archiveSeal studentArchive closeOutRealDb otherSchoolHours`. The seal is checked with a second, separate way of making the hash, written in the test. **Frontend:** `npx vitest run src/pages/Archive.test.tsx`.

**By hand**, on the local copy (`npm run local-env`), with two students in Archive, Ready to Archive:
1. Archive one. **Pass looks like:** the student is under Sealed Archive, and the audit log has one line `student.archived` with the real minutes and hours (the query is in ARCHITECTURE.md §124).
2. Make the hash from that line again, as §124 says. **Pass looks like:** the same as in the line and in `students.archive_hash`.
3. Restore, then archive again. **Pass looks like:** a second line; its old value is the first hash.
4. Open Archive in two windows. Archive a student in one, then press "Archive all eligible" in the other. **Pass looks like:** all the others are archived too, the list is empty, and that student still has one line.
5. The same with "Archive" on that one row. **Pass looks like:** the row goes away; still one line. The server's answer was 409, "This student is already archived."
6. Archive a student in the evening, after 5 PM in California. **Pass looks like:** "sealed" has today's date, under this month and year

---

### 2.166 Lessons on a phone: Days, Month and List always at the top (fix/phone-lessons-switch)

**Automated:** `cd frontend && npx vitest run src/pages/Lessons.more src/pages/Lessons.month` (also with `TZ=America/Los_Angeles`). `Lessons.more.test.tsx`, "the switch": there in Days with Days chosen, under the title and above the dates; Month and List with one tap; back to Days on the same day; no request for open times in Days; the focus stays on the same button; there while the lessons load and when they didn't. The month's phone tests go straight to Month; one test is left for the search button.

**Click-through** (setup and warnings as in §2.143):

```bash
cd frontend && E2E_DB_URL=<your local bdp_local_test url> npx playwright test new-lessons --trace off --workers 1 --timeout 240000 --grep "phone switch"
```

**Pass looks like:** 6 passed. At 320, 375 and 768px, light and dark, with 100% and 200% text, the title, the switch and its three buttons are at the same place on the screen in Days and List, to a tenth of a pixel, and at one place in Month (higher, because Month has no number cards, §2.174), with the focus on the button that was pressed; no sideways scroll at 100% text; the same place while loading and after a failed load; Back leaves Lessons as before. Pictures: `e2e-screenshots/__screenshots__/new-lessons/switch-*.png`.

Known, and older than this: the seven day buttons are 37px wide at 320px (62px high), and with 200% text the row of dates is wider than a phone.

**By hand**, on a phone:
1. Open Lessons. **Pass looks like:** Days, Month and List under the title, Days chosen.
2. Choose another day, press Month. **Pass looks like:** the month of that day, with its colors, and the switch where it was.
3. Press Days. **Pass looks like:** the day you chose.

---

### 2.167 A certificate and a completed program record the hours really done (fix/certificate-real-hours)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run certificateRealHours canonicalCertificate completeOnce approvalsRealDb otherSchoolHours`. Every fingerprint is checked with a second, separate way of making it, written in the test, from the line read back from the database. The tests "at the same moment" run twenty rounds each. `canonicalCertificate.test.ts` (version 1, byte for byte) may never change.

**By hand**, on the local copy (`npm run local-env`), as the owner, with the checks of ARCHITECTURE.md §125:
1. A student with 3 of 6 hours: Programs, Edit, Mark completed, and confirm the warning. Check the completed program. **Pass looks like:** required 6.00, taught 3.00, elsewhere 0.00, total 3.00, "the same".
2. A student with 4 hours here and 2 from another school: Mark complete. **Pass looks like:** 6.00, 4.00, 2.00, 6.00.
3. Certificates: record one for each and check them. **Pass looks like:** the same figures, "the same".
4. Void the first one with a replacement. **Pass looks like:** both certificates still check, each with its own line; the replacement names the first in `reissueOfCertificateId`.
5. Look at both students, their History, Certificates and Approvals. **Pass looks like:** nothing that wasn't there before.

### 2.168 The "…" menu of a student (feat/student-menu)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run studentCanDelete studentDelete studentOverview`. For everything that blocks a delete, the answer in the list, the answer on the student's page and the real delete agree. It also fails when a table with a foreign key to students isn't in the rule.

**Automated, app:** `cd frontend && npx vitest run studentMenu Students Student tokens`.
- `studentMenu.test.tsx`: what is in it, for 14 kinds of student, four roles and four places; Call, Text, Email and Copy; the keyboard into each action and back; Back; a double tap; no other student's people.
- `tokens.test.ts`: contrast on the menu's glass, over black and white, light and dark, for every test color.

**In a real browser**, on the local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/student-menu-fill.sql
npx playwright test student-menu --trace off
```
320 to 1920px, 100% and 200% text, the four places, a phone on its side, the last row, Back, keyboard, Copy, less motion. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, as the owner:
1. On a phone, open a student and tap "…". **Pass looks like:** a card near the bottom with the name on top, the page behind it soft. Back closes it, and the student is still there.
2. Tap Call. **Pass looks like:** the guardians first for a minor, each with a round button that starts the call. Tap Call again: they are gone.
3. On a laptop, Call and then "Copy". **Pass looks like:** the button says "Copied", and the number can be pasted.
4. Open "…" of a student with a lesson or payment. **Pass looks like:** no Delete. Add a student, with nothing else: Delete is there, in red, and works.
5. Sign in as `staff@example.com`: no "Mark complete", "Waive", "Drop student" or "Delete". As `viewer@example.com`: only Call, Text and Email, and no money.

### 2.169 The payment is taken while booking (feat/booking-payment)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run bookingPayment`. Both saved or neither, also when the payment, the lesson or the last step fails; two people and one time, each with a payment; a double send; the numbers with a discount, credit, older debt, a program with its own price, a write-off and an arrangement; the school's own date late in the evening; every role; another school; a pool of one connection; and a booking without `payment`, as it was before.

**Automated, app:** `cd frontend && npx vitest run bookingPayment`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`). What each button says and sends, every kind of student, unsaved work, "Lesson booked", and every way it can go wrong.

**In a real browser**, on the local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-payment-fill.sql
npx playwright test booking-payment --trace off
```
320 to 1920px, 100% and 200% text, light and dark, an open keyboard; booked and paid as owner, admin and staff; the answer lost; the time taken. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, as the owner:
1. Book a lesson for Olga Older (from the fill above). **Pass looks like:** "$150 This lesson" chosen, "$300 All owed" beside it, no method chosen, and a grey "Choose how they paid" that goes to the methods when it is tapped.
2. "All owed", "Zelle", "Record $300 and book". **Pass looks like:** "Paid today $300, Zelle", "Balance Paid". "Receipt" opens the receipt, and her page has the lesson and one payment.
3. "Book another", choose "Cash", then "Book without payment". **Pass looks like:** no payment was made, and "Balance $150 owed".
4. In the browser's tools switch the network off, then "Record $150 and book". **Pass looks like:** "Nothing was booked and no payment was recorded."; on, and off again only while it is being sent: "No answer came back. It may have been booked." and only "Check now".
5. On a phone choose "Other". **Pass looks like:** the number keyboard, and the field and both buttons above it.

### 2.170 Several lessons at once, with one payment (feat/booking-several)

**Automated, server** (`TEST_DATABASE_URL` set, a real database): `cd backend && npx vitest run bookingSeveral bookingLockKeys`. Three booked and paid together; one, some or all of them taken; the payment, the last lesson or the commit fails; overlapping sets in opposite order at the same moment; a double send; one car; the buffer and the daily maximum; the hour change; the discount, credit, older debt and a program with its own price; another school; every role; a pool of one connection; and one lesson as it was before.

**Automated, app:** `cd frontend && npx vitest run bookingSeveral bookingForm bookingPayment requestBodies`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`).

**In a real browser**, on a fresh local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-several-fill.sql
npx playwright test booking-several --trace off
```
320 to 1920px with three lessons, 100% and 200% text, light and dark; booked and paid as owner, admin and staff; one taken, both taken, the answer lost; the keyboard alone. It books for real, so start the local copy again before a second run. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, as the owner, with Mia Reyes (from the fill above):
1. "Book a lesson", the week after, and press a time on Thursday and then one on Tuesday. **Pass looks like:** Tuesday is 1 and Thursday is 2, on the times and, on a phone, on the days. With several instructors a name is asked for first; press a picked one again and "Remove this lesson" takes it off, or the press itself when nobody else is free (§2.172).
2. Pick three, then press a fourth. **Pass looks like:** nothing is added, and "Three lessons at once. Book these first, then tap Book another." (§129).
3. "Change" at lesson 2, another place, "Done". **Pass looks like:** only lesson 2 has the new place, and its time is the same. "Remove this lesson" down to one leaves one row under "1 lesson".
4. With two lessons choose "Zelle", then "Record $300 and book 2 lessons". **Pass looks like:** "2 lessons booked", "1 lesson left to book", "Paid today $300, Zelle", "Balance Paid", and one payment on the student's page.
5. Pick two times. In a second window book one of them for somebody else with the same instructor, then press the button in the first. **Pass looks like:** "1 of 2 lessons booked", the reason, and "Balance $150 credit". "Pick another time" opens that day, and the next lesson is paid from the credit.

### 2.171 Booking on a phone (fix/booking-on-a-phone)

**Automated, app:** `cd frontend && npx vitest run bookingPhone bookingForm bookingSeveral bookingPayment requestBodies EnvironmentBanner`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`). `requestBodies` still holds what is sent for one lesson against the requests from before.

**In a real browser**, on a fresh local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-phone-fill.sql
npx playwright test booking-phone --trace off
```
390x664, 375x553 and 320x568, each with and without the TEST bar, with and without a clock over the page, 100% and 200% text, light and dark; "Check and book" with 1, 2 and 3 lessons; the page behind; the student's edit panel; the keyboard alone; and 1, 2 and 3 lessons booked and paid as owner and staff at 390 and 1366px, compared with what was saved. It books for real, so start the local copy again before a second run. `E2E_SHOTS=<folder>` saves pictures.

**No iPhone runs in it.** Imitated are: the keyboard (only `visualViewport` gets smaller, and moves), the strip of the clock (Chromium's override of `env(safe-area-inset-top)`), and the staging build (`isStagingBuild` answers yes). How iOS slides the keyboard, what it offers above it and what shows through it can only be seen on a phone.

**By hand, on an iPhone**, with BDP opened from the home screen, on staging:
1. Look at Home. **Pass looks like:** the words "TEST ENVIRONMENT" stand below the clock, and the page starts close under the yellow bar.
2. Press the black "Book" button. **Pass looks like:** no keyboard, and "Ready to book" with the students.
3. Tap "Find a student" and type two letters. **Pass looks like:** the field is beside the back button, at least four names (three on an iPhone SE) are above the keyboard, nothing of the page behind shows under or through the keyboard, and the phone doesn't offer your own email address.
4. Scroll the names, then close the keyboard. **Pass looks like:** everything is back in place, and the page behind hasn't moved.
5. Choose a student, a time, then "Add lesson 2". **Pass looks like:** the next day with open times is there, and nothing is picked on it yet.
6. "Change" at the length and pickup, "Another place", and type. **Pass looks like:** the sheet stays above the keyboard and nothing shows under it.
7. "Continue". **Pass looks like:** the amounts, six ways to pay and both buttons, without scrolling on an iPhone that isn't a small one.
8. A student's page, "Edit" at Contact, and tap a field. **Pass looks like:** Save is above the keyboard, and white or black behind it, not the page.
9. Steps 1 to 4 once more in Safari, and after a release in production, where there is no yellow bar.

### 2.172 "Who teaches?" (fix/who-teaches)

**Automated, app:** `cd frontend && npx vitest run whoTeaches bookingForm bookingPhone bookingSeveral requestBodies studentMenu`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`). `whoTeaches` holds when it asks and when it doesn't, the words of a row, changing and removing, closing without choosing, Back, the double tap, a time that is gone meanwhile, the fourth press, and that the requests for one, two and three lessons are what they were for the same choice.

**In a real browser** it is a part of `booking-phone.spec.ts` (start it as in §2.171; only this part: `-g "who teaches"`): 320 to 1920px and 1366x641, 100% and 200% text, light and dark, at every edge of the week; twelve instructors; the double press; X, outside, Escape and Back; the clock and the TEST bar. The real bookings there choose the **last** name of the list and compare the instructor with what was saved. The other booking specs press a name through `e2e-screenshots/whoTeaches.ts`.

**By hand**, as the owner, for a student with three lessons to book and a school with several instructors:
1. Press a time that says "3 instructors". **Pass looks like:** "Who teaches?" with the day and time, a name in each row, and the time not picked. On a phone it is a card near the bottom and everything behind it is soft; on a laptop it is beside the time and no time moves.
2. Close it with X, with a press outside, and on a phone with Back. **Pass looks like:** only the window closes, and nothing is picked.
3. Press the second name. **Pass looks like:** the time has a 1 and that name, and on a phone the bar at the bottom says it too.
4. Press another time. **Pass looks like:** "teaches lesson 1" in the row of the one you chose, and the order is not changed by it.
5. Press the picked time again. **Pass looks like:** "Lesson 1", a check mark at the name, "Remove this lesson" below. The same name only closes it, another name changes it.
6. Choose one instructor in the menu and press a time. **Pass looks like:** picked at once.
7. Book it, and open the lesson. **Pass looks like:** the instructor you chose.

### 2.173 Fit the screen (fix/fit-the-screen)

**Automated, app:** `cd frontend && npx vitest run windowHeight MoreBelow Lessons.month Dashboard`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`).
- `windowHeight` reads all of `src` and fails on a height of `100vh`, `100dvh` or `h-screen` that doesn't count the TEST bar. It names the file. Count `--env-banner-h`, or better use layout (§131); an exception needs a reason.
- `Lessons.month` holds which form a month gets, that all its days have the same one, and that both say and do the same.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-several-fill.sql
npx playwright test fit-the-screen --trace off
```
Measured positions at 1280x593, 1366x641, 1440x789, 1536x730, 1920x945, 2560x1300 and 1024x768, and on 375x667, 390x664, 420x912 (with the strip of the clock) and 768x1024, each with the TEST bar and without it: months of 4, 5 and 6 weeks, empty and busy; Week and Day with 3 and 16 instructors; Home on an ordinary and a very busy day; the last row clear of the floating bar; the booking window with 1, 2 and 3 lessons; 200% text; and the other pages for sideways scrolling. The calendars and Home get their lessons and clock from the spec, so it works on any day. It writes nothing. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, as the owner, on staging (yellow bar) and after a release in production:
1. Lessons, Month, on a laptop, and go to a month with six weeks (January 2027). **Pass looks like:** the whole month is on the screen, the page doesn't scroll, and the space under the card is that beside it. On a low window a day has "9 open" beside its number.
2. The same on a big monitor, and a month with four weeks (February 2026). **Pass looks like:** the weeks are higher and end at the bottom too.
3. Make the window lower and higher. **Pass looks like:** all days change their form together.
4. Week and Day. **Pass looks like:** the card ends inside the screen; with many instructors it scrolls in itself, the days and names stay, and a small arrow at the bottom says there is more.
5. Home on a laptop. **Pass looks like:** today, "To mark" and "Needs you" are all in view, and a long list scrolls in its own card.
6. "Book a lesson" on a laptop, and pick three times. **Pass looks like:** the amounts, all six ways to pay and both buttons are there without scrolling.
7. Month on an iPhone, and scroll to the end. **Pass looks like:** the last week is above the floating bar.

---

### 2.174 Number cards on Students and Lessons (feat/number-cards)

**Automated, server:** `cd backend && TZ=UTC npx vitest run pageNumbers tenantTime. apiRoutePermissions`. `pageNumbersRealDb` runs on the test database with a clock of its own: the first and last day of a month, a shorter last month, January, 9:30 PM in Los Angeles that is the next day in UTC, Saturday to Sunday, cancelled and no-show lessons, two programs, dropped, archived and undone students, two schools, every role, one instructor, and more than 50 of each.

**Automated, app:** `cd frontend && npx vitest run numbers NumberCards`, in both time zones: loading, failure, zero, minus, the words that are seen and heard, one instructor, where the cards are not, a viewer, and the numbers after a change without a reload.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/number-cards-fill.sql
E2E_DB_URL=<your local bdp_local_test url> npx playwright test number-cards --trace off
```
At 390x664, 420x912, 375x667, 1280x593, 1366x641, 1920x945 and 2560x1300, light and dark: size, gaps and place of the cards by measured positions, and the numbers held against the database, where the spec counts them in another way than the server. Also 320px, 200% text and very big numbers; that nothing moves when the numbers arrive or fail; the lowest window in which Week and Day still fit; and all five roles. The two tests called "writes" come last: they book, move, mark and cancel a lesson, add a student and finish another, and compare after each step. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, as the owner, on staging and after a release in production:
1. Students. **Pass looks like:** three cards under the title. "New this month" is the number of students added this month.
2. Add a student. **Pass looks like:** "New this month" is one more, without a reload.
3. Lessons, Week. **Pass looks like:** the cards are above the calendar, and the calendar still ends inside the screen.
4. Choose one instructor. **Pass looks like:** the numbers are that instructor's. "Next week" doesn't change them.
5. Mark a lesson completed. **Pass looks like:** "Done this month" is one more, with its hours.
6. Month, and on Students Side by side. **Pass looks like:** no cards.
7. The same pages on a phone. **Pass looks like:** three small cards beside each other under the title.

---

### 2.175 Windows in glass, parts 1, 2a, 2b and 3 (feat/glass-windows-1, feat/glass-windows-2a, feat/glass-windows-2b, feat/all-windows-glass)

**Automated:** `cd frontend && npx vitest run everyWindow moreWindows onlyGlassWindows noBrowserQuestions tokens useBackCloses`, in both time zones. `everyWindow.test.tsx` has one table with every window of docs/ARCHITECTURE.md §133 and does the same with each: it opens, with its words; X, Cancel, Escape and Back close it and nothing else, and leave nothing in the history; a press beside it; the question before something typed is lost, and Back out of that question; a fast double press sends once and nothing closes it meanwhile; a failed save keeps the window and the words, and can be tried again; the focus goes back. "What is sent is what was sent before" compares method, address and body; it passes on the code before §133 too. `noBrowserQuestions.test.ts` fails when `confirm`, `alert` or `prompt` is used again. `onlyGlassWindows.test.ts` fails when a file draws a window of its own; its short list of exceptions gives the reason for each. For part 3 also `CertificateStockSection` and `Certificates.test` (the exact serials, counts and bodies that are saved, once for a double press), `PaymentHistoryModal` ("every amount, total and sign … is what it was", which passes on the code before too), `LessonDetailsPanel` ("the window in every status"), `Student.edit`, `CalendarSync`, `TimeOffManager` and `NotificationHistory`. `moreWindows.test.tsx` has what that table can't: Refund, Void and Correct opened from payment history, on a phone and on a laptop, each closed by one Back; payment history with 0, 1 and 60 payments; a password or link that is being made; and every button of lesson details that leads elsewhere, with and without a typed note. For part 2b: no method chosen and no payment without one, "Record another" from the beginning, the windows over a student's record each closed by one Back, Save Changes only on Details, and adding to a class: once for a double press, why it was refused, and "New student" in its place.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`):
```
cd frontend
npx playwright test glass-windows --trace off
```
16 tests. `windowStage.tsx` draws every window over the Lessons page with the longest content it can have. At 375x667, 390x664, 420x912, 1280x593, 1366x641 and 1920x945, without and with the TEST bar (on phones also the strip of the clock and the home bar, in dark): the whole window is inside the screen, its title, X and buttons are in sight, everything read is on a card, buttons are 44px or more, fields 16px on a phone, contrast 4.5:1; and on phones the same with the keyboard open, for every field. Also a phone on its side and 200% text. On the real pages: Back and the scroll place far down the Students list, a question over a window, a reload, a double tap, and the movement. Nothing is saved. `E2E_SHOTS=<folder>` saves pictures.

**By hand**, on staging and after a release in production, on a phone and a laptop:
1. Students, scroll down, "…", "Drop student". **Pass looks like:** a light-blue frame with white cards, near the bottom on a phone and in the middle on a laptop. "Drop student" is in sight and red.
2. The phone's Back. **Pass looks like:** the window is gone and the list is where it was.
3. Open it again, choose a reason, and press beside the window. **Pass looks like:** nothing happens. Now X. **Pass looks like:** "Leave without saving?". Back takes that question away, and the reason is still chosen.
4. "Drop student" again, tap in Note. **Pass looks like:** the page doesn't zoom, and both buttons are above the keyboard.
5. Home, "Mark" on a lesson, and press the button twice fast. **Pass looks like:** one lesson is marked.
6. Payments, a payment's "…", "Refund". **Pass looks like:** the amount and the reasons are as before. Cancel.
7. Vehicles, delete. **Pass looks like:** "Are you sure you want to delete this vehicle?" in a window of the app. Cancel.
8. Payments, "View payment history" of a student with several payments. **Pass looks like:** "Payments", the balance first, and "Take a payment" in sight, also when you scroll to the oldest payment. A payment's "…" says its date and amount on a phone. "Refund", type a note, Back: the question. Back: the question is gone and the note is there. X, "Leave": you are in the history. Back: you are on Payments.
9. Vehicles, Instructors, and a guardian: open one, change a field, X. **Pass looks like:** "Leave without saving?". Stay, save, and open it again: the change is there.
10. Lessons, a lesson, on a phone. Type in "Note for the instructor" and press "Reschedule". **Pass looks like:** it asks first. On a laptop the same details are still beside the calendar.
11. Settings, Team, "Invite User". **Pass looks like:** the link stays until "Done" or X; a press beside it does nothing.
12. Turn on "Reduce motion" on the phone and open a window. **Pass looks like:** it is there at once.
13. A student, "Take a payment". **Pass looks like:** no method is chosen. Type an amount, choose one, and press Record Payment twice fast. **Pass looks like:** "Payment recorded" with that amount and method, and one new payment in the history. Print receipt has the same amount.
14. Students, "Add a student". Type a name, then Back. **Pass looks like:** "Leave without saving?". Stay, and fill in the rest: Create Student is in sight all the time, also above the phone's keyboard.
15. A student's "…", Full record. Change the phone number, look at Progress, and come back to Details. **Pass looks like:** the new number is still there. Save Changes, and open it again: it is saved.
16. A student, Contact and address, Edit. Change the city, open "Add a parent or guardian", and go back. **Pass looks like:** the new city is still there. X: "Leave without saving?". Save twice fast: "Contact and address saved", once.
17. Certificates, Stock, "Receive forms". Type a first and a last serial. **Pass looks like:** "Check count" comes before "Add 50 forms", with the warning that a batch can't be changed or deleted. **On production don't save**: a batch can't be deleted.
18. Settings of an instructor, Time off, delete one. **Pass looks like:** a question in a window of the app; "Keep" deletes nothing.
19. On a phone, the round avatar. **Pass looks like:** the glass menu; Back closes it.
20. Classroom, a class, "Add student". **Pass looks like:** the search can be typed in at once. Add someone twice fast: they are in the class once. "New student" shows the student's form for this class.

### 2.176 Only a person chooses the instructor (fix/only-a-person-chooses)

**Automated:** `cd frontend && npx vitest run teacher onlyAPerson everyBookingForm whoTeaches bookingForm bookingSeveral`, in both time zones (`TZ=UTC`, `TZ=America/Los_Angeles`).
- `teacher.test.ts`: every case of the one function that decides, and that no other file of the form takes an instructor out of a list of options.
- `everyBookingForm.test.tsx`: one table with every place that opens the form (docs/ARCHITECTURE.md §130). With three instructors free, nobody is on the lesson until a name is pressed, and the last name of the list is who is saved. A clicked time keeps its row's instructor; a lesson that is moved starts with its own. **It fails when `<SmartBookingForm` is used in a file that isn't in the table: add the place there.**
- `onlyAPerson.test.tsx`: the chosen one isn't free any more, with one, two and three lessons and when moving; the message, the count, the total, and what stays; "taught last time" and "teaches it now". The wrong ways to call the form are in it for `tsc`: each must not compile.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`), after `booking-phone-fill.sql` and `only-a-person-fill.sql`:
```
cd frontend
npx playwright test only-a-person --trace off
```
16 tests, as owner and staff at 390 and 1366px. They **write**: a lesson from the student's page and one from the Book button, three together, and a $70 lesson that is moved, each with the last name of the list and held against what was saved; and the chosen instructor's time booked by somebody else before the search is repeated. For a second run start the local copy again.

**By hand**, as the owner, for a student whose last lesson is done, at a school with several instructors:
1. Open the student and press "Book a lesson". **Pass looks like:** the menu says "Any instructor"; the length and the pickup are those of the last lesson.
2. Press a time that says "3 instructors". **Pass looks like:** "Who teaches?", nobody checked, and "taught last time" behind the words of whoever taught the last lesson.
3. Press the last name. In a second window book that instructor at that time for somebody else. In the first, change the length and press "Show times". **Pass looks like:** the name, the day and time, "any more", and "Press the time to choose somebody else." Nothing is picked and nothing can be booked.
4. Reschedule a lesson. **Pass looks like:** its own instructor is in the menu. Choose "Any instructor" and press a time with several. **Pass looks like:** it asks, with "teaches it now" at that instructor.
5. On Lessons, press an open time in an instructor's row. **Pass looks like:** that instructor, and no question.

### 2.177 A confirmed payment is locked, and every payment is in the logbook (feat/payments-locked)

See `docs/ARCHITECTURE.md` §73 (the lock) and §107 (the logbook).

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run paymentsLocked paymentLogbook paymentWrites paymentBodyRules
```

- `paymentsLockedRealDb`: plain SQL, no app. Every column of a confirmed and of a refunded payment, one at a time; what may change; pending to confirmed; delete, cascade, `TRUNCATE`; a deleted user. It also runs the migration file in a schema of its own, with a column added later. **It fails when `payments` gets a column that isn't in one of its two lists.**
- `paymentLogbookRealDb`: every way to record, receive, edit, refund, void, correct and pay back credit, also through an approval: exactly one right line each. A line that can't be written saves nothing. Marked texts are in no line. Two people at once, and another school.
- `paymentBodyRulesRealDb`: what `POST /payments` and `PUT /payments/:id` refuse, with the exact sentence and nothing saved, and that the body of `PaymentModal`, numbers as text and `null` still work (fix/small-things-2).
- `paymentWrites`: every INSERT, UPDATE and DELETE on payments in the source. **It fails for a new one: write its line in `audit_log`, then add it to the list.**

**Cleaning up a test school that has payments:** `await removePayments(pool, tenantId)` (`fixtures/removePayments.ts`) before its enrollments and students. A plain `DELETE FROM payments` is refused.

**By hand, in the database** (the second line changes nothing: it is refused, and rolled back):
```sql
SELECT tgname FROM pg_trigger WHERE tgrelid = 'payments'::regclass AND NOT tgisinternal ORDER BY 1;
BEGIN; UPDATE payments SET amount = amount + 1 WHERE id = (SELECT id FROM payments WHERE status = 'confirmed' LIMIT 1); ROLLBACK;
```
**Pass looks like:** `payments_guard`, `payments_no_truncate`, `update_payments_updated_at`; then `ERROR: a confirmed payment never changes: use Refund, Void or Correct`.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`), after `payments-locked-fill.sql`:
```
cd frontend
npx playwright test payments-locked --trace off
```
12 tests, as owner, admin and staff at 390 and 1366px. They **write**: a payment, a fee paid, one while booking, a refund, a void, a correction and a refund of credit; staff ask, and the owner approves. For a second run start the local copy again.

**By hand, in the app**, as the owner: record a payment, refund a part, void the rest. **Pass looks like:** everything as before. Then
`SELECT action, new_value FROM audit_log WHERE action LIKE 'payment.%' ORDER BY created_at DESC LIMIT 3;` has one line for each, without a name, note or check number.

### 2.178 What to collect for a colleague, and whose fee it is (feat/collect-for-colleague)

See `docs/ARCHITECTURE.md` §72.

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run feesToCollect feeFlags apiRoutePermissions
cd frontend && npx vitest run collectForColleague whoseFee clearingFees feeFlags Settings
```

- `feesToCollectRealDb`: which lessons, which fees, a substitute, a lesson given to another instructor, Maria teaching herself, late at night in Los Angeles with the server in UTC, paid, waived and undone, another school, every role. **The whole answer is compared field by field: a new field fails it.**
- `collectForColleague`: Tom's Today and Lesson details. "Owes you" first, the same box for both, and the lesson without the line when it doesn't load.
- `whoseFee`: every office place with one, two and mixed fees, for each role.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`), before 9 PM in Los Angeles. It **writes**, and puts its own four fake students back before each test (`collect-for-colleague-fill.sql`):
```
cd frontend && PGPASSWORD=<your local password> npx playwright test collect-for-colleague --trace off
```
26 tests, as Tom, Maria, owner and staff at 390 and 1366px, light and dark, compared with the database; a long name at 320px and with 200% text; a school's own color.

**By hand:** as the owner, mark a lesson of one instructor as a no-show, and book that student with another.
1. Sign in as the second instructor. **Pass looks like:** "Please collect $50 for ..." with "No-show, ..." under it, on the lesson and in Lesson details, and no button.
2. Sign in as the first. **Pass looks like:** "... owes you $50" under Students as before, and no "Please collect". Press "Paid to me".
3. The second instructor, after a reload. **Pass looks like:** the line is gone.
4. The student's page in the office. **Pass looks like:** History says "Paid to" with the first instructor's name.

### 2.179 Badges (feat/student-badges)

See `docs/ARCHITECTURE.md` §122, Badges.

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run studentBadges apiRoutePermissions
cd frontend && npx vitest run src/components/badges everyWindow StudentProgressCard
```

- `studentBadges`: the rule, row by row, with the day of each badge and what is to go.
- `studentBadgesRealDb`: what each role gets, field by field, who is refused, and what marking a lesson, a program or a whole day answers, once.
- `badgeMoment`: the window for the right action, a series, a failed save, a double press; the ready text and "Copy text".
- `badgesOnPages`: where the card stands, and the page without it.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`). It **writes**, and puts its own fake students back before each test (`student-badges-fill.sql`):
```
cd frontend && PGPASSWORD=<your local password> npx playwright test student-badges --trace off
```

**By hand**, on a real phone: finish a student's last lesson as their instructor. **Pass looks like:** "Lesson completed" with the Golden Ticket, and "Text ..." opens Messages with the whole text, names with an apostrophe or an accent included. Nothing is sent until you send it.

### 2.180 The right fee marked paid, and a fee is no lesson money (fix/fees-part-2)

See `docs/ARCHITECTURE.md` §67 ("A fee paid to the school is not lesson money") and §72 ("Office Mark paid").

```
cd backend && TZ=UTC TEST_DATABASE_URL=... npx vitest run schoolFees feeFlags feesToCollect
cd frontend && npx vitest run whoseFee clearingFees everyWindow PaymentReceiptDocument PaymentHistoryModal
```

- `schoolFeesRealDb`: which fees are marked and which stay; a fee gone meanwhile, of another student or another school; the request of an old page; every method and date that is refused; a save that fails halfway. Then every balance before and after a school fee, for a student with credit, one who owes, $0, an unknown cost, driver education only, two programs, dropped and archived; its refund, void and correction; and Collected, by method and the export, which do count it. Part E is the void of a fee's payment (fix/fee-after-void): each rule of ARCHITECTURE §67, pay, void, pay and void with every balance and list, a void that staff asked for, two voids, a correction, a waiver and "Mark paid" at the same moment in a forced order, another school, a student who left, and a line that can't be written.

**Voiding a fee's payment (fix/fee-after-void), by hand:** Settings > "Who collects the fee": the school. Mark a lesson a no-show, then in Payments > Owed press "Mark paid" at the fee. Open that payment, "Refund or correct", Void. **Pass looks like:** the question says "The fee becomes unpaid again."; after it the fee is in Owed again with the same amount, the payment says "Voided" and still "No-show fee", and "Mark paid" works once more. Refund a part first: the question adds "for its full amount". As staff: the same words in "Ask to void", and for the owner in Approvals; the fee stays paid until it is approved. With the instructor as the one who collects there is no payment, and nothing is different from before.
- `whoseFee`: what the window asks for one fee, two instructors, two of the same name, and the school.

**In a real browser**, on a local copy (`RATE_LIMIT_MAX_REQUESTS=100000 npm run local-env`). It **writes**, and makes four new fake students before each test (`fees-part-2-fill.sql`):
```
cd frontend && PGPASSWORD=<your local password> npx playwright test fees-part-2 --trace off
```
26 tests at 390 and 1366px, light and dark, compared with the database; a long name at 320px and with 200% text.

**By hand:** a student with credit, and in Settings the fees owed to the school. Mark one of their lessons as a no-show.
1. On the student's page note the credit, press "See fee". **Pass looks like:** "Owed to the school. Saved as a payment.", six ways to pay, none chosen, "Mark paid" gray.
2. Choose Check, "Mark paid". **Pass looks like:** the fee is gone and the credit is the same as before.
3. Payments. **Pass looks like:** Collected and Check are higher by the fee, and the student's history calls it "No-show fee".

### 2.181 The pieces (feat/shared-pieces)

See `docs/ARCHITECTURE.md` §134.

```
cd frontend && npx vitest run onlySharedPieces sharedPieces Tabs FilterButton Button appName editDelete Settings.leaving browserConsole
cd backend && npx vitest run recordNamesStay
```

- `onlySharedPieces`: reads every screen, and fails on text under 14px, a square button or field, capitals, a tab look of its own or a button by hand. What is still there stands in `STILL_THERE`, with a reason and a number that may only go down. If it fails, use the piece; don't add a line.
- `appName`: nothing stands where the app's name will be, and on five pages it shows once it is filled in. `editDelete`: who has which row in the "...", and that a delete asks with the name. `Settings.leaving`: typed work in every tab. `browserConsole`: no `console.log`, and errors without details. `recordNamesStay`: the fingerprint and the codes in records are what they were.
- `Tabs`: the roles, the arrows, Home and End, and that only a click, Enter or Space opens one. `sharedPieces`: `ViewSwitch` looks the same and stays a group of pressed buttons. `FilterButton`: the pill, and the same date ranges as before.

**By hand**, on a phone (390px) and a laptop, light and dark:
1. Settings. **Pass looks like:** one black switch with words only. On a phone it fades out where there is more, scrolls sideways by itself, and the chosen tab is in sight.
2. Press Tab until a tab has the focus line, then the right arrow. **Pass looks like:** the line moves, the page stays. Enter opens it.
3. Instructors. **Pass looks like:** "Active" is blue on light blue, and "Independent Contractor" can be read in dark mode.
4. Classroom, a class with students. **Pass looks like:** on a laptop "Remove" is on the screen; on a phone only the table scrolls sideways, not the page.
5. Scheduling, an instructor, Time Off: request a day. **Pass looks like:** it is in the list, as before, and the browser's console stays empty.
6. Sign out. **Pass looks like:** the browser's tab says "Driving school", and no name of the app is on the page. The eye shows and hides the password.
7. Settings, General: change the tagline and press Branding. **Pass looks like:** "Leave without saving?". "Keep editing" keeps what was typed. The phone's Back and a link at the bottom ask the same.
8. Settings, Scheduling: press "1.5 hrs". **Pass looks like:** the pill is lit, 90 stands in the field, and Save keeps it.
9. Instructors and Vehicles, "...", Delete. **Pass looks like:** the window has the name in it; Cancel leaves everything as it was. Staff have no Delete for an instructor.
10. The round arrow on Instructors, Vehicles, Payments, Review Queue, Approvals and Notification History. **Pass looks like:** the page before, or Home for Review Queue and Approvals.

### 2.182 Programs in a window (feat/programs-window)

See `docs/ARCHITECTURE.md` §135.

```
cd frontend && npx vitest run Student.programs StudentModal everyWindow
```

**By hand**, as an owner:
1. A student's page, Programs, Edit. **Pass looks like:** a window "Programs" with the name under it, and a card for each program with the hours in words and a bar.
2. "Mark completed" for somebody with too few hours. **Pass looks like:** the amber warning, and "Finish with 2 of 6 hours". Cancel changes nothing.
3. "Withdraw", type a reason, press Close. **Pass looks like:** "Leave without saving?". Keep editing keeps the reason.
4. "Confirm withdraw". **Pass looks like:** the card says "Withdrawn" with the reason, and has Reopen. So does the page behind it.
5. "..." , Full record, Enrollments. **Pass looks like:** the same cards with the same buttons, under the balance.
6. As staff. **Pass looks like:** no Reopen and no Record certificate; Mark completed and Withdraw ask and warn as for an admin, and save (fix/staff-programs). Also Finish on the Students page.
7. As staff, complete driver education in class with all 4 days attended, with "Staff can issue certificates" off. **Pass looks like:** completed, and Certificates offers "Prepare for review", not "Issue".

**Backend (fix/staff-programs):** `npx vitest run staffProgramsRealDb`. Each of the five roles completes, withdraws and reopens; what staff save is compared with what an admin saves, with enough, too few and no hours; the same refusals; certificates with the setting on and off; the `enrollment.withdrawn` line comes with the withdrawal or neither is saved.

---

### 2.183 The Payments page (feat/payments-page)

See `docs/ARCHITECTURE.md` §136.

```
cd backend && TZ=UTC npx vitest run src/__tests__/paymentsPageRealDb.integration.test.ts
cd frontend && npx vitest run src/pages/Payments
```

- `paymentsPageRealDb.integration.test.ts` needs `TEST_DATABASE_URL`. It makes refunds, voids, a correction, a write-off, credits, two programs, a dropped and an archived student and fees, and compares the new reads with the ones the old page used. It also checks the minutes around midnight, a month and a year, who may read (viewer and instructor 403), another school, and 1,000 students with 5,000 payments in pages.
- `Payments.test.tsx` (the three tabs, one payment, By instructor) and `Payments.back.test.tsx` replace only the HTTP client (`test/paymentsServer.ts`), so they see what really leaves the browser.

**By hand**, as an owner:
1. `/payments`. **Pass looks like:** three cards, then "Payments" open with today on top. The totals of the days of "This month" add up to "kept" in the line above them.
2. Take a payment of $20 in cash. **Pass looks like:** a line under Today, and $20 more in Today and This month.
3. Press the line, "Refund or correct", Refund $5. **Pass looks like:** "$5 refunded, $15 kept", and a second point in History. Back: a red line "Refund, cash" with −$5.
4. "How they paid". **Pass looks like:** the methods of the chosen period; refunds are not taken off.
5. Students, "Owes". **Pass looks like:** the count on the pill is the number in the list.
6. Owed. **Pass looks like:** an instructor's fee says "for (name)", and the sums for the school and for instructors stand apart. "..." has Waive, and asks for a reason.
7. By instructor, a month back. **Pass looks like:** lessons, hours and value, and "Together". `/instructor-earnings` opens the same page.
8. As staff. **Pass looks like:** no By instructor, no Refund under "You owe them", no Drop or Write off; "Ask to refund or correct" on a payment.

### 2.184 Ask first, and a list that didn't load (fix/small-screen-fixes)

- `didntLoad.test.tsx` opens each page while its read fails: "didn't load", never the empty words, and "Try again" works. It also answers the Review Queue's questions with no and with yes, and compares the requests.
- `WeeklyAvailabilityGrid.test.tsx`: hours that don't load, and a save that ends after another instructor was picked.

**By hand**, as an owner, admin or staff:
1. `/review-queue`, No-show. **Pass looks like:** a question with the student, the time and the fee. "Not now" changes nothing.
2. "Mark all completed". **Pass looks like:** "Mark 3 lessons completed?" with each time and name.
3. `/scheduling`, pick an instructor, stop the backend, pick another. **Pass looks like:** "The weekly hours didn't load." and no hours and no Save Week. Start the backend, "Try again": the hours of the one picked.
4. Stop the backend and open Vehicles, Instructors, Archive, Classroom and Certificates from the menu. **Pass looks like:** "didn't load" with "Try again", not "No vehicles found".

### 2.185 Extra lessons after finishing (feat/extra-lessons)

See `docs/ARCHITECTURE.md` §135 "Extra lessons after finishing".

```
cd backend && npx vitest run extraLessonsRealDb extraProgramMigrationRealDb studentNextStep
cd frontend && npx vitest run Student.extraLessons bookingExtra nextStepCases studentCards
```

- The first two need `TEST_DATABASE_URL`. `extraProgramMigrationRealDb` has a database of its own: 2,000 old programs read the same before and after the migration, the old app's own inserts still work, and the undo works.
- **A test that answers the queries of `lessonService`, `paymentService` or `feeFlagService` by hand** also replaces `services/extraLessons`, with `mocks/noExtraLessons.ts`: a student without extra lessons. What extra lessons do is only tested on a real database.

**By hand**, as an owner, with a student under Completed:
1. "Book a lesson", pick a time. **Pass looks like:** the blue note "Leo finished behind the wheel. This is an extra lesson." Add a second one: "These are extra lessons."
2. Book them. **Pass looks like:** the student is under Active with "Extra lessons", a check mark in the ring, the badges, and no hours "to go". Programs shows both, and the "..." menu has no Drop.
3. Mark one a no-show with a fee. **Pass looks like:** Call, then Pay. Close the follow-up, pay the fee, mark or cancel the other lesson. **Pass looks like:** the student is under Completed, without a button.
4. Void a payment of an extra lesson. **Pass looks like:** the student is under Active again, with Pay.
5. Programs, Reopen on the finished program while extra lessons run. **Pass looks like:** a red sentence, and nothing changed.
6. "Book a lesson" for somebody who was dropped. **Pass looks like:** a sentence that says to reopen the program first, and no days to pick.
7. Certificates. **Pass looks like:** the student is there once, for the finished program.

---

## 3. Known issues to route around

- **Email not configured**: the backend logs `⚠️ Email configuration incomplete` on startup — expected, `SMTP_USER`/`SMTP_PASS` aren't set by default. Notifications requiring actual email delivery won't send; this is not a bug to chase during UI testing.
- Port `4000` may already be in use by an unrelated local process on some machines — if `npm run dev` fails with `EADDRINUSE`, set `PORT` in `backend/.env` to a free port and update `frontend/.env`'s `VITE_API_URL` to match.
- **`BSV_ENABLED` drift**: this doc and CLAUDE.md both describe BSV as disabled by default (`BSV_ENABLED=false` → `NoopLedgerService`). If your local `backend/.env` has `BSV_ENABLED=true`, the backend will load the real `BsvLedgerService` instead, and §2.16's expected `provider: "noop"` response won't match. Set it to `false` and restart the backend before running §2.16, or expect a different (real ledger) response if you intentionally leave it `true`.
- **Notification auto-send is still not wired up**: `notification_queue` rows are now correctly written and readable (§2.51), but nothing automatically processes them into sent emails — there's no running cron, and the manual "Process Queue" button currently finds zero eligible rows due to a separate column-name mismatch in `notificationProcessor.ts`. This is a known, reported functional gap, not something §2.51's fix was meant to address.
- **`tenant.tenantType` is still `undefined`**: fixing `tenantService.ts`'s camelCase gap (§22) did not fix this — the underlying `tenant_full_info` view has no `tenant_type` column at all, and never has. This is a separate, pre-existing gap in the schema, not a case-conversion bug.
- **`treasury_transactions` does not exist**: no migration anywhere in this repo creates it, and it's absent from the dev database (confirmed via `to_regclass`). `treasuryService.createTransaction`'s `INSERT` has always silently failed on every lesson booking with a nonzero cost, caught by `lessonService.ts`'s own non-blocking try/catch — this predates, and is unrelated to, the §23 ledger-seam fix (which preserves this exact silent-failure behavior rather than fixing it, since fixing it was outside that fix's scope). Reported for visibility, not yet actioned.
