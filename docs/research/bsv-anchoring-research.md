# BSV Blockchain for BDP: Anchoring, Records and Backups

Research notes and recommendations, December 2026. **Research only: no code or schema changes are made by this document.** Where something is a recommendation still waiting on Rob's decision, it says so. Companion to `docs/BLOCKCHAIN.md` (the implementation manual) and `docs/research/ca-dmv-recordkeeping.md` (the 3-year retention rules this design has to respect).

The question this answers: *how should BDP use the BSV blockchain for student records, certificates, payments, notifications and backups, given that the records are about real people (mostly minors) and must be kept for at least 3 years and then destroyed?*

---

## 1. Summary

- **Data stays in Postgres; proofs go on-chain.** BDP never writes personal data to BSV, encrypted or not. It writes fingerprints (salted SHA-256 hashes), batched into one Merkle root per school per day.
- **The strongest product feature is verifiable completion certificates.** A certificate's fingerprint is anchored; the student gets a QR code; anyone (DMV, another school, an employer) can confirm the certificate is genuine and unaltered without seeing any personal data.
- **Build the audit trail as a tamper-evident hash chain now**, before any BSV code. It is useful on day one and becomes the thing BSV anchors later.
- **Backups are not a blockchain function.** They stay in ordinary encrypted storage. BSV can anchor each backup's fingerprint so a restore can be proven untampered.
- **Retire per-action satoshi fees as the anchoring mechanism** (e.g. 1 sat per notification, `docs/BLOCKCHAIN.md` §2) in favour of daily batch anchoring. *Decided by Rob, December 29, 2026: yes.*

---

## 2. State of the BSV network (late 2026)

