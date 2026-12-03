# California DMV Recordkeeping Requirements for Licensed Driving Schools

Research report for the student archive/export feature. **Research only — no
schema or code changes are proposed here.** Every requirement below is cited
to a primary source (California Vehicle Code, Title 13 CCR, or an official
DMV publication). Where I could not confirm something against a primary
source, it is labeled **UNVERIFIED** rather than presented as fact.

Scope note: this report covers a **licensed driving school** offering
behind-the-wheel driver training under California Vehicle Code (VC) Division
5, Chapter 1 (§§11100–11114) and Title 13 California Code of Regulations
(CCR), Division 1, Chapter 1, Article 4.6. It does **not** cover Traffic
Violator Schools (VC Chapter 1.5, §§11200+; Title 13 CCR Article 4.7) — a
different license type with its own, separate recordkeeping rules (e.g. 13
CCR §345.56, §345.58) that do not apply to Budget Drive's business.

---

## 1. What student records must be retained, and for how long

**Primary statute: California Vehicle Code §11108.** Verbatim (confirmed
against leginfo.legislature.ca.gov, the official publisher):

> "Every person licensed under this chapter shall keep a record showing:
> (a) The name and address and license number of the school. (b) The name
> and address of each person given instruction. (c) The instruction permit
> number or driver's license number of every person given instruction in
> the driving of a motor vehicle... (d) The date any instruction permit was
> issued. (e) The name and instructor's license number of each instructor.
> (f) The particular type of instruction given and the date of the
> instruction. (g) The amount of time devoted to each type of instruction.
> (h) The total number of hours of instruction. (i) The total cost to the
> student of the instruction."
>
> "The records shall be retained for at least three years and shall be
> open to the inspection of the department at all reasonable times, but
> shall be only for the confidential use of the department."

**Retention period: a minimum of three years.** This is the single clearest,
most load-bearing number in this research — it recurs across multiple
independent sources:

- VC §11108: "retained for at least three years" (student instruction
  records, as quoted above).
- Title 13 CCR §344.32 (Student Licenses article): student license records
  (applications not referred to the department, copies of issued student
  licenses, and the license issuance log) "shall be retained for a minimum
  of three years from the issuance date of the student license."

Both sources independently land on **three years**, but they are not
identical: §11108 covers the school's *instruction* record (what training
was given, to whom, by whom); §344.32 covers the *student license
(instruction permit)* administrative paperwork specifically. A compliant
archive needs to satisfy both, and the safest retention floor is **three
years from the later of: last instruction date, or student license
issuance/expiration** — see the Recommendation section for how this
resolves into one rule for our schema.

**Confidentiality, not public retention:** §11108 explicitly says these
records are for the department's confidential use — this is not a
transparency/public-records obligation, it's an audit-readiness obligation.
Do not design the export as anything a student or third party could request
under a public-records theory; it exists solely to be produced to the DMV.

## 2. Required fields on a student record

Cross-referencing VC §11108 and Title 13 CCR §344.16/§344.24 (student
license application and issuance), the following fields are established by
primary source, with a citation and our current schema status against each.
(Schema references are `backend/database/migrations/001_baseline.sql`
unless noted.)

