// Core API Types matching backend schema

import type { UserRole } from './roles';
export type { UserRole } from './roles';

export type TenantType = 'school' | 'independent';

export interface Tenant {
  id: string;
  businessName: string;
  subdomain: string;
  tenantType: TenantType;
  planTier: 'basic' | 'pro' | 'enterprise';
  status: 'active' | 'suspended' | 'trial';
  trialEndsAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// User account (can belong to multiple tenants)
export interface User {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  profilePhotoUrl?: string;
  status: 'active' | 'suspended' | 'pending_verification';
  emailVerified: boolean;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// User's membership in a tenant (for account switching)
export interface UserTenantMembership {
  id: string;
  userId: string;
  tenantId: string;
  role: UserRole;
  instructorId?: string;
  status: 'active' | 'suspended' | 'invited' | 'declined';
  isDefaultTenant: boolean;
  lastAccessedAt?: Date;
  // Joined fields for display
  tenantName?: string;
  tenantSlug?: string;
  tenantType?: TenantType;
  businessName?: string;
  logoUrl?: string;
  primaryColor?: string;
}

// Tenant-timezone-resolved "now" - the ONLY source of "today"/current-time/
// week/month boundaries anywhere in the frontend. Never derive any of these
// from the browser's own Date/Intl; render this value instead (see
// docs/ARCHITECTURE.md §7).
export interface TenantNow {
  timezone: string;
  today: string;       // YYYY-MM-DD
  tomorrow: string;     // YYYY-MM-DD
  currentTime: string;  // HH:MM
  weekStart: string;    // YYYY-MM-DD, Sunday-start
  weekEnd: string;      // YYYY-MM-DD, weekStart + 6
  monthBoundaries: { start: string; end: string };
}

export interface TenantSettings {
  id: string;
  tenantId: string;
  // Present once TenantContext's first fetch of GET /tenant/settings
  // resolves - null only during that brief pre-hydration window.
  tenantNow?: TenantNow;

  // Business identity
  businessName?: string;
  businessTagline?: string;
  // DMV-issued driving school license number - Phase 1 of the
  // compliance-records arc (docs/compliance-records-build-plan.md).
  // Nullable: not every tenant has one on file yet.
  licenseNumber?: string;
  logoUrl?: string;

  // Colors
  primaryColor: string;

  // Contact
  supportEmail?: string;
  supportPhone?: string;
  websiteUrl?: string;

  // Address
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  country?: string;

  // Localization
  // null until an admin has explicitly saved one - the Settings page uses
  // this to decide whether to offer the browser-detected zone as a
  // suggestion. Never fall back to the browser's zone for anything other
  // than that suggestion; all real date/time display already comes
  // pre-resolved from the backend regardless of this value.
  timezone: string | null;
  currency: string;
  language: string;

  // Defaults
  defaultHoursRequired: number;
  standardLessonLengthMinutes: number;
  defaultLessonCost: number;
  maxLessonsPerStudentPerDay: number;
  // Per-lesson BTW discount for a student with a completed INTERNAL
  // driver_education enrollment (never an externally-completed one).
  deDiscountAmount?: number;
  // Mirrors defaultHoursRequired but for driver_education (California
  // classroom DE is 30 hours) - vestigial for display only, DE completion
  // is never gated on this value.
  defaultDeHoursRequired?: number;
  // Driver Education is billed as one flat course fee at enrollment, not
  // per-lesson like BTW - prefills the cost field wherever a DE enrollment
  // is created (StudentModal's creation-time toggle, EnrollmentSubPanel's
  // add-enrollment flow), same "prefill only, editable" relationship
  // defaultLessonCost has to a lesson's cost.
  defaultDeClassroomCost?: number;
  defaultDeOnlineCost?: number;
  // Phase 4 archive trigger's BTW fallback: days of no lesson activity
  // (since the enrollment's most recent lesson, or completed_at if none)
  // before a completed BTW student with no permit on file becomes
  // archive-eligible. Editable in Settings' Training Defaults section.
  archiveInactivityGraceDays?: number;

  // Lesson Review & Cancellation Policy
  lessonCompletionMode: 'manual' | 'auto';
  cancellationFeeAmount: number;
  cancellationFeeWindowHours: number;
  cancellationFeePayee: 'instructor' | 'school';

  // Approvals (§73): may staff issue DMV certificates themselves (and
  // approve ones prepared for review)? Owner-only; off by default.
  staffCanIssueCertificates?: boolean;

  // The server's BSV_ENABLED, not the school's to set (§23): utils/bsv.ts.
  bsvEnabled?: boolean;

  // Feature flags
  enableBlockchain?: boolean;
  enableBlockchainPayments: boolean;
  enableGoogleCalendar: boolean;
  enableCertificates: boolean;
  enableFollowUpTracker: boolean;
  enableMultiPayment?: boolean;
  enableStudentPortal?: boolean;
  enableInstructorPortal?: boolean;
  enableSmsNotifications?: boolean;
  enableEmailNotifications?: boolean;
  // Off by default. Gates the Classroom nav page and driver_education's
  // classroom delivery mode (Phase 3 of the compliance-records arc).
  enableDriverEducation?: boolean;

  // Onboarding wizard resumability (migration 006) - null until the
  // first-login wizard reaches its final step or is explicitly left via
  // "finish later". A tenant created by the operator's bootstrap script,
  // or that existed before this column was added, has this set already
  // and is never redirected into the wizard. Deliberately never read by
  // the Dashboard's getting-started checklist, which stays derived from
  // real counts instead.
  onboardingCompletedAt?: string | null;

