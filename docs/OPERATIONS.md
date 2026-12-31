# Budget Drive Protocol (BDP) - Operational Guide

**Status:** Beta Release
**Version:** 1.0.0-beta
**Last Updated:** December 2026

---

## 1. Daily Operations Workflow

### Home
Home is the front desk's page: today's lessons by instructor (on a computer also any other day of the week, with open times to book), the lessons still **To mark**, and what **Needs you** (requests to approve, permits and licenses running out, no-shows and students to follow up, pending payments). It shows no money totals; those are on **Payments**.

**Quick Actions:**
- **Add Student:** Register new students with their contact and license details.
- **Schedule Lesson:** Book a new session using the conflict-detection engine.
- **Process Payment:** Log payments and track financial history.

---

## 2. Smart Scheduling Engine

BDP features a **6-Dimensional Conflict Detection** system to ensure error-free booking.

### Conflict Dimensions
1.  **Instructor Busy:** Overlaps with another lesson.
2.  **Vehicle Busy:** Fleet conflict.
3.  **Student Busy:** Overlap in student's schedule.
4.  **Outside Working Hours:** Respects fixed availability windows.
5.  **Time Off:** Blocks dates for vacations or sick days.
6.  **Buffer Violation:** Enforces a minimum 30-minute transition time.

### Book from the open times
**Book a lesson** (Home, Lessons, a student, or **Book** on a phone) opens on a week of times that can really be booked, for every instructor. Pick one, check it, book it. All six checks above are already applied, and the server checks again when you book.

---

## 3. Automated Notifications

BDP handles student communication via an automated queue.

### Email Lifecycle
- **Booking Confirmation:** Sent immediately upon scheduling.
- **24-Hour Reminder:** Sent the day before the lesson.
- **1-Hour Reminder:** Final "on my way" alert.

**Email is OFF today (and by default).** Production has no `SMTP_*` variables, so the app sends no email at all. Confirmations and reminders still queue up but stay **pending**, and the school sends them by hand from its own Gmail. The server's startup log shows `Email: OFF`.

- Email turns on only when **all three** of `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS` are set. There is no default mail server.
- The password variable is `SMTP_PASS`. If `SMTP_PASSWORD` is set instead, startup prints a warning telling you to rename it, and email stays off.
- When email is on, a queued reminder or confirmation is **never sent late**. If its lesson has already started, or it is more than 1 hour past its send time, it is marked cancelled ("Expired: ...") instead.
- **Plan:** email will not be turned on through SMTP. Next comes a notification engine with a preview mode (nothing sent to families), then a "Connect Gmail" sender per school. See ARCHITECTURE.md §65.

---

## 4. Multi-Tenant Sovereignty

BDP is designed for complete data isolation.
- Each school owns its private records (PostgreSQL).
- User authentication and roles are isolated by `tenant_id`.
- Reports and analytics are school-specific.

---

## 5. Frequently Asked Questions (FAQ)

**Q: Can I share vehicles between instructors?**  
A: Yes. The system checks vehicle availability independently of instructor availability.

**Q: Can I override a conflict?**  
A: No. **Lessons → Book a lesson** (or a dashed "open" time in Day or Week) checks every booking, and the server refuses one it does not allow, saying why.

**Q: How do instructors see their schedule?**  
A: Admins can filter the calendar by instructor and print or share the view. Full instructor portals are coming in Phase 2.

---

## 6. Onboarding a New School (Invite-Code Signup)

Every school after the very first one is onboarded through a self-service invite code, not by the operator running a script by hand. The operator's role is just to generate and send the one-time link.

### Generating an invite code

From `backend/`, after `npm run build` (the CLI runs its own compiled output and does not build itself - see the note at the end of this section):

```
npm run signup:invite -- generate --label "Riverside Driving School"
```