| Required field | Source | Our schema status |
|---|---|---|
| Student full name | VC §11108(b); 13 CCR §344.16(a)(1) ("true full name") | ✅ `students.full_name`, `first_name`, `last_name`, `middle_name` |
| Student address | VC §11108(b); 13 CCR §344.16(a)(1) (mailing + residence address) | ✅ `students.address`, `address_line1/2`, `city`, `state`, `zip_code` |
| Instruction permit number or driver's license number | VC §11108(c) | ✅ `students.learner_permit_number` |
| Date instruction permit was issued | VC §11108(d) | ✅ `students.learner_permit_issue_date` |
| Permit expiration | Not explicitly required by §11108, but tracked by student license content rules (13 CCR §344.24, below) | ✅ `students.learner_permit_expiration` |
| Instructor name and instructor's license number, per instruction event | VC §11108(e) | ⚠️ **Partial.** `lessons.instructor_id` links to `instructors.instructor_license_number`, but this is a live FK join, not a point-in-time snapshot — see gap analysis in §6/Recommendation. |
| Type of instruction given, and date | VC §11108(f) | ✅ `lessons.lesson_type` (`behind_wheel`/`classroom`/`road_test_prep`), `lessons.date` |
| Time devoted to each instruction type | VC §11108(g) | ✅ `lessons.duration`, `lessons.start_time`/`end_time` |
| Total hours of instruction | VC §11108(h) | ✅ `students.total_hours_completed` (aggregate) |
| Total cost to student | VC §11108(i) | ✅ `lessons.cost` per lesson; `students.total_paid`/`outstanding_balance` aggregate |
| Applicant birthdate | 13 CCR §344.16(a)(1) | ✅ `students.date_of_birth` |
| Applicant physical description | 13 CCR §344.16(a)(2) — "a brief physical description of the applicant" | ❌ **Not captured.** No field exists. This applies to the *student license application* (form OL 801), not necessarily to our own internal enrollment record — see gap note below. |