  createdAt: Date;
  updatedAt: Date;
}

// Single source of truth for student progress - computed backend-side by
// studentProgressService.computeStudentProgress. The frontend never
// recomputes this; it only renders displayLabel/percentComplete/track.
export type ProgressTrack = 'hours' | 'lessons' | 'completed';

export interface StudentProgress {
  track: ProgressTrack;
  hoursCompleted?: number;
  hoursRequired?: number;
  hoursScheduled?: number;
  // How many of hoursCompleted came from another school (§123). Hours track only.
  hoursElsewhere?: number;
  // Hours track only (docs/ARCHITECTURE.md §122), never below 0. The lessons are
  // the hours in lessons of the school's standard length, rounded up.
  hoursToDo?: number;
  hoursToBook?: number;
  lessonsToDo?: number;
  lessonsToBook?: number;
  // The same in lessons of the length that was asked for (§128); only then.
  lessonsToBookOfLength?: number;
  lessonsCompleted?: number;
  // Lessons track only: what happens to be booked, twice.
  lessonsBooked?: number;
  lessonsRequired?: number;
  lessonsPercent?: number;
  completedAt?: string | null;
  completionReason?: string | null;
  displayLabel: string;
  percentComplete: number;
  needsDateOfBirth: boolean;
}

/** What a ring is drawn from. */
export type RingProgress = Pick<
  StudentProgress,
  'track' | 'hoursCompleted' | 'hoursRequired' | 'lessonsCompleted' | 'lessonsToDo' | 'lessonsRequired' | 'percentComplete'
>;

/** One of a student's three badges (docs/ARCHITECTURE.md §122): all the server says about it. */
export interface StudentBadge {
  badge: 'mile_one' | 'cali_cruiser' | 'golden_ticket';
  earned: boolean;
  /** The school's day, YYYY-MM-DD. null: not earned, or it can't be known. */
  earnedOn: string | null;
  /**
   * Of the next one the number of lessons; `completion`: with the program, not
   * with lessons; `later`: after the next one. null: earned, or the program is over.
   */
  toGo: number | 'completion' | 'later' | null;
}

export interface EarnedBadge {
  badge: StudentBadge['badge'];
  how: 'first_lesson' | 'second_lesson' | 'half_hours' | 'all_hours' | 'program';
}

/** What marking a lesson or a program completed earned: `badges` beside `data` in that answer, and only when there are any. */
export interface BadgesEarned {
  studentId: string;
  firstName: string;
  /** null when the program isn't counted in hours. */
  hoursRequired: number | null;
  badges: EarnedBadge[];
  /** null: nobody to text, or no number. */
  textTo: { who: 'student' | 'guardian'; firstName: string | null; phone: string } | null;
}

/** Whom marking a lesson completed left ready to finish behind the wheel, by the server's rule (§108): `ready` beside `data`, for the office only. */
export interface ReadyToFinish {
  studentId: string;
  firstName: string;
  fullName: string;
  enrollmentId: string;
  hoursRequired: number;
}

// A student as an INSTRUCTOR sees one (§72) - the backend's whitelist
// (backend/src/utils/instructorStudentView.ts), for the students they teach
// or taught in the last 12 months (§28) only. No email, date of birth, home address (unless it is the pickup),
// permit number, office note or money.
export type InstructorPermitStatus = 'none' | 'valid' | 'expiring' | 'expired';
export interface InstructorStudent {
  id: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  pickupAddress: { line1: string | null; line2: string | null; city: string | null; state: string | null; zipCode: string | null } | null;
  permitStatus: InstructorPermitStatus | null; // null when contactOpen is false
  permitExpiration: string | null; // YYYY-MM-DD
  isMinor: boolean | null; // null = no date of birth on file
  primaryGuardian: { firstName: string | null; lastName: string | null; phone: string | null } | null;
  progress: StudentProgress | null;
  activeEnrollment: { id: string; programType: string; status: string } | null;
  /** They finished, and have extra lessons now (§135). */
  extraLessons?: boolean;
  enrollments: { id: string; studentId: string | null; programType: string; status: string; assignedInstructorId: string | null; progress: StudentProgress | null }[];
  // The last completed lesson's after-lesson note (school-local date); of a
  // past student only the instructor's own.
  lastLessonNote: { date: string; note: string } | null;
  /** YYYY-MM-DD of the last driving lesson this instructor taught them. */
  lastLessonWithYou: string | null;
  /** false: more than 90 days ago, so the server sent no phone, guardian, pickup address or permit. */
  contactOpen: boolean;
}

export interface Student {
  id: string;
  tenantId: string;
  fullName: string;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  email?: string; // Required for adults (18+ by dateOfBirth); optional for minors, whose guardian's email is the contact
  phone?: string | null; // Student phone (optional - Parent/Guardian can be primary contact)
  dateOfBirth?: Date;
  address?: string; // Legacy combined address field
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  // Distinct pickup location (migration 022) - when
  // pickupAddressDifferentFromHome is false, the booking wizard falls back
  // to the home address fields above, same as before this feature existed.
  pickupAddressDifferentFromHome?: boolean;
  pickupAddressLine1?: string | null;
  pickupAddressLine2?: string | null;
  pickupCity?: string | null;
  pickupState?: string | null;
  pickupZipCode?: string | null;
  emergencyContactFirstName?: string; // Parent/Guardian first name
  emergencyContactLastName?: string; // Parent/Guardian last name
  emergencyContactPhone?: string; // Parent/Guardian phone
  emergencyContact2FirstName?: string; // Secondary contact first name
  emergencyContact2LastName?: string; // Secondary contact last name
  emergencyContact2Phone?: string; // Secondary contact phone
  learnerPermitNumber?: string;
  learnerPermitIssueDate?: Date;
  learnerPermitExpiration?: Date;
  // Program state (hoursRequired/status/completed*/trackOverride/
  // licenseType/enrollmentDate/assignedInstructorId/payment fields) moved
  // to Enrollment - a person may have more than one program. progress/
  // needsGuardian/enrollments are attached by the backend's read paths,
  // not stored columns.
  progress?: StudentProgress; // Derived from this student's active driver_training enrollment
  needsGuardian?: boolean; // Attached by the backend - true only for minors with zero linked guardians
  enrollments?: Enrollment[]; // Attached on the student detail response - all of this person's enrollments
  // Small, explicit lifecycle view of the active driver_training
  // enrollment, attached on every list/detail read alongside `progress`.
  // Deliberately not flattened onto Student (recreates the person-vs-program
  // ambiguity this refactor removes) and deliberately separate from
  // `progress` (a computed hours/lessons view, not a grab-bag). null means
  // no active driver_training enrollment right now - handle it explicitly.
  activeEnrollment?: ActiveEnrollmentSummary | null;
  /**
   * Extra lessons of a student who finished behind the wheel are running
   * (docs/ARCHITECTURE.md §135). `activeEnrollment` and `progress` stay the
   * finished program's; this is the program beside it.
   */
  extraLessons?: { enrollmentId: string } | null;
  /** What a lesson booked now would be, by the server's rule (§135). Not for an instructor. */
  lessonBooking?: LessonBooking;
  // This student's driver_education enrollment (at most one, ever),
  // attached alongside activeEnrollment on every list/detail read - lets
  // the Students page distinguish "no BTW enrollment" from "DE student,
  // never touched BTW" instead of assuming every student is a BTW
  // student. null means no DE enrollment exists.
  deEnrollment?: DeEnrollmentSummary | null;
  // "Enroll in BTW" eligibility signal (soft guidance, not a hard gate) -
  // true when this student has a COMPLETED driver_education enrollment
  // with us. Attached only on the single-student detail read, not the
  // list.
  hasCompletedInternalDe?: boolean;
  // Derived (not stored) payment summary for the active driver_training
  // enrollment - mirrors `progress`'s shape/rationale, computed fresh from
  // payments.amount each read. Undefined (not null) when there's no active
  // enrollment to derive it from, matching `progress`'s own convention.
  paymentSummary?: EnrollmentPaymentSummary;
  lastContactedAt?: Date;  // Timestamp of last contact attempt for follow-up
  notes?: string;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  createdAt: Date;
  updatedAt: Date;

