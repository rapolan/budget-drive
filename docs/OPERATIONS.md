# Budget Drive Protocol (BDP) - Operational Guide

**Status:** Beta Release
**Version:** 1.0.0-beta
**Last Updated:** December 2026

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

5. **No Railway backup to take.** Railway's Hobby plan has no Railway backups (no manual, scheduled or point-in-time backups). The file you make in step 7 is the backup. The nightly encrypted backups in §8 cover the database from then on.

6. **[RAILWAY] Look up the old database's public connection details.** Production's public networking is normally **off**, so first turn it on for the length of this backup only, exactly as in §8.3 steps 1-2, and turn it off again afterwards (§8.3 step 5). Then read off the five pieces (host, port, user, database name, password) as §8.3 describes. **Never** paste the whole database URL into a browser, chat, email or file.

7. **[YOUR LAPTOP] Download a full backup file.** In a fresh PowerShell window, enter the pieces from step 6 (the password is typed at a hidden prompt, so it never lands in PowerShell's saved history):
   ```powershell
   $env:PGHOST = "<HOST>"
   $env:PGPORT = "<PORT>"
   $env:PGUSER = "<USER>"
   $env:PGDATABASE = "<DBNAME>"
   $secure = Read-Host -AsSecureString "Old database password"
   $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
   & "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --format=custom --no-owner --no-privileges --file "C:\BDP-backups\old-prod-$(Get-Date -Format yyyy-MM-dd).dump"
   ```
   No output means success. Then **close this PowerShell window** (that wipes the password from memory). Production is PostgreSQL 18, so always use the version 18 `pg_dump` by its full path, as above. The plain `pg_dump` on your PATH is version 14 and refuses to run.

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

    The `${{...}}` form is a Railway reference: it uses the new database's **private** address (no public internet hop) and follows the database's password automatically. Use your service's exact name inside the braces. **Do not change** anything else - in particular leave `NODE_ENV=production`, `BSV_ENABLED=false`, `FRONTEND_URL` and `ALLOWED_ORIGINS` as they are. The backend reads only the five `DB_*` variables (`backend/src/config/database.ts`); it never reads `DATABASE_URL`. If the backend service also has a `DATABASE_URL` variable, the app ignores it. Only the nightly backup service (§8) uses `DATABASE_URL`.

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

25. **Set up the nightly encrypted backups** (one time, about 45 minutes): follow §8.2 from start to finish. Railway's Hobby plan has no Railway backups, so this is the only automatic backup.
26. **[YOUR LAPTOP] And a copy you hold yourself, right now:** make a manual backup as in §8.3 and name the file `go-live-clean-YYYY-MM-DD.dump`.
27. **Check the first nightly run** the morning after step 25: §8.2 step G7. Healthchecks.io must show the check as green (up), and the bucket must hold `daily/<yesterday's date>.dump.age`.
28. **[YOUR LAPTOP] Monthly:** make a manual backup (§8.3), so one recent copy always lives outside Railway and Cloudflare. Put a recurring reminder in your calendar.

### Part 7: Prove the backups actually work (test restore)

**Never test a restore on the live database.** Test with a copy on your laptop instead:

29. **[YOUR LAPTOP] Do the monthly restore test in §8.4** with the newest nightly file.
30. **[YOUR LAPTOP] Optional, stronger check - log in to the restored copy.** Before §8.4's clean-up step, open a **new** PowerShell window in `backend` and run `$env:DB_HOST = "localhost"; $env:DB_PORT = "5433"; $env:DB_NAME = "restore_check"; $env:PORT = "4100"; npm run dev`. Then log in through a local frontend pointed at port 4100 with your owner email. Stop it with Ctrl+C.
31. **Repeat once a month** with the newest file. A backup you have never restored is a hope, not a backup.

### Part 8: Keep the old database for at least 2 weeks

32. **[RAILWAY] Leave the old Postgres service completely alone** - do not delete it, change it, or point anything at it. Write today's date + 14 days in your calendar.
33. **On or after that date, only if all of these are true:** the app has run normally on `Postgres-live` for 2 weeks; at least one nightly encrypted backup of `Postgres-live` is in the R2 bucket (§8); a test restore (Part 7) has passed; and you still have the step-7 file `old-prod-....dump` (checked to open in step 8). Then **[RAILWAY]** delete the old Postgres service. Keep the `old-prod` file until you are sure you will never need it.

### Inviting the next school (later)

Not needed for go-live. For a second school, use the same PowerShell setup as step 12 (pointed at `Postgres-live`), plus `$env:FRONTEND_URL = "https://<your frontend address>"` and `$env:NODE_ENV = "production"`, then `npm run signup:invite -- generate --label "<School name>"` (see section 6). Without `FRONTEND_URL` the printed link points at `localhost` and will not work for the school.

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
3. Checks the database has at least one school and one student (so it can't silently back up an empty or wrong database), then dumps it over Railway's **private** network.
4. Checks the dump: it's at least 100 KB (the empty schema alone is about 270 KB), it opens (`pg_restore --list`), it contains the core tables (`schema_migrations`, `tenants`, `students`, `payments`, `certificates`), and it reads cleanly all the way to the end (so a dump that's cut off or damaged inside is caught).
5. Encrypts it with `age` to the public key, then deletes the unencrypted dump.
6. Uploads `daily/<date>.dump.age`, plus `monthly/<YYYY-MM>.dump.age` on the 1st, and reads back each file's size to confirm.
7. Deletes the local files and tells Healthchecks.io "success". On any failure it tells Healthchecks.io "fail" with the step's name, and exits with an error.

**Its log** (Railway → `bdp-backup` → the latest run → **Logs**) only ever says: `started`, `dump size: N bytes`, `uploaded daily/...`, `finished`, or `FAILED at step: X` plus a one-line reason. It never prints a password, URL, key or anything from the database.

**When you get a "DOWN" email from Healthchecks.io**, open the latest run's log and find the step:

| Step in the log | Usually means | What to do |
|---|---|---|
| `config` | A variable is missing or wrong on `bdp-backup`, or `DATABASE_URL` is the public address | Check §8.2 step G5 |
| `connect` | The database didn't answer (Postgres down, renamed, or password reset without the reference updating) | Check the Postgres service is running; check `DATABASE_URL` is `${{Postgres.DATABASE_URL}}` |
| `version-check` | Postgres was upgraded past 18, or the image changed | Don't ignore this. Ask for the backup image to be updated (§8.6) |
| `sanity` | `DATABASE_URL` points at an empty or wrong database | Check the reference names the live Postgres service |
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
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}`: type `${{`, pick your Postgres service, then **`DATABASE_URL`**. **Not** `DATABASE_PUBLIC_URL`. Use your Postgres service's exact name. |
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

   **Pass:** no errors; `migrations` equals the number of files in `backend/database/migrations` (16 today, `001` to `016`); `schools` = 1; and students, payments and certificates look like what you see in the app.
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
8. **[RAILWAY] Point the app at it:** backend service → **Variables** → note the current five `DB_*` values in your password manager (the rollback), then set them to `${{Postgres-restored.PGHOST}}`, `${{Postgres-restored.PGPORT}}`, `${{Postgres-restored.PGDATABASE}}`, `${{Postgres-restored.PGUSER}}`, `${{Postgres-restored.PGPASSWORD}}` (as in Part 4, step 14). **Deploy**, then check `/health` shows `"database": "healthy"` and log in.
9. **[RAILWAY] Point the backups at it:** `bdp-backup` → **Variables** → `DATABASE_URL` = `${{Postgres-restored.DATABASE_URL}}` → **Deploy**. Run it once (or check the next morning).
10. **Leave the old Postgres service alone for at least 2 weeks** (as in Part 8). Don't delete it until the app has run normally on the restored database and a nightly backup of it exists.

### 8.6 Updating the backup image

**Pinned: the base image digest and Postgres major version 18. Everything else follows Alpine 3.25's security updates.**

- **The base image is pinned by digest** (Alpine 3.25.0). It changes only in a reviewed PR. The digest locks the image to Alpine's 3.25 branch, so every package comes from that branch and never from another Alpine release.
- **Postgres is pinned to major 18:** `postgresql18-client~18`.
- **Everything else is unpinned:** `bash`, `age`, `rclone`, `curl`, `ca-certificates` and `tzdata`. Alpine ships security fixes in a stable branch as patch **and** minor version bumps. For example, curl 8.23 → 8.24 was a security fix, and it broke the build while curl was pinned. Each build takes the newest version the 3.25 branch serves. Each build also runs `apk upgrade` first, so the base's own packages (busybox, musl, openssl, apk-tools) get the same fixes.

The exact versions installed are printed at the top of each **Backup Image Dry Run** CI log (`apk info -v`).

**When new versions arrive:** Railway rebuilds `bdp-backup` only when `ops/backup/` changes, so updates reach production only with a reviewed PR. CI's **Backup Image Dry Run** builds a fresh image on **every** PR, so it runs the newest 3.25 versions through the whole dry run and failure tests long before that. If an update ever changes a tool's behaviour, that check goes red. If a bad version still slips into a Railway build, the nightly run fails at a named step and Healthchecks.io emails you (§8.1). The fix is a small PR that pins just that one package back (`pkg~x.y`) until it's sorted. The build fails outright only if the 3.25 branch stops serving `postgresql18-client`.

**Postgres upgrades:** when production's Postgres moves past 18, update the image in a PR first. The script refuses to back up unless `pg_dump` and the server both report major version 18, on purpose.

---

**For technical architecture, see [ARCHITECTURE.md](ARCHITECTURE.md). For blockchain implementation, see [BLOCKCHAIN.md](BLOCKCHAIN.md).**