- **Teranode** (BSV Association's new node implementation) had its first public release on 13 October 2025. The **Chronicle** protocol upgrade activated on mainnet on 7 April 2026 (block 943,816). GorillaPool's GorillaNode has mined Teranode blocks on mainnet.
- **Scale:** in November 2026 BSVA's Teranode team mined a ~504 GB test block with ~2.8 billion transactions. Mainnet has already carried multi-gigabyte blocks in production.
- **Cost:** a reported 1.4 GB mainnet block with ~5 million transactions paid about 1 BSV in total fees, i.e. a tiny fraction of a cent per transaction. A few anchoring transactions per school per day is effectively free at BDP's volume.
- **Tooling BDP already targets** (ARCHITECTURE §3): `@bsv/sdk`, BRC-100 wallets, overlays (BRC-22 SHIP / BRC-24 SLAP, BRC-88), BEEF/SPV proofs. UHRP (BRC-26) provides content-addressed file storage via overlay hosts with expiry-based advertisements.

## 3. What the BSV ecosystem advocates

- **Dr Craig S. Wright (nChain):** BSV as a data and document layer, not only money: "digital paper" with time-stamped, signed documents; redactable contracts where a redacted version still verifies against the same on-chain entry; privacy for identity attributes via zero-knowledge techniques, tokenisation and SPV proofs; nChain patents on storing content data on-chain and on secure file stores. nChain solutions are patented for use on the BSV chain; if BDP adopts a specific patented method, check nChain's licence terms first.
- **Kurt Wuckert Jr. (GorillaPool):** BSV as a data transfer and data integrity layer where money and data converge; GorillaPool positions itself as a data business (JungleBus indexing) as much as a miner.
- **BSV Association:** promotes enterprise data integrity, timestamping and education credentials (e.g. its article on how universities and schools can use BSV for instantly verifiable credentials).

## 4. What production record-keeping solutions on BSV actually do

The BSVA case studies and demos for records all use the same pattern: **hash on-chain, data off-chain.**

| Solution | What goes on-chain | Where the data lives |
|---|---|---|
| TimeLockData (financial records, logistics events) | Hash + Merkle proof of each record, anchored; a verification receipt is issued | The organisation's own systems |
| Truth Machine (legal/compliance timestamping) | File hash; anyone can re-hash the file and compare | Off-chain |
| Time Anchor (file integrity) | SHA-256 of the file in an `OP_FALSE OP_RETURN` output | Optionally client-side encrypted in UHRP storage, 30-day default retention |
| VX Technologies (education records, "AlphaDAPP") | Credential integrity proofs | Institution records |

## 5. Legal constraints that shape the design

- **California retention:** VC §11108 and 13 CCR §344.32 require student instruction and student-license records for at least 3 years (see `ca-dmv-recordkeeping.md` §1). The database (and its backups) must hold them.
- **California destruction and breach law:** Civil Code §1798.81 expects businesses to take reasonable steps to destroy customer records containing personal information once no longer retained. §1798.82 requires breach notification for unencrypted personal information such as a name plus a driver's license / California ID number (a learner permit number very likely qualifies). Anything written on-chain can never be destroyed.
- **Regulator view of blockchains:** the EDPB's Guidelines 02/2025 say storing personal data on a blockchain should, as a general rule, be avoided where it conflicts with data-protection principles, and hashed or encrypted personal data remains personal data while re-identification is reasonably possible. GDPR does not govern BDP directly, but it is the most detailed regulator guidance available and points the same way as California law.
- **Consequence:** only fingerprints that cannot be reversed to a person go on-chain. Fingerprints of low-entropy personal fields (email, permit number, name) must be **salted with a secret per-school key** kept off-chain, or they can be brute-forced back. Fingerprints over internal IDs and non-PII scalars (the existing `completion_hash` convention, ARCHITECTURE §12) are already safe.
- *Not legal advice. Have a California attorney review before marketing compliance claims to other schools.*

## 6. Recommended BDP design

### 6.1 Layers

1. **Postgres (source of truth):** all records, deletable, backed up, retention rules enforced here.
2. **Tamper-evident audit log (build before BSV):** append-only table; each entry stores `entry_hash = sha256(prev_hash || canonical_entry)`. Covers lesson status changes, payment arrangements, payments, voids/refunds, certificate issuance/voids, enrollment completion, notification sends. Any edit or deletion breaks the chain and is detectable. *Recommendation: build the planned "audit trail" item this way.*
3. **Daily batch anchoring (post-launch, behind `BSV_ENABLED`):** per school per day, build a Merkle tree over that day's audit-log entry hashes (plus certificate hashes and the nightly backup fingerprint), anchor only the **root** in one transaction through the existing `LedgerService` seam, and store the txid plus each entry's Merkle path / BEEF proof in Postgres so verification works even without BDP's servers.
4. **Verification:** public endpoint / QR code takes a certificate id + proof and confirms it against the chain; no personal data returned.

### 6.2 What to anchor (priority order)

1. Certificate issuance and voids (DL 400B/C/D serials) - builds on `certificates.completion_hash`.
2. Enrollment completion - `enrollments.completion_hash` (already computed).
3. Payment receipts and voids/refunds (supports fee and refund disputes).
4. Notification send log (proof a reminder was sent; does not prove it was received or read).
5. Nightly backup file fingerprint and DMV archive exports (proves a restore or export is unaltered).
6. Archive events - `students.archive_hash`.

### 6.3 What not to do

- No student, guardian or instructor personal data on-chain, in any form, including encrypted.
- No backups on UHRP or other third-party BSV storage for now (encrypted student data on unknown hosts adds legal risk for little gain). Revisit only with legal review.
- No per-action micro-fees as the anchoring mechanism (one transaction per event); batching is cheaper and gives the same proof. *Decided by Rob, December 29, 2026.* What a school pays is a separate question: [bsv-business-model.md](bsv-business-model.md).

### 6.4 Identity (later)

- Each school gets a BRC-100 wallet identity; BRC-42/43 derived keys per protocol/counterparty to reduce linkability (see BDP's existing notes on domain-key rotation). The school signs its certificate anchors, so a verifier sees *which school* attested, not just that BDP did.
- BRC-52 verifiable credentials for instructor licenses and completion certificates (ARCHITECTURE §3) fit on top of the anchored proofs.

## 7. Sequencing

1. Go live (email off, BSV off). **Now.**
2. Role-permission audit, then notification engine with a send log (sent time + salted content fingerprint).
3. Audit trail built as the tamper-evident hash chain (6.1 layer 2).
4. Post-launch: daily Merkle anchoring via `LedgerService`, certificate verification + QR, backup fingerprint anchoring.
5. Later: school wallet identities, BRC-52 credentials.

## 8. Decisions for Rob

1. Replace the per-action satoshi fee schedule (`docs/BLOCKCHAIN.md` §2) with daily batch anchoring? **Decided, December 29, 2026: yes, one proof per school per day.**
2. Build the audit trail as a hash chain now? (Recommended: yes.) **Decided: one chain, over `audit_log` ([BLOCKCHAIN.md](../BLOCKCHAIN.md#the-record-rules)). Planned, not built.**
3. Verifiable certificate QR codes as the first public BSV feature? (Recommended: yes.)
4. **Open:** who holds the per-school salt keys (BDP-managed, encrypted at rest) and how they rotate.

## Sources

- BSV Association, Teranode public release (13 Oct 2025): https://www.prnewswire.com/news-releases/bsv-association-bsva-announces-public-release-of-teranode-software-302583362.html
- CoinGeek, Teranode test mines 504 GB block: https://coingeek.com/teranode-test-mines-504gb-block-with-2-8b-transactions/
- CoinGeek, Chronicle upgrade on mainnet: https://coingeek.com/chronicle-upgrade-on-bsv-mainnet-clears-path-for-teranode/
- CoinGeek, GorillaPool mines first Teranode block: https://coingeek.com/gorillapool-mines-first-teranode-block-a-massive-milestone
- BSVA case study, verifiable financial records (TimeLockData): https://bsv-case-studies.bsvblockchain.org/accounting/verifiable-financial-records
- BSVA case study, proof for operational events: https://bsv-case-studies.bsvblockchain.org/logistics/proof-for-operational-events
- BSV Hub, Truth Machine: https://hub.bsvblockchain.org/demos-and-onboardings/demo-solutions/demos/truth-machine/business-truth-machine
- BSV Hub, Time Anchor (technical): https://hub.bsvblockchain.org/demos-and-onboardings/demo-solutions/demos/time-anchor/technical-time-anchor
- UHRP (BRC-26) spec: https://bsv-blockchain.github.io/ts-stack/specs/uhrp/
- BSVA, How universities and schools can use the BSV blockchain: https://bsvblockchain.org/?p=31770
- BSVA, VX Technologies education records: https://bsvblockchain.org/?p=31250
- BSVA, Wright masterclass on identity privacy: https://bsvblockchain.org/?p=23722
- BSVA, Wright on redactable contracts / digital paper: https://bsvblockchain.org/?p=27736
- Craig Wright, An immutable file and data store (2019): https://medium.com/swlh/an-immutable-file-and-data-store-36f67fc044d7
- US Patent 12,273,460 (storing data on a blockchain, nChain): https://patentsgazette.uspto.gov/week14/OG/html/1533-2/US12273460-20250408.html
- CoinGeek, Wuckert on data and JungleBus: https://coingeek.com/?p=580032 and https://coingeek.com/scrypt-hackathon-2024-how-junglebus-creates-value-from-data-chaos-video/
- BSVA, Gorilla Pool as a data transfer layer: https://bsvblockchain.org/?p=32212
- EDPB Guidelines 02/2025 on blockchain: https://edpb.europa.eu/documents/guideline/guidelines-022025-on-processing-of-personal-data-through-blockchain_en
- California Civil Code §1798.82: https://law.justia.com/codes/california/2022/code-civ/division-3/part-4/title-1-81/section-1798-82/
