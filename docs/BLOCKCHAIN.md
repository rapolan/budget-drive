# Budget Drive Protocol (BDP) - Blockchain Implementation Manual

**Status:** Protocol Specification & Integration Guide
**Primary Standards:** BRC-100, BRC-52, BRC-22 (SHIP), BRC-24 (SLAP)

---

## The record rules

Decided by Rob, December 29, 2026, for the whole app.

1. **The database keeps the records.** BSV later keeps proof that nobody changed them.
2. **Add, never change.** A correction, refund, void or cancellation is a new line.
3. **One logbook.** Every important event writes a line in `audit_log`, in the same transaction.
4. **One chain.** Each `audit_log` line gets a salted fingerprint linked to the line before it. No separate chain or hash system per table. Certificates keep their own fingerprint.
5. **Not permanent.** Names, phones, addresses, notes, open hours and settings can be edited and deleted. No personal data on-chain, not even encrypted.
6. **The app says nothing** about "verified" or "on BSV" until BSV is really on.

### Where things stand (December 2026)

| Records | Today |
|---|---|
| `audit_log`, `role_history`, `approval_requests`, `payment_adjustments`, `student_close_outs`, `balance_write_offs`, `certificates`, `other_school_hours`, `lesson_note_versions`, certificate stock | Locked by the database: triggers refuse a change or a delete. Where a record has a next step (a request is decided, a role ends, a certificate is voided, an entry is removed, the text of a note is removed, a serial is handed out), only that step is allowed |
| Payments | Locked by the database once confirmed (migration 019): no change of the amount, date, method, status or anything else but the notes, the reference number, the receipt's own fields and who edited last, and no delete. Every payment recorded, received, edited, refunded, voided or corrected writes one `audit_log` line. Payments from before that have no line for what happened to them earlier |
| Lessons | Booking, moving, editing, marking and correcting write one `audit_log` line each ([ARCHITECTURE.md](ARCHITECTURE.md) §107). A finished lesson is closed by the app, not by the database |
| Programs | Completing, withdrawing and reopening write one `audit_log` line each ([ARCHITECTURE.md](ARCHITECTURE.md) §11, §125, §135). A new program has none yet |
| `enrollments.completion_hash`, `students.archive_hash` | No salt |
| `lesson.instructor_note` lines in `audit_log` | Answered by Rob: new lines have no note text, only that a note was written, changed, cleared or removed. The texts are in `lesson_note_versions`, where the owner can remove one. Lines from before that keep the text: they can't be changed or deleted. A chain over `audit_log` includes them, so only their salted fingerprint may ever leave the database (rule 5) |
| `approval.declined` lines in `audit_log` | The same (since fix/small-things-2): new lines only say that there is a reason, and `approval_requests` has the text. Lines from before that keep it |

### Planned, not built

- a. Done: lessons in the logbook.
- b. Done: a database lock on confirmed payments, and an `audit_log` line for each new one ([ARCHITECTURE.md](ARCHITECTURE.md) §73, §107). The lock also covers `bsv_transaction_id`, so a proof can't be written on a confirmed payment later: keep it in a table of its own (d).
- c. The chain over `audit_log`, older lines included, and salt for completions and archive seals.
- d. After launch: one proof per school per day on BSV, behind `BSV_ENABLED`.

What a school pays, now and later: [research/bsv-business-model.md](research/bsv-business-model.md).

---

## 1. Integration Progress

Direction and research (Dec 2026): see docs/research/bsv-anchoring-research.md - data stays in Postgres, salted fingerprints batched daily into one Merkle root per school, verifiable certificates first.

### Implemented
- Hash fields and reserved ledger columns (`enrollments.completion_hash`, `certificates.completion_hash`, `students.archive_hash`; `ledger_txid`/`archive_ledger_txid`, written nowhere today).
- The `LedgerService` seam, with `BSV_ENABLED=false` (the current/default state) selecting the no-op implementation.
- Wallet-key startup safety (the app refuses to start if BSV is enabled without a configured key; no key is ever auto-generated or logged).

### Planned (not in this repository today)
- Overlay Express and topic managers (`tm_bdp_*`).
- Lookup services.
- BRC-100 wallet authentication.
- BRC-52 certificates.
- Schema.org JSON-LD profiles.
- Agentic booking and queries.

> **Note:** `deployment-info.json` references files under `backend/src/overlay/` that do not exist - it describes a planned layout, not a built one. Separately, the `treasury_transactions` table has no migration anywhere in this repository, so the treasury-split write on lesson booking has nowhere to land today.

---

## 2. Micropayment Fee Schedule (the old idea)

**Not the plan any more.** Daily proofs replace a transaction per action, and prices are in dollars ([research/bsv-business-model.md](research/bsv-business-model.md)). The table stays because the code still has these fees: `treasuryService.ts` and `services/Ledger/`, switched off (`BSV_ENABLED=false`). Nothing is charged.