  // Derived (not stored) - attached by the backend's read paths, same
  // convention as progress/needsGuardian/activeEnrollment above.
  hasOutstandingFee?: boolean;
  outstandingFeeAmount?: number;
  // What each of those fees is for ('no_show'), one per fee.
  outstandingFeeReasons?: string[];
  // Whose each of them is: the instructor's name, or null for the school's.
  outstandingFeeOwedTo?: (string | null)[];
  // This minor's primary linked guardian, for the Contact column's
  // guardian-contact fallback and the clickable-guardian-name display.
  // undefined for adults and for minors with zero linked guardians.
  primaryGuardian?: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    phone: string | null;
  };

  // Archive (Phase 4 of docs/compliance-records-build-plan.md) - a soft,
  // reversible flag. null/false means active/working. Excluded from
  // GET /students' default list but never from GET /students/:id or
  // GET /search/people - archived means "out of the daily working view,"
  // never "hidden" or "deleted."
  archivedAt?: string | null;
  archivedBy?: string | null;
  // No-PII seal hash - see backend studentService.archiveStudent. Always
  // null until archived; left in place across a restore.
  archiveHash?: string | null;
  archiveLedgerTxid?: string | null;
  // "Hold active" override - excludes this student from the archive
  // worklist with no auto-expiry, reviewed via the Archive page's "Held"
  // tab rather than a timer.
  archiveHeld?: boolean;
  archiveHoldReason?: string | null;
  archiveHeldAt?: string | null;
  archiveHeldBy?: string | null;

  // Drop student (docs/ARCHITECTURE.md §67; internally "close-out"): the
  // latest drop record, attached only while the student has no active
  // enrollment (a student dropped and later re-enrolled is no longer
  // "dropped"). null/absent otherwise.
  closeOut?: StudentCloseOutSummary | null;
  // Drop student (§67) can run right now - resolved server-side with the
  // same rule the server enforces. Show the action only when true.
  closeOutAvailable?: boolean;
  // Active / Dropped / Completed / Archived - resolved server-side (one
  // rule for the list filter, its counts and the record).
  lifecycleStatus?: StudentLifecycleStatus;
  // Write off can run (status rule only: Dropped or Completed, not
  // archived). The Balance box also needs balance.owed > 0.
  writeOffAvailable?: boolean;
  // The Balance box: the student's whole money position from the ONE
  // shared balance calculation. Absent for instructors.
  balance?: StudentBalance;
}

export type StudentLifecycleStatus = 'active' | 'dropped' | 'completed' | 'archived';

export interface StudentBalance {
  owed: number;
  credit: number;
  // Some enrollment's cost can't be worked out yet.
  unknown: boolean;
  // Any payment or write-off on record - the Balance box shows only then.
  hasMoneyHistory: boolean;
}

export interface StudentCloseOutSummary {
  id: string;
  reasonCode: string;
  note: string | null;
  // School-local YYYY-MM-DD, resolved server-side - render, never convert.
  closedOnDate: string;
  closedByName: string | null;
  lessonsCancelled: number;
  amountWrittenOff: number;
  amountKeptOwed: number;
  archived: boolean;
}

// =====================================================
// ENROLLMENT TYPES
// =====================================================

export type ProgramType = 'driver_education' | 'driver_training';

export interface EnrollmentPaymentSummary {
  totalPaid: number;
  outstandingBalance: number | null; // null when totalCost is not computable (no override, no lessons yet)
  // 'written_off': nothing left to collect because the rest was written off
  // (Balance box, §67).
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'overdue' | 'unknown' | 'written_off';
  // Overpayment, surfaced instead of hidden (payments-phase1) - same null
  // convention as outstandingBalance. At most one of
  // outstandingBalance/creditBalance is ever positive at once.
  creditBalance: number | null;
  // Written off minus reversed (§67). outstanding = max(0, cost - paid -
  // writtenOff); a write-off never creates credit. Optional so older
  // fixtures without it read as 0.
  writtenOff?: number;
}

/**
 * What a new lesson would be booked on (§135). `extra`: the student finished, so it is
 * an extra lesson. `enrollmentId`: whose numbers to ask the payment status for.
 * `reason`: no lesson can be booked, in words for the office; null when it can.
 */
export interface LessonBooking {
  extra: boolean;
  enrollmentId: string | null;
  reason: string | null;
}

// Small, explicit lifecycle view attached to Student.activeEnrollment - just
// the fields studentStatus.ts needs to compute a workflow status, not the
// full Enrollment shape.
export interface ActiveEnrollmentSummary {
  id: string;
  programType: ProgramType;
  status: 'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn';
  enrollmentDate: Date;
  completed: boolean;
  completionReason: string | null;
  withdrawnReason: string | null;
  // Payments-adjustments: drives the "On a payment arrangement" badge in
  // PaymentHistoryModal's header. Optional (not every ActiveEnrollmentSummary
  // fixture across this codebase needs to care about it) - treat a
  // missing value the same as null (unset).
  paymentArrangementSetAt?: string | null;
  paymentArrangementSetBy?: string | null;
  paymentArrangementSetByName?: string | null;
  paymentArrangementNote?: string | null;
  // This enrollment's hours required - fills Edit Student's Training Hours
  // box (§87). Optional for fixtures; progress.hoursRequired is the fallback.
  hoursRequired?: number;
}

// Program-aware Students list: a student's driver_education enrollment
// summary, batch-attached alongside activeEnrollment - mirrors the
// backend's DeEnrollmentSummary exactly. classroomAttendance is the SAME
// attendance-derived source EnrollmentSubPanel already reads, never a
// second completion calculation.
export interface DeEnrollmentSummary {
  id: string;
  status: 'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn';
  completed: boolean;
  deDeliveryMode: 'classroom' | 'online' | null;
  manualCompletedHours: number | null;
  classroomAttendance?: { attendedCurriculumDays: number[]; isComplete: boolean };
  cohortName: string | null;
  // A completed DE enrollment whose student was a minor AS OF completion
  // (not today) with no certificate recorded yet - same eligibility check
  // certificateService.getAwaitingCertificateWorklist already runs,
  // batched onto the list here instead of a second worklist call. Always
  // false for a non-completed enrollment.
  awaitingCertificate: boolean;
}

/** What the office has seen as proof of hours at another school (§123). */
export type ProofKind = 'transcript' | 'letter' | 'other';

/** Driving hours a student did at another school. Never changed, only marked removed. */
export interface OtherSchoolHours {
  id: string;
  schoolName: string;
  hours: number;
  /** YYYY-MM-DD, as written on the proof. */
  proofDate: string;
  proofKind: ProofKind;
  addedAt: string;
  addedByName: string | null;
  removedAt: string | null;
  removedByName: string | null;
}

export interface Enrollment {
  id: string;
  tenantId: string;
  studentId: string;
  programType: ProgramType;
  /** Extra lessons after a finished program (§135): no hours, no certificate, and it ends by itself. */
  isExtra?: boolean;
  status: 'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn';
  enrollmentDate: Date;
  hoursRequired: number;
  trackOverride: 'hours' | 'lessons' | null;
  assignedInstructorId: string | null;
  licenseType: 'car' | 'motorcycle' | 'commercial';
  totalCost: number | null;

