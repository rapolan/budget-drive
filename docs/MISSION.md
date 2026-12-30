# Budget Drive Protocol (BDP) - Mission & Vision

**Status:** Official Project Manifest  
**Last Updated:** December 2026

---

## 🎯 The Core Vision

Budget Drive Protocol (BDP) is software for driving schools. It runs the school's day, and it is built so that a change to a record can't go unnoticed: in the database first, with proof on the **BSV Blockchain** later. Part of that is in place today.

### The Three Pillars

1.  **A Plain Price**
    - At launch a school pays a normal subscription in dollars, with record protection included.
    - Small fees per action may come later, priced in cents and shown as one monthly total. Corrections and safety are never charged.
    - BDP charges only its own fee, never holds a school's or a family's money, and has no coin or token of its own.
    - **Status:** no prices are decided and no fees are collected. The steps and the open questions: [research/bsv-business-model.md](research/bsv-business-model.md).

2.  **No Chokepoints (Sovereign Schools)**
    Decentralization here means no school depends on any single operator, including us, to keep its records, prove them, or leave. A school can always leave: export its records, verify its certificates independently through anchored proofs, and run the open-source software elsewhere. It is delivered in four layers:
    - **Ownership.** Each school's records belong to the school. The schema is open (it lives in this repository) and each school can export all of its data. *Status: schema done; per-school export planned.*
    - **Operational independence.** BDP is hosted for convenience, never as a requirement. The software is open source and configured through environment variables, so a school or a third-party host can run its own instance. A packaged installer will be built only if there is demand. *Status: hosted version done; self-hosting possible from source by a technical operator; deployment guide planned; installer on demand.*
    - **Verifiability.** A daily proof on-chain covers certificates and records, so anyone can verify them without trusting the operator, and the proofs outlive the operator. *Status: planned; anchoring is not live yet.*
    - **Protocol openness.** A published specification so independent implementations can interoperate. *Status: future.*
    The unit of decentralization is the school. Inside a school, one shared source of truth is required (scheduling conflicts, roles, payments), so each school is a sovereign node, and the operator may host many nodes on their behalf.
    **Today:** BDP is hosted and operated centrally. This is a deliberate phase-1 choice, not the end state.

3.  **Proof That a Record Wasn't Changed**
    Every important event (booking, completion, certificate issued or voided, record archived) gets a line in one logbook. Later each school gets one proof per day on the BSV ledger that covers that day's lines. *Status: the logbook covers part of the events today; the proofs are planned.* The rules, what is locked and what isn't yet: [BLOCKCHAIN.md](BLOCKCHAIN.md#the-record-rules).
    Personal data (names, contact details, addresses, individuals' license numbers, minors' records) never goes on-chain, not even encrypted. It stays in the database, where it can be corrected and deleted as the law requires.
    Later, third parties (insurers, regulators, AI agents) could pay to verify non-personal facts, for example "is certificate X valid, who issued it, has it been revoked." Personal details reach a verifier only with the student's consent, through selective disclosure (BRC-52 style certificates). Corrections and voids are new append-only status records, never edits.

---

## 🚀 Product Roadmap

### Operational Foundation (Implemented)
- **Multi-Tenant Core:** Complete isolation for individual driving schools.
- **Smart Scheduling:** Conflict-free booking with integrated instructor availability.
- **Admin Tools:** Management suites for students, instructors, vehicles, and payments.
- **Authentication:** Secure login (JWT + bcrypt).
- **Role-Based Access Control:** Enforced at the API layer (`owner` / `admin` / `instructor` / `staff` / `viewer`), with owner-role protections (last-owner cannot be removed or demoted, only an owner can grant ownership) and a team-management invite flow.
- **Driver Education Cohorts & Attendance:** Cohort scheduling (four sessions per cohort, one per curriculum day) with per-session attendance tracking.
- **DMV Certificate Tracking:** Recording and void accounting for DL 400B/400C/400D certificates.
- **Archive:** Student record archiving with a stored hash of the archived state.
- **Payments Tracking:** Recording and reporting on payments received.
- **Google Calendar Sync:** Each instructor can connect their own Google account; lessons sync in real time to a dedicated calendar (built; awaiting live verification against a production Google OAuth app).
- **Dedicated Instructor Experience:** A focused My Schedule / My Students / My Profile shell, scoped to each instructor's own data.

### Blockchain Integration (groundwork in place, not yet live)

**Done:**
- Hashes computed at completion, certificate issuance, and archive (`enrollments.completion_hash`, `certificates.completion_hash`, `students.archive_hash`), and a salted `certificates.fingerprint`.
- Reserved `ledger_txid` columns, written nowhere today.
- The `LedgerService` seam, with a no-op implementation as the active default.
- `BSV_ENABLED=false`.
- Wallet-key startup safety (the app refuses to start if BSV is enabled without a configured key; no key is ever auto-generated or logged).

**Planned:**

- Overlay topic managers and lookup services.
- One proof per school per day on BSV.
- Public verification.
- BRC-52 certificates.
- School wallets.

### Network Ecosystem (Future)
- **Student Marketplace:** Direct booking portal connecting students with verified schools.
- **AI-Driven Optimization:** Automated route planning and resource allocation.
- **Enterprise Integration:** Direct data feeds to insurance and regulatory providers.

---

## 🧭 Decision-Makers’ Framework

When adding features or refactoring, we use these principles:
- **Does it help a school or an instructor do the work?**
- **Is it a chokepoint?** (Avoid centralization at all costs)
- **Does an important event write its line in the logbook?**
- **Is the price plain, in dollars, and never on a correction or on safety?**
- **Does it scale horizontally?** (Design for 100,000+ tenants)
- **Does personal data stay off-chain?**
- **Does every proof state what it establishes and what it does not?**

**How we apply this:**
1. Personal data stays in Postgres, where it can be corrected or deleted.
2. On-chain goes only the daily proof, made from salted fingerprints.
3. Voids and corrections are new append-only records, never edits.
4. Every proof states its scope and trust boundary: it shows that a record existed in this form at this time, as attested by a licensed school. It does not show the underlying facts are true.
5. One proof per school per day covers all of that day's events. No transaction per action.
6. Verifiers see the minimum, and students control disclosure.

---

**We want driving schools to use this software because it is the best at running a school, and because its records can be trusted.**
