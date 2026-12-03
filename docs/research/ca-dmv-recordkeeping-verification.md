# Verification of a Second AI's Audit-Checklist Summary, + Field Mapping

This document verifies five specific claims from a second AI's summary
against primary sources (California Vehicle Code via
leginfo.legislature.ca.gov, Title 13 CCR via Cornell LII, and California
DMV's own form pages/PDFs). The second AI's summary is treated as a **lead
list only** — every claim below was independently checked, and several
turned out to be wrong, imprecise, or unverifiable. This document
supersedes nothing in `ca-dmv-recordkeeping.md`; it corrects and sharpens
two specific things that report already flagged as uncertain (the
OL↔DL certificate correspondence, and the DOB/§11108 question, which that
report already got right and this reconfirms directly).

---

## 1. Certificate of completion form numbers: OL 237/238/239 vs DL 400C/400D

**Verdict: both numbering schemes are real; they are not the same
certificates as each other one-to-one in the simple way either summary
implied. There are in fact THREE separate certificate families, and the
second AI's summary (and my own prior report) both under-specified this.**

Confirmed via direct fetch, Title 13 CCR §340.27:

> "Each driving school shall be held accountable for any Certificate of
> Completion, forms OL 237, OL 238 and OL 239, issued to the school."

This regulatory text is current and has not been shown to be superseded —
I found no amendment or repeal of §340.27 in this research.

**What OL 237/238/239 actually correspond to, resolved this session (not
resolved in the prior report):**

- Fetching the DMV's own certificate-ORDER form (**OL 400**, "DMV Licensed
  Driving School, Driving School Certificate ... Order Form") in two
  different-dated uploads produced two different certificate lists in the
  form's own title:
  - **2020 upload** (`dmv.ca.gov/portal/uploads/2020/04/ol400.pdf`): title
    reads "...Driving School Certificate **DL 400B, DL 400 C, OL 238**,
    and OL 800 Order Form." Body text also references **OL 237** and
    **OL 237A**.
  - **2025 upload** (`dmv.ca.gov/portal/uploads/2025/04/OL-400-R6-2014-ASB-WWW.pdf`):
    title reads "...Driving School Certificate **DL 400B, DL 400C,
    DL 400D**, and OL 800 Order Form."
- Reading these together: in 2020, the order form named **DL 400B** and
  **DL 400C** as already-current numbers, alongside **OL 238** as a
  still-separate, not-yet-renumbered certificate. By 2025, **DL 400D**
  appears in the same slot **OL 238** occupied in 2020. The most defensible
  reading is that **OL 238 (behind-the-wheel completion) was renumbered to
  DL 400D between 2020 and 2025**, while DL 400B/DL 400C (classroom /
  non-classroom driver education) were already current in 2020 and did not
  change.
- **I could not fetch clean, extractable body text from either OL 400 PDF**
  (both returned as encoded binary streams to the fetch tool used this
  session) — this reading is built from the two forms' **titles/metadata**
  across two dated versions, corroborated by the DMV's current
  occupational-licensing forms index page (`dmv.ca.gov/portal/occupational-licensing-forms/`),
  which lists neither OL 237, OL 238, OL 239, DL 400B, DL 400C, nor DL 400D
  as a directly downloadable form (these are apparently order-only /
  controlled certificate stock, not self-service PDFs) — consistent with,
  not contradicting, the picture above.

**OL 214 — a fourth, distinct form, confirmed real:** "OL 214, Certificate
Issuance Log." Per its own document description (partially extracted from
metadata): "Record only one type of certificate on this sheet. Each
certificate must be logged when issued." This is a generic accounting log
usable for whichever certificate type a school is logging — it is the
practical implementation of §340.27's "held accountable... logged in
numerical sequence" requirement, alongside the certificate-specific
**DL 803** log discussed in item 5 below.