  completed: boolean;
  completedAt: Date | null;
  completedBy: string | null;
  completionReason: string | null;

  reopenedAt: Date | null;
  reopenedBy: string | null;
  reopenedReason: string | null;

  withdrawnAt: Date | null;
  withdrawnBy: string | null;
  withdrawnReason: string | null;

  externalDeCompleted: boolean;
  externalDeCompletedDate: Date | null;
  externalDeProvider: string | null;

  manualCompletedHours: number | null;

  // Hours from another school, the removed ones too, in the order they were added (§123).
  otherSchoolHours?: OtherSchoolHours[];

  // driver_education only: which DMV form this enrollment resolves to.
  // Null on driver_training rows and on driver_education rows created
  // before Phase 3.
  deDeliveryMode: 'classroom' | 'online' | null;

  completionHash: string | null;
  ledgerTxid: string | null;

  // Payment arrangement marker (payments-adjustments) - owner/admin-set,
  // informational only. Null means unset (the common case).
  paymentArrangementSetAt: string | null;
  paymentArrangementSetBy: string | null;
  paymentArrangementNote: string | null;

  progress?: StudentProgress;
  paymentSummary?: EnrollmentPaymentSummary;
  certificateExists?: boolean;
  // Was this person a minor AS OF this enrollment's completion date (not
  // today) - resolved server-side (tenant-timezone-aware); the frontend
  // never computes this boundary itself. False for a non-completed
  // enrollment.
  wasMinorAtCompletion?: boolean;
  // classroom driver_education only: which curriculum days (1-4) have been
  // attended, ACROSS ANY cohort. Undefined for driver_training and online
  // driver_education.
  classroomAttendance?: { attendedCurriculumDays: number[]; isComplete: boolean };
  // The school's calendar day of completedAt (YYYY-MM-DD), resolved by the
  // server; null when there is none. Sent by GET /students/:id/enrollments.
  // Use it as sent - never derive a day from completedAt in the browser.
  completionDate?: string | null;

  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// GUARDIAN TYPES
// =====================================================

export interface Guardian {
  id: string;
  tenantId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// A guardian search result with disambiguating context - who they're
// already linked to - so a human can tell two same-name guardians apart
// before deciding to link one (Constraint B: matching never links).
export interface GuardianCandidate extends Guardian {
  linkedStudentNames: string[];
}

export type GuardianRelationship = 'mother' | 'father' | 'grandparent' | 'legal_guardian' | 'other';

export interface StudentGuardianLink {
  id: string;
  tenantId: string;
  studentId: string;
  guardianId: string;
  relationship: GuardianRelationship | null;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

// Guardian/Student fields flattened with the join row's relationship/
// isPrimary, matching GET /students/:id/guardians and
// GET /guardians/:id/students' exact return shape.
export type LinkedGuardian = Guardian & { relationship: GuardianRelationship | null; isPrimary: boolean };
export type LinkedStudent = Student & { relationship: GuardianRelationship | null; isPrimary: boolean };

export interface CreateGuardianInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
}

/** A change to a student: only what changed, and null to empty it. */
export type StudentChanges = { [K in keyof CreateStudentInput]?: CreateStudentInput[K] | null };
export type GuardianChanges = { [K in keyof CreateGuardianInput]?: string | null };

export interface PersonSearchResult {
  type: 'student' | 'guardian';
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  // Archived students still surface in search results, fully present,
  // just tagged - archived never means "lost." Always null for a guardian.
  archivedAt: string | null;
}

export interface Instructor {
  id: string;
  tenantId: string;
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth?: Date;
  address?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  // Driving School Instructor License (CA DMV) - the instructing credential,
  // not a driver's license. drivers_license_number/Expiration also exist on
  // the DB row but are intentionally not exposed here yet (see
  // docs/BLUEPRINTS.md).
  instructorLicenseNumber?: string;
  instructorLicenseExpiration?: Date;
  // Driver education classroom teacher - a DIFFERENT credential from the
  // BTW instructor license above (Phase 3).
  isDeTeacher?: boolean;
  deCredentialNumber?: string;
  deCredentialExpiration?: Date;
  certifications?: string[];
  employmentType: 'w2_employee' | 'independent_contractor';
  hireDate: Date;
  terminationDate?: Date;
  status: 'active' | 'on_leave' | 'terminated';
  hourlyRate?: number;
  googleCalendarId?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Vehicle {
  id: string;
  tenantId: string;
  ownershipType: 'school_owned' | 'instructor_owned' | 'leased';
  ownerInstructorId?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  licensePlate?: string | null;
  vin?: string;
  color?: string;
  registrationExpiration?: Date | null;
  insuranceProvider?: string;
  insurancePolicyNumber?: string;
  insuranceExpiration?: Date | null;
  currentMileage: number;
  status: 'active' | 'maintenance' | 'retired';
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface Lesson {
  id: string;
  tenantId: string;
  studentId: string;
  // The student's full name only, when the backend list endpoint joined
  // students for it. Prefer this over a roster-array lookup - a roster
  // fetch (instructor's active roster, or a paginated students list) may
  // not include this lesson's student (reassigned, completed, covering
  // instructor, or outside the page), while this is always present.
  studentName?: string;
  enrollmentId: string; // The student's driver_training enrollment this lesson belongs to
  /** One of the extra lessons after a finished program (§135). */
  isExtra?: boolean;
  instructorId: string;
  // Only from GET /lessons/search: also there for an instructor who has left.
  instructorName?: string;
  vehicleId: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  duration: number;
  lessonNumber?: number | null;
  // A new one is always behind_wheel; the others are on older lessons (§119).
  lessonType: 'behind_wheel' | 'classroom' | 'road_test_prep';
  // The server's answer (§121): false on an older lesson of another kind.
  countsAsDriving?: boolean;
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show';
  // Why it was cancelled (§71), on a cancelled lesson; null when no reason
  // was given (office cancels, lessons cancelled before reasons existed).
  cancelReason?: 'student_requested' | 'instructor_or_school' | null;
  cost: number;
  // Set at booking time when the student had a completed INTERNAL
  // driver_education enrollment; the amount already subtracted from
  // cost, kept for auditability.
  deDiscountApplied?: number | null;
  pickupAddress?: string | null;
  skillsPracticed?: string[] | null;
  studentPerformance?: string;
  instructorRating?: number;
  // The office's booking note (office -> instructor).
  notes?: string;
  // The instructor's after-lesson note (§72) - written only by the lesson's
  // instructor, on completion and for 7 days after. Never the booking note.
  instructorNote?: string | null;
  instructorNoteUpdatedAt?: string | null;
  // On the instructor's own lesson list: can the note still be written?
  // Decided server-side in the school's time zone.
  instructorNoteEditable?: boolean;
  // Only in an instructor's own lesson list (§28): who they can call about this
  // lesson. null once it is cancelled, or its note can't be edited any more.
  // `guardian` is only there for a student under 18.
  contact?: {
    studentPhone: string | null;
    guardian: { firstName: string | null; lastName: string | null; phone: string | null } | null;
  } | null;
  // With it, and null when it is: the student's last note and hours, also of a
  // student this instructor only covers for.
  training?: {
    progress: RingProgress | null;
    lastLessonNote: { date: string; note: string } | null;
  } | null;
  completionVerified: boolean;
  googleCalendarEventId?: string;
  bsvRecordHash?: string | null;
  codaRowId?: string | null;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// The real payment_method CHECK constraint (backend/database/migrations/
// 001_baseline.sql, widened additively by 030_widen_payment_method_check.sql)
// - matches backend/src/types/index.ts's Payment.paymentMethod exactly.
export type PaymentMethod = 'bsv' | 'mnee' | 'stripe_card' | 'paypal' | 'cash' | 'check' | 'debit' | 'credit' | 'venmo' | 'zelle';

// payment-form-v2: powers the Take a payment form's quick-amount chips.
// null on any field means "nothing to show" (no chip rendered) - never 0
// used as a stand-in for "not applicable."
export interface PaymentQuickAmounts {
  nextLesson: { amount: number; date: string } | null;
  scheduledLessons: { amount: number; count: number } | null;
  completedUnpaidLessons: { amount: number; count: number } | null;
  remainingCourse: number | null;
}

// payment-form-v2: result of GET /payments/student/:id/duplicate-check
export interface DuplicatePaymentCheck {
  isDuplicate: boolean;
  amount: number | null;
}

/** What a no-show or late-cancellation fee is for. */
export type FeeKind = 'no_show' | 'late_cancellation';

export interface Payment {
  id: string;
  tenantId: string;
  studentId: string;
  enrollmentId: string; // The enrollment this payment was recorded against
  amount: number;
  paymentMethod: PaymentMethod;
  // Backend's payment_type column is a plain varchar, not a CHECK-
  // constrained enum - this union is a label-map convenience
  // (PaymentHistoryModal's getPaymentTypeLabel), not an exhaustive or
  // enforced list. A value outside it still round-trips fine as a string.
  paymentType: string;
  // The fee it paid, which is no lesson money (§67); null for lessons or a course.
  feeKind?: FeeKind | null;
  date: Date;
  status: 'pending' | 'confirmed' | 'failed' | 'refunded';
  confirmationDate?: Date;
  bsvTransactionId?: string;
  stripePaymentIntentId?: string;
  paypalOrderId?: string;
  notes?: string;
  // Free-text reference for a manually-recorded payment - e.g. a Square
  // receipt number, a check number, the last 4 digits of a card.
  referenceNumber?: string | null;
  // Attached only by getByStudent (a plain additive JOIN column, payments-
  // phase1) - "what this payment applied to," at the program level only.
  // Never a specific lesson - see docs/ARCHITECTURE.md's payments-phase1
  // section for why a cheap, reliable per-lesson link doesn't exist today.
  programType?: ProgramType;
  createdAt: Date;
  updatedAt: Date;

  // Payments-adjustments: attached only by getByStudent (the payment
  // history endpoint) - empty array / full amount / 'paid' for a payment
  // with no refund or void against it, which renders exactly as it did
  // before this phase.
  adjustments?: PaymentAdjustment[];
  netPaid?: number;
  displayStatus?: 'paid' | 'partly_refunded' | 'refunded' | 'voided';
  // Payments-list-and-history-ux: attached only by getByStudent.
  // createdByName is the staff user who recorded this payment.
  // balanceAfter is the student's combined outstanding balance right
  // after this payment, computed server-side in chronological order -
  // null only when not computable (same convention as
  // paymentSummary.outstandingBalance elsewhere).
  createdByName?: string | null;
  balanceAfter?: number | null;
}

export type AdjustmentReasonCode =
  | 'duplicate_payment'
  | 'entered_in_error'
  | 'wrong_student'
  | 'lesson_cancelled'
  | 'overpaid'
  | 'student_withdrew'
  | 'other';

export interface PaymentAdjustment {
  id: string;
  tenantId: string;
  paymentId: string;
  adjustmentType: 'refund' | 'void';
  amount: number;
  reasonCode: AdjustmentReasonCode;
  note: string | null;
  // How a refund went back (migration 011). null for voids and for refunds
  // recorded before the method was captured ("Method not recorded").
  refundMethod?: string | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: Date;
  // payments-dates-and-cards: the adjustment's created_at resolved to the
  // tenant's OWN school-local calendar date (YYYY-MM-DD), computed
  // server-side in SQL - render this directly for display; never derive
  // a date from createdAt with new Date(...) on the frontend, which
  // would read the browser's own local timezone instead of the tenant's.
  createdAtDateLocal: string;
  // Payments-list-and-history-ux, item 9: the running balance right after
  // THIS adjustment event, same figure/convention as Payment.balanceAfter.
  balanceAfter?: number | null;
}

export interface PaymentArrangement {
  enrollmentId: string;
  setAt: string;
  setBy: string | null;
  setByName: string | null;
  note: string | null;
}

/**
 * GET /enrollments/:id/payment-status for a lesson of a given price: the numbers
 * the booking form shows (docs/ARCHITECTURE.md §127). It never blocks a booking.
 */
export interface PaymentStatus {
  covered: boolean;
  hasPaymentArrangement: boolean;
  /** What the lesson will really cost, after the driver education discount. */
  price: number;
  discount: number;
  /** Credit on the program now. */
  credit: number;
  /** What is owed on the program once the lesson is booked. */
  owedAfter: number;
  /** The smaller of price and owedAfter. */
  dueForLesson: number;
  /** What is paid above this stays as credit. More than owedAfter only after a write-off. */
  creditAbove: number;
  /**
   * Only when it was asked for several lessons (§128). `price` and `discount` are
   * then of one lesson; owedAfter, dueForLesson, creditAbove and covered of all.
   */
  count?: number;
  /** What is due when only the first of them is booked. */
  dueForFirst?: number;
}

// =====================================================
// PAYMENTS PHASE 1 - REPORTING TYPES (additive, read-only)
// =====================================================

export interface CollectedByMethod {
  paymentMethod: string;
  amount: number;
  count: number;
}

export interface PaymentPeriodSummary {
  // Both null for all time.
  start: string | null;
  end: string | null;
  collected: { amount: number; count: number };
  refunded: { amount: number; count: number };
  net: number;
  outstanding: number; // point-in-time, not period-scoped
  paidNotYetScheduled: number; // point-in-time, not period-scoped
  collectedByMethod: CollectedByMethod[];
}

export interface WhoOwesYouRow {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  amountOwed: number;
  oldestUnpaidLessonDate: string;
  ageBucket: '0-30' | '31-60' | '61+';
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
  // Payments-adjustments: when set, show an amber "Payment arrangement"
  // badge instead of the red age-bucket badge for this row.
  paymentArrangement: { setAt: string; setByName: string | null; note: string | null } | null;
  // §67: the drop reason when this student was dropped owing - the row
  // reads "Dropped - owes $X".
  closeOutReasonCode?: string | null;
  // The student's whole remaining balance (every enrollment) - what a
  // write-off covers.
  studentAmountOwed?: number;
  // Drop student / Write off can run for this student now - resolved
  // server-side with the rules the server enforces.
  closeOutAvailable?: boolean;
  writeOffAvailable?: boolean;
}

// GET /payments/credits-to-refund (§67): students holding credit, any
// status, with the payments each enrollment's credit can be refunded from.
export interface CreditToRefundPayment {
  paymentId: string;
  date: string; // school-local YYYY-MM-DD
  paymentMethod: string;
  amount: number;
  alreadyRefunded: number;
  remaining: number;
}

export interface CreditToRefundEnrollment {
  enrollmentId: string;
  programType: ProgramType;
  /** Extra lessons after finishing (§135). */
  isExtra?: boolean;
  credit: number;
  payments: CreditToRefundPayment[]; // newest first
}

export interface CreditToRefundRow {
  studentId: string;
  studentName: string;
  lifecycleStatus: StudentLifecycleStatus;
  credit: number;
  enrollments: CreditToRefundEnrollment[];
}

// The Payments page (docs/ARCHITECTURE.md §136). Days are the school's own YYYY-MM-DD, times its HH:MM.
/** One line of the list of payments: what came in, or a refund or void on the day it was made. */
export interface PaymentLine {
  id: string;
  kind: 'payment' | 'refund' | 'void';
  paymentId: string;
  day: string;
  /** Null for a payment that was put in on another day than its own. */
  time: string | null;
  studentId: string;
  studentName: string;
  /** What it adds to its day, with its sign. */
  amount: number;
  /** What the line says: a pending or failed payment adds nothing to its day. */
  shownAmount: number;
  status: Payment['status'];
  method: string | null;
  reasonCode: AdjustmentReasonCode | null;
  feeKind: FeeKind | null;
  receiptNumber: string;
  byName: string | null;
  /** Of every line found on that day, also those on another page. */
  dayTotal: number;
}

interface LinkedPayment { id: string; amount: number; date: string }
/** One payment with what is on record about it. Unknown is null, never a guess. */
export interface PaymentDetails extends Omit<Payment, 'date' | 'adjustments'> {
  date: string;
  studentName: string;
  studentArchived: boolean;
  programType: ProgramType;
  receiptNumber: string;
  recordedOn: string;
  recordedAt: string;
  recordedByName: string | null;
  corrects: LinkedPayment | null;
  correctedBy: LinkedPayment | null;
  adjustments: (PaymentAdjustment & { createdAtTimeLocal: string })[];
  netPaid: number;
}

export type StudentsShown = 'all' | 'owes' | 'ahead';
export type StudentsSorted = 'owes_most' | 'name' | 'ahead_most' | 'last_paid';
export type MoneyStatus = 'paid' | 'partial' | 'unpaid' | 'written_off';
export interface StudentMoneyRow {
  studentId: string;
  studentName: string;
  lifecycleStatus: StudentLifecycleStatus;
  totalDue: number;
  paid: number;
  owes: number;
  ahead: number;
  writtenOff: number;
  status: MoneyStatus;
  /** Some program's price isn't known yet. */
  unknown: boolean;
  lastPayment: { day: string; amount: number } | null;
}

export interface NotStartedRow {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  programType: ProgramType;
  amountOwed: number;
  paid: number;
}

export interface UnpaidFeeRow {
  id: string;
  studentId: string;
  studentName: string;
  studentArchived: boolean;
  amount: number;
  kind: FeeKind;
  lessonDate: string;
  payee: 'instructor' | 'school';
  owedToId: string | null;
  owedToName: string | null;
}

export interface InstructorLessonValue {
  instructorId: string;
  instructorName: string;
  lessons: number;
  hours: number;
  lessonValue: number;
}

export interface ReceiptAdjustmentLine {
  adjustmentType: 'refund' | 'void';
  amount: number;
  reasonCode: string;
  createdAt: string;
  createdByName: string | null;
}

export interface PaymentReceiptData {
  paymentId: string;
  receiptNumber: string;
  date: string;
  studentId: string;
  studentName: string;
  amount: number;
  paymentMethod: string;
  referenceNumber: string | null;
  appliedToProgramType: string;
  // The fee it paid; null for lessons or a course.
  feeKind?: FeeKind | null;
  enrollmentTotalPaid: number;
  enrollmentOutstandingBalance: number | null;
  enrollmentCreditBalance: number | null;
  // Payments-adjustments: this payment's own refund/void lines (empty for
  // an unadjusted payment) and its net paid after them.
  adjustments: ReceiptAdjustmentLine[];
  netPaid: number;
}

export interface BlockchainTransaction {
  id: string;
  tenantId: string;
  paymentId: string;
  transactionHash: string;
  fromAddress: string;
  toAddress: string;
  amount: number;
  currency: 'BSV' | 'MNEE';
  confirmations: number;
  blockHeight?: number;
  timestamp: Date;
  status: 'pending' | 'confirmed' | 'failed';
  createdAt: Date;
  updatedAt: Date;
}

// See backend/src/types/index.ts's Certificate for the full rationale -
// this must stay field-for-field identical to what the API returns.
export interface Certificate {
  id: string;
  tenantId: string;
  enrollmentId: string | null;

  serialNumber: string;
  formType: string;
  status: 'issued' | 'void';
  voidReason: string | null;

  issueDate: Date;
  issuedByInstructorId: string | null;
  recordedBy: string | null;

  completionHash: string | null;
  ledgerTxid: string | null;

  createdAt: Date;
  updatedAt: Date;
}

// API Response Types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

/** The answer of an action that can earn a badge, and leave somebody ready to finish (docs/ARCHITECTURE.md §122). */
export interface CanEarnBadges<T> extends ApiResponse<T> {
  badges?: BadgesEarned[];
  ready?: ReadyToFinish[];
  /** Of finishing a program: it was finished before, and nothing was saved now. */
  alreadyComplete?: boolean;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// Form Input Types
export interface CreateStudentInput {
  // Required fields
  fullName: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  email?: string; // Required for adults (18+ by dateOfBirth); optional for minors

  // Contact - at least one required (student phone OR Parent/Guardian phone)
  phone?: string; // Student phone (optional - Parent/Guardian can be primary contact)
  
  // Optional fields (form order: Name → DOB → Address → Phone → Parent/Guardian → Email → Permit → Notes)
  dateOfBirth?: string;
  address?: string; // Legacy combined address field
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  pickupAddressDifferentFromHome?: boolean;
  pickupAddressLine1?: string;
  pickupAddressLine2?: string;
  pickupCity?: string;
  pickupState?: string;
  pickupZipCode?: string;

  // Parent/Guardian contact
  emergencyContactFirstName?: string; // Parent/Guardian first name
  emergencyContactLastName?: string; // Parent/Guardian last name
  emergencyContactPhone?: string; // Parent/Guardian phone
  emergencyContact2FirstName?: string; // Secondary contact first name (optional)
  emergencyContact2LastName?: string; // Secondary contact last name (optional)
  emergencyContact2Phone?: string; // Secondary contact phone (optional)
  
  // Program details (defaults applied by backend if not provided)
  hoursRequired?: number; // Default: 6 (hidden in form)
  assignedInstructorId?: string;
  
  // Learner's permit
  learnerPermitNumber?: string;
  learnerPermitIssueDate?: string;
  learnerPermitExpiration?: string;

  // Follow-up tracking
  lastContactedAt?: Date;

  notes?: string;

  // The student's first enrollment. Omitted (or driver_training) matches
  // today's default behavior exactly. driver_education creates that
  // enrollment instead of the automatic driver_training one - never both.
  initialEnrollment?:
    | { programType: 'driver_training' }
    | { programType: 'driver_education'; deDeliveryMode: 'classroom' | 'online'; totalCost?: number };
}

export type CreateStudentWithGuardianEntry =
  | { mode: 'existing'; guardianId: string; relationship?: GuardianRelationship; isPrimary?: boolean }
  | { mode: 'new'; firstName?: string; lastName?: string; email?: string; phone?: string; relationship?: GuardianRelationship; isPrimary?: boolean };

export interface CreateStudentWithGuardianInput {
  student: CreateStudentInput;
  guardians: CreateStudentWithGuardianEntry[]; // 1..N
}

export interface CreateInstructorInput {
  fullName: string;
  // Frontend-only convenience fields - instructors has no first/last/middle
  // name columns, these are joined into fullName before the API call.
  firstName?: string;
  middleName?: string;
  lastName?: string;
  email: string;
  phone: string;
  dateOfBirth?: string;
  address?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  instructorLicenseNumber?: string;
  instructorLicenseExpiration?: string;
  isDeTeacher?: boolean;
  deCredentialNumber?: string;
  deCredentialExpiration?: string;
  certifications?: string[];
  employmentType?: 'w2_employee' | 'independent_contractor';
  hireDate?: string;
  // null = "not set" (stored NULL, shown as N/A) - never $0 (§87).
  hourlyRate?: number | null;
  googleCalendarId?: string;
  notes?: string;
}

export interface CreateVehicleInput {
  ownershipType?: 'school_owned' | 'instructor_owned' | 'leased';
  // Required when ownershipType is 'instructor_owned' (checked server-side).
  ownerInstructorId?: string | null;
  make?: string;
  model?: string;
  year?: number;
  licensePlate?: string;
  vin?: string;
  color?: string;
  registrationExpiration?: string;
  insuranceProvider?: string;
  insurancePolicyNumber?: string;
  insuranceExpiration?: string;
  currentMileage?: number;
  notes?: string;
}

/** Paid while booking (docs/ARCHITECTURE.md §127). */
export interface LessonPaymentInput {
  amount: number;
  paymentMethod: PaymentMethod;
  referenceNumber: string | null;
}

/** The answer to a new lesson: with a payment, what was saved and what is owed or left after it. */
export type BookedLesson = Lesson & {
  payment?: { id: string; amount: number; paymentMethod: PaymentMethod };
  balance?: { owed: number; credit: number };
};

/** Several new lessons of one student at once (docs/ARCHITECTURE.md §128). */
export interface CreateSeveralLessonsInput {
  studentId: string;
  duration: number;
  /** Of each lesson, before any discount. */
  cost: number;
  notes: string | null;
  lessons: { date: string; startTime: string; endTime: string; instructorId: string; pickupAddress: string | null }[];
  payment?: LessonPaymentInput;
}
export interface BookedSeveral {
  /** By date and time. */
  lessons: Lesson[];
  /** Not free any more, so not booked. */
  leftOut: { date: string; startTime: string; instructorId: string; conflictType: string }[];
  payment: { id: string; amount: number; paymentMethod: PaymentMethod } | null;
  balance: { owed: number; credit: number };
  /** What stays as credit because of the ones that were left out. */
  keptAsCredit: number;
}

export interface CreateLessonInput {
  studentId: string;
  instructorId: string;
  vehicleId?: string | null;
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  lessonNumber?: number | null;
  lessonType?: Lesson['lessonType'];
  cost?: number;
  pickupAddress?: string | null;
  notes?: string;
  /** Left out: booked without a payment. */
  payment?: LessonPaymentInput;
}

export interface CreatePaymentInput {
  studentId: string;
  amount: number;
  paymentMethod?: PaymentMethod;
  paymentType?: 'lesson_payment' | 'package' | 'registration_fee' | 'late_fee' | 'refund';
  date?: string;
  status?: 'pending' | 'confirmed' | 'failed' | 'refunded';
  bsvTransactionId?: string;
  notes?: string;
  referenceNumber?: string;
}

// ===================================================================
// PHASE 4A: SCHEDULING & AVAILABILITY TYPES
// ===================================================================

export interface InstructorAvailability {
  id: string;
  tenantId: string;
  instructorId: string;
  dayOfWeek: number; // 0 = Sunday, 6 = Saturday
  startTime: string; // HH:MM format
  endTime: string; // HH:MM format
  maxStudents: number | null; // Override for max students (null = use tenant default)
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface InstructorTimeOff {
  id: string;
  tenantId: string;
  instructorId: string;
  startDate: Date;
  endDate: Date;
  startTime: string | null; // HH:MM:SS format (null = all day)
  endTime: string | null; // HH:MM:SS format (null = all day)
  reason: string;
  notes: string | null;
  isApproved: boolean;
  approvedBy: string | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LessonDurationTemplate {
  name: string;
  minutes: number;
}

// Matches backend/src/types/index.ts's SchedulingSettings and
// availabilityService.ts's transformSchedulingSettings exactly - the
// scheduling_settings table's real shape. This interface previously
// described fields the table has never had (defaultBufferMinutes,
// minimumNoticeHours, allowDoubleBooking, businessHoursStart/End), which
// forced WeeklyAvailabilityGrid.tsx and AvailabilityEditor.tsx to work
// around it with their own narrower/untyped casts instead of using this
// type directly - fixed at the source rather than adding a third workaround.
export interface SchedulingSettings {
  id: string;
  tenantId: string;
  bufferTimeBetweenLessons: number; // minutes
  bufferTimeBeforeFirstLesson: number; // minutes
  bufferTimeAfterLastLesson: number; // minutes
  minHoursAdvanceBooking: number; // hours
  maxDaysAdvanceBooking: number; // days
  defaultLessonDuration: number; // minutes (default: 120)
  defaultMaxStudentsPerDay: number; // max students per instructor per day (default: 3)
  lessonDurationTemplates: LessonDurationTemplate[];
  allowBackToBackLessons: boolean;
  defaultWorkStartTime: string; // HH:MM:SS format
  defaultWorkEndTime: string; // HH:MM:SS format
  createdAt: Date;
  updatedAt: Date;
}

export interface TimeSlot {
  date: string; // YYYY-MM-DD
  startTime: string; // ISO 8601 datetime (UTC instant) - never parse this with new Date().getHours(), use startTimeLocal
  endTime: string; // ISO 8601 datetime (UTC instant) - never parse this with new Date().getHours(), use endTimeLocal
  startTimeLocal: string; // Tenant wall-clock "HH:MM" - use directly
  endTimeLocal: string; // Tenant wall-clock "HH:MM" - use directly
  instructorId: string;
  vehicleId?: string;
  available: boolean;
  conflictReason?: string;
}

export interface SchedulingConflict {
  type: 'instructor_busy' | 'vehicle_busy' | 'student_busy' | 'outside_working_hours' | 'time_off' | 'buffer_violation' | 'capacity_reached' | 'student_daily_limit';
  message: string;
  conflictingLessonId?: string;
  timeOffId?: string;
}

export interface RankedTimeSlot extends TimeSlot {
  proximityScore: number;
  instructorName: string;
  instructorZip: string | null;
  comingFrom: 'home' | 'lesson';
  // true when this slot only appears because the search found zero
  // in-service-area results and fell back to every candidate instructor -
  // never affects sort order, only which group it renders under.
  outsideServiceArea: boolean;
}

// Form Input Types for Phase 4A
// One entry per day of week (0-6), for the weekly availability grid's
// bulk save. startTime/endTime/maxStudents are only meaningful (and only
// sent) when isActive is true.
export interface WeekDayAvailabilityInput {
  dayOfWeek: number;
  isActive: boolean;
  startTime?: string;
  endTime?: string;
  maxStudents?: number | null;
}

export interface CreateTimeOffInput {
  instructorId: string;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  reason: string;
  notes?: string;
  isApproved?: boolean;
}

export interface FindSlotsRequest {
  /** Absent: every active instructor. */
  instructorId?: string;
  startDate: string;
  endDate: string;
  duration: number;
  vehicleId?: string;
  studentId?: string;
}

export interface FindRankedSlotsRequest {
  studentId: string;
  pickupZip: string;
  duration: number;
  // Search window, as YYYY-MM-DD strings in the tenant's timezone. Both
  // optional - the backend applies its own default (tomorrow through 13
  // days later) when omitted. Counted in whole days from tenantNow.today
  // (utils/bookingTimes.ts), never from the browser's clock.
  startDate?: string;
  endDate?: string;
  instructorId?: string;
  // Rescheduling an existing lesson (SmartBookingForm's existingLesson
  // mode) - excludes that lesson's own row from the search so it never
  // shows as already-occupying its own current slot/day. Omitted for
  // every other caller (new bookings, "Book again").
  excludeLessonId?: string;
  // Lessons that are picked and not booked yet (§128): they count as booked for
  // the others. Left out, the answer is the same as ever.
  picked?: { date: string; startTime: string; endTime: string; instructorId: string; pickupAddress: string | null }[];
}

export interface FindRankedSlotsResult {
  slots: RankedTimeSlot[];
  failedInstructors: string[];
}