| Prefix | Action | Fee (sats) | Purpose |
|--------|--------|------------|---------|
| `BDP_BOOK` | Lesson Booking | 5 | Computational cost of booking audit. |
| `BDP_PAY` | Payment Record | 3 | Financial audit trail verification. |
| `BDP_CERT` | Certificate | 10 | High-value identity/completion proof. |
| `BDP_NOTIFY`| Notification | 1 | Micro-cost for communication logs. |
| `BDP_QUERY` | AI Search | 0.5 | Passive income from market data queries. |

---

## 3. Developer Quick-Start

> This section describes the planned overlay layer; nothing in it runs in the repository today.

### Setting Up Local Development (LARS)
1.  **Install Tools:**
    ```bash
    npm install -g @bsv/lars
    npm install @bsv/sdk @bsv/overlay @bsv/overlay-express mongodb
    ```
2.  **Start Environment:**
    ```bash
    npx lars
    ```
    *LARS will launch local Docker containers for PostgreSQL and MongoDB, start your Overlay Express server, and provide an ngrok tunnel.*

> **Note:** `@bsv/bsv-claude-agents` is installed at repo root when BSV development resumes. The root `package.json`/lockfile were removed during a dependency cleanup while the ledger is disabled (`BSV_ENABLED=false`) — reintroduce them at that point.

### Creating a Topic Manager
```typescript
// backend/src/overlay/topic-managers/lessons.ts
export class BDPLessonTopicManager implements TopicManager {
  async identifyAdmissibleOutputs(beef: number[]): Promise<AdmittanceInstructions> {
    const tx = Transaction.fromBEEF(beef);
    // 1. Check for BDP_LESSON prefix
    // 2. Signal to admit output index to overlay
  }
}
```

---

## 4. Testing & Treasury Verification

> This section describes the planned overlay layer; nothing in it runs in the repository today.

### Treasury Action Logs
This belongs to the old fee idea of §2. It shows the fees `treasuryService` would write down:

```sql
SELECT 
    bsv_action, 
    bsv_satoshis, 
    metadata->>'fee_model' as model,
    created_at 
FROM treasury_transactions 
ORDER BY created_at DESC;
```

### Verification Checklist
- [ ] Wallet connects via BRC-100
- [ ] Transaction broadcast via SHIP protocol
- [ ] Topic Manager admits output
- [ ] Lookup Service indexes hash in MongoDB

---

## 5. Security Best Practices
- **No Private Keys in Git:** Use environment variables or HSMs.
- **PII Privacy:** Never put names, emails, or addresses on-chain. Store hashes only.
- **Rate Limiting:** Protect Lookup Services from query spam.

### Enrollment Completion as the Anchorable Attestation Unit

A student's program **enrollment** — not the student record itself — is the natural unit for future on-chain anchoring, per the Decision-Makers' Framework in [MISSION.md](MISSION.md): completion is a discrete, infrequent, high-value event (not a chokepoint, not a micro-fee action), and it's the fact a certificate would rest on. The groundwork for this is in place today with **no blockchain code written**:

- `enrollments.completion_hash` (nullable) is computed and stored by ordinary application code at completion time, via Node's built-in `crypto` module — no `@bsv/sdk`, no wallet, no network call. The hashed payload (`bdp.completion.v2`, [ARCHITECTURE.md](ARCHITECTURE.md) §125) is the version, the enrollment, its program, the completion time and four figures: hours required, taught, from another school and in total — internal IDs and non-PII scalars only, restating the "store hashes only" rule above concretely: no student name, email, phone, or address ever enters the hash or the row it's stored on. The facts are kept in the audit log line `enrollment.completed`, so the hash can be checked without a chain.
- **A completion without such a line is from before version 2.** Its payload was `{enrollmentId, programType, hoursCompleted, completedAt}`, and for behind the wheel `hoursCompleted` was the required hours, whatever was driven. It must not be anchored as proof of hours. It is never made again or cleared.
- The hash has no salt. Before one is ever published it needs a salted fingerprint, as certificates have (`docs/research/bsv-anchoring-research.md` §5).
- `enrollments.ledger_txid` (nullable) exists as a column but is written **nowhere** in the current codebase and stays permanently `NULL`. Populating it — the actual on-chain anchor — is deferred to a future session.
- **No PII on the enrollment row, ever.** `enrollments` carries only IDs, program-lifecycle enums/flags, numbers, and dates — no denormalized student name/email/address. A future anchor payload can reference an enrollment by its opaque `uuid` alone, with the person's identity resolvable only by an authorized lookup in PostgreSQL, never by the on-chain data itself.
- **The `LedgerService` interface needs zero changes** to support this in the future. `LedgerActionType` already reserves `'BDP_PROGRESS'` ("student progress update", 2 sats) with zero current callers — the natural landing spot for an enrollment-completion anchor call, whenever that's built. Until then, `enrollmentService.ts` (which owns completion) never imports `walletService`, `treasuryService`, or the `Ledger` seam directly — enforced by a static structural test, the same technique used elsewhere in this codebase to keep `fee_flags` isolated from revenue reporting.