**Guardian information:** I found **no** Vehicle Code or Title 13 CCR
provision that requires a driving school itself to retain a *parent/guardian
identity record* as part of the student's driving-school file. Parent/
guardian signature requirements exist, but they attach to the DMV's own
**DL 44** (original driver license/ID application) and to the **50-hour
supervised-driving-practice certification** on the instruction permit itself
(both DMV-side documents, signed by the parent, not driving-school
recordkeeping obligations under VC §11108 or 13 CCR Article 4.6).
**UNVERIFIED as a driving-school retention requirement**: I could not find
a primary source requiring the school to keep the guardian's name/contact
info in its own files. Our `guardians`/`student_guardians` tables (added in
migrations 005/006) capture this anyway, which is good operational practice
(contacting a minor's parent, billing, consent for pickup, etc.) — it's just
not something I can cite as a DMV-mandated field.

**Certificate issuance:** covered separately in §3, since it has its own
form-numbered regime.

## 3. Prescribed forms — student records and completion certificates

There **is** a prescribed form regime, governed by Title 13 CCR §340.27
("Certificates of Completion for Minors") and §344.30 ("Forms and
Accountability").

**§340.27, quoted:**

> "(a) Each driving school shall be held accountable for any Certificate of
> Completion, forms OL 237, OL 238 and OL 239, issued to the school."
>
> "(b) Certificates of Completion shall not be issued for any minor who
> does not complete the training required by Section 12814.6(a)(4)(B)."

Each certificate issued must be logged **in numerical sequence** with the
certificate number, the student's full name, and the issue date. A student
who withdraws before completion gets "a certified copy or transcript of
his instructional record" instead of a certificate. The school must retain
"a copy or transcript of each student's record as evidence of the total
hours of training" received.

**The three certificate types (per §340.27 and confirmed by DMV form
inventory search results):**

- **OL 237** — Certificate of Completion of Driver Education (classroom).
- **OL 238** — Certificate of Completion of Behind-the-Wheel Training.
- **OL 239** — Enrollment Certificate (issued mid-program, not on
  completion).

**A second, distinct-looking naming scheme also exists on the DMV's current
form site:** DL 400B (Certificate of Completion of Driver Education), DL
400C (Certificate of Completion of Non-Classroom/online Driver Education),
DL 400D (Certificate of Completion of Behind-the-Wheel Training), ordered
via form **OL 400**. Based on an archived version of the OL 400 order
form's own title (which named the certificates it orders as "DL-400B,
DL-400C, OL-238, and OL-800" in one revision, versus "DL-400B, DL-400C,
DL-400D, and OL-800" in the current revision), these appear to be **the
same physical certificates under two form-numbering generations** — the
regulation text (13 CCR §340.27) still cites the older OL 237/238/239
numbers, while the DMV's current printed certificate stock uses DL
400B/C/D. **I was not able to fetch a single authoritative document that
explicitly states "OL 238 = DL 400D"** (the DMV's own PDFs for these forms
did not extract as readable text via the tools available this session).
Treat the OL↔DL correspondence as **highly probable but not independently
confirmed** — worth a direct call to DMV Occupational Licensing (the number
in DMV's own materials is (916) 229-3126) to nail down before this becomes
load-bearing for any customer-facing claim.

**Student license itself (the instruction permit our school would issue, if
authorized to do so):** 13 CCR §344.24 specifies its required content:

> unique preprinted number; limitations on duration/use; issuance and
> expiration date; "the licensee's full name, birthdate and residence
> address"; the licensee's signature; the driving school's name and license
> number; and the name and signature of the authorized driving school
> employee issuing it.

The student license is produced in **four copies**: original retained by
the school, one kept in business records, one forwarded to DMV Sacramento
within 10 working days, one given to the student as a receipt (13 CCR
§344.24). The application for it is **form OL 801**, and its issuance is
logged on the **Student License Issuance Log, form OL 803** (13 CCR
§344.30(a)(1)), in numerical sequence, recording the license number, the
licensee's full name, and the date issued.

**Bottom line on "is there a prescribed format we must match":** yes, for
completion certificates and student licenses specifically — DMV issues the
physical/numbered forms and prescribes exactly what must be logged about
each one. There is **no** equivalent prescribed *export file format* (no
CSV/XML/PDF layout spec) for the underlying instructional records under
§11108 — that requirement is about *content* (the 9 fields listed in §1),
not a specific file format. **UNVERIFIED**: I found no DMV publication
prescribing a digital export/interchange format for driving-school records;
if DMV has ever issued such guidance it did not surface in this research.

## 4. Instructor and vehicle records

**Instructors — statute and regulation both apply:**

- VC §11105.1: instructor licenses are "valid for three years from the
  date issued unless canceled, suspended, or revoked."
- Title 13 CCR §342.05 ("Continuing Professional Education"): to renew
  without a written exam, an instructor must complete either a 2-semester-
  unit college course within 2 years, or 18 hours of approved
  courses/seminars within the preceding 3 years. The regulation does not
  specify what documentation form is required — it only says DMV will
  "accept evidence of completion" — so the retention *format* for this is
  **UNVERIFIED**, only the existence of the requirement is confirmed.
- VC §11108(e): every lesson record must carry the instructor's name and
  instructor's license number (see §1/§2 above — this is the strongest,
  most directly-cited instructor-record requirement, and it's a
  per-instruction-event requirement, not a standalone instructor-file
  requirement).

I found **no** Title 13 CCR section specifically titled "instructor
employment records" analogous to §344.32's student-license-records rule.
The instructor-facing obligations I found are all either (a) licensing
eligibility rules (VC §11105.1, §11107 — who can be an instructor, grounds
for denial) or (b) the per-lesson attribution requirement in §11108(e).
**Label this a genuine gap in what I could find, not a confirmed absence** —
it is possible a dedicated instructor-recordkeeping provision exists
elsewhere in Title 13 CCR that this session's search did not surface.

Our schema already tracks more than the confirmed minimum: `instructors`
has `instructor_license_number`/`instructor_license_expiration` and
`drivers_license_number`/`drivers_license_expiration` as first-class
columns, and a separate `instructor_certifications` table (with
`certification_type`, `certification_number`, `issue_date`,
`expiration_date`, `issuing_authority`) that could hold continuing-education
evidence, though nothing currently populates it for that purpose.

**Vehicles:**

- VC §11109: "Every licensee... shall maintain all vehicles used in driver
  training in safe mechanical condition at all times."
- VC §11103: requires liability insurance on instruction vehicles —
  $150,000/$300,000/$50,000 coverage — with a certificate filed with DMV,
  cancelable only on 30 days' written notice to the department.
- Title 13 CCR §340.30 ("Equipment"): a mechanical-safety inspection
  certificate must be submitted before initial licensure and at renewal;
  for passenger vehicles the certificate is valid **120 days**, performed by
  a Bureau of Automotive Repair–licensed inspector or facility. (Commercial
  power-unit tractors have a separate 90-day CHP-certified inspection
  regime under CHP form 407B — not relevant to a standard driving school's
  passenger vehicles.)
- Dual brake control: found via secondary sources attributing this to VC
  §11102, describing a required "additional functional foot brake affixed
  to the right side of the front floor." **I was not able to independently
  fetch and quote §11102's primary text this session to confirm this
  exact wording — label the dual-brake requirement's exact statutory
  wording UNVERIFIED, though its existence as a real, well-known California
  driving-school requirement is not in serious doubt.**

Our schema already captures more than the confirmed minimum here too:
`vehicles.registration_expiration`, `insurance_provider`,
`insurance_policy_number`, `insurance_expiration`, `dmv_inspection_date`,
`dmv_inspection_expiration`, and `has_dual_controls` are all first-class
columns — these line up well with §11103/§11109/§340.30 even though I
could not verify every field name against regulation text verbatim (the
regulations describe the *requirement*, not a specific field-naming
scheme — that's ours to design, and it already anticipates the right
concepts).

## 5. What an inspector typically requests, and in what form

**What I can confirm:** VC §11108 gives DMV a standing right to inspect the
required student/instruction records "at all reasonable times" during
business hours, for its own confidential use. Title 13 CCR §344.32 grants
the same inspection right specifically over student license records. Title
13 CCR §340.30 requires the mechanical-safety certificate to be *submitted*
to DMV (not merely retained for inspection) before licensure/renewal.

**What I could not confirm:** I found no official DMV publication (bulletin,
inspector's manual, or public-facing checklist) describing a driving-school
audit/inspection *procedure* — what an investigator physically asks to see,
in what order, or in what medium (paper binder vs. digital export accepted).
DMV's Occupational Licensing division phone number ((916) 229-3126) surfaced
repeatedly as the practical point of contact for procedural questions like
this, but I have no primary-source document describing audit mechanics.
**Label this entire subsection UNVERIFIED beyond the statutory inspection
rights already cited in §1 and §4.** I explicitly did not find, and am not
inventing, a described audit checklist, a typical sampling method, or a
stated preference for paper vs. digital records.

One adjacent, confirmed fact worth carrying into any export design
regardless: **13 CCR §345.90-equivalent complaint/cessation infrastructure
exists** — a "Driving School and Traffic Violator School Complaint Form
(OL 620)" is a real DMV form, meaning DMV does run a complaint-driven review
process alongside any proactive audit, and a complaint could trigger a
records request outside of a scheduled inspection. This is circumstantial,
not something I can cite a specific procedural rule for.

## 6. Retention rules that constrain deletion

This is the most important section for "archive" vs. "purge" design.

**Confirmed: a minimum three-year floor exists, and it is not
optional.** VC §11108 and 13 CCR §344.32 both say records "shall be
retained" for at least three years — this is mandatory language, not
"should" or "may." **"Archive" can never mean "purge before three years
have elapsed"** for any record covered by §11108's nine required fields
(§1 above) or by the student-license paperwork covered by §344.32/§344.30.

**Confirmed: closure does not end the obligation, it transfers it.** Title
13 CCR §344.30(b), quoted directly: "Whenever an authorized driving school
goes out of business all student license records and any unused student
licenses shall be surrendered to the department." The obligation to
preserve the records survives the business — it converts from
"school retains and produces on request" to "school surrenders to DMV."
This means our archive/export design should assume records may need to be
handed to DMV wholesale, not just queried piecemeal.

**UNVERIFIED, flagged specifically because an earlier-stage secondary
source claimed it and I could not confirm it against primary text:** a
claim surfaced during research that closing/suspending schools must
surrender records to DMV "within three business days." I was able to
directly quote VC §11108's full text from the official legislative source
and that specific "three business days" clause is **not present** in it.
It may exist in a different Vehicis Code section, in Title 13 CCR outside
what I searched, or the claim may be inaccurate. **Do not rely on the
"3 business days" figure — use it only if independently reconfirmed.**
The §344.30(b) surrender-on-closure obligation itself is solid; its exact
timing window is not.

**Is there a maximum retention / a mandatory-deletion trigger?** I found
**no** provision requiring deletion after some period — every retention
rule found in this research is a *floor* ("at least," "a minimum of"),
never a ceiling. There is no California DMV rule found in this research
that would force us to delete a student's record once three years have
passed; it only means three years is the earliest point at which deletion
*could* become permissible under this specific regulatory scheme (subject
to whatever other legal holds may apply — payment/tax records, litigation
holds, etc. are outside this report's scope and were not researched).

**Practical implication for "archive":** given a three-year floor with no
ceiling and a closure-triggers-surrender rule, "archive" should be
understood as *move to cold storage / remove from active operational
views*, never as *delete*, for any record within the three-year window.
Whether records older than three years may ever be purged is a business/
legal-risk decision outside the scope of DMV recordkeeping rules alone
(other retention regimes — e.g. general business/tax record retention,
or a minor's records under separate rules — were not researched here and
could extend the floor further; do not treat three years as a green light
to purge without separately confirming no other law applies).

---

## Recommendation

**What the export should contain**, mapped to the confirmed VC §11108
fields (§1/§2 above), per student:

1. School identity: name, address, DMV driving-school license number
   (school-level metadata, not currently a `students` column — lives on
   `tenants`/`tenant_settings`; confirm it's actually populated per tenant
   before relying on it in the export).
2. Student name and address — **have it** (`students.full_name`/
   `address*`).
3. Student instruction permit number or driver's license number —
   **have it** (`students.learner_permit_number`).
4. Instruction permit issue date — **have it**
   (`students.learner_permit_issue_date`).
5. Per-lesson: instructor name **and instructor's license number as of
   that lesson date**, type of instruction, date, and duration — **partially
   have it**. We have `lessons.instructor_id` (FK) and `lessons.lesson_type`/
   `date`/`duration`, but the instructor's *license number* is only
   retrievable by joining to the instructor's **current** row. If an
   instructor's license number ever changes (renewal issuing a new number,
   not just a new expiration date — unconfirmed whether CA DMV does this,
   but the schema doesn't protect against it either way) or an instructor
   record is edited/deleted after the lesson, the historical lesson record
   would silently point at the wrong or missing license number. **This is
   the single most consequential gap for VC §11108(e) compliance** — the
   export needs the instructor's license number *snapshotted at lesson
   time*, not joined live.
6. Total hours of instruction — **have it** (`students.total_hours_completed`,
   or summable from `lessons`).
7. Total cost to student — **have it** (`lessons.cost` per row;
   `students.total_paid`/`outstanding_balance` aggregate).
8. Certificate of completion data — **partially have it.** `certificates`
   has `certificate_number`, `issue_date`, `certificate_type`,
   `hours_completed` — good alignment with §340.27's numerical-sequence-log
   requirement, but `certificate_type`'s current CHECK constraint values
   (`completion`, `achievement`, `hours_milestone`, `test_passed`) don't
   map cleanly onto the regulatory distinction between OL 237 (driver ed) /
   OL 238 (behind-the-wheel) / OL 239 (enrollment-in-progress) — worth a
   deliberate mapping decision (not a schema change) when the export is
   actually built.

**What format(s):** VC §11108 and Title 13 CCR do not prescribe a specific
*digital* export file format (§3, confirmed no format spec found) — so we
are free to choose. Given the confirmed content requirements are simple,
flat, tabular data (§11108's nine fields), I'd recommend:

- A **per-student PDF or paginated document** as the primary artifact —
  something a school owner can literally hand to an inspector or print,
  matching how the regulations describe physical logs and numbered
  certificates (§340.27, §344.30). This is the artifact that most directly
  answers "produce this student's file."
- A **CSV/structured data export** as a secondary, bulk artifact — useful
  for DMV to review many students at once, and for our own internal
  archival/cold-storage move, but not a substitute for the per-student
  document since no regulation describes DMV expecting a spreadsheet.
- Do **not** invent a "certificate-shaped" PDF that mimics an OL 237/238/239
  or DL 400B/C/D layout — those are DMV's own controlled forms; an export
  that looks like one but isn't could be actively misleading in an audit.
  The export should clearly be *our own records extract*, not a facsimile
  of a DMV form.

**What we do not yet capture and should decide on deliberately** (not
implemented this session, per the no-code constraint):

- Instructor license number **as of the lesson date** (the gap above) —
  likely needs either a snapshot column on `lessons` or an append-only
  instructor-license-history table, decided later.
- A clean way to distinguish "certificate of completion" sub-types that
  maps to the regulatory OL 237/238/239 (or DL 400B/C/D) distinction, if
  the school ever becomes DMV-authorized to issue those specific numbered
  certificates itself (a separate authorization from just being a licensed
  driving school — not confirmed either way whether Budget Drive's tenants
  hold that authorization, and out of scope for this report).
- Nothing about guardians is DMV-mandated (per §2), so no action needed
  there for compliance purposes specifically — what we have is good
  operational practice, not a regulatory gap.

**What remains genuinely unverified and should not be asserted to a
customer or auditor without independent confirmation:**

- The exact OL 237/238/239 ↔ DL 400B/C/D correspondence (§3).
- The dual-brake-control statutory wording (§4).
- Any specific "X business days to surrender records on closure" figure
  (§6) — §344.30(b)'s surrender obligation itself is solid; a specific
  day-count is not.
- Any DMV-described audit/inspection *procedure* (§5) beyond the bare
  statutory inspection right.
- Whether a dedicated Title 13 CCR "instructor employment records" section
  exists beyond what was found (§4).

---

### Sources cited

- [Cal. Vehicle Code §11108 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displayText.xhtml?lawCode=VEH&division=5.&title=&part=&chapter=1.&article=)
- [Cal. Vehicle Code §11105.1 (Justia mirror)](https://law.justia.com/codes/california/2009/veh/11100-11114.html)
- [Cal. Vehicle Code §11109 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=VEH&sectionNum=11109.)
- [Cal. Vehicle Code §11103 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=VEH&sectionNum=11103.)
- [Cal. Vehicle Code §11107 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=VEH&sectionNum=11107.)
- [Cal. Vehicle Code §11113 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=VEH&sectionNum=11113.)
- [Cal. Vehicle Code §12814.6 (leginfo.legislature.ca.gov)](https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=VEH&sectionNum=12814.6.)
- [Cal. Code Regs. tit. 13, §344.32 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-344.32)
- [Cal. Code Regs. tit. 13, §344.30 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-344.30)
- [Cal. Code Regs. tit. 13, §344.24 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-344.24)
- [Cal. Code Regs. tit. 13, §344.16 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-344.16)
- [Cal. Code Regs. tit. 13, §340.27 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-340.27)
- [Cal. Code Regs. tit. 13, §340.30 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-340.30)
- [Cal. Code Regs. tit. 13, §340.45 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-340.45)
- [Cal. Code Regs. tit. 13, §342.05 (Cornell LII)](https://www.law.cornell.edu/regulations/california/13-CCR-342.05)
- [Cal. Code Regs. tit. 13, §345.56 (Cornell LII) — Traffic Violator School only, cited to show scope exclusion](https://www.law.cornell.edu/regulations/california/13-CCR-345.56)
- [Cal. Code Regs. tit. 13, §350.48 (Cornell LII) — unrelated (DMV requester-code recordkeeping), cited to show scope exclusion](https://www.law.cornell.edu/regulations/california/13-CCR-350.48)
- [California DMV — Driving School Owner License](https://www.dmv.ca.gov/portal/vehicle-industry-services/occupational-licensing/occupational-licenses/driving-school/driving-school-owner-license/)
- [California DMV — Driving School Instructor License](https://www.dmv.ca.gov/portal/vehicle-industry-services/occupational-licensing/occupational-licenses/driving-school/driving-school-instructor-license/)
- [California DMV — Driver Training Schools](https://www.dmv.ca.gov/portal/driver-education-and-safety/driver-training-schools/)
- [California DMV — OL 400 order form (certificate ordering)](https://www.dmv.ca.gov/portal/uploads/2025/04/OL-400-R6-2014-ASB-WWW.pdf) — form title/history used as circumstantial evidence for the OL↔DL certificate-numbering correspondence; content did not extract as readable text this session
- [California DMV — DL 803 completion-certificate log form](https://www.dmv.ca.gov/portal/uploads/2025/05/DL-803-R5-2010-ASB-WWW.pdf) — referenced, content did not extract as readable text this session