**What our export should reference:** **DL 400B / DL 400C / DL 400D**, not
OL 237/238/239. Reasoning: DL 400B/C/D are what currently appears on the
DMV's own live certificate-order form (2025 version) and is what DMV's
public-facing driving-school-owner materials describe when discussing
certificates by name (confirmed in the prior report's research: DMV's own
driver-training-schools page describes "Certificate of Completion of
Driver Education" and "Certificate of Completion of Driver Training"
without a form number, consistent with DL 400B/C and DL 400D respectively).
§340.27's OL-numbered text is the regulatory citation to name if a
compliance officer wants the Title 13 CCR section, but the physical/live
form your export should reference by number is DL 400B/C/D. **Confidence:
well-supported by convergent evidence across two independently dated DMV
documents and the current forms index; not a single authoritative document
stating the correspondence outright — still short of certain.**

## 2. Vehicle safety inspection form number and the "annual" claim

**Verdict: OL 221A is confirmed as the current, correct form number.
"Annual" is NOT confirmed against primary statutory text — it appears only
in secondary sources, and my own direct reading of VC §11103 and §11109
(done in the prior report, re-checked this session) does not contain the
word "annual" or a fixed calendar interval.**

- **OL 221A** — "Safety Inspection Report Vehicle Used for Instruction" —
  confirmed present on the DMV's current occupational-licensing forms
  index (`dmv.ca.gov/portal/occupational-licensing-forms/`) and on the
  Driving School Owner License page's form list, alongside its motorcycle
  counterpart **OL 221M** ("Safety Inspection Report Motorcycle Used for
  Instruction" — note: OL 221M, not "OL 211" as one secondary search
  result mislabeled it; OL 211 is actually the *Driving School Operator
  License Renewal Application*, a completely different form — this is a
  real error I caught and corrected mid-research, not present in either
  summary but worth flagging since it's the kind of mix-up this
  verification process exists to catch).
- **Regulatory basis for the inspection itself: Title 13 CCR §340.30**
  ("Equipment"), directly quoted in the prior report: a mechanical-safety
  inspection certificate "shall be submitted" before initial licensure and
  at renewal, and for passenger vehicles **the certificate is valid for
  120 days**. This is the actual governing interval — **120 days per
  certificate**, submitted at each licensure/renewal cycle, not a
  standing "once a year" requirement. A school renewing more frequently
  than 120-day cycles, or needing to demonstrate ongoing compliance
  between renewals, would need fresh certificates more often than
  annually; a school on a longer renewal cycle would need one at
  renewal regardless of a calendar year having passed.
- The word "annual" that appeared in secondary search-result summaries
  (attributed loosely to "CVC §§11103 and 11109") is **not supported** by
  the actual text of either section as I fetched and quoted them directly
  in the prior report: §11109 is one sentence about maintaining safe
  mechanical condition "at all times," with no interval; §11103 is about
  liability insurance minimums and a 30-day cancellation-notice rule, not
  inspection timing at all.
- **Conclusion: label the "annual" characterization UNVERIFIED / likely
  imprecise.** The confirmed, citable interval is **120 days per
  inspection certificate** under 13 CCR §340.30, tied to the
  licensure/renewal cycle rather than a fixed calendar year.

## 3. Student date of birth: is it a §11108 requirement?

**Verdict: No. The second AI's summary was WRONG on this point, and I have
now directly re-confirmed it twice (once in the prior report, once again
this session against a different mirror of the statute).**

I fetched a full, complete reproduction of VC §11108's text a second time
this session (via california.public.law, an independent mirror) and
searched it explicitly for "date of birth" and "birthdate." **Neither
phrase appears anywhere in the section.** §11108's nine required fields
are: school name/address/license number; student name and address;
instruction permit or driver's license number; permit issue date;
instructor name and license number; instruction type and date; time per
instruction type; total hours; total cost. Date of birth is not among
them.

**Where DOB IS actually required, correctly identified in the prior
report and reconfirmed here:** Title 13 CCR §344.16(a)(1), the **student
license application** (form OL 801) — an applicant must state their "true
full name, birthdate, mailing address, residence address and telephone
number." This is a different document from the §11108 instruction record:
it's the application for the instruction permit itself, filed only by
schools authorized to issue student licenses under Article 4.6's Student
Licenses subarticle (13 CCR §344.x).