### Certificate Recording as a Second Anchorable Attestation

Certificate issuance tracking (13 CCR §340.27 — see [ARCHITECTURE.md](ARCHITECTURE.md) §13 and [BLUEPRINTS.md](BLUEPRINTS.md)) follows the exact same groundwork-only pattern as enrollment completion above, applied to a second discrete, infrequent, high-value event: recording that a DMV certificate was issued.

- `certificates.completion_hash` (nullable) is computed and stored by ordinary application code the moment `certificateService.recordCertificate`/`recordVoid` runs, via the same Node `crypto` module, no `@bsv/sdk`, no wallet, no network call. The hashed payload is exactly `{certificateId, serialNumber, enrollmentId, issueDate}` — internal IDs and non-PII scalars only; a void certificate's payload simply omits `enrollmentId` (it has none), never substituting a student's name or other PII in its place.
- `certificates.fingerprint` is the salted one, over the whole record of an issued certificate, and the one meant for anchoring. Version `bdp.certificate.v2` has the hours required, taught, from another school and in total, and its facts are kept in the audit log line `certificate.issued`; the salt never is. How to check one: [ARCHITECTURE.md](ARCHITECTURE.md) §125.
- **A `certificate.issued` line without `facts` belongs to a version 1 fingerprint.** For behind the wheel it says the required hours as the hours completed. It is never made again or cleared, and must not be anchored as proof of hours.
- `certificates.ledger_txid` (nullable) exists as a column but is written **nowhere** in the current codebase and stays permanently `NULL`, identical to `enrollments.ledger_txid`'s status.
- **No PII on the certificate row, ever.** `certificates` carries only IDs, a serial number, dates, and lifecycle enums — no denormalized student name/email/address. A future anchor payload can reference a certificate by its opaque `uuid` alone.
- **No blockchain import anywhere in this path** — `certificateService.ts` and `transcriptService.ts` never import `walletService`, `treasuryService`, or the `Ledger` seam directly, matching the same isolation discipline as `enrollmentService.ts`'s own completion path and `fee_flags`' revenue isolation.
- `BDP_CERT` (10 sats, §2 above) belongs to the old fee idea and is reserved in the code for a certificate-issuance anchor call — like `BDP_PROGRESS`, currently unused by any real code path, since `BSV_ENABLED` stays `false` and nothing calls `LedgerService.issueCertificate` outside its own interface/no-op implementation and tests.

### The Archive Seal as a Third Anchorable Attestation

Archiving a student stores `students.archive_hash`, a SHA-256 over their whole record: programs, lessons, hours, certificates, write-offs. Nothing is written to a chain; `archive_ledger_txid` stays `NULL`.

- **Version 2** (`sealVersion: 2`): the facts are ids, dates, numbers and codes, hashed as canonical JSON (keys sorted), and kept in the audit log line `student.archived` beside the hash. So a seal can be checked without a chain. The list of facts and how to check one: [ARCHITECTURE.md](ARCHITECTURE.md) §124.
- **A hash without such a line is from before version 2.** Its lesson minutes were multiplied by 60, a completed program had its required hours as the total, and its facts weren't kept. It can't be checked, and must not be anchored as proof of hours. It is never made again or cleared.
- The hash has no salt. Before one is ever published it needs a salted fingerprint, as certificates have (`docs/research/bsv-anchoring-research.md` §5).

### Ledger Seam Discipline and Wallet Key Safety (Health-Audit Fix-Up, Pass 2)

Two structural fixes to the dormant scaffolding above, neither of which enables or wires up any real BSV behavior - `BSV_ENABLED` stays `false` throughout.

- **`lessonService.ts` was found bypassing the `LedgerService` seam**, directly calling `treasuryService.createTransaction(...)` instead of going through the interface - the same rule violation this doc's "Security Best Practices" and CLAUDE.md's BSV/Ledger rule both exist to prevent. Fixed by adding `LedgerService.recordTreasurySplit(params)`, implemented identically by `NoopLedgerService` and `BsvLedgerService` (both delegate to `treasuryService.createTransaction`, which already contains its own `BSV_ENABLED` branch internally) - `lessonService.ts` now calls this instead of importing `treasuryService` directly. Purely structural: the same Postgres write (or, currently, the same silent failure - `treasury_transactions` has no migration anywhere in this repo) happens either way.
- **`walletService.ts` no longer silently generates and logs a private key.** Its constructor used to fall back to a freshly-generated key and `console.log` the WIF whenever none was configured - a real secret that most hosting platforms (including Railway) would then retain in log history indefinitely. It now throws instead, and `backend/src/config/env.ts` fails the whole app at startup with an instructive error if `BSV_ENABLED=true` is ever set without `BSV_PROTOCOL_WALLET_WIF` configured. No auto-generated key is ever created or stored anywhere - a real key must be a deliberate admin choice.

See [ARCHITECTURE.md](ARCHITECTURE.md) §23 for the full mechanics and live verification.

**For full technical specs, see [ARCHITECTURE.md](ARCHITECTURE.md).**
