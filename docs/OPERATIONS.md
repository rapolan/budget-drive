# Budget Drive Protocol (BDP) - Operational Guide

**Status:** Beta Release
**Version:** 1.0.0-beta
**Last Updated:** March 2026

---

## 1. Daily Operations Workflow

### Administrative Dashboard
The Dashboard provides a real-time overview of your driving school's performance, including total lessons, utilization rates, and pending payments.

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

### Recommendation: Use "Smart Booking"
Located under `/scheduling`, this tool automatically suggests green (available) slots based on duration and instructor choice, respecting all 6 dimensions.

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
A: Yes, via the "Manual Booking" button on the Lessons page, though the system will issue a warning.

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

A one-time procedure: start production on a brand-new, empty database with fresh secrets, while keeping the old database untouched as a fallback. Do the steps in order. Every step is marked:

- **[RAILWAY]** - you click through the Railway dashboard.
- **[YOUR LAPTOP]** - you type a command in **PowerShell** (Windows Terminal), from the repo's `backend` folder unless it says otherwise.
- **[BROWSER]** - you use the live app.

Plan for about 1-2 hours. Pick a quiet time: the app is briefly unavailable while it redeploys in step 15, and everyone (including you) has to log in again afterwards, because the login secret changes.

**Never** paste a database URL, password or secret into chat, email, a ticket, or a file inside this repo. Backup files contain real student data: keep them in one private folder outside the repo (for example `C:\BDP-backups\`), never in OneDrive/Dropbox sync folders or email.

**Seeds refuse non-local databases.** Production never gets seed or test data. `npm run seed`, the full test-data script (`dist/scripts/seedLocalTestData.js`) and `npm run local-env` all refuse to run when:
- `DB_HOST` is anything but this computer (localhost, 127.0.0.1, ::1), which includes Railway's addresses; or
- `NODE_ENV` is `production`.

They print **REFUSED** and exit before connecting (`backend/database/seedGuard.js`). So while this window points at the new Railway database (Part 3), only `npm run migrate` and `npm run bootstrap:tenant` apply; a seed command there simply refuses. Local testing is described in TESTING.md §2.94 (`npm run local-env`).

### Before you start

1. **[YOUR LAPTOP] Get the latest code and build it.**
   ```powershell
   cd C:\Users\Rob\Documents\Budget-driving-app
   git checkout main
   git pull
   cd backend
   npm ci
   npm run build
   ```
   `npm ci` must include dev packages (the bootstrap script's password prompt needs one), so do not add `--omit=dev`.

2. **[RAILWAY] Find out which Postgres version production runs.** Open the **old** Postgres service → **Database** (or **Data**) tab → run `SELECT version();`. Note the major number (e.g. "PostgreSQL 16.x").

3. **[YOUR LAPTOP] Make sure your `pg_dump` / `pg_restore` are the same major version or newer.**
   ```powershell
   pg_dump --version
   ```
   Your laptop currently has version 14 tools. If Railway's version (step 2) is higher than yours, `pg_dump` refuses to run ("server version mismatch"). Fix: install the matching PostgreSQL version from postgresql.org (you can tick only "Command Line Tools"), then use the full path, e.g. `& "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe"`. Do the same for `pg_restore`/`psql` in later steps.

4. **[YOUR LAPTOP] Create a private folder for backups.**
   ```powershell
   New-Item -ItemType Directory -Force C:\BDP-backups
   ```

### Part 1: Back up the CURRENT production database (and prove the backup opens)

5. **[RAILWAY] Take a Railway backup of the old database.** Old Postgres service → **Backups** tab → create a manual backup. This is a second safety net; the file in step 7 is the one you control.

6. **[RAILWAY] Look up the old database's public connection details.** Old Postgres service → **Variables** → `DATABASE_PUBLIC_URL`. It looks like `postgresql://USER:PASSWORD@HOST:PORT/DBNAME` (e.g. `postgresql://postgres:abc123@something.proxy.rlwy.net:12345/railway`). Read off the five pieces. If there is no such variable, turn on the service's public networking / TCP proxy in its **Settings** first.

7. **[YOUR LAPTOP] Download a full backup file.** In a fresh PowerShell window, enter the pieces from step 6 (the password is typed at a hidden prompt, so it never lands in PowerShell's saved history):
   ```powershell
   $env:PGHOST = "<HOST>"
   $env:PGPORT = "<PORT>"
   $env:PGUSER = "<USER>"
   $env:PGDATABASE = "<DBNAME>"
   $secure = Read-Host -AsSecureString "Old database password"
   $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
   pg_dump --format=custom --no-owner --no-privileges --file "C:\BDP-backups\old-prod-$(Get-Date -Format yyyy-MM-dd).dump"
   ```
   No output means success. Then **close this PowerShell window** (that wipes the password from memory). If `pg_dump` complains about a version mismatch, see step 3.

8. **[YOUR LAPTOP] Prove the backup file opens: restore it into a throwaway local database.** Use a **new** PowerShell window. Every command below says `-h localhost` on purpose, so it can only ever touch the Postgres on your laptop, never Railway.
   ```powershell
   createdb -h localhost -U postgres old_prod_check
   pg_restore --no-owner --no-privileges -h localhost -U postgres -d old_prod_check "C:\BDP-backups\old-prod-YYYY-MM-DD.dump"
   psql -h localhost -U postgres -d old_prod_check -c "SELECT (SELECT count(*) FROM tenants) AS schools, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM students) AS students, (SELECT count(*) FROM payments) AS payments;"
   ```
   **Pass:** no errors, and the counts look like what production had. Then delete the throwaway copy: `dropdb -h localhost -U postgres old_prod_check`. Your local Postgres must be the same major version as Railway's or newer for the restore to work (see step 3). If this step fails, **stop here** - do not continue without a backup you have seen open.

### Part 2: Create the new database and new secrets

9. **[RAILWAY] Create the new Postgres.** In the same project and environment: **+ New** → **Database** → **PostgreSQL**. Rename the service so it is easy to tell apart, e.g. **`Postgres-live`**. It comes with its own new, randomly generated password - that is your **new database password**; do not copy the old one over.

10. **[RAILWAY] Check the new database.** `Postgres-live` → **Database** tab → run:
    ```sql
    SHOW timezone;
    SELECT version();
    ```
    Expect `Etc/UTC` (or `UTC`) and the same major version as the old one. (The app and the scripts force UTC on every connection anyway, so a different answer is not dangerous - but note it and tell me.)

11. **[YOUR LAPTOP] Generate a new login (JWT) secret.**
    ```powershell
    node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
    ```
    Save the printed value in your password manager as "BDP JWT_SECRET (go-live)". It must be at least 32 characters (this is 96).

    Rotating `JWT_SECRET` at go-live signs **everyone** out once, on every device. That is expected. Every token signed with the old secret stops working, and people simply sign in again.

### Part 3: Set up the new database from your laptop (before the app uses it)

The migrations and your school are created first, while the live app is still on the old database. That way the app never runs against an empty database.

12. **[YOUR LAPTOP] Point this PowerShell window at the NEW database.** From `Postgres-live` → **Variables** → `DATABASE_PUBLIC_URL`, read off the pieces: `postgresql://USER:PASSWORD@HOST:PORT/DBNAME`. Then, in a **fresh** PowerShell window in the `backend` folder:
    ```powershell
    $env:DB_HOST = "<HOST from the URL, e.g. something.proxy.rlwy.net>"
    $env:DB_PORT = "<PORT from the URL>"
    $env:DB_NAME = "<DBNAME from the URL, usually railway>"
    $env:DB_USER = "<USER from the URL, usually postgres>"
    $secure = Read-Host -AsSecureString "New database password"
    $env:DB_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    "Target: $env:DB_HOST : $env:DB_PORT / $env:DB_NAME as $env:DB_USER"
    ```
    The last line must show the **new** database's host and port. Set **all five** - any you skip silently fall back to the local values in `backend\.env`. The password is typed at a masked prompt so it never lands in PowerShell's history.

    **Run the migrations:**
    ```powershell
    npm run migrate
    ```
    **Pass:** `Migration run complete: 11 newly applied, 0 already up to date.` Run it a second time - **pass:** `0 newly applied, 11 already up to date.` If you see an error mentioning SSL or a connection refusal, stop and tell me.

13. **[YOUR LAPTOP] Create your school and owner account** (same PowerShell window):
    ```powershell
    $env:TENANT_NAME = "Budget Driving School"
    $env:TENANT_SLUG = "budget-driving-school"
    $env:TENANT_EMAIL = "<the school's office email>"
    $env:OWNER_EMAIL = "<the email you will log in with>"
    $env:OWNER_FULL_NAME = "<your full name>"
    # Optional - fill in whatever you want on certificates/receipts:
    $env:TENANT_PHONE = "<phone>"
    $env:TENANT_ADDRESS_LINE1 = "<street>"
    $env:TENANT_CITY = "<city>"
    $env:TENANT_STATE = "CA"
    $env:TENANT_ZIP_CODE = "<zip>"
    $env:TENANT_LICENSE_NUMBER = "<DMV school license number>"
    npm run bootstrap:tenant
    ```
    It asks for your new owner password twice (typing is hidden). Use a strong, new password and save it in your password manager. **Pass:** `✅ Bootstrap complete!` with your school and owner listed. Run it in a real PowerShell/Windows Terminal window - the hidden password prompt does not work in Git Bash or in an editor's output panel. Running it twice is safe: it refuses because the school already exists.

    Then **close this PowerShell window** (that wipes the password and connection settings from memory).

### Part 4: Switch the live app to the new database

14. **[RAILWAY] Change the backend's variables.** Backend service → **Variables**. First copy the current values of the six variables below into your password manager as "BDP old DB settings" (this is your rollback). Then set:

    | Variable | New value |
    |---|---|
    | `DB_HOST` | `${{Postgres-live.PGHOST}}` |
    | `DB_PORT` | `${{Postgres-live.PGPORT}}` |
    | `DB_NAME` | `${{Postgres-live.PGDATABASE}}` |
    | `DB_USER` | `${{Postgres-live.PGUSER}}` |
    | `DB_PASSWORD` | `${{Postgres-live.PGPASSWORD}}` |
    | `JWT_SECRET` | the new value from step 11 |
    | `JWT_EXPIRE` | **delete the variable** (or set it to `12h`) |

    **About `JWT_EXPIRE`:** logins now last 12 hours, and that is the app's default when the variable is not set. If Railway still has an old `JWT_EXPIRE` (for example `7d`), it overrides the 12-hour default, so remove it. See ARCHITECTURE.md §64.

    The `${{...}}` form is a Railway reference: it uses the new database's **private** address (no public internet hop) and follows the database's password automatically. Use your service's exact name inside the braces. **Do not change** anything else - in particular leave `NODE_ENV=production`, `BSV_ENABLED=false`, `FRONTEND_URL` and `ALLOWED_ORIGINS` as they are. The backend reads `DB_*` (it does not use `DATABASE_URL`).

    **Email stays off:** check the list has **no variable starting with `SMTP_`** (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_PASSWORD`, ...). If one is there, delete it. Go live with email off; see §3.

    Before applying: open the backend service's **Settings → Deploy** and check whether the **Start** or **Pre-deploy** command runs `npm run migrate`. If it does, that's fine (it will report "0 newly applied, 11 already up to date"). If you're unsure, tell me what it says.

15. **[RAILWAY] Deploy** (apply the staged variable changes) and wait for the deployment to show **Active/Success**. Open the deploy logs and confirm there is no error mentioning the database or `JWT_SECRET`. The startup banner must show **`Email: OFF`**, with no `WARNING:` line about `SMTP_PASSWORD`. If it shows `Email: ON`, an `SMTP_*` variable is still set: go back to step 14.

16. **[BROWSER] Check the health page:** `https://<your backend address>/health`. Look at the `"database"` field:
    - `"database": "healthy"` (page loads normally, `"status": "UP"`) = **connected and fine.**
    - `"database": "unreachable"` (the server answers with an error status, 503) = the backend cannot reach the new database: go back to step 14 and recheck the five `DB_*` values.

    If your backend service has a **Healthcheck Path** set to `/health` in Railway (**Settings → Deploy**), Railway now also sees the 503 when the database is unreachable and will not switch traffic to a deployment that can't reach its database - that is the intended behaviour.

### Part 5: Smoke test (about 10 minutes)

Use an obviously fake student name so it is easy to find and tidy up afterwards.

17. **[BROWSER] Log in** with the owner email and password from step 13. You go straight to the dashboard (no setup wizard - expected for this school).
18. **[BROWSER] Set the time zone:** Settings → General → time zone. Accept the suggested zone (e.g. **America/Los_Angeles**) and **Save**. A new school starts with no time zone set.
19. **[BROWSER] Add an instructor**, then give them hours: **Scheduling** (`/scheduling`) → pick the instructor → **Availability** tab → tick days, set start/end times → **Save Week**. Without hours, every booking is refused with "Instructor is not available".
20. **[BROWSER] Add a student** named e.g. **"ZZ Test Student"** with a phone number.
21. **[BROWSER] Book a lesson** for that student with that instructor (Lessons → Add Lesson), a few days out, inside the hours from step 19. **Pass:** it appears on the Lessons page on the right day and time.
22. **[BROWSER] Record a payment** (Payments → Record payment) for the student, method Cash, equal to the lesson cost. **Pass:** the student's balance shows **$0.00 / Paid**.
23. **[BROWSER] Log out and log back in.** **Pass:** works.
24. **[BROWSER] Tidy up:** cancel the test lesson, and **Void** the test payment (reason "Entered by mistake"). Payments are never deleted - the void stays on record by design. The test student can stay. To file it away: open it, choose **Drop student** (reason "Duplicate record"), then archive it from **Archive → Ready to Archive** (after a drop its balance is settled - nothing paid, nothing owed). Archiving needs the balance settled, so it can't be archived while it is still active.

If any step 17-23 fails: note exactly what you saw and tell me. To roll back, put the six old values from step 14 back and redeploy - the app is then on the old database again (anything entered into the new one in the meantime stays only in the new one).

### Part 6: Backups from day one

25. **[RAILWAY] Take a clean backup right now.** `Postgres-live` → **Backups** tab → create a manual backup (name/note it "go-live clean").
26. **[YOUR LAPTOP] And a copy you hold yourself.** Same as step 7, but with the pieces from `Postgres-live`'s `DATABASE_PUBLIC_URL`, in a fresh PowerShell window:
    ```powershell
    $env:PGHOST = "<HOST>"; $env:PGPORT = "<PORT>"; $env:PGUSER = "<USER>"; $env:PGDATABASE = "<DBNAME>"
    $secure = Read-Host -AsSecureString "Live database password"
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
    pg_dump --format=custom --no-owner --no-privileges --file "C:\BDP-backups\live-$(Get-Date -Format yyyy-MM-dd).dump"
    ```
    Then close the window. The file name above is what step 29 restores.
27. **[RAILWAY] Turn on scheduled backups.** `Postgres-live` → **Backups** tab → enable the **Daily**, **Weekly** and **Monthly** schedules. Railway keeps a limited number of each (check the retention it shows). Strongly consider also enabling **Point-in-Time Recovery** on the same tab: it lets Railway restore the database to any minute in roughly the last few weeks, which matters for payments. It costs some storage.
28. **[YOUR LAPTOP] Monthly:** repeat step 26 so one recent copy always lives outside Railway. Put a recurring reminder in your calendar.

### Part 7: Prove the backups actually work (test restore)

**Never test a restore on the live database.** Railway's own "Restore" button replaces that service's data - only use it in a real emergency. Test with your own file instead:

29. **[YOUR LAPTOP] Restore the latest backup file into a throwaway local database:**
    ```powershell
    createdb -h localhost -U postgres restore_check
    pg_restore --no-owner --no-privileges -h localhost -U postgres -d restore_check "C:\BDP-backups\live-YYYY-MM-DD.dump"
    psql -h localhost -U postgres -d restore_check -c "SELECT (SELECT count(*) FROM schema_migrations) AS migrations, (SELECT count(*) FROM tenants) AS schools, (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM students) AS students, (SELECT count(*) FROM payments) AS payments;"
    ```
    **Pass:** no errors; `migrations` = 11 (one per file in `backend/database/migrations`, `001` to `011`), `schools` = 1, and the other counts match what you see in the app.
30. **[YOUR LAPTOP] Optional, stronger check - log in to the restored copy.** In a **new** PowerShell window in `backend`, run `$env:DB_HOST = "localhost"; $env:DB_NAME = "restore_check"; $env:PORT = "4100"; npm run dev`, then log in through a local frontend pointed at port 4100 with your owner email. Stop it with Ctrl+C.
31. **[YOUR LAPTOP] Clean up:** `dropdb -h localhost -U postgres restore_check`. Repeat steps 29-31 once a month with the newest file - a backup you have never restored is a hope, not a backup.

### Part 8: Keep the old database for at least 2 weeks

32. **[RAILWAY] Leave the old Postgres service completely alone** - do not delete it, change it, or point anything at it. Write today's date + 14 days in your calendar.
33. **On or after that date, only if all of these are true:** the app has run normally on `Postgres-live` for 2 weeks; at least one scheduled Railway backup of `Postgres-live` exists; a test restore (Part 7) has passed; and you still have the step-7 file `old-prod-....dump` (checked to open in step 8). Then **[RAILWAY]** delete the old Postgres service. Keep the `old-prod` file until you are sure you will never need it.

### Inviting the next school (later)

Not needed for go-live. For a second school, use the same PowerShell setup as step 12 (pointed at `Postgres-live`), plus `$env:FRONTEND_URL = "https://<your frontend address>"` and `$env:NODE_ENV = "production"`, then `npm run signup:invite -- generate --label "<School name>"` (see section 6). Without `FRONTEND_URL` the printed link points at `localhost` and will not work for the school.

---

**For technical architecture, see [ARCHITECTURE.md](ARCHITECTURE.md). For blockchain implementation, see [BLOCKCHAIN.md](BLOCKCHAIN.md).**