`--label` is free text for your own reference only (e.g. the school's name, or "called 11/9") - it is never shown to the school. `--days <n>` overrides the default 14-day expiry. The command prints the school's one-time signup link exactly once - copy it immediately and send it to the school; it cannot be recovered afterward (only its hash is ever stored).

### Checking on outstanding codes

```
npm run signup:invite -- list
```

Shows every non-revoked code's label, creation/expiry dates, whether and by which tenant it's been used, and its status (`active`/`used`/`expired`). Never prints the code itself.

### Revoking a code

If a link leaked, was sent to the wrong person, or is simply no longer wanted:

```
npm run signup:invite -- revoke --id <uuid>
```

The `<uuid>` comes from `list`'s output. Refuses (and tells you why) if the code has already been used or already revoked.

### What the school sees

The school opens the link, fills in their school name, their own name/email, and a password, and accepts the Terms of Service and Privacy Policy. This creates their tenant, their owner account, and logs them straight in - landing them in a first-login setup wizard (contact/address/license, which services they offer, pricing/scheduling defaults, optionally their first instructor). Every wizard step is skippable except the first two, and leaving the wizard early always lands on the dashboard, never a dead end.

### `bootstrap:tenant` is a different tool, for a different situation

`npm run bootstrap:tenant` remains the correct tool **only** for the very first tenant ever created on a fresh deployment, or for an operator manually standing up a tenant outside the normal signup flow (e.g. a rebuild). It is an interactive, operator-run script, not something a school ever touches. A tenant created this way is marked as **already onboarded** at creation (`onboarding_completed_at` is set immediately) - the operator has already configured the school by hand, so that owner's first login goes straight to the normal dashboard, never into the first-login wizard. This is a deliberate difference from the self-service `signup:invite` path, where a new tenant starts un-onboarded specifically so the wizard appears.

### Build note (local development only)

Neither `signup:invite` nor `bootstrap:tenant` runs `npm run build` on your behalf - each checks for its required compiled file and tells you plainly if it's missing. Run `npm run build` first if you see that message. This only ever comes up in local development; a normal deploy already runs the build before either script would run there.

Both scripts (and the app itself) store every timestamp in UTC. `signup:invite list` and `generate` print times in UTC and say so - an invite generated at 4 PM Pacific shows as 00:00 UTC the next day. That is correct, not a bug.

---

## 7. Go-Live Checklist: Moving to a Clean Production Database

A one-time procedure. Production moves from today's database, which holds **only test data** (3 test schools), to a brand-new, empty database with your real school in it. The old database stays untouched for 2 weeks as a fallback, then gets deleted; an encrypted copy of it stays in R2 as an archive.

Plan for **2-3 hours**, at a quiet time during the day (not between 1 and 4 am Pacific, when the nightly backup runs). The app is unavailable for a minute or two while it redeploys (step 21), and everyone, you included, has to log in again afterwards, because the login secret changes.

**Names used below.** These are the names in your Railway project **BDP** today:

| Name | What it is |
|---|---|
| `Postgres` | the **old** database (PostgreSQL 18; password regenerated Dec 14) |
| `Postgres-live` | the **new** database you create in step 11 |
| `budget-drive-Backend` | the backend (API); address `https://budget-drive-backend-production.up.railway.app` |
| `budget-drive` | the frontend (the app's web pages); not changed here |
| `bdp-backup` | the nightly backup (§8) |

Every step is marked:

- **[RAILWAY]**: you click through the Railway dashboard (railway.com → project **BDP**).
- **[YOUR LAPTOP]**: you type in **PowerShell** (Windows Terminal), from the repo's `backend` folder unless it says otherwise.
- **[BROWSER]**: you use the live app.
- **[CLOUDFLARE]** / **[HEALTHCHECKS]**: you use dash.cloudflare.com or healthchecks.io.

**Rules for the whole procedure:**
- **Never** paste a database URL, password, key or secret into a browser address bar, chat, email, ticket, or any file. Passwords are typed or pasted only at a hidden PowerShell prompt (`Read-Host -AsSecureString`). A long secret like the login (JWT) secret goes straight from PowerShell into your password manager and from there into Railway.
- **Public networking stays off.** Turn a database's TCP Proxy on only for the laptop steps that need it, and off again as soon as they're done. The steps below tell you when.
- **Postgres 18 tools by full path:** `C:\Program Files\PostgreSQL\18\bin\...`. The plain `pg_dump`/`psql` on your PATH are version 14 and won't work with Railway. Your laptop's own Postgres 18 server is on port **5433** (14 is on 5432).
- **Backup files** go only in `C:\BDP-backups\`, never in OneDrive, Dropbox or email.

**Seeds refuse non-local databases.** Production never gets seed or test data. `npm run seed`, the full test-data script (`dist/scripts/seedLocalTestData.js`) and `npm run local-env` all print **REFUSED** and exit before connecting when `DB_HOST` is anything but this computer (localhost, 127.0.0.1, ::1), or when `NODE_ENV` is `production` (`backend/database/seedGuard.js`). So in Part 3 only `npm run migrate` and `npm run bootstrap:tenant` run against Railway.

### Before you start (about 15 minutes)

1. **[YOUR LAPTOP] Get the latest code and build it.**
   ```powershell
   cd C:\Users\Rob\Documents\Budget-driving-app
   git checkout main
   git pull
   cd backend
   npm ci
   npm run build
   ```
   `npm ci` must include dev packages (the bootstrap script's hidden password prompt needs one), so don't add `--omit=dev`. `npm run build` is required: the bootstrap script uses the built code and stops with "Run `npm run build` first" without it.

2. **[YOUR LAPTOP] Check your tools.**
   ```powershell
   $pg = "C:\Program Files\PostgreSQL\18\bin"
   & "$pg\pg_dump.exe" --version
   & "$pg\psql.exe" -h localhost -p 5433 -U postgres -c "SELECT version();"
   age --version
   Test-Path C:\BDP-backups\bdp-backup-public.txt
   ```
   **Pass:** `pg_dump (PostgreSQL) 18.x`; the local server answers with `PostgreSQL 18.x` (it asks for your **local** Postgres password); `age` prints `v1.4.x` or newer; the last line prints `True` (the public key file from §8.2 step E).

3. **[HEALTHCHECKS] [CLOUDFLARE] Check the nightly backup is healthy.** healthchecks.io: the check **BDP nightly backup** is **up** (green). Cloudflare → R2 → `bdp-backups` → `daily/`: there's a file from last night. If not, fix that first (§8.1); don't go live without working backups.

4. **[RAILWAY] Write down the rollback.** Open `budget-drive-Backend` → **Variables** → **Raw Editor** (top right of the list). Find these **11** lines and copy **only their names and the `${{...}}` text** into a new password-manager note called **"BDP go-live rollback"**:

   `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `POSTGRES_DB`

   Each should read like `DB_PASSWORD=${{Postgres.PGPASSWORD}}`: a **reference** to the old `Postgres` service, never a real value. **If any line shows a real host or password instead of `${{...}}`, stop, close the editor without saving, and tell me which variable** (don't copy the value). Then do the same for `bdp-backup` → **Variables** → **Raw Editor**: its `DATABASE_URL` should be `${{Postgres.DATABASE_URL}}`. Close the Raw Editor without changing anything.

   Why 11? The app itself reads only the five `DB_*` (`backend/src/config/database.ts`); the other six are leftovers it never reads. They still point at the old `Postgres`, so they're moved too (step 20). Otherwise they'd break when the old service is deleted in Part 8.

### Part 1: Final backup of the old database, kept as an archive (about 20 minutes)

Even though it's only test data, you keep one verified, encrypted copy. The nightly `daily/` copies of the old database disappear after 30 days, and on go-live day the first backup of the new database (step 30) **replaces** that day's `daily/` file. That's why the archive copy is made now, before anything changes.

5. **[RAILWAY] Turn on the old database's public networking, temporarily.** `Postgres` → **Settings** → **Networking** → **Public Networking** → **TCP Proxy** → enable it (port 5432). Railway shows an address like `something.proxy.rlwy.net:12345`.

6. **[YOUR LAPTOP] Dump the old database.** In a **fresh** PowerShell window. Read host and port from step 5, and user (`PGUSER`, usually `postgres`) and database (`PGDATABASE`, usually `railway`) from `Postgres` → **Variables**. For the password, click the copy icon next to `PGPASSWORD` and paste it **only** at the hidden prompt:
   ```powershell
   $pg = "C:\Program Files\PostgreSQL\18\bin"
   $env:PGHOST = "<host>"; $env:PGPORT = "<port>"; $env:PGUSER = "<user>"; $env:PGDATABASE = "<database>"
   $secure = Read-Host -AsSecureString "OLD database password"
   $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
   $file = "C:\BDP-backups\old-test-db-$(Get-Date -Format yyyy-MM-dd).dump"
   & "$pg\pg_dump.exe" --format=custom --no-owner --no-privileges --file $file
   ```
   No output means success. **Close this PowerShell window** (that wipes the password from memory). Copy any harmless text to clear the clipboard; if clipboard history is on (Win+V), delete the password there too.

7. **[RAILWAY] Turn the old database's public networking off again.** `Postgres` → **Settings** → **Networking** → TCP Proxy → delete it (trash icon). Check no TCP Proxy is listed. **Don't skip this.**

8. **[YOUR LAPTOP] Prove the file opens.** In a **new** PowerShell window. Every command says `-h localhost -p 5433`, so it can only touch your laptop's Postgres 18, never Railway. Change the date to today's:
   ```powershell
   $pg = "C:\Program Files\PostgreSQL\18\bin"
   $file = "C:\BDP-backups\old-test-db-YYYY-MM-DD.dump"
   & "$pg\createdb.exe" -h localhost -p 5433 -U postgres old_db_check
   & "$pg\pg_restore.exe" --no-owner --no-privileges --exit-on-error -h localhost -p 5433 -U postgres -d old_db_check $file
   & "$pg\psql.exe" -h localhost -p 5433 -U postgres -d old_db_check -c "SELECT (SELECT count(*) FROM schema_migrations) AS migrations, (SELECT count(*) FROM tenants) AS schools, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM students) AS students;"
   & "$pg\dropdb.exe" -h localhost -p 5433 -U postgres old_db_check
   ```
   **Pass:** no errors, `migrations` = 18 and `schools` = 3. If this fails, **stop here**. The old database is untouched, so nothing is lost; tell me what you saw.

9. **[YOUR LAPTOP] Encrypt it for the archive** (same window):
   ```powershell
   age -R C:\BDP-backups\bdp-backup-public.txt -o "$file.age" $file
   Get-Item "$file.age" | Select-Object Name, Length
   ```
   **Pass:** a `.age` file a little bigger than the `.dump`.

10. **[CLOUDFLARE] Upload it to an archive folder.** R2 → `bdp-backups` → **Upload** → choose the `.age` file → set the destination folder (or name prefix) to `archive/`, so it ends up as `archive/old-test-db-YYYY-MM-DD.dump.age`. Check the size Cloudflare shows matches step 9. No lifecycle rule covers `archive/`, so it stays until you delete it yourself. Then, on the laptop: `Remove-Item $file` (keep only the encrypted `.age` copy).

### Part 2: Create the new database and new login secret (about 10 minutes)

11. **[RAILWAY] Create the new database.** In project **BDP** (environment **production**): **+ Create** → **Database** → **PostgreSQL**. When it appears, click its name and rename it exactly **`Postgres-live`**. It gets its own new random password; you never copy the old one over.

12. **[RAILWAY] Check it.** `Postgres-live` → **Database** (or **Data**) tab → **Query**, run:
    ```sql
    SHOW timezone;
    SELECT version();
    ```
    **Pass:** `Etc/UTC` (or `UTC`) and **PostgreSQL 18.x**. If the version is **not 18, stop**: the nightly backup refuses anything but 18 (§8.6). Delete `Postgres-live` (it's empty) and tell me.

13. **[YOUR LAPTOP] Make a new login (JWT) secret.**
    ```powershell
    node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
    ```
    Copy the printed value straight into your password manager as **"BDP JWT_SECRET (go-live)"** (96 characters; the app needs at least 32), then close the window. Changing it signs **everyone** out once, on every device; they just log in again.

### Part 3: Set up the new database from your laptop (about 15 minutes)

The tables and your school are created now, while the live app is still on the old database, so the app never runs against an empty database.

14. **[RAILWAY] Turn on `Postgres-live`'s public networking, temporarily.** `Postgres-live` → **Settings** → **Networking**. A new database may already have a TCP Proxy; if not, enable one (port 5432). Note its address (`something.proxy.rlwy.net:<port>`). **Check you're on `Postgres-live`, not `Postgres`.**

15. **[YOUR LAPTOP] Point a PowerShell window at the NEW database and create the tables.** In a **fresh** PowerShell window in the `backend` folder. Read host and port from step 14, user and database from `Postgres-live` → **Variables** (`PGUSER`, `PGDATABASE`); copy `Postgres-live`'s `PGPASSWORD` and paste it only at the hidden prompt:
    ```powershell
    cd C:\Users\Rob\Documents\Budget-driving-app\backend
    $env:DB_HOST = "<host from step 14>"
    $env:DB_PORT = "<port from step 14>"
    $env:DB_NAME = "<PGDATABASE, usually railway>"
    $env:DB_USER = "<PGUSER, usually postgres>"
    $secure = Read-Host -AsSecureString "NEW database password"
    $env:DB_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    "Target: $env:DB_HOST : $env:DB_PORT / $env:DB_NAME as $env:DB_USER"
    ```
    The last line must show **`Postgres-live`'s** proxy address from step 14. (The old database's proxy is off since step 7, so a mix-up can't reach it; it would just fail to connect.) Set **all five**: any you skip silently falls back to the local values in `backend\.env`.

    Then:
    ```powershell
    npm run migrate
    ```
    **Pass:** `✅ Migration run complete: 20 newly applied, 0 already up to date.` (one per file in `backend/database/migrations`, `001` to `020`). Run it again. **Pass:** `0 newly applied, 20 already up to date.` If you see an error about SSL or a refused connection, stop and tell me.

16. **[YOUR LAPTOP] Create your school and owner account** (same window):
    ```powershell
    $env:TENANT_NAME = "Budget Driving School"
    $env:TENANT_SLUG = "budget-driving-school"
    $env:TENANT_EMAIL = "<the school's office email>"
    $env:OWNER_EMAIL = "<the email you will log in with>"
    $env:OWNER_FULL_NAME = "<your full name>"
    # Optional, shown on certificates and receipts (you can also fill these in later under Settings > General):
    $env:TENANT_PHONE = "<phone>"
    $env:TENANT_ADDRESS_LINE1 = "<street>"
    $env:TENANT_CITY = "National City"
    $env:TENANT_STATE = "CA"
    $env:TENANT_ZIP_CODE = "<zip>"
    $env:TENANT_LICENSE_NUMBER = "<DMV school license number>"
    npm run bootstrap:tenant
    ```
    It asks for your new owner password twice (typing is hidden, at least 8 characters). Use a strong new password and save it in your password manager first. **Pass:** `✅ Bootstrap complete!` listing your school and you as owner. Run it in a real PowerShell / Windows Terminal window: the hidden prompt doesn't work in Git Bash or an editor's output panel. Running it twice is safe; it refuses because the school already exists.

    The school is created **already set up**, so you won't see the first-login setup wizard. You do the school's settings by hand in step 24.

17. **Close this PowerShell window** (that wipes the password and connection settings from memory). Clear the clipboard as in step 6.

18. **[RAILWAY] Turn `Postgres-live`'s public networking off.** `Postgres-live` → **Settings** → **Networking** → TCP Proxy → delete it. Check no TCP Proxy is listed on **either** database.

### Part 4: Switch the live app to the new database (about 15 minutes)

19. **[RAILWAY] Check the backend's deploy settings** (look only, change nothing): `budget-drive-Backend` → **Settings** → **Deploy**. **Pre-deploy Command** is `npm run migrate` and **Start Command** is `npm start`. So every deploy first migrates whichever database the `DB_*` variables point at. On `Postgres-live` it will report `0 newly applied, 20 already up to date`.

20. **[RAILWAY] Change the backend's variables.** `budget-drive-Backend` → **Variables**. For each of the 11 variables from step 4, click its **⋮** → **Edit**, and replace `Postgres` with `Postgres-live` inside the braces, keeping everything after the dot. In the editor, type `${{` and pick **Postgres-live**, then the same field:

    | Variable | New value |
    |---|---|
    | `DB_HOST` | `${{Postgres-live.PGHOST}}` |
    | `DB_PORT` | `${{Postgres-live.PGPORT}}` |
    | `DB_NAME` | `${{Postgres-live.PGDATABASE}}` |
    | `DB_USER` | `${{Postgres-live.PGUSER}}` |
    | `DB_PASSWORD` | `${{Postgres-live.PGPASSWORD}}` |
    | `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `POSTGRES_DB` | the same field as today, with `Postgres-live` (e.g. `${{Postgres.PGHOST}}` → `${{Postgres-live.PGHOST}}`) |
    | `JWT_SECRET` | paste the new value from your password manager (step 13) |

    `${{...}}` references use the database's **private** address (never the public internet) and follow its password automatically. If a variable's current value from step 4 wasn't one of the `${{Postgres.…}}` forms above, stop and tell me.

    **Leave everything else as it is**, in particular `NODE_ENV`, `BSV_ENABLED`, `FRONTEND_URL`, `ALLOWED_ORIGINS`, `API_BASE_URL`, `TZ` and the `GOOGLE_*` variables. Two checks while you're on this list:
    - **No `JWT_EXPIRE`.** Logins last 12 hours by default (ARCHITECTURE.md §64). If a `JWT_EXPIRE` variable has appeared, delete it.
    - **No variable starting with `SMTP_`.** Email stays off at go-live (§3). If one is there, delete it.

    Railway now shows the changes as **staged** (not live yet).

21. **[RAILWAY] Deploy.** Click **Deploy** (or **Apply changes**) at the top. Wait for the new `budget-drive-Backend` deployment to show **Active** (a couple of minutes). Open it → **Logs**:
    - the pre-deploy step shows `0 newly applied, 20 already up to date`;
    - the startup banner shows **`Email: OFF`**, with no `WARNING:` line;
    - no error mentioning the database or `JWT_SECRET`.

    If the deploy **fails**, Railway keeps the previous deployment running, still on the old database. Go to the rollback section below.

22. **[BROWSER] Check the health page:** `https://budget-drive-backend-production.up.railway.app/health`
    - `"database": "healthy"` and `"status": "UP"`: connected. Carry on.
    - `"database": "unreachable"` (an error page, status 503): the backend can't reach `Postgres-live`. Recheck the five `DB_*` values from step 20. If you can't fix it in a few minutes, roll back (below).

### Part 5: First login, school settings and smoke test (about 30 minutes)

23. **[BROWSER] Log in** to the app with the owner email and password from step 16. You go straight to the dashboard (no setup wizard, as expected for this school).

24. **[BROWSER] Set up the school.** These are needed before real use. A new school starts with **no time zone** and the default prices.
    - **Settings → General** (owner only):
      - **School Identity / Contact Information / Physical Address:** check what the bootstrap filled in (name, phone, address, DMV license number); fix anything missing.
      - **Localization → School Timezone:** choose **Pacific Time (Los Angeles)** (or click **Use this timezone** if it suggests it). Every date and time in the app follows this setting.
      - **Training Defaults:** Default Hours Required per Student (6), Default Hours per Driver Education Enrollment, **Standard Lesson Length** (120 minutes unless yours differs), **Default Lesson Cost** (starts at $150; set your price).
      - **Lesson Review & Cancellation Policy:** Cancellation / No-Show Fee amount and window, and **Who Collects the Fee** = **instructor** (your school: students pay the fee to the instructor directly). The instructor whose lesson was missed keeps it, and whoever teaches the student next is asked to collect it. It applies to new fees.
      - Click **Save** at the bottom of the tab.
    - **Settings → Features** (owner only): tick **Staff can issue certificates**. It's off for a new school, and your office records worksheets as final. The change is logged.
    - **Settings → Scheduling:** look through the scheduling defaults and **Save** if you change any.

25. **[BROWSER] Add an instructor and their hours.** **Instructors** → add one. Then **Scheduling** (`/scheduling`) → pick the instructor → **Availability** tab → tick days, set start/end times → **Save Week**. Without hours, every booking is refused with "Instructor is not available". Add a vehicle under **Vehicles** if your lessons use one.

26. **[BROWSER] Smoke test with ONE real student.** Production gets no fake data: no test student, lesson or payment, so there's nothing to void or archive afterwards. Pick one real, current student whose paperwork you have at hand.
    1. **Students** → add them with their real details (name, phone, date of birth, permit; a guardian if they're a minor; an email if they're 18 or older, which the app requires for adults). **Pass:** the student page shows everything you entered, including the right age and permit dates. The Students list shows them with their progress.
    2. **Balance:** the student's balance chip/box shows what you expect for a new student.
    3. **Only if a payment is genuinely due or was received today:** **Payments → Record payment** with the real amount and method. **Pass:** the balance updates correctly. Otherwise record nothing.

    If anything shows wrongly, correct it the normal way (edit the student). If a screen fails and you can't see why, note exactly what you saw and roll back (below).

27. **[BROWSER] Check the booking screens with the same student.**
    - **Only if they really have a lesson scheduled:** **Lessons → Book a lesson** with the instructor from step 25. **Pass:** it shows on the Lessons page on the right day and time (Pacific), and on the instructor's schedule.
    - Otherwise, on **Students**, use that student's **Book** button, or **Book a lesson** in the "…" menu, to open the booking form, search for slots with the instructor from step 25, then **close it without booking**. **Pass:** open slots appear inside the hours you set in step 25, in Pacific time.
    - **Log out and log back in.** **Pass:** works.

    The nightly backup doesn't need this student (Part 6): it only needs Part 3's migrations, school and owner.

28. **[BROWSER] Later, when you're ready** (not needed for go-live):
    - **Staff and instructor logins:** Settings → **Team** → **Invite Team Member** → email + role → the **Invite created** box shows a link → **Copy** → send it from the school's Gmail (the app sends no email itself). Instructors get theirs from **Instructors** → the instructor → **Grant Access**.
    - **Certificate stock:** **Certificate Stock** → receive the current DL 400D batch (first/last serial), mark numbers issued before BDP, and hand out what instructors hold now.

### Part 6: Point the nightly backup at the new database (about 15 minutes)

**What to expect.** Before dumping, the backup checks that the database is a set-up BDP database: migrations applied, at least one school, and at least one login linked to a school (§8.1). `Postgres-live` has all three after Part 3 (step 15's migrations, step 16's school and owner). **Students aren't required**: a school that has just gone live has none, and production never gets placeholder data. So the first run passes on go-live day even with zero students.

**Check the backup image is new enough first.** Backup images built before `fix/backup-sanity-no-students` still required a student, and on a database with no students they fail at `sanity` with `database has no schools or no students`. Railway rebuilds `bdp-backup` only when `ops/backup/` changes on `main`. So before step 29, open `bdp-backup` → **Deployments** and check the newest deployment is from **after** that PR was merged. If it isn't, don't do step 29 yet.

**Don't let an alert be missed or ignored:**
- **Never pause** the Healthchecks check or change its schedule to quiet it; a paused check also hides real failures.
- **Finish this part the same day** you start it, with a green **Run now** (step 30). After that, any DOWN email is real: follow the table in §8.1.
- A `sanity` failure after step 29 is a real problem: the backup is looking at the wrong or an empty database.

29. **[RAILWAY] Change the backup's database** (after Part 3, once the check above passes). `bdp-backup` → **Variables** → `DATABASE_URL` → **⋮** → **Edit** → `${{Postgres-live.DATABASE_URL}}` (type `${{`, pick **Postgres-live**, then **`DATABASE_URL`**, **not** `DATABASE_PUBLIC_URL`). Click **Deploy**.

30. **[RAILWAY] Run it now.** `bdp-backup` → **Run now**. Open the run's **Logs**:
    - **Pass:** `started`, `dump size: … bytes` (about 280-300 KB for a nearly empty school), `uploaded daily/<today>.dump.age`, `finished`.
    - **[HEALTHCHECKS]** the check is **up** (green).
    - **[CLOUDFLARE]** `daily/<today>.dump.age` now holds the **new** database (it replaced today's old-database file, which is why Part 1 archived that).

    If it fails at `sanity`, the log's `error:` line says why:
    - `database has no school or no users` or `database has no applied migrations`: `DATABASE_URL` isn't pointing at `Postgres-live`. Check it reads exactly `${{Postgres-live.DATABASE_URL}}`, and that you can still log in to the app (that shows the school and owner exist). Then **Run now** again.
    - `database has no schools or no students`: the image is older than `fix/backup-sanity-no-students` (see "Check the backup image is new enough" above). Put `DATABASE_URL` back to `${{Postgres.DATABASE_URL}}`, **Deploy**, and tell me.

    Any other step: see §8.1.

31. **[YOUR LAPTOP] Prove the new backup restores:** do the monthly restore test (§8.4) with today's file. **Pass:** `migrations` = 18, `schools` = 1, `users` = 1 (just you, unless you've invited staff), `students` = 0 or more (0 is fine on go-live day; otherwise exactly the real students entered so far), `payments` = 0 or the real payments recorded so far, `certificates` = 0.

32. **[HEALTHCHECKS] Next morning:** the check is still green after the normal 10:00 UTC run. From now on, do the monthly restore test (§8.4) and a monthly manual backup (§8.3); put both in your calendar.

### If something goes wrong: roll back to the old database

Use this if, after Part 4, the health page says `unreachable`, you can't log in, or the smoke test fails, and you can't fix it in about 30 minutes. The old `Postgres` was never changed, so rolling back is safe for the whole 2-week keep period.

1. **[RAILWAY]** `budget-drive-Backend` → **Variables**: set the 11 variables back to the exact `${{Postgres.…}}` text in your **"BDP go-live rollback"** note (step 4), i.e. `Postgres-live` → `Postgres` again. **Leave the new `JWT_SECRET`**: it works with either database, and everyone just logs in again.
2. **[RAILWAY]** If you already did step 29: `bdp-backup` → `DATABASE_URL` back to `${{Postgres.DATABASE_URL}}`.
3. **[RAILWAY] Deploy**, and wait for **Active**. The pre-deploy log shows `0 newly applied, 20 already up to date` (the old database is already fully migrated).
4. **[BROWSER]** `/health` shows `"database": "healthy"`. Log in with your **old** test login: the owner account you made in step 16 exists only in `Postgres-live`.
5. If `bdp-backup` was switched, do **Run now** and check it's green again.
6. Leave `Postgres-live` as it is (don't delete it), and tell me exactly what you saw. We fix the cause and redo Part 4 onward. Parts 1-3 don't need repeating.
7. **Real records entered in `Postgres-live` don't exist in the old database.** The step 26 student, and any payment or lesson from steps 26-27, are only in `Postgres-live`. Keep their paperwork to hand. If the retry reuses `Postgres-live`, they're still there; if it starts from a fresh database, re-enter them after the retry. Don't enter them into the old (test) database in the meantime.

### Part 7: Keep the old database for 2 weeks, then delete it

33. **[RAILWAY] Leave `Postgres` completely alone**: don't change it, turn on its networking, or point anything at it. Put today's date + 14 days in your calendar.

34. **[RAILWAY] Make sure nothing still uses it.** Open **Variables → Raw Editor** on `budget-drive-Backend`, `bdp-backup` and `budget-drive`. No line may contain `${{Postgres.` (with a dot right after `Postgres`); `${{Postgres-live.` is fine. If one does, tell me before deleting anything.

35. **On or after that date, only if all of these are true:**
    - the app has run normally on `Postgres-live` for 2 weeks;
    - Healthchecks.io has been green for at least the last 7 nights;
    - the restore test (step 31) passed;
    - `archive/old-test-db-….dump.age` is in the R2 bucket (step 10).

    Then **[RAILWAY]** `Postgres` → **Settings** → scroll to the bottom (**Danger**) → **Delete Service** → type the name to confirm. This also deletes its data volume. Check the backend still shows **Active** and `/health` is healthy afterwards.

36. **After deleting:** the R2 `archive/` copy stays until you remove it yourself. The old database's `daily/` files expire on their own within 30 days of go-live. Keep the private key (§8.2 step E): it's what opens the archive.

### Inviting the next school (later)

Not needed for go-live. It runs from your laptop against `Postgres-live`, so its public networking must be on for the few minutes it takes: turn on the TCP Proxy (step 14), open a fresh PowerShell window set up as in step 15, and add `$env:FRONTEND_URL = "https://<your frontend address>"` and `$env:NODE_ENV = "production"`. Then run `npm run signup:invite -- generate --label "<School name>"` (see §6). Without `FRONTEND_URL` the printed link points at `localhost` and won't work for the school. Close the window and turn the TCP Proxy off again (step 18).

---

## 8. Backups

Railway's Hobby plan has **no Railway backups**: no manual, scheduled or point-in-time backups. BDP protects its database with these instead:

- **Nightly encrypted backup (automatic).** A small separate Railway service, `bdp-backup` (code in `ops/backup/`), runs once a night. It dumps the database over Railway's private network, checks the dump, encrypts it, uploads it to a private Cloudflare R2 bucket, and reports to Healthchecks.io. If it fails or doesn't run, you get an email.
- **Manual backup from your laptop** (monthly, and before any risky change): §8.3.
- **Monthly restore test**: §8.4. A backup you have never restored is a hope, not a backup.

**What's in the bucket:**

| Folder | One file per | Kept for | Example |
|---|---|---|---|
| `daily/` | night | 30 days | `daily/2026-12-14.dump.age` |
| `monthly/` | month (the copy made on the 1st) | 1,100 days (just over 3 years, the DMV minimum for student records) | `monthly/2026-12.dump.age` |

Dates are the school's calendar day in Los Angeles. Cloudflare deletes old files on its own (lifecycle rules, §8.2 step B); the script never deletes anything from the bucket.

**Who can read a backup:** only someone holding the **private key**. It lives in your password manager and on a printed copy, nowhere else: not on Railway, not in Cloudflare, not in the repo, not on the laptop except for the minutes of a restore. Railway only has the **public key**, which can lock files but never unlock them. If both the password-manager copy and the printed copy are lost, **every backup becomes unreadable**. Keep both safe.

**Rules that always apply:**
- Never paste a database URL, password, key or token into a browser address bar, chat, email, ticket, or a file inside this repo. Type passwords only at a hidden PowerShell prompt, as below.
- Production's public networking (TCP proxy) stays **off**. Turn it on only for a manual backup or an emergency restore, and turn it off again straight after.
- Keep backup files in `C:\BDP-backups\`, never in a folder that syncs to OneDrive, Dropbox or email.

### 8.1 What happens each night

At **10:00 UTC**: that's **2:00 am** Pacific in winter (PST) and **3:00 am** in summer (PDT). Railway's cron runs in UTC and doesn't follow daylight saving, so the local time moves by an hour twice a year. The file's date is always the right Los Angeles day either way.

1. Tells Healthchecks.io "started".
2. Checks that both the backup tool (`pg_dump`) and the database server are PostgreSQL **18**. It stops if either isn't, because a mismatched backup may not restore.
3. Checks the database has applied migrations, at least one school, and at least one login linked to a school, so it can't silently back up an empty or wrong database. Students aren't required: a newly live school has none. Then it dumps the database over Railway's **private** network.
4. Checks the dump: it's at least 100 KB (the empty schema alone is about 270 KB), it opens (`pg_restore --list`), it contains the core tables (`schema_migrations`, `tenants`, `students`, `payments`, `certificates`), and it reads cleanly all the way to the end (so a dump that's cut off or damaged inside is caught).
5. Encrypts it with `age` to the public key, then deletes the unencrypted dump.
6. Uploads `daily/<date>.dump.age`, plus `monthly/<YYYY-MM>.dump.age` on the 1st, and reads back each file's size to confirm.
7. Deletes the local files and tells Healthchecks.io "success". On any failure it tells Healthchecks.io "fail" with the step's name, and exits with an error.

**Its log** (Railway → `bdp-backup` → the latest run → **Logs**) only ever says: `started`, `dump size: N bytes`, `uploaded daily/...`, `finished`, or `FAILED at step: X` plus a one-line reason. It never prints a password, URL, key or anything from the database.

**When you get a "DOWN" email from Healthchecks.io**, open the latest run's log and find the step:

| Step in the log | Usually means | What to do |
|---|---|---|
| `config` | A variable is missing or wrong on `bdp-backup`, or `DATABASE_URL` is the public address | Check §8.2 step G5 |
| `connect` | The database didn't answer (Postgres down, renamed, or password reset without the reference updating) | Check the live database service is running; check `DATABASE_URL` is `${{<live database>.DATABASE_URL}}` (`Postgres-live` after go-live, §7) |
| `version-check` | Postgres was upgraded past 18, or the image changed | Don't ignore this. Ask for the backup image to be updated (§8.6) |
| `sanity` | `DATABASE_URL` points at an empty or wrong database (`core tables missing`, `database has no applied migrations`, or `database has no school or no users`) | Check the reference names the live Postgres service |
| `dump` / `check` | The dump failed or looks broken | Run it again tomorrow; if it repeats, make a manual backup (§8.3) and get help |
| `encrypt` | `BACKUP_AGE_RECIPIENT` isn't a valid public key | Re-paste the public key (§8.2 step E) |
| `upload` | R2 refused the file: token revoked or expired, wrong bucket or endpoint, or Cloudflare down | Check §8.2 steps C and G5 |
| No log at all | The run never happened (service paused, cron removed, build failed) | Railway → `bdp-backup` → Settings → Cron Schedule; Deployments |

If one night fails, the previous nights' files are still there. Fix it the same day, though: two missed nights means two days of records exist only in production.

### 8.2 One-time setup (about 45 minutes)

Do the steps in order. Have your password manager open. Every secret goes straight from where it's shown into Railway or the password manager, never into a note, chat or file.

**A. Create the private R2 bucket** [CLOUDFLARE]
1. Log in at dash.cloudflare.com → left menu **R2 Object Storage**. If R2 isn't activated yet, it asks you to add a payment method. The first 10 GB stored is free each month, and these backups use far less.
2. **Create bucket** → name it `bdp-backups` → Location: **Automatic** → Default storage class: **Standard** → **Create bucket**.
3. Open the bucket → **Settings**. Check **Public access**: the **R2.dev subdomain** must say **Disabled** and there must be **no Custom Domain**. (New buckets start private; just confirm it.)

**B. Set the two lifecycle rules** (Cloudflare deletes old backups, so the script never needs delete rights) [CLOUDFLARE]
1. Bucket `bdp-backups` → **Settings** → **Object lifecycle rules** → **Add rule**.
2. Rule 1: name `delete-daily-after-30-days`. Applies to: **prefix** `daily/` (with the slash). Action: **Delete uploaded objects** after **30 days**. **Save**.
3. **Add rule** again. Rule 2: name `delete-monthly-after-1100-days`. Prefix `monthly/`. Action: **Delete uploaded objects** after **1100 days**. **Save**.
4. If a default rule to abort incomplete multipart uploads (after 7 days) is listed, leave it as it is.
5. Check the list shows exactly these rules, each with its own prefix. A rule **without** a prefix would apply to the whole bucket. If you see one, edit it.

**C. Create an R2 token that can only touch this bucket** [CLOUDFLARE]
1. **R2 Object Storage** overview page → **Manage API tokens** (under the "API" / `{ }` button on the right) → **Create Account API token** (or User API token if that's the only choice).
2. Token name: `bdp-backup-writer`. Permissions: **Object Read & Write**. Specify bucket(s): **Apply to specific buckets only** → pick `bdp-backups`. TTL: **Forever**. Leave client IP filtering empty (Railway's addresses change).
3. **Create API Token**. The next page shows the **Access Key ID**, the **Secret Access Key** and the **S3 endpoint** (`https://<long id>.r2.cloudflarestorage.com`). The secret is shown **once**. Save all three in your password manager as "BDP R2 backup token". Keep this page open for step G5.

**D. Create the Healthchecks.io check** [BROWSER]
1. Sign up at healthchecks.io (the free plan is enough) with the email that should get alerts.
2. **Add Check**. Name: `BDP nightly backup`.
3. **Schedule**: choose **Cron**. Expression: `0 10 * * *`. Time zone: **UTC** (it must match Railway's cron). **Grace time: 2 hours**. A normal run takes a few minutes; 2 hours absorbs a late start without letting a missed night go unnoticed until the next day.
4. **Integrations**: make sure **Email** (to your address) is ticked for this check.
5. Copy the check's **ping URL** (`https://hc-ping.com/<id>`) into your password manager as "BDP backup Healthchecks URL". Treat it like a password: anyone who has it could report fake "success" pings.

**E. Make the encryption key pair on your laptop** [YOUR LAPTOP]
1. Install `age` (one time) in PowerShell: `winget install --id FiloSottile.age -e`, then close and reopen PowerShell.
2. Make the key pair in the backups folder (not the repo, not OneDrive):
   ```powershell
   cd C:\BDP-backups
   age-keygen -o bdp-backup-key.txt
   ```
   age 1.4 makes a **post-quantum** key pair by default, so the public key printed (`Public key: age1pq1...`) is very long, about 2,000 characters. That's normal. Save the public key into its own file (it isn't secret, so it can stay on the laptop):
   ```powershell
   age-keygen -y bdp-backup-key.txt | Out-File -Encoding ascii bdp-backup-public.txt
   ```
   (Use exactly this form. A plain `>` in Windows PowerShell writes the file in a format `age` can't read.)
3. Open the key file: `notepad C:\BDP-backups\bdp-backup-key.txt`. Copy **all of it** (comment lines plus the line starting with `AGE-SECRET-KEY-`) into your password manager as a secure note named **"BDP backup PRIVATE key (age)"**.
4. **Print** the note and keep the paper somewhere safe, away from the laptop (e.g. a locked drawer at home or a safe). Without the private key, no backup can ever be opened.
5. Prove the pair works, then delete the private key file:
   ```powershell
   "key check" | age -R bdp-backup-public.txt -o key-check.age
   age --decrypt --identity bdp-backup-key.txt key-check.age
   Remove-Item key-check.age, bdp-backup-key.txt
   ```
   **Pass:** the second line prints `key check`. The private key now exists only in your password manager and on paper.
6. For step G5, open `notepad C:\BDP-backups\bdp-backup-public.txt` and copy the **whole** line (`age1pq1...`, one long line).

**F. (Already done) Postgres public networking is off.** Don't turn it on for the nightly backup. That runs entirely on Railway's private network.

**G. Create the backup service on Railway** [RAILWAY]
1. Open the BDP project → **+ Create** → **Empty Service**. Rename it `bdp-backup` (click the name).
2. `bdp-backup` → **Settings** → **Source** → **Connect Repo** → `rapolan/budget-drive`, branch `main`.
3. Same Settings page, **Build** section: **Root Directory** `/ops/backup` (Railway then finds the Dockerfile there on its own). **Watch Paths**: `/ops/backup/**` (so app-only changes don't rebuild it).
4. **Deploy** section: **Cron Schedule** `0 10 * * *`. **Restart Policy**: **Never** (a failed run should alert you, not loop). Under **Networking**, do **not** generate a public domain. It needs none.
5. **Variables** tab → **+ New Variable**, one at a time, on `bdp-backup` only (not as shared variables):

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (after go-live: `${{Postgres-live.DATABASE_URL}}`, §7 step 29): type `${{`, pick your live Postgres service, then **`DATABASE_URL`**. **Not** `DATABASE_PUBLIC_URL`. Use your Postgres service's exact name. |
   | `R2_ENDPOINT` | the S3 endpoint from step C (`https://<long id>.r2.cloudflarestorage.com`) |
   | `R2_ACCESS_KEY_ID` | from step C |
   | `R2_SECRET_ACCESS_KEY` | from step C |
   | `R2_BUCKET` | `bdp-backups` |
   | `BACKUP_AGE_RECIPIENT` | the **public** key from step E6 (`age1pq1...`, the whole long line) |
   | `HEALTHCHECK_URL` | the ping URL from step D |

   Never put the **private** key (`AGE-SECRET-KEY-1...`) here.
6. Click **Deploy** (apply the staged changes). Railway builds the image (about 1 minute) and then waits for 10:00 UTC. If the service shows a **Run now** button, use it to test right away.
7. **Check the first run** (straight after "Run now", or the morning after):
   - Railway → `bdp-backup` → the run's **Logs**: `started`, `dump size: ... bytes`, `uploaded daily/<date>.dump.age`, `finished`.
   - Healthchecks.io: the check shows **up** (green), with a "start" and a "success" ping.
   - Cloudflare → `bdp-backups` → `daily/` holds the file, a few hundred KB or more.
   - Then do the restore test (§8.4) once with this first file.

### 8.3 Manual backup from your laptop

Use this monthly, and before any risky change (a big migration, a Postgres upgrade, an emergency restore). Production's public networking is off, so you turn it on for a few minutes and off again.

1. **[RAILWAY]** Postgres service → **Settings** → **Networking** → **Public Networking** → **TCP Proxy** → enable it (target port 5432). Railway shows a public address like `something.proxy.rlwy.net:12345`.
2. **[RAILWAY]** Postgres service → **Variables**. You need five pieces: **host** and **port** (from the TCP proxy address in step 1), **user** (`PGUSER`, usually `postgres`), **database** (`PGDATABASE`, usually `railway`), and the **password** (`PGPASSWORD`). Read the first four off the screen. For the password, click the copy icon next to `PGPASSWORD` only, and paste it **only** at the hidden prompt in step 3. Never paste `DATABASE_PUBLIC_URL` anywhere.
3. **[YOUR LAPTOP]** In a fresh PowerShell window:
   ```powershell
   $pg = "C:\Program Files\PostgreSQL\18\bin"
   $env:PGHOST = "<host>"; $env:PGPORT = "<port>"; $env:PGUSER = "<user>"; $env:PGDATABASE = "<database>"
   $secure = Read-Host -AsSecureString "Database password"
   $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
   $file = "C:\BDP-backups\manual-$(Get-Date -Format yyyy-MM-dd).dump"
   & "$pg\pg_dump.exe" --format=custom --no-owner --no-privileges --file $file
   & "$pg\pg_restore.exe" --list $file | Select-Object -First 3
   ```
   **Pass:** `pg_dump` prints nothing, and the last command prints the first lines of the backup's table of contents. Always use the version 18 tools by full path (`$pg\...`); the plain `pg_dump` on your PATH is version 14 and refuses.
4. **Close this PowerShell window** (that wipes the password from memory). Copy any harmless text to clear the clipboard. If Windows clipboard history is on (Win+V), delete the password entry there too.
5. **[RAILWAY] Turn public networking off again:** Postgres service → **Settings** → **Networking** → TCP Proxy → delete it (trash icon). Check that no TCP proxy is listed. **Don't skip this step.**
6. Optional, recommended: encrypt the laptop copy too, so a lost laptop doesn't leak student data: `age -R C:\BDP-backups\bdp-backup-public.txt -o "$file.age" $file`, then `Remove-Item $file` once the `.age` file exists. Restore it the same way as a nightly file (§8.4).

### 8.4 Monthly restore test (about 15 minutes)

Proves the newest nightly file opens and contains your data. It uses **only** your laptop's own Postgres 18 (port **5433**; your Postgres 14 is on 5432), never Railway.

1. **[CLOUDFLARE]** R2 → `bdp-backups` → `daily/` → the newest file → **Download**. Save it into `C:\BDP-backups\`.
2. **[YOUR LAPTOP]** Put the private key back for a few minutes: open Notepad, paste the whole password-manager note "BDP backup PRIVATE key (age)", and save as `C:\BDP-backups\restore-key.txt`.
3. Decrypt and restore into a throwaway database (change the date to your file's):
   ```powershell
   cd C:\BDP-backups
   $pg = "C:\Program Files\PostgreSQL\18\bin"
   age --decrypt --identity restore-key.txt --output restore-check.dump 2026-12-14.dump.age
   Remove-Item restore-key.txt
   & "$pg\createdb.exe" -h localhost -p 5433 -U postgres restore_check
   & "$pg\pg_restore.exe" --no-owner --no-privileges --exit-on-error -h localhost -p 5433 -U postgres -d restore_check restore-check.dump
   & "$pg\psql.exe" -h localhost -p 5433 -U postgres -d restore_check -c "SELECT (SELECT count(*) FROM schema_migrations) AS migrations, (SELECT count(*) FROM tenants) AS schools, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM students) AS students, (SELECT count(*) FROM payments) AS payments, (SELECT count(*) FROM certificates) AS certificates, (SELECT count(*) FROM certificate_stock_serials) AS cert_stock;"
   ```
   `createdb`, `pg_restore` and `psql` ask for your **local** Postgres password (the one you chose when you installed Postgres 18 on this laptop, not Railway's).

   **Pass:** no errors; `migrations` equals the number of files in `backend/database/migrations` (20 today, `001` to `020`); `schools` = 1; `users` at least 1; and students, payments and certificates look like what you see in the app (0 students is fine for a school that has none yet).
4. **Clean up** (always, even if it failed):
   ```powershell
   & "$pg\dropdb.exe" -h localhost -p 5433 -U postgres restore_check
   Remove-Item restore-check.dump, 2026-12-14.dump.age
   ```
   Check `restore-key.txt` is gone too (`Test-Path restore-key.txt` must print `False`).
5. Write the date and the counts in your calendar reminder, so next month you can see they've grown sensibly.

### 8.5 Emergency restore

Use this only when the live database is damaged or lost. **Never restore over the live database.** Restore into a **new** Postgres service, check it, then point the app at it. The old one stays untouched as evidence and as a fallback.

1. **Pick the backup:** the newest `daily/` file from **before** the problem started (or a `monthly/` file for older history). Anything entered after that night has to be re-entered from paper: check payments and certificate worksheets for the gap.
2. **If the live database still answers, back it up first** (§8.3), even if it's damaged. Keep that file.
3. **Download and decrypt** the chosen file, as in §8.4 steps 1-3 (the `age --decrypt` line only). Keep `restore-key.txt` until step 6 is done, then delete it.
4. **[RAILWAY] Create the new database:** **+ Create** → **Database** → **PostgreSQL**. Rename it `Postgres-restored`. In its **Database** tab, run `SELECT version();` and confirm it's PostgreSQL **18**.
5. **[RAILWAY]** On `Postgres-restored` only: turn on the TCP Proxy and read its five pieces, as in §8.3 steps 1-2.
6. **[YOUR LAPTOP]** In a fresh PowerShell window, set `PGHOST`/`PGPORT`/`PGUSER`/`PGDATABASE`/`PGPASSWORD` for **`Postgres-restored`** (as in §8.3 step 3), then print where you're pointing before you restore:
   ```powershell
   "Target: $env:PGHOST : $env:PGPORT / $env:PGDATABASE"
   & "C:\Program Files\PostgreSQL\18\bin\pg_restore.exe" --no-owner --no-privileges --exit-on-error -d $env:PGDATABASE "C:\BDP-backups\restore-check.dump"
   ```
   The target line must show the **new** service's proxy address. Then run the count query from §8.4 against it (`psql` with the same window) and check the numbers. Close the window and delete `restore-key.txt` and `restore-check.dump`.
7. **[RAILWAY]** Turn off `Postgres-restored`'s TCP Proxy.
8. **[RAILWAY] Point the app at it:** `budget-drive-Backend` → **Variables** → note the current `${{...}}` text of the 11 database variables in your password manager (the rollback, as in §7 step 4), then change each one's service name to `Postgres-restored`, e.g. `${{Postgres-restored.PGHOST}}` (as in §7 step 20). **Deploy**, then check `/health` shows `"database": "healthy"` and log in.
9. **[RAILWAY] Point the backups at it:** `bdp-backup` → **Variables** → `DATABASE_URL` = `${{Postgres-restored.DATABASE_URL}}` → **Deploy**. Run it once (or check the next morning).
10. **Leave the old Postgres service alone for at least 2 weeks** (as in §7 Part 7). Don't delete it until the app has run normally on the restored database and a nightly backup of it exists.

### 8.6 Updating the backup image

**Pinned: the base image digest and Postgres major version 18. Everything else follows Alpine 3.25's security updates.**

- **The base image is pinned by digest** (Alpine 3.25.0). It changes only in a reviewed PR. The digest locks the image to Alpine's 3.25 branch, so every package comes from that branch and never from another Alpine release.
- **Postgres is pinned to major 18:** `postgresql18-client~18`.
- **Everything else is unpinned:** `bash`, `age`, `rclone`, `curl`, `ca-certificates` and `tzdata`. Alpine ships security fixes in a stable branch as patch **and** minor version bumps. For example, curl 8.23 → 8.24 was a security fix, and it broke the build while curl was pinned. Each build takes the newest version the 3.25 branch serves. Each build also runs `apk upgrade` first, so the base's own packages (busybox, musl, openssl, apk-tools) get the same fixes.

The exact versions installed are printed at the top of each **Backup Image Dry Run** CI log (`apk info -v`).

**When new versions arrive:** Railway rebuilds `bdp-backup` only when `ops/backup/` changes, so updates reach production only with a reviewed PR. CI's **Backup Image Dry Run** builds a fresh image on **every** PR, so it runs the newest 3.25 versions through the whole dry run and failure tests long before that. If an update ever changes a tool's behaviour, that check goes red. If a bad version still slips into a Railway build, the nightly run fails at a named step and Healthchecks.io emails you (§8.1). The fix is a small PR that pins just that one package back (`pkg~x.y`) until it's sorted. The build fails outright only if the 3.25 branch stops serving `postgresql18-client`.

**Postgres upgrades:** when production's Postgres moves past 18, update the image in a PR first. The script refuses to back up unless `pg_dump` and the server both report major version 18, on purpose.

---

## 9. How the frontend is served

The app's web pages (Railway service **`budget-drive`**, address `https://budget-drive-production.up.railway.app`) are plain files built by Vite.

- **Build:** Railway builds them on every merge to `main`, with Node 24 (`frontend/package.json` → `engines`). `VITE_API_URL`, the only variable on `budget-drive`, is built into the pages at this step.
- **Serving:** Railway serves the files with **Caddy**, a production web server, using the rules in `frontend/Caddyfile`. See ARCHITECTURE.md §79 for what it sends.
  - Any page address opens the app, so links like `/payments/<id>/receipt` and a reload on `/settings` work.
  - The build files under `/assets/` are cached for a year. Their names change with every build, so a new deploy is never stuck behind an old cache.
  - The page itself is never cached.
  - Security headers go out on every response.

**There is no Start Command on `budget-drive`.** That's what makes Railway use Caddy. If a Start Command is ever set there, Railway stops using Caddy. Until December 2026 it was `vite preview --host 0.0.0.0 --port 4173`, which Vite's own docs say is not for production.

**Check it any time (read-only, safe on production):** from the repo's `frontend` folder:
```powershell
node scripts/check-static-server.mjs https://budget-drive-production.up.railway.app
```
**Pass:** `40 passed, 0 failed` (since the staging PR it also checks that production sends no `noindex` and no staging robots.txt; the staging copy is checked with `--staging`, §12.3).

### 9.1 Switching production from `vite preview` to Caddy (one time, after fix/frontend-vite-6 is merged)

About 15 minutes, at a quiet time. The pages are unavailable for well under a minute while the new deployment starts. Logins aren't affected: the backend doesn't change.

Merging the PR first deploys `budget-drive` the old way (`vite preview`, now Vite 6). That's expected. Wait until it shows **Active**, then:

1. **[RAILWAY] Clear the Start Command.** `budget-drive` → **Settings** → **Deploy** → **Custom Start Command**. Write down the old value in your notes first: `vite preview --host 0.0.0.0 --port 4173`. Delete the text so the field is empty, and leave the field. Change nothing else: not the domain, the port (4173) or the variables. Railway shows the change as **staged**.
2. **[RAILWAY] Redeploy.** Click **Deploy** (or **Apply changes**) at the top. Wait for the new `budget-drive` deployment to show **Active**.
3. **[RAILWAY] Check the build log.** Open the new deployment → **Build Logs**. Near the top:
   - `Using custom Caddyfile` (followed by the file name);
   - `node │ 24.x.x │ package.json > engines > node`, not `railpack default (lts)`;
   - the **Deploy** line shows `caddy run --config /Caddyfile --adapter caddyfile`, not `vite preview`;
   - **no** line saying `Custom start command detected, skipping Caddy start`.

   If you see `Custom start command detected`, the Start Command isn't empty yet: repeat step 1. **Deploy Logs:** Caddy's JSON lines, with no error.
4. **[BROWSER] Check the site** (use a private window, so nothing old is cached):
   - The site loads, and you can **log in**.
   - Open **Settings**, then **reload** the page (F5). It still shows Settings, not an error page.
   - Open **Payments** → any payment's **Print receipt**. When the receipt page opens, **reload** it. It still shows the receipt. If there's no payment yet, skip this one; the checker in step 5 tests the same thing.
   - Press **F12** → **Console**. Look for lines containing `Content Security Policy` or `report-only` while you click through Dashboard, Students, Lessons, Payments and Settings. They block nothing yet. **Copy any you see and send them to me**: they're what we allow before turning the policy on for real.
   - **F12** → **Network**, reload, and click these entries to read their **Response Headers**:
     - the page (the first entry, your address): `cache-control: no-cache`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `strict-transport-security`, `content-security-policy-report-only`;
     - any file under `/assets/` (`index-….js` or `.css`): `cache-control: public, max-age=31536000, immutable`.
5. **[YOUR LAPTOP] Run the checker** (from `frontend`): `node scripts/check-static-server.mjs https://budget-drive-production.up.railway.app`. **Pass:** `40 passed, 0 failed`. It only reads, so it changes nothing.

**Rollback** (if the site doesn't load, login fails, or a reload shows an error, and you can't see why within a few minutes):
1. **[RAILWAY]** `budget-drive` → **Settings** → **Deploy** → **Custom Start Command** → put back exactly `vite preview --host 0.0.0.0 --port 4173`.
2. **[RAILWAY] Deploy**, and wait for **Active**. The build log shows `Custom start command detected, skipping Caddy start` again, and the site is served as before.
3. Tell me what you saw: the build log lines from step 3, the Deploy Logs, and any browser error. The rollback works because the `preview` settings in `vite.config.ts` were kept for exactly this.

---

## 10. The backend's Node version

The backend (`budget-drive-Backend`) runs on **Node 24**, an LTS line maintained until April 2028. Railway takes the version from `backend/package.json` → `engines` → `node` (`24.x`). It installs the newest Node 24 release that is at least 14 days old, so a brand-new Node release reaches production about two weeks later. No Railway variable or setting chooses the version; only that line in the code does. Node 20, which it ran before, reached end of life in April 2026.

**Your laptop.** The scripts in §6-8 (`migrate`, `bootstrap:tenant`, `signup:invite`) still work on Node 22. npm prints an `EBADENGINE` warning, which is harmless. To match production, install Node 24 LTS from nodejs.org.

### 10.1 After fix/backend-node-24 is merged (about 10 minutes)

Nothing to change in Railway. Merging deploys the backend as usual: pre-deploy `npm run migrate`, then `npm start`. The app is unavailable for a moment while the new deployment takes over, as on every deploy. Logins stay valid.

1. **[RAILWAY] Wait for the deploy.** `budget-drive-Backend` → **Deployments**: the new deployment (the merge commit) shows **Active**.
2. **[RAILWAY] Check the build log.** Open it → **Build Logs**, near the top:
   - `node │ 24.x.x │ package.json > engines > node (24.x)`. It used to say `20.20.2 │ ... (>=20.0.0)`.
   - No more `npm warn EBADENGINE` lines for `@googleapis/calendar`, `google-auth-library`, `gcp-metadata`, `google-logging-utils` or `googleapis-common`.
   - An `npm warn install-scripts ... bcrypt@6.0.0` line is expected and harmless (ARCHITECTURE.md §80).
3. **[RAILWAY] Check the deploy log.** **Deploy Logs**:
   - the pre-deploy step shows `0 newly applied, 20 already up to date`;
   - the startup banner shows `Email: OFF`;
   - no error mentioning the database, `JWT_SECRET`, `bcrypt` or a `DeprecationWarning`.
4. **[BROWSER] Health page:** `https://budget-drive-backend-production.up.railway.app/health` shows `"status": "UP"` and `"database": "healthy"`.
5. **[BROWSER] Log in** to the app with your owner account. This proves bcrypt works on the new Node, since it checks your password. Open Students, then Settings. Log out and back in once.

**Rollback** (the deploy fails, `/health` isn't `UP`, or login fails, and you can't see why in a few minutes):
1. **[GITHUB] Revert the PR.** On the merged pull request, click **Revert**, which opens a new PR putting `engines` back to `>=20.0.0`. Merge that revert PR. Railway deploys it on Node 20 again.

   If you need it back faster, Railway → `budget-drive-Backend` → **Deployments** → the previous deployment (Node 20) → **⋮** → **Rollback**. Then still revert the PR, or the next merge would deploy Node 24 again.
2. **[BROWSER]** `/health` is `UP`, and you can log in.
3. Tell me what you saw: the build log lines from step 2 and the Deploy Logs.

Nothing in the database changes with the Node version, so rolling back loses no data.

---

## 11. Dependency updates and monthly maintenance

### 11.1 What Dependabot opens

Dependabot checks every **Monday** (`.github/dependabot.yml`). Each week you can expect at most:

| Area | Pull requests |
|---|---|
| Backend (`backend/`) | **one** grouped PR with every minor and patch update ("the backend-minor-patch group"); **one** grouped security PR if a minor/patch security fix is out; **one PR per major update** |
| Frontend (`frontend/`) | the same, for the frontend |
| GitHub Actions (CI) | **one** grouped PR with every action update |
| Backup image (`ops/backup/Dockerfile`) | one PR when a new Alpine base image is out |

A minor/patch PR changes only `package-lock.json`. A major PR also changes `package.json`. No more than 5 open version-update PRs per area; GitHub keeps a separate limit for security PRs.

**How to handle them:**
- **Grouped minor/patch, security and GitHub Actions PRs:** wait until all four checks are green, then merge. If a check is red, don't merge: ask for it to be looked at.
- **Major PRs** (title says e.g. "from 7.0.13 to 10.1.4"): don't merge straight away. Each one is its own piece of work, with its own testing.
- **Backup image PR:** merge only when **Backup Image Dry Run** is green. Railway rebuilds `bdp-backup` after the merge; check the next night's run is green (§8.1).
- Merging a backend or frontend PR redeploys that service on Railway. Afterwards, check `/health` is `UP` (§7 step 22) and log in once.

**The four required checks** (ruleset **Protect Main**) run on every PR to `main`, Dependabot's included:

| Check | What it proves |
|---|---|
| Backend Build & Type Check | backend tsc, lint, migrations, tests, build |
| Frontend Build & Type Check | frontend tsc, lint, tests, build, served by Caddy |
| Backup Image Dry Run | the nightly backup image works (§8.6) |
| **Backend Smoke Start** | the **built** backend actually starts as production runs it: fresh PostgreSQL 18, migrations, `node dist/index.js` with `NODE_ENV=production`; `/health` answers 200 within 60 s; nothing printed to stderr; clean shutdown. About 1 minute |

**What saves minutes** (a private repository has a monthly limit, and GitHub rounds every job up to a whole minute):

- A new push to a PR stops that PR's older run. A run on `main` is never stopped, and on `main` everything always runs.
- A PR that changes only `*.md` files and pictures (in `docs/`, or the Playwright screenshots) still reports all four checks, green within a minute, without testing the same code again. The first step of each job, **What changed**, says why it did or didn't run everything. `.github/scripts/what-changed.sh` decides; when it isn't sure, everything runs. A document that a test reads counts as code; in `ARCHITECTURE.md` that is only the query in §121.
- A PR that changes code as well runs everything on every push, also when only a document was pushed: the checks are about the whole PR.
- Never add `paths:` or `paths-ignore:` to `ci.yml`: the checks would then never report, and such a PR could never be merged.
- CI runs every test, without the coverage report (`npm test` on your own computer still makes it).

**If Backend Smoke Start is red:** open the check → **Start the built server and check /health**. The log says `SMOKE START FAILED:` and the reason (didn't answer in 60 s, exited early, printed to stderr, or didn't shut down), followed by everything the server printed. Typical causes: a dependency update that breaks loading, a new startup warning, or a migration that fails on a fresh database. Don't merge; ask for it to be looked at. It uses no repository secrets: the database password is a fixed test value and the other secrets are random for each run.

**Making it required (once, after the PR that adds it is merged):**

1. GitHub → the **budget-drive** repository → **Settings** (top tab).
2. Left menu, under **Code and automation** → **Rules** → **Rulesets**.
3. Click **Protect Main**.
4. Scroll to **Branch rules** → **Require status checks to pass** (already ticked) → click **+ Add checks**.
5. Type `Backend Smoke Start` and pick it (the entry marked **GitHub Actions**). It is listed only after it has run at least once.
6. Check the list now shows four checks: Backend Build & Type Check, Frontend Build & Type Check, Backup Image Dry Run, Backend Smoke Start.
7. Scroll to the bottom → **Save changes**.

An open PR whose branch was made before the job existed has no Backend Smoke Start result, so it can't merge until it is brought up to date. For a Dependabot PR, comment `@dependabot rebase`. For your own, press **Update branch**.

**Majors that come together:** `vitest` and `@vitest/coverage-v8` require each other's exact version. A major PR for one alone fails `npm ci` in every check (#129 and #134 did, and were replaced by one PR). Their majors therefore come as one grouped PR per area (`backend-vitest-major`, `frontend-vitest-major`). If two separate PRs still appear for one package pair, don't merge either: ask for them to be combined.

**Ignored on purpose** (`ignore` in `dependabot.yml`, backend):

- **Express 5** (`express`, `@types/express`): major updates only. Moving to Express 5 is a planned upgrade of its own (#121 failed CI and was closed). Express 4 minor, patch and security updates still come.
- `nodemon` 3.1.12–3.1.14 (a dev-only file watcher; those versions pull in a vulnerable `minimatch`).
- **`@types/node` 25 and above** (backend and frontend): the Node type definitions follow the Node major we run (24). 24.x updates still come. A PR moving `@types/node` to a newer major than the Node we run is closed, not merged: the types would allow Node features that production doesn't have (#128, 20 → 26, was closed for this). Raise the limit with the yearly Node upgrade (§11.4).
- **TypeScript 7 and above** (`typescript`, backend and frontend): TypeScript 7 is the new native compiler and no longer ships the JavaScript compiler API that other tools load (`require("typescript")` gives only the version number). typescript-eslint (our linter) refuses it ("typescript-eslint does not support TS 7.0"; its latest, 8.77.0, accepts only `<6.1.0`), and ts-node (backend dev and seed scripts) crashes on it. #127 (5.9 → 7.1.2) failed `npm ci` for this and was closed. **Revisit when** typescript-eslint supports TypeScript 7 (their issue #10940).
- **TypeScript 6** is in use in both packages (chore/typescript-6, ARCHITECTURE §96), with every deprecation it reports fixed, so the move to 7 should be small. Keep backend and frontend on the same TypeScript version: if Dependabot opens a TypeScript major for one package only, it is replaced by one PR that moves both.

**dotenv is quiet.** From dotenv 17 on, every `dotenv.config()` prints "◇ injected env (N) from .env" unless told not to. Every call in the backend passes `quiet: true`, and a test (`dotenvQuiet.test.ts`) fails if a new one doesn't. Production has no `.env` file and works as before: the variables come from Railway.

### 11.2 The weekly Dependency Audit

**GitHub → Actions → Dependency Audit** runs every Monday at 15:00 UTC (7 am Pacific in winter). It runs `npm audit --omit=dev --audit-level=high` for the backend and the frontend, which checks only what production runs.

- **Green:** nothing high or critical in production dependencies.
- **Red:** the run's **Summary** lists each high or critical finding, with the version that fixes it. Usually the fix is a Dependabot PR that's already open (often a major). If none is open, ask for it to be looked at.
- It's never a check on a pull request, so it can't block a merge.
- **Run it now:** Actions → **Dependency Audit** → **Run workflow** → branch `main` → **Run workflow**.
- `@bsv/sdk`'s moderate advisory ("Authentication Signature Data Preparation") was fixed by moving to 4.3.0 (chore/deps-bsv-dotenv). `npm audit` for the backend then reported 0 vulnerabilities.
- **Expected at first:** red, for `nodemailer` (backend, fixed by the major PR #106, which replaced #82) and `react-router` (frontend, fixed by the major PR #110, which replaced #92). It turns green once both are merged.

### 11.3 Monthly maintenance checklist (about 45 minutes)

Pick a fixed day, e.g. the first Monday of the month, and put it in your calendar.

1. **[GITHUB] Dependabot PRs.** Merge the grouped minor/patch, security and GitHub Actions PRs whose four checks are green (§11.1). List the major PRs still open, and pick at most one to work on this month.
2. **[GITHUB] Dependency Audit is green.** Actions → **Dependency Audit**: the latest run is green. If it's red, check that each finding has a PR open or planned (§11.2).
3. **[YOUR LAPTOP] Restore test** (§8.4) with the newest nightly file. Write the counts in your calendar note.
4. **[YOUR LAPTOP] Manual backup** (§8.3), if you didn't make one this month.
5. **[HEALTHCHECKS] Backup history.** healthchecks.io → **BDP nightly backup** → the log shows a success ping every night of the past month, with no "down" in between. Each gap means a night with no backup: find out why (§8.1).
6. **[RAILWAY] Usage.** Project **BDP** → **Usage** (or Workspace → **Usage**): this month's cost and the estimate for the month are what you expect for the Hobby plan, and no service is using much more memory or CPU than last month.
7. **[BROWSER]** `https://budget-drive-backend-production.up.railway.app/health` shows `"status": "UP"` and `"database": "healthy"`.

### 11.4 Yearly: Node LTS upgrade

Node puts out a new LTS line every October, and each line gets security fixes for about 2.5 years. Both services run **Node 24** today, maintained until **April 2028**; Node 26 has been LTS since October 2026.

**Once a year, after the October LTS release** (and always at least 6 months before the current line's end of life), plan one PR that moves to the newest LTS:
- `engines.node` in `backend/package.json` and `frontend/package.json` (Railway follows these; §10, ARCHITECTURE.md §79-80);
- `node-version` in `.github/workflows/ci.yml` (four jobs) and `.github/workflows/dependency-audit.yml`;
- `@types/node` to the same major in both packages, and in `.github/dependabot.yml` raise both `@types/node` ignore lines (`versions: [">=25.0.0"]`) to the next major;
- the full test suites on the old and the new Node, then the post-merge checks of §10.1.

Don't skip a line just because nothing is broken: the move is smallest when it's done every year.

---

## 12. The test environment ("staging") for staff practice

A second copy of the app in the same Railway project (**BDP**), in its own Railway environment named **`staging`**. It runs the same code from `main` with **its own empty database** and **fake data only**. Every page shows a yellow **TEST ENVIRONMENT — practice data only** banner and every tab title starts with **[TEST]**. Email is off, there are no backups, and search engines are told to keep out. Staff practise every role in it, including Google Calendar with an instructor, and you can try changes in it before production. How it works: ARCHITECTURE.md §88.

**Golden rules:**

- Nothing in staging is real. Never type a real student's details into it.
- Nothing in it is copied from production: no data, no `JWT_SECRET`, no `SMTP_*`, no production `GOOGLE_*`, no backup settings.
- `bdp-backup` is never part of staging.
- The practice data can be thrown away and reloaded at any time (§12.6). It is also how a staging problem is fixed: reset.

### 12.1 Create the environment and its three services (about 30 minutes, once)

We create an **empty** environment and add the services by hand. "Duplicate Environment" would copy production's services **and variables** (`JWT_SECRET`, the production Google keys) and `bdp-backup` into staging; don't use it.

1. **[RAILWAY] New environment.** Project **BDP** → the environment menu at the top (it says **production**) → **+ New Environment** → name `staging` → **Empty Environment** → **Create**. The menu now says **staging**. Check this every time before you change anything: everything in §12 happens in **staging**, never in production.
2. **[RAILWAY] Database.** In staging: **+ Create** → **Database** → **PostgreSQL**. When it's ready, open it → **Settings** → rename it **`Postgres-staging`**. Still in **Settings** → **Networking** → **Private Networking**: edit the private address so it starts with **`postgres-staging`** (it then reads `postgres-staging.railway.internal`). Each environment has its own private network, so a staging database could otherwise get the same internal address as production's, and the practice seed refuses any address that matches production's (§12.3). It's a brand-new, empty database with its own volume. It can't be production's: that one lives in the production environment and is named `Postgres-live`.
3. **[RAILWAY] Backend.** In staging: **+ Create** → **GitHub Repo** → `rapolan/budget-drive`. Open the new service → **Settings**:
   - name: **`staging-backend`**;
   - **Source** → **Root Directory**: `/backend`; **Branch**: `main`;
   - **Deploy** → **Pre-deploy Command**: `npm run migrate`; **Custom Start Command**: `npm start` (the same as production's backend);
   - don't add a domain yet (§12.3).
4. **[RAILWAY] Frontend.** In staging: **+ Create** → **GitHub Repo** → `rapolan/budget-drive` again → **Settings**:
   - name: **`staging-frontend`**;
   - **Root Directory**: `/frontend`; **Branch**: `main`;
   - **no Start Command** (leave it empty, so Railway serves the files with Caddy, §9).
5. If Railway asks whether a new service should also be added to other environments, answer **staging only**.
6. Don't deploy yet. The variables come first (§12.2).

### 12.2 Variables

Open each service → **Variables** → **Raw Editor**, paste, and replace the `<...>` parts. Generate each secret marked "new" on your laptop with PowerShell, a different value each time. This uses Windows' cryptographic random generator and works in Windows PowerShell 5.1 and PowerShell 7. It puts 64 hex characters on the clipboard and prints nothing, so paste it straight into Railway:

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { '{0:x2}' -f $_ }) | Set-Clipboard
```

Run it again for the next secret. Never use `Get-Random`: it isn't cryptographically secure.

**`staging-backend`** (★ = differs from production; all other values are the same as production's):

| Variable | Value | |
|---|---|---|
| `APP_ENV` | `staging` | ★ new: turns on "[TEST]" in Google Calendar and allows the practice seed |
| `NODE_ENV` | `production` | same as production (so staging behaves like production) |
| `TZ` | `UTC` | same |
| `BSV_ENABLED` | `false` | same |
| `JWT_SECRET` | new 64-character secret | ★ never production's: a production login must not work in staging |
| `DB_HOST` | `${{Postgres-staging.PGHOST}}` | ★ the staging database |
| `DB_PORT` | `${{Postgres-staging.PGPORT}}` | ★ |
| `DB_NAME` | `${{Postgres-staging.PGDATABASE}}` | ★ |
| `DB_USER` | `${{Postgres-staging.PGUSER}}` | ★ |
| `DB_PASSWORD` | `${{Postgres-staging.PGPASSWORD}}` | ★ |
| `ALLOWED_ORIGINS` | `https://<staging-frontend domain>` | ★ filled in once the domain exists (§12.3 step 4) |
| `FRONTEND_URL` | `https://<staging-frontend domain>` | ★ filled in once the domain exists (§12.3 step 4); Google sends the instructor back here |
| `PRODUCTION_DB_HOST` | production's database host, see below | ★ new: the practice seed refuses to touch this host |
| `STAGING_SEED_PASSWORD` | a password of 12+ characters | ★ new: the password of every test login. Staff will know it, so use it nowhere else |
| `STAGING_SCHOOL_NAME` | optional, default `Practice Driving School (TEST)` | ★ new |
| `STAGING_TIMEZONE` | optional, default `America/Los_Angeles` | ★ new |
| `STAGING_LESSON_COST` | your lesson price in dollars, default `75` | ★ new |
| `STAGING_LESSON_MINUTES` | your lesson length, default `120` (a multiple of 30) | ★ new |
| `STAGING_CANCEL_WINDOW_HOURS` | your late-cancellation window, default `24` | ★ new |
| `STAGING_CANCEL_FEE` | your late-cancellation fee in dollars, default `25`; `0` = fee off (no practice fee is created) | ★ new |
| `GOOGLE_OAUTH_CLIENT_ID` | from the **staging** OAuth client (§12.4) | ★ never production's |
| `GOOGLE_OAUTH_CLIENT_SECRET` | from the **staging** OAuth client (§12.4) | ★ never production's |
| `GOOGLE_OAUTH_REDIRECT_URI` | `https://<staging-backend domain>/api/v1/google-calendar/oauth-callback` | ★ |
| `GOOGLE_OAUTH_STATE_SECRET` | new 64-character secret | ★ |
| `GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY` | new 64-character secret (exactly 64 hex characters) | ★ |

The five `GOOGLE_*` variables are added together in §12.4; leave them out until then.

**Count check (the Variables tab, not counting Railway's own `RAILWAY_*` ones):** once the addresses are filled in (§12.3 step 4), `staging-backend` has **18** variables before the Google step, or 20 if you also set the optional `STAGING_SCHOOL_NAME` and `STAGING_TIMEZONE`. After §12.4 it has **23** (or 25). `staging-frontend` has **4**. For the first deploy, before the addresses exist, the backend has 16 and the frontend 2.

**`PRODUCTION_DB_HOST`:** switch the environment menu to **production** → **budget-drive-Backend** → **Variables** → copy the value of **`DB_HOST`** (it ends in `.railway.internal`; a host name, not a password). Switch back to **staging** and paste it. If **Postgres-live** has a public address (its **Variables** show a **`RAILWAY_TCP_PROXY_DOMAIN`**), add that after a comma: `<DB_HOST value>,<proxy domain>`. Don't change anything while you're in production.

**Never set in staging:** `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` or any `SMTP_*` (no `SMTP_*` means email stays **OFF**: nothing can be sent to anyone); production's `GOOGLE_*` values; anything from `bdp-backup` (`R2_*`, `AGE_*`, `HEALTHCHECK*` or similar). Staging has no `bdp-backup` service at all.

**`staging-frontend`:**

| Variable | Value | |
|---|---|---|
| `VITE_APP_ENV` | `staging` | ★ new: the TEST banner and "[TEST]" in the tab title (built in, so changing it needs a redeploy) |
| `VITE_API_URL` | `https://<staging-backend domain>/api/v1` | ★ filled in once the domain exists (§12.3 step 4) |
| `BDP_API_ORIGIN` | `https://<staging-backend domain>` | ★ new: the page's security policy (CSP) allows this backend. Filled in once the domain exists (§12.3 step 4) |
| `BDP_NOINDEX` | `true` | ★ new: `X-Robots-Tag: noindex, nofollow` on every response and a robots.txt that disallows everything |

Production's `budget-drive` keeps only `VITE_API_URL`; never add `VITE_APP_ENV`, `BDP_NOINDEX` or `BDP_API_ORIGIN` there.

### 12.3 Domains, first deploy and the practice data

Railway only creates a service's public address after its first deploy (until then **Networking** says "Public domain will be generated"). So the order is: deploy once without the address variables, create the addresses, fill them in, and deploy again.

1. **[RAILWAY] Set every variable that isn't an address** (§12.2): on `staging-backend` everything except `ALLOWED_ORIGINS` and `FRONTEND_URL` (and no `GOOGLE_*` yet); on `staging-frontend`, `VITE_APP_ENV` and `BDP_NOINDEX`.
2. **[RAILWAY] First deploy.** Review the staged changes (banner at the top → **Details**). Check the environment menu says **staging** and the list shows only `Postgres-staging`, `staging-backend`, `staging-frontend`. **Deploy**. A failed or half-working deploy here is harmless: the address variables aren't set yet, and nobody uses staging.
3. **[RAILWAY] Generate the addresses.** `staging-backend` → **Settings** → **Networking** → **Public Networking** → **Generate Domain** → port **8080**. `staging-frontend` → the same → port **4173**. **Never on `Postgres-staging`**: the database stays private. Note both addresses (`https://...up.railway.app`). If the frontend still shows "Public domain will be generated" or no address, deploy it once more and press **Generate Domain** again.
4. **[RAILWAY] Fill in the address variables** (§12.2): `ALLOWED_ORIGINS` and `FRONTEND_URL` on the backend (the frontend address); `VITE_API_URL` and `BDP_API_ORIGIN` on the frontend (the backend address). `GOOGLE_OAUTH_REDIRECT_URI` comes later, in §12.4. Check the counts in §12.2. **Deploy** again.
5. **[RAILWAY] Check the backend's Deploy Logs:** the pre-deploy step `20 newly applied` on the first deploy (a fresh database; later deploys say 0), then `App environment: staging - TEST COPY, practice data only` and `Email: OFF`.
6. **[YOUR LAPTOP] Load the practice data.** In PowerShell (Railway CLI, already installed), from any folder. The first time, link the CLI to staging:

   ```powershell
   railway link
   ```

   Pick your **workspace** → project **BDP** → environment **staging** → service **staging-backend**. If a later command says **"No linked project found"**, the CLI doesn't know which project you mean in this folder: run `railway link` again. Then:

   ```powershell
   railway ssh --service staging-backend --environment staging
   ```

   You're now inside the staging backend. `npm` isn't on the PATH there ("npm: command not found"), so run the seed with node directly:

   ```sh
   export PATH="/mise/shims:$PATH"
   cd /app && node dist/scripts/stagingSeed.js
   exit
   ```

   It prints the school's "now", the counts, the lessons by day and the test logins. If it says **REFUSED**, it wrote nothing: read the reason. It refuses unless `APP_ENV=staging`, Railway's environment is `staging`, `PRODUCTION_DB_HOST` is set and isn't the database in use, and the database holds no school but its own practice school. If it says the practice school is already loaded, use the reset in §12.6. Its message suggests `npm run staging:seed -- --reset`, which doesn't work inside `railway ssh`.
7. **[BROWSER]** Open the staging frontend address: the yellow banner is at the top and the tab says `[TEST] ...`. Log in as `owner@example.test` with the `STAGING_SEED_PASSWORD`.
8. **[YOUR LAPTOP] Check the frontend server** (from `frontend`):

   ```powershell
   node scripts/check-static-server.mjs https://<staging-frontend domain> --api-origin https://<staging-backend domain> --staging
   ```

   **Pass:** `41 passed, 0 failed`.

**Test logins** (one password for all: the `STAGING_SEED_PASSWORD` variable):

| Role | Email |
|---|---|
| Owner | `owner@example.test` |
| Admin | `admin@example.test` |
| Staff | `staff@example.test` |
| Viewer | `viewer@example.test` |
| Instructor (Maria Lopez) | `instructor.maria@example.test` |
| Instructor (James Carter) | `instructor.james@example.test` |
| Instructor (Priya Nair) | `instructor.priya@example.test` |

Several staff can share one login, but practise is clearer with one each. Successful sign-ins are never limited, so the whole office can sign in from one connection. **10 wrong passwords for one login** within 15 minutes block that login from that connection for 15 minutes (30 wrong passwords across all logins block the connection). A restart of `staging-backend` clears it (ARCHITECTURE.md §89).

### 12.4 Google Calendar for staging (Google Cloud, about 20 minutes, once)

Staging gets its **own** Google Cloud project and OAuth client, never production's. A separate project lets its consent screen stay in **Testing** mode (only people you list can connect) without touching production's.

1. **[GOOGLE CLOUD]** console.cloud.google.com → project menu → **New Project** → name `BDP Staging` → **Create**, and select it.
2. **APIs & Services** → **Library** → **Google Calendar API** → **Enable**.
3. **Google Auth Platform** (or **APIs & Services → OAuth consent screen**) → **Get started**: app name `BDP Staging (TEST)`, your support email → audience **External** → your contact email → **Create**.
4. **Audience**: publishing status stays **Testing**. **Test users → + Add users**: the Google account of each instructor who will practise (and yours). Only these accounts can connect. Up to 100.
5. **Data Access** → **Add or remove scopes** → add `https://www.googleapis.com/auth/calendar.app.created` (Google Calendar API, "see and edit secondary calendars it creates"). Only this one. **Save**.
6. **Clients** → **+ Create client** → **Web application** → name `BDP staging` → **Authorized redirect URIs** → **+ Add URI**: `https://<staging-backend domain>/api/v1/google-calendar/oauth-callback` (exactly; no trailing slash) → **Create**. Copy the **Client ID** and **Client secret** into staging's `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (§12.2). Don't keep them anywhere else.
7. **[RAILWAY]** Deploy the staged variable changes. Add all five `GOOGLE_*` variables together: once `GOOGLE_OAUTH_CLIENT_ID` is set, the backend refuses to start if any of the other four is missing (or the encryption key isn't 64 hex characters), and says which one in its Deploy Logs. Until this step, leave all five out: everything else works, only connecting Google Calendar doesn't.

**Testing mode:** Google ends an app-in-Testing connection after **7 days**. The instructor then sees "reconnect" in My Profile and connects again. That's expected in staging.

**How an instructor connects (staging):** log in as their instructor test login → **Profile** → **Connect** next to Google Calendar → **Connect Google Calendar** → choose **their own** Google account (one on the test users list) → Google says the app isn't verified: **Continue** → allow → back on My Profile, **Connected**. A calendar named **[TEST] Practice Driving School (TEST) - Driving Lessons** appears in their Google Calendar, with their practice lessons, each titled **[TEST] ...**. Nothing else in their Google account is read or changed. **Disconnect:** My Profile → **Disconnect** deletes that calendar and its events. A reset (§12.6) does the same for every connected instructor.

### 12.5 Turning it off to save money

- **Pause the apps:** `staging-backend` and `staging-frontend` → **Settings** → **Deploy** → **Serverless** (app sleeping) on. They sleep when nobody uses them and wake on the next visit (the first page takes a few seconds).
- **Stop them completely:** each service → **Deployments** → the active deployment → **⋮** → **Remove**. To start again: **⋮** → **Redeploy** on the latest one.
- **Remove staging entirely:** environment menu → **staging** → **Settings** → **Delete environment**. This deletes its database too (only practice data). Production is not affected. To have it again, start over at §12.1.

The database (`Postgres-staging`) costs a little for its storage even when the apps are off.

### 12.6 Reset the practice data

Do it whenever the data is messy, before a training session, or to get a fresh "today". It removes staging's calendars from instructors' Google accounts (using the stored connections), then **deletes everything in the staging database**, rebuilds it with the migrations and loads fresh practice data. Staff are logged out.

```powershell
railway ssh --service staging-backend --environment staging
```

(If it says "No linked project found", run `railway link` first, as in §12.3 step 6.) Then inside:

```sh
export PATH="/mise/shims:$PATH"
cd /app && node dist/scripts/stagingSeed.js --reset
exit
```

It first prints what it's about to delete (the school, logins, students, lessons, payments, Google connections) and waits **10 seconds**: press **Ctrl+C** to stop. Then for each instructor's Google calendar it says *deleted*, *already deleted*, or ***SKIPPED - access was revoked*** (that instructor deletes the "[TEST] ..." calendar in Google themselves). Instructors connect again after a reset.

It refuses (and changes nothing) in production for four separate reasons: `APP_ENV` is not `staging` there, Railway's environment is `production`, the database host is `PRODUCTION_DB_HOST`, and the database holds a real school.

### 12.7 After a code change: trying it in staging first

Staging follows `main` like production, so a merge deploys to both. To try a pull request **before** merging: `staging-backend` and `staging-frontend` → **Settings** → **Source** → **Branch** → the PR's branch → deploy, try it, then set **Branch** back to `main`. If the branch has a new migration, reset staging afterwards (§12.6): its database is now ahead of `main`.

### 12.8 Staff practice guide (print this page for staff)

**TEST or LIVE?** The practice copy always has a **yellow "TEST ENVIRONMENT — practice data only" bar** at the top and **[TEST]** at the start of the tab title. The live app has neither. Practice addresses end in the staging address you were given; the live app is `budget-drive-production.up.railway.app`. If you don't see the yellow bar, **stop: you are in the live app.** Practice students are made up (Ava Thompson, Ben Ortiz, ...) and every email ends in `@example.test`. No email or text is ever sent from the practice copy.

**Office (owner, admin, staff)** — try these:
1. Book a lesson for **Kai Patel** (new student, nothing booked yet). Then sign in as that instructor: Kai is in **Students**.
2. Take a payment from Kai, then print the receipt.
3. Find **Ben Ortiz**: he owes money. Take a payment for what he owes.
4. **Chloe Park** has paid ahead: find where her credit shows.
5. Cancel one of **Isla Brown**'s lessons as a late cancel by the student, and see the fee owed to the instructor. **Daniel Reyes** already has one.
6. Staff: ask for a refund on **Emma Wilson**'s payment. Owner/admin: approve or decline it under **Approvals** (one is already waiting).
7. **Felix Nguyen** has finished his hours. Record his certificate from **Maria Lopez**'s worksheet (Certificates → **Record from worksheet**, form TD000103).
8. Certificates → **Stock**: hand out three blank DL 400D forms (TD000116-TD000118) to **Priya Nair**, then take them back (Return forms).
9. Mark the lesson Ben had earlier today as completed (**Review Queue**).
10. Owner/admin: correct a payment that was typed wrong (see **Jack Miller**'s for one that was corrected).
11. Find the withdrawn student (**Henry Adams**) and the refund on **Ava Thompson**'s payment.

**Instructor** — try these:
1. Open **Today**: the next lesson, and the other days of the week.
2. Finish today's lesson (**Finish lesson**, or **Mark** once it has ended) and write a note for next time.
3. Write a note on a lesson from last week (Recently completed).
4. Cancel a lesson and choose the reason.
5. Open **Students** and one of them: progress, the next lesson and the last note.
6. **Certificates**: the blank forms you're holding (Maria holds TD000103-TD000110).
7. **Profile** → **Connect** next to Google Calendar → **Connect Google Calendar**, with your own Google account (if you're on the list). Check the "[TEST]" lessons in Google Calendar, then **Disconnect** in the same window.

**Viewer** — open the dashboard, students, payments and certificate stock, and check you can see but not change anything.

**Something wrong or confusing?** Send me: the time, which test login you used, the page address, what you did, what you expected, and a screenshot including the yellow bar. Don't worry about breaking anything: the practice data is reset regularly.

### 12.9 Checking instructors' calendar events (after feat/calendar-event-content)

What an instructor's calendar shows is described in ARCHITECTURE §93. To check it in staging (its events start with "[TEST]"), connect Google as a practice instructor, then:

1. Open a lesson for a minor with a guardian. You should see a "Guardian:" line, a "Lesson N · X of Y hours done" line, and no email, date of birth, permit or money.
2. As a second instructor, complete the same student's lesson just before it, with a note. Within a few seconds the first instructor's event shows "Last lesson (date, name): note".
3. Set the first instructor to Inactive. Their "Driving Lessons" calendar disappears from Google, and their feed address stops working.

**In production, once after the merge:** each instructor with Google connected presses **Resync now** on Profile, under Google Calendar, so existing events get the new text. Events also update by themselves the next time their lesson changes.

**When an instructor leaves** (set to Inactive, On leave or Terminated, their login suspended or removed, or their role changed from Instructor to another role on the Team page), BDP deletes their Google "Driving Lessons" calendar and turns off their feed address. If they come back, or are made an instructor again, they reconnect Google and make a new feed address from My Profile.

**Once, after fix/team-and-calendar-answers:** every calendar link (the address for Apple Calendar, Outlook or another calendar app) is new. The deploy clears the old ones, and those answer 404. Each instructor who used one makes a new link on Profile, under "Other calendar apps", or the office does it in the instructor's window, and subscribes again with it. Lessons in Google through "Connect Google Calendar" go on as they were.

**When a lesson is moved** (another day, time or instructor), the student's other upcoming lessons are refreshed on every instructor's calendar within a few seconds, so their "Lesson N", progress and "Last lesson" lines stay in order.

### 12.10 Reading the backend's log (after fix/calendar-followups-log-noise)

Railway → the service → **Deployments** → the active deployment → **Deploy Logs** (or **Observability → Logs**). Each request is **one line**:

- `"level":"info"`, `"message":"HTTP Response"`: a normal request, with `statusCode`, `duration`, and `userId`/`tenantId` when someone was signed in.
- `"level":"warn"`: a refused request (signed out, not allowed, not found, a form error, too many attempts), with a short `reason` and no stack. A wrong password reads `"message":"Sign-in failed"` with the email shortened (`j***@school.example`). Several in a row from one email is worth a look; the occasional one is a typo.
- `"level":"error"`, `"message":"Unhandled error"`: something actually broke. It has the stack (where in the code it happened). This is the one to ask about.

A slow request (over 1 second) is a warn line with `"slow":true`. Passwords, tokens, request bodies, the ICS feed address and Google's sign-in codes are never in the log.

---

**For technical architecture, see [ARCHITECTURE.md](ARCHITECTURE.md). For blockchain implementation, see [BLOCKCHAIN.md](BLOCKCHAIN.md).**