**Practical conclusion:** DOB should be captured (we already do —
`students.date_of_birth`) because it's required on the student license
*application*, and because California driver-licensing law generally turns
on age (VC §12814.6's minor-vs-adult distinctions, already governing our
`hours_required`/track logic per CLAUDE.md's `students.email` nullable
rule tied to 18+). But **do not cite VC §11108 as the source of the DOB
requirement in the export or in any compliance-facing documentation** — cite
13 CCR §344.16 instead. Citing the wrong section is exactly the kind of
error that undermines credibility with an actual DMV inspector.

## 4. Financial records: contracts, itemized statements, receipts

**Verdict: I found NO Vehicle Code or Title 13 CCR provision specifically
requiring a driving school to retain a signed contract, an itemized
statement, or receipts as freestanding required records, distinct from
what VC §11108(i) already requires ("the total cost to the student of the
instruction"). This is a genuine gap in available primary-source
authority, not a confirmed absence — flagged accordingly below — but it is
NOT something I can cite a specific section for, and neither summary
(the second AI's or mine) should claim one exists.**

What I directly checked and can report as negative findings:

- **13 CCR §344.28** ("Fees and Purchasing," governing what a school may
  charge for the $2 student-license fee and how licenses are purchased
  from DMV) — directly fetched and quoted: contains **no** provision about
  financial recordkeeping, accounting, or documentation requirements for
  the school's own charges to students.
- **13 CCR §340.13** (surety bond requirements) — directly fetched and
  quoted: requires the $10,000 bond (form OL 218) to protect against
  "fraud or... fraudulent representation that will cause a monetary loss,"
  but does **not** specify what financial records the school must keep to
  substantiate a bond claim, or reference contracts/itemized
  statements/receipts by name.
- No section titled anything like "Financial Records," "Contracts," or
  "Itemized Statements" turned up anywhere in the Article 4.6 table of
  contents I compiled in the prior report (§340.00 through §342.05, plus
  the §344.x Student Licenses subarticle) or in this session's additional
  searching (§344.20, §344.22, §344.28, §344.34 checked directly or via
  search).

**What IS confirmed, and is the actual governing content requirement:**
VC §11108(i) — "the total cost to the student of the instruction" — is a
real, mandatory field, already directly quoted in the prior report. This
is a *content* requirement on the existing instruction record, not a
separate contracts/receipts recordkeeping regime.

**This directly matters for the no-show-fee architecture question you
raised.** Per `backend/database/migrations/015_add_fee_flags.sql`'s own
documented design intent (quoted from the migration file's header
comment): `fee_flags` is "a flag on the student recording amount and
reason — never a payment record, never revenue," deliberately isolated
from `payments`/earnings queries, and only becomes a real financial
transaction (a `payments` row) if and when actually collected
(`fee_flags.status = 'paid'`, linked via `paid_payment_id`).

Given that VC §11108(i)'s confirmed requirement is "the total cost to the
student **of the instruction**" — i.e., what the student was charged for
the training itself — an **outstanding, unpaid, or waived no-show fee is
not "cost of instruction"** and its exclusion from the §11108(i) figure
looks correct under a plain reading of the statute's own words. A no-show
fee that has actually been **paid** (status = `'paid'`, with a real
`payments` row) is a different question — at that point real money changed
hands for something adjacent to instruction, and whether it belongs in a
DMV-facing "total cost" figure is a policy judgment call, not something
the statute's nine words resolve for us. **I am not making that call here
— flagging it as a decision the export design needs to make explicitly,
not something either AI's summary should have silently assumed either
way.**

**Separately, our `payments`/`invoices` tables already capture real
transaction-level financial data** (`payments.date`, `amount`,
`payment_method`, `status`, `related_lesson_ids`, `receipt_sent`,
`receipt_url`; `invoices.invoice_number`, `issue_date`, `subtotal`,
`tax_amount`, `total_amount`, `amount_paid`, `balance_due`) — this is good
practice and happens to exceed the confirmed §11108(i) minimum
(a single "total cost" figure), but it is not itself required by any
specific "financial records" provision I could locate. Do not represent
to a customer or auditor that a specific Title 13 CCR section mandates
retaining itemized invoices or receipts — the honest citation is
§11108(i)'s bare "total cost" requirement, nothing more granular found.

## 5. Certificate inventory: numerical sequence + issued/unused/voided reconciliation

**Verdict: CONFIRMED, directly quoted, and more thoroughly specified this
session than in the prior report.**

Title 13 CCR §340.27(a), already quoted in the prior report:

> "Each driving school shall be held accountable for any Certificate of
> Completion, forms OL 237, OL 238 and OL 239, issued to the school."

And from the prior report's summary of the same section: certificates
"documented in numerical sequence with the number of the certificate, the
full name of the student, and the date the certificate was issued."

**This session adds a directly-relevant, more specific companion form,
confirmed via search-result summary of its DMV description (not a clean
full-text fetch, but corroborated across two independent search results
describing the same content):** **DL 803**, "DE/DT [Driver Education /
Driver Training] Completion Certificate Log." Per its DMV description: "A
completed DE/DT Completion Certificate Log, DL 803, shall be submitted
along with the school's requisition for driver instruction forms" — i.e.
before DMV will issue MORE certificate stock to a school, the school must
account for what it already has. This is the direct, practical
implementation of a reconcile-before-reorder cycle. Its described columns
include certificate control number, student full name/address/birthdate,
date issued, and student license number, and its description explicitly
covers **voided and/or mutilated certificates**, plus **lost or stolen
certificate notification**, both required to be mailed to "Department of
Motor Vehicles Occupational Licensing Branch, MS L224, P.O. Box 932342,
Sacramento, CA 94232-3420."

**Important scope correction, discovered only this session:** DL 803 also
carries a "SECONDARY SCHOOL NAME" and "CDS NUMBER (if available)" field —
CDS being the California Department of Education's School Code, used by
**public/private secondary schools** running Education-Code driver-ed
programs, a different regulatory track (their certificates are numbered
**DL 387 / DL 387A / DL 387B**, a *third*, entirely separate certificate
family from both OL 237/238/239 and DL 400B/C/D). DL 803 appears to be a
**shared log form** usable by either track — the CDS field is marked
optional/"if available" precisely because a licensed driving school (our
business, VC §11100+ track) would leave it blank, while a school district
would fill it in. **This is a genuine new finding this session: do not
conflate DL 387-series certificates (school districts) with DL 400-series
certificates (licensed driving schools like Budget Drive's tenants) — they
are different programs under different legal authority, even though they
share a log-form template.**

**Reconciliation requirement, stated plainly:** yes, confirmed —
§340.27's "held accountable," combined with §344.30's identical
numerical-sequence-plus-void/lost/stolen-reporting language for student
licenses (already quoted in full in the prior report) and DL 803's
described "submit before reordering" mechanic, together establish a real,
citable obligation: **every certificate number issued to the school must
be tracked through to one of three outcomes — issued (with student name +
date), voided, or reported lost/stolen — with none left unaccounted for.**
"Unused" (never issued, still in stock) is implicitly the fourth bucket
that must reconcile against the numbered range the school was originally
sent.

---

## Field-mapping report

Every confirmed requirement below, cross-referenced against what Budget
Drive's schema captures today (`backend/database/migrations/`). ✅ = fully
captured, ⚠️ = partially captured / structural gap, ❌ = not captured.

| # | Confirmed requirement | Primary source | Budget Drive today | Status |
|---|---|---|---|---|
| 1 | School name, address, license number | VC §11108(a) | `tenants`/`tenant_settings` (business_name, address fields) — not a `students`-row field, correctly so; confirm populated per tenant | ✅ (verify population) |
| 2 | Student full name and address | VC §11108(b) | `students.full_name`/`first_name`/`last_name`/`middle_name`; `students.address`, `address_line1/2`, `city`, `state`, `zip_code` | ✅ |
| 3 | Instruction permit number or driver's license number | VC §11108(c) | `students.learner_permit_number` | ✅ |
| 4 | Instruction permit issue date | VC §11108(d) | `students.learner_permit_issue_date` | ✅ |
| 5 | Instructor name **and instructor's license number**, per instruction event | VC §11108(e) | `lessons.instructor_id` → live FK join to `instructors.instructor_license_number` — **not snapshotted at lesson time** | ⚠️ **Structural gap, unchanged from prior report.** If an instructor's license number changes or the instructor row is edited/deleted, historical lesson records lose the point-in-time-accurate value §11108(e) requires. |
| 6 | Instruction type and date | VC §11108(f) | `lessons.lesson_type` (`behind_wheel`/`classroom`/`road_test_prep`), `lessons.date` | ✅ |
| 7 | Time devoted to each instruction type | VC §11108(g) | `lessons.duration`, `start_time`/`end_time` | ✅ |
| 8 | Total hours of instruction | VC §11108(h) | `students.total_hours_completed` (aggregate); summable from `lessons` | ✅ |
| 9 | Total cost to student **of the instruction** | VC §11108(i) | `lessons.cost` per lesson; `students.total_paid`/`outstanding_balance` aggregate | ✅ — but see the no-show-fee scoping question in item 4 above; a deliberate decision, not a schema gap |
| 10 | Applicant/student date of birth | 13 CCR §344.16(a)(1) — **not** VC §11108, per item 3 above | `students.date_of_birth` | ✅ (cite the correct section) |
| 11 | Certificate: number, student name, issue date, logged in numerical sequence | 13 CCR §340.27; DL 803 | `certificates.certificate_number`, `certificate_number` sequencing not enforced at the DB level (no unique-per-tenant sequential constraint observed), `certificates.student_id`, `certificates.issue_date` | ⚠️ Fields exist; **no confirmed mechanism enforcing/tracking numerical-sequence integrity or reconciling issued vs. voided vs. lost/stolen** — see item 5 above. Worth a deliberate design decision, not assumed solved by the existing columns. |
| 12 | Certificate type distinguishing driver-ed vs. behind-the-wheel vs. enrollment-in-progress | 13 CCR §340.27 (OL 237/238/239); current form set is DL 400B/C/D per item 1 above | `certificates.certificate_type` CHECK constraint: `completion`, `achievement`, `hours_milestone`, `test_passed` | ❌ **Does not map onto the regulatory distinction.** None of the four existing values correspond to "classroom driver ed" vs. "behind-the-wheel" vs. "enrollment/in-progress." A deliberate mapping or new enum values would be needed before the export could correctly label a certificate the way DMV's own forms do. |
| 13 | Certificate voided/lost/stolen tracking | 13 CCR §340.27; DL 803 (described) | No dedicated status field on `certificates` for void/lost/stolen (only implicit — a row either exists or doesn't) | ❌ Not captured. |
| 14 | Vehicle safety inspection certificate, valid 120 days, submitted at licensure/renewal | 13 CCR §340.30; form OL 221A | `vehicles.dmv_inspection_date`, `dmv_inspection_expiration` | ✅ Fields exist and align with the concept; **no confirmed enforcement of the specific 120-day validity window** in the schema (a CHECK or application-level validation is a separate, deliberate decision) |
| 15 | Vehicle liability insurance, $150k/$300k/$50k minimums, insurer notice-of-cancellation | VC §11103 | `vehicles.insurance_provider`, `insurance_policy_number`, `insurance_expiration` | ✅ Fields exist; coverage-minimum amounts are not themselves stored (not necessarily needed — the certificate itself, not our DB, is the compliance artifact) |
| 16 | Vehicles maintained in safe mechanical condition at all times | VC §11109 | `vehicles.status` (`active`/`maintenance`/`inactive`/`retired`), `vehicle_maintenance` table | ✅ Reasonable operational alignment; VC §11109 imposes an ongoing standard, not a specific record — nothing further to map |
| 17 | Instructor license valid 3 years from issuance | VC §11105.1 | `instructors.instructor_license_expiration` | ✅ |
| 18 | Instructor continuing education (18 hrs/3 yrs, or 2-semester-unit course/2 yrs) for renewal-without-exam | 13 CCR §342.05 | `instructor_certifications` table exists (`certification_type`, `issue_date`, `expiration_date`, `issuing_authority`) but nothing currently populates it for this specific purpose | ⚠️ Table exists, unused for this purpose — a business-process gap, not a schema gap |
| 19 | Contracts / itemized statements / receipts as a standalone required record | **No primary source found** — see item 4 above | `invoices`, `payments.receipt_url`/`receipt_sent` | N/A — exceeds any confirmed requirement; do not claim a specific citation mandates this |
| 20 | Guardian identity as a driving-school-retained record | **No primary source found** — reconfirmed, unchanged from prior report | `guardians`, `student_guardians` | N/A — exceeds any confirmed requirement; good operational practice, not DMV-mandated |
| 21 | Retention floor: 3 years (instruction records) / 3 years from issuance (student license records) | VC §11108; 13 CCR §344.32 | No `students`/`lessons`/`certificates` retention-floor enforcement observed (no archive/purge logic yet — consistent with this being research-only, no code written) | ⚠️ Design question for a future session, not evaluated against code here |
| 22 | Surrender of records to DMV on business closure | 13 CCR §344.30(b) | No closure/surrender workflow exists | ⚠️ Design question for a future session |

### What changed from the prior report

- **Corrected/sharpened, not reversed:** the OL↔DL certificate
  correspondence (item 1) — now supported by two independently dated DMV
  documents rather than one ambiguous title, and refined to distinguish
  DL 400B/C (already current in 2020) from OL 238→DL 400D (renumbered
  sometime between 2020 and 2025).
- **New finding, not in the prior report:** the DL 387-series certificate
  family belongs to public/private secondary schools (Education Code
  track), a different program from Budget Drive's licensed-driving-school
  (Vehicle Code) track — DL 803's shared log form should not be read as
  implying our business needs a CDS number.
- **New finding, not in the prior report:** OL 211 is the *Driving School
  Operator License Renewal Application*, not "Safety Inspection Report for
  Motorcycle" as one secondary source mislabeled it — that form is
  actually **OL 221M**. Caught and corrected during this verification
  pass.
- **Corrected the "annual" inspection claim** (item 2) — the actual
  confirmed interval is 120 days per certificate, tied to licensure/renewal,
  not a calendar year.
- **Confirmed by direct re-check, not new:** DOB is not in VC §11108 (item
  3) — the prior report already had this right; this session re-verified
  it against an independent source rather than taking it on faith.
- **New, explicit non-finding:** no financial-records/contracts/itemized-
  statement provision exists in the sections checked (item 4) — the prior
  report did not address this question at all; this is new negative
  evidence, not a reversal.

---

### Additional sources cited (beyond `ca-dmv-recordkeeping.md`)

- [Cal. Vehicle Code §11108 (california.public.law mirror, used for independent re-verification of the DOB question)](https://california.public.law/codes/ca_veh_code_section_11108)
- [Cal. Code Regs. tit. 13, §344.28 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-344.28)
- [Cal. Code Regs. tit. 13, §340.13 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-340.13)
- [California DMV — Occupational Licensing Forms index](https://www.dmv.ca.gov/portal/occupational-licensing-forms/)
- [California DMV — Driving School Owner License page (form list)](https://www.dmv.ca.gov/portal/vehicle-industry-services/occupational-licensing/occupational-licenses/driving-school/driving-school-owner-license/)
- [California DMV — OL 400 order form, 2025 revision](https://www.dmv.ca.gov/portal/uploads/2025/04/OL-400-R6-2014-ASB-WWW.pdf) — title metadata only, body text did not extract
- [California DMV — OL 400 order form, 2020 upload](https://www.dmv.ca.gov/portal/uploads/2020/04/ol400.pdf) — title metadata only, body text did not extract
- [California DMV — OL 214 Certificate Issuance Log](https://www.dmv.ca.gov/portal/uploads/2020/05/ol214.pdf) — title/description metadata only
- [California DMV — DL 803 DE/DT Completion Certificate Log, 2020 upload](https://www.dmv.ca.gov/portal/uploads/2020/04/dl803.pdf) — title/description metadata only
- [California DMV — DL 803, 2025 upload](https://www.dmv.ca.gov/portal/uploads/2025/05/DL-803-R5-2010-ASB-WWW.pdf) — referenced via search-result description, not independently fetched with clean text this session
