/**
 * Budget Driving School - TypeScript Type Definitions
 * Complete type safety for multi-tenant driving school management
 */

import type { TimeOffReason } from '../utils/timeOffReasons';
import type { HasCar } from '../utils/bookingRules';
import type { PaymentMethod } from '../utils/paymentMethods';

export type { PaymentMethod };

// =====================================================
// TENANT SYSTEM TYPES
// =====================================================

export type TenantType = 'school' | 'independent';

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  email: string;
  phone: string | null;
  tenantType: TenantType;
  status: 'active' | 'suspended' | 'cancelled' | 'trial';
  planTier: 'basic' | 'professional' | 'enterprise';
  trialEndsAt: Date | null;
  subscriptionStartsAt: Date | null;
  subscriptionEndsAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TenantSettings {
  id: string;
  tenantId: string;

  // Branding
  businessName: string;
  businessTagline: string | null;
  // DMV-issued driving school license number (e.g. "E1234") - Phase 1 of
  // the compliance-records arc (docs/compliance-records-build-plan.md).
  // Nullable: not every tenant has one on file yet. Consumed by certificate
  // documents (Phase 2) and the archive seal hash (Phase 4).
  licenseNumber: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;

  // Contact
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  country: string;
  supportEmail: string | null;
  supportPhone: string | null;
  websiteUrl: string | null;
  businessHours: BusinessHours;

  // Features
  enableBlockchain: boolean;
  enableBlockchainPayments: boolean;
  enableGoogleCalendar: boolean;
  enableAppleCalendar: boolean;
  enableCertificates: boolean;
  enableMultiPayment: boolean;
  enableFollowUpTracker: boolean;
  enableStudentPortal: boolean;
  enableInstructorPortal: boolean;
  enableSmsNotifications: boolean;
  enableEmailNotifications: boolean;
  // Off by default. Gates the Classroom nav page and driver_education's
  // classroom delivery mode (Phase 3 of the compliance-records arc).
  enableDriverEducation: boolean;

  // Student Defaults
  defaultHoursRequired: number;
  standardLessonLengthMinutes: number;
  defaultLessonCost: number;
  maxLessonsPerStudentPerDay: number;
  // Per-lesson BTW discount for a student with a completed INTERNAL
  // driver_education enrollment (never an externally-completed one).
  // Applied automatically and authoritatively at booking time.
  deDiscountAmount: number;
  // Mirrors defaultHoursRequired's pattern but for driver_education
  // (California classroom DE is a 30-hour course). Vestigial for display -
  // DE completion is attendance-driven (classroom) or manual-hours-driven
  // (online), never gated on this value - it exists for data honesty, not
  // because anything currently reads it.
  defaultDeHoursRequired: number;
  // Driver Education is billed as ONE FLAT COURSE FEE at enrollment, not
  // per class day like BTW's per-lesson pricing - these prefill the cost
  // field wherever a DE enrollment is created, matching
  // defaultLessonCost's "prefill only, admin can override, backend still
  // validates" pattern. Classroom and online get separate defaults since
  // they're different real-world offerings.
  defaultDeClassroomCost: number;
  defaultDeOnlineCost: number;
  // Phase 4 archive trigger's BTW fallback: how many days of no lesson
  // activity (since the enrollment's most recent lesson, or since
  // completed_at if none) makes a completed BTW student archive-eligible
  // when they have no learner_permit_expiration on file to key off of
  // instead (e.g. an adult). Tenant-configurable since it's a low-stakes,
  // fully reversible threshold (restore is one click).
  archiveInactivityGraceDays: number;

  // Lesson Review & Cancellation Policy
  // 'auto' is stored but has no job behind it yet - only 'manual' review
  // (the review queue) is implemented this session.
  lessonCompletionMode: 'manual' | 'auto';
  cancellationFeeAmount: number;
  cancellationFeeWindowHours: number;
  // 'instructor' (default): the instructor collects the fee in cash: it
  // never reaches the business and must never appear in revenue/payments
  // reporting. 'school': the fee can additionally be converted into a real
  // payment record.
  cancellationFeePayee: 'instructor' | 'school';

  // §73: staff may issue (and approve prepared) certificates. Owner-only to
  // change, OFF by default (migration 015).
  staffCanIssueCertificates: boolean;

  // Localization
  // null only until an admin (or the create-tenant flow) explicitly sets
  // one - resolveTenantTimezone() (backend/src/utils/tenantTime.ts) is the
  // ONLY place this null is ever turned into a concrete zone for real date
  // math, via its documented DEFAULT_TENANT_TIMEZONE fallback.
  timezone: string | null;
  dateFormat: string;
  timeFormat: string;
  currencyCode: string;
  currencySymbol: string;
  language: string;

  // UI
  dashboardWidgets: DashboardWidget[];

  // Legal
  termsOfServiceUrl: string | null;
  privacyPolicyUrl: string | null;

  // Onboarding wizard resumability (migration 006) - nullable, set once
  // the first-login wizard reaches its final step or is explicitly left.
  // Backfilled to a non-null value for every tenant that existed before
  // this column was added, so an established school is never redirected
  // into the wizard. Deliberately NOT read by the Dashboard's
  // getting-started checklist, which stays derived from real counts.
  onboardingCompletedAt: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export interface BusinessHours {
  monday: DayHours;
  tuesday: DayHours;
  wednesday: DayHours;
  thursday: DayHours;
  friday: DayHours;
  saturday: DayHours;
  sunday: DayHours;
}

export interface DayHours {
  open: string;
  close: string;
  closed: boolean;
}

export interface DashboardWidget {
  id: string;
  order: number;
  enabled: boolean;
}

export interface TenantFullInfo extends Tenant {
  settings: TenantSettings;
}

// =====================================================
// USER & INSTRUCTOR TYPES
// =====================================================

export type UserRole = 'owner' | 'admin' | 'instructor' | 'staff' | 'viewer';

export interface User {
  id: string;
  email: string;
  fullName?: string | null;
  phone?: string | null;
  profilePhotoUrl?: string | null;
  emailVerified?: boolean;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserTenantMembership {
  id: string;
  userId: string;
  tenantId: string;
  role: UserRole;
  status: 'active' | 'invited' | 'suspended' | 'declined';
  instructorId?: string | null;
  invitedAt?: Date | null;
  acceptedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserWithMembership extends User {
  membershipId: string;
  role: UserRole;
  membershipStatus: 'active' | 'suspended' | 'invited' | 'declined';
  instructorId?: string | null;
  invitedAt?: Date | null;
  acceptedAt?: Date | null;
}

/** Somebody who is invited and has not accepted yet: these fields and no more (userService). */
export interface InvitedMember {
  id: string;
  email: string;
  role: UserRole;
  membershipId: string;
  membershipStatus: 'invited';
  instructorId: string | null;
  invitedAt: Date | null;
}

export type TeamMember = UserWithMembership | InvitedMember;

export interface CreateUserInput {
  email: string;
  fullName?: string;
  phone?: string;
  role?: UserRole;
  password?: string | null;
}

export interface UpdateMembershipInput {
  role?: UserRole;
  status?: 'active' | 'suspended' | 'invited' | 'declined';
  instructorId?: string | null;
}


export interface Instructor {
  id: string;
  tenantId: string;

  // Personal
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth: Date | null;
  address: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;

  // Employment
  employmentType: 'w2_employee' | 'independent_contractor';
  hireDate: Date;
  terminationDate: Date | null;
  status: 'active' | 'inactive' | 'on_leave' | 'terminated';

  // Licenses
  driversLicenseNumber: string | null;
  driversLicenseExpiration: Date | null;
  instructorLicenseNumber: string | null; // Driving School Instructor License (BTW credential)
  instructorLicenseExpiration: Date | null;

  // Driver education classroom teacher - a DIFFERENT credential from the
  // BTW instructor license above (Phase 3); an instructor can hold either,
  // both, or neither. No expiry-notification pipeline for this credential.
  isDeTeacher: boolean;
  deCredentialNumber: string | null;
  deCredentialExpiration: Date | null;

  // Vehicle & Mileage
  providesOwnVehicle: boolean;
  mileageReimbursementRate: number;

  // Availability
  availability: any; // JSONB
  hourlyRate: number | null;

  // Performance
  rating: number | null;
  totalLessonsTaught: number;

  // Calendar
  googleCalendarConnected: boolean;

  notes: string | null;

  // Audit trail
  createdBy: string | null; // User ID who created this record
  updatedBy: string | null; // User ID who last modified this record
  createdAt: Date;
  updatedAt: Date;
}

export interface InstructorCertification {
  id: string;
  instructorId: string;
  certificationType: 'drivers_license' | 'instructor_license' | 'cpr' | 'first_aid' | 'defensive_driving' | 'other';
  certificationNumber: string | null;
  issueDate: Date;
  expirationDate: Date;
  issuingAuthority: string | null;
  documentUrl: string | null;
  status: 'valid' | 'expired' | 'pending_renewal' | 'revoked';
  reminderSent: boolean;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// STUDENT TYPES
// =====================================================

// Single source of truth for student progress - see
// backend/src/services/studentProgressService.ts's computeStudentProgress.
// Every read path attaches this; no display surface may recompute it.
export type ProgressTrack = 'hours' | 'lessons' | 'completed';

export interface StudentProgress {
  track: ProgressTrack;
  // Hours track only: with the hours from another school (§123), and how many
  // of them those are.
  hoursCompleted?: number;
  hoursElsewhere?: number;
  hoursRequired?: number;
  hoursScheduled?: number;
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

export interface Student {
  id: string;
  tenantId: string;

  // Personal
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  middleName: string | null;
  email: string | null; // Required for adults (18+); optional for minors
  phone: string | null; // Student phone (optional - Parent/Guardian can be primary contact)
  dateOfBirth: Date | null;
  address: string; // Legacy combined address field
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  // Distinct pickup location, for when lessons should be picked up
  // somewhere other than home (added in migration 022). When
  // pickupAddressDifferentFromHome is false (the default), the booking
  // wizard falls back to the home address fields above exactly as before
  // this feature - the pickup_* columns are simply unused, not enforced
  // empty, while the toggle is off.
  pickupAddressDifferentFromHome: boolean;
  pickupAddressLine1: string | null;
  pickupAddressLine2: string | null;
  pickupCity: string | null;
  pickupState: string | null;
  pickupZipCode: string | null;
  emergencyContactFirstName: string | null; // Parent/Guardian first name
  emergencyContactLastName: string | null; // Parent/Guardian last name
  emergencyContactPhone: string | null; // Parent/Guardian phone
  emergencyContact2FirstName: string | null; // Secondary contact first name
  emergencyContact2LastName: string | null; // Secondary contact last name
  emergencyContact2Phone: string | null; // Secondary contact phone

  learnerPermitNumber: string | null;
  learnerPermitIssueDate: Date | null;
  learnerPermitExpiration: Date | null;

  // Program state (hours_required/status/completed*/track_override/license_type/
  // enrollment_date/assigned_instructor_id/total_hours_completed/payment fields)
  // moved to Enrollment - a person may have more than one program, so none of
  // that belongs here. progress/needsGuardian/enrollments are attached by
  // studentService's read paths, not stored columns.
  progress?: StudentProgress; // Derived from this student's active driver_training enrollment
  needsGuardian?: boolean; // True only for minors with zero linked guardians
  enrollments?: Enrollment[]; // Attached on getStudentById - all of this person's enrollments
  // A small, explicit view of the active driver_training enrollment's
  // lifecycle fields, attached on every list/detail read alongside
  // `progress`. Deliberately NOT flattened onto the student (that would
  // recreate the exact person-vs-program ambiguity this refactor removes)
  // and deliberately separate from `progress` (a computed hours/lessons
  // view, not a grab-bag - see progressCalculationOwnership.test.ts).
  // null means no active driver_training enrollment exists right now -
  // callers must handle that explicitly, not read through to `undefined`.
  activeEnrollment?: ActiveEnrollmentSummary | null;
  // Program-aware Students list: this student's driver_education
  // enrollment, if any - attached alongside activeEnrollment so the
  // frontend can tell "no BTW enrollment" apart from "DE student, never
  // touched BTW" instead of assuming every student is a BTW student.
  // null means no driver_education enrollment exists (not "not loaded").
  deEnrollment?: DeEnrollmentSummary | null;
  // "Enroll in BTW" eligibility signal - true if this student has a
  // COMPLETED driver_education enrollment recorded in this system
  // ("internal" - see enrollmentService.hasCompletedInternalDriverEducation
  // for the same concept, used elsewhere for the BTW discount). Attached
  // only on the single-student detail read (getStudentById), not the
  // list - soft guidance for EnrollmentSubPanel's "Enroll in BTW" action,
  // never a hard gate.
  hasCompletedInternalDe?: boolean;
  // Derived (not stored) payment summary for the active driver_training
  // enrollment - mirrors `progress`'s shape/rationale, computed fresh from
  // payments.amount each read. Undefined (not null) when there's no active
  // enrollment to derive it from, matching `progress`'s own convention.
  paymentSummary?: EnrollmentPaymentSummary;
  // The student's most recent drop (internally a "close-out",
  // docs/ARCHITECTURE.md §67), when they have one and no active enrollment
  // has started since. Lets the lists say "Dropped - owes $150".
  closeOut?: StudentCloseOutSummary | null;
  // Drop student (§67) can run for this student right now - the same rule
  // closeOutService enforces, so the UI never offers what it would refuse.
  closeOutAvailable?: boolean;
  // Active / Dropped / Completed / Archived (closeOutRecords.studentLifecycleFor).
  lifecycleStatus?: StudentLifecycleStatus;
  // Write off can run for this student (not active, not archived) - the
  // same rule POST /students/:id/write-off enforces. Whether anything is
  // owed is read from balance.
  writeOffAvailable?: boolean;
  // The Balance box (§67): owed / credit / unknown across every enrollment,
  // from balanceService. Attached by the student list and detail reads.
  balance?: StudentBalance;

  // Blockchain
  codaRowId: string | null;

  // Follow-up tracking
  lastContactedAt: Date | null;  // Timestamp of last contact attempt for follow-up

  notes: string | null;

  // Audit trail
  createdBy: string | null; // User ID who created this record
  updatedBy: string | null; // User ID who last modified this record
  createdByName?: string | null; // Name of user who created this record
  updatedByName?: string | null; // Name of user who last modified this record
  createdAt: Date;
  updatedAt: Date;

  // Derived (not stored) - attached by studentService's read paths, same
  // convention as progress/needsGuardian/activeEnrollment above.
  hasOutstandingFee?: boolean; // At least one 'outstanding' fee_flags row for this student
  outstandingFeeAmount?: number; // Sum of those flags' amounts - listed-then-summed here, never a stored total
  outstandingFeeReasons?: string[]; // What each of those flags is for ('no_show', 'late_cancellation'), one per flag
  outstandingFeeOwedTo?: (string | null)[]; // Whose each of them is: the instructor's name, or null for the school's; one per flag
  // This minor's primary linked guardian (or an arbitrary one if none is
  // marked primary), for the Contact column's guardian-contact fallback
  // and the clickable-guardian-name display. undefined for adults and for
  // minors with zero linked guardians (needsGuardian covers that case).
  primaryGuardian?: {
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    phone: string | null;
  };

  // Archive (Phase 4 of docs/compliance-records-build-plan.md) - a soft,
  // reversible flag. null means active/working; a timestamp means sealed.
  // Excluded from GET /students' default list (studentService.getAllStudents)
  // but never from GET /students/:id or GET /search/people - archived means
  // "out of the daily working view," never "hidden" or "deleted."
  archivedAt: Date | null;
  archivedBy: string | null;
  // No-PII SHA-256 seal over the record's provable facts - see
  // studentService.archiveStudent. ledger_txid mirrors
  // enrollments.completion_hash/ledger_txid's forward-compat posture
  // exactly (docs/BLOCKCHAIN.md): written nowhere yet, always null today.
  archiveHash: string | null;
  archiveLedgerTxid: string | null;
  // Manual "hold active" override - excludes this student from the
  // archive-eligibility worklist with no auto-expiry (see
  // studentService.getArchiveReadyWorklist). Surfaced on a dedicated
  // "Held" review list so a hold can't silently accumulate forgotten.
  archiveHeld: boolean;
  archiveHoldReason: string | null;
  archiveHeldAt: Date | null;
  archiveHeldBy: string | null;
}

// =====================================================
// ENROLLMENT TYPES
// =====================================================

export type ProgramType = 'driver_education' | 'driver_training';

export type CloseOutReasonCode =
  | 'dropped_out'
  | 'moved_away'
  | 'switched_school'
  | 'finished_elsewhere'
  | 'duplicate_record'
  | 'other';

export type StudentLifecycleStatus = 'active' | 'dropped' | 'completed' | 'archived';

export interface StudentBalance {
  owed: number;
  credit: number;
  // Some enrollment's balance can't be worked out yet (cost unknown).
  unknown: boolean;
  // Any payment, refund/void or write-off on record - the Balance box
  // shows for a student with money history.
  hasMoneyHistory: boolean;
}

// The Students page (GET /students/overview, docs/ARCHITECTURE.md §108).
export type StudentNextStep = 'call' | 'pay' | 'book' | 'add' | 'finish';
export type StudentGroup = 'next' | 'track' | 'quiet';

/** Why: a code and its numbers. The frontend writes the words. */
export type StudentNextStepReason =
  | { code: 'permit_expired' | 'cancelled' | 'no_show'; date: string }
  | { code: 'no_lessons' | 'lesson_gap' | 'quiet'; date: string; days: number }
  | { code: 'owes'; amount: number; feeAmount?: number }
  | { code: 'fee'; feeAmount: number }
  | {
      code:
        | 'no_lesson_booked'
        | 'no_birth_date'
        | 'no_guardian'
        | 'no_program'
        | 'lessons_done'
        | 'class_done'
        | 'suspended'
        | 'inactive';
    };

export interface StudentNextLesson {
  id: string;
  date: string; // school-local YYYY-MM-DD
  startTime: string; // school-local HH:MM:SS
  endTime: string;
  instructorName: string | null;
}

export interface StudentStepFields {
  nextStep: StudentNextStep | null;
  attention: boolean;
  reason: StudentNextStepReason | null;
  nextLesson: StudentNextLesson | null;
  // null for a student who isn't active.
  group: StudentGroup | null;
  // Lessons still 'scheduled', also one in the past nobody marked: a program
  // with one can't be marked complete yet (isReadyToMarkComplete).
  scheduledLessons: number;
  // Of those, the ones that count as driving (§121): which lesson to book next.
  scheduledDrivingLessons: number;
  // The no-show follow-up nobody dismissed (POST /dashboard/alerts/:id/dismiss).
  noShowAlert: { notificationId: string; date: string } | null;
  // The school's day they were contacted, while the 7 days run (§108). For an
  // instructor the field isn't there.
  contactedOn?: string | null;
  // Whether deleteStudent would delete them (§126). Owner and admin only:
  // for anyone else the field isn't there.
  canDelete?: boolean;
}

export interface StudentOverviewCounts {
  lifecycle: Record<StudentLifecycleStatus, number>;
  toBook: number;
  // null: this role sees no money.
  toPay: number | null;
  followUp: number;
  groups: Record<StudentGroup, number>;
}

export interface StudentCloseOutSummary {
  id: string;
  reasonCode: CloseOutReasonCode;
  note: string | null;
  // School-local calendar date (YYYY-MM-DD), resolved in SQL.
  closedOnDate: string;
  closedByName: string | null;
  lessonsCancelled: number;
  amountWrittenOff: number;
  amountKeptOwed: number;
  archived: boolean;
}

export interface EnrollmentPaymentSummary {
  totalPaid: number;
  outstandingBalance: number | null; // null when totalCost is not computable (no override, no lessons yet)
  // 'written_off': nothing left to collect because the rest was written
  // off (balance_write_offs, docs/ARCHITECTURE.md §67).
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'overdue' | 'unknown' | 'written_off';
  // Net written off (write-offs minus reversals). Already subtracted from
  // outstandingBalance; never adds to creditBalance.
  writtenOff: number;
  // Overpayment, surfaced instead of hidden (payments-phase1) - previously
  // an overpayment just clamped outstandingBalance to 0 with no visibility
  // into the extra amount. Same totalCost derivation as outstandingBalance
  // (enrollment.totalCost override, else sum of non-cancelled lesson
  // costs, else not computable) - null for exactly the same reason
  // outstandingBalance is null (nothing to compare totalPaid against yet).
  // At most one of outstandingBalance/creditBalance is ever positive at
  // once (both derive from the same totalCost - totalPaid difference,
  // clamped from opposite sides) - never both nonzero simultaneously.
  creditBalance: number | null;
}

// Small, explicit lifecycle view attached to Student.activeEnrollment - just
// the fields frontend/src/utils/studentStatus.ts needs to compute a
// workflow status, not the full Enrollment shape.
export interface ActiveEnrollmentSummary {
  id: string;
  programType: ProgramType;
  status: 'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn';
  enrollmentDate: Date;
  completed: boolean;
  completionReason: string | null;
  withdrawnReason: string | null;
  // Payments-adjustments: drives the "On a payment arrangement" badge in
  // PaymentHistoryModal's header.
  paymentArrangementSetAt: Date | null;
  paymentArrangementSetBy: string | null;
  paymentArrangementSetByName: string | null;
  paymentArrangementNote: string | null;
  // This enrollment's hours_required, as a number - Edit Student's Training
  // Hours box (docs/ARCHITECTURE.md §87).
  hoursRequired: number;
}

// Attached to Student.deEnrollment (program-aware Students list) - a
// student has at most one driver_education enrollment ever, so unlike
// ActiveEnrollmentSummary this doesn't need to express "which one is
// currently active/displayed". classroomAttendance is the exact same
// batched attendance-derived data the Classroom roster reads, never a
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

export type ProofKind = 'transcript' | 'letter' | 'other';

/** Hours a student drove at another school (§123). Counts only while removedAt is null. */
export interface OtherSchoolHours {
  id: string;
  schoolName: string;
  minutes: number;
  hours: number;
  proofDate: string; // YYYY-MM-DD
  proofKind: ProofKind;
  addedAt: Date;
  addedByName: string | null;
  removedAt: Date | null;
  removedByName: string | null;
}

export interface Enrollment {
  id: string;
  tenantId: string;
  studentId: string;
  programType: ProgramType;
  status: 'active' | 'completed' | 'inactive' | 'suspended' | 'withdrawn';
  enrollmentDate: Date;
  hoursRequired: number;
  trackOverride: 'hours' | 'lessons' | null;
  assignedInstructorId: string | null;
  licenseType: 'car' | 'motorcycle' | 'commercial';
  totalCost: number | null; // Explicit override; when null, derived from this enrollment's lessons.cost

  completed: boolean;
  completedAt: Date | null;
  completedBy: string | null;
  completionReason: string | null;

  reopenedAt: Date | null;
  reopenedBy: string | null;
  reopenedReason: string | null;

  // A minor who leaves before completing is entitled to a training-received
  // transcript (13 CCR §340.27) - see backend/src/services/transcriptService.ts.
  withdrawnAt: Date | null;
  withdrawnBy: string | null;
  withdrawnReason: string | null;
  // Set only on an enrollment a "Close out student" withdrew - points at
  // its student_close_outs row (§67). Optional: rows from narrower SELECTs
  // may not carry it.
  closeOutId?: string | null;

  // driver_training only: external driver_education prerequisite (display only)
  externalDeCompleted: boolean;
  externalDeCompletedDate: Date | null;
  externalDeProvider: string | null;

  // driver_education only: manually entered. Still the sole completion
  // signal for online DE and any classroom DE enrollment predating the
  // cohort/attendance system (Phase 3) - not removed by it.
  manualCompletedHours: number | null;

  // driver_education only: which DMV form this enrollment resolves to
  // (classroom -> DL 400B, online -> DL 400C). Null on driver_training
  // rows and on driver_education rows created before Phase 3.
  deDeliveryMode: 'classroom' | 'online' | null;

  // BSV forward-compatibility - no anchoring code, ledgerTxid always null this session
  completionHash: string | null;
  ledgerTxid: string | null;

  // Payment arrangement marker (payments-adjustments) - owner/admin-set,
  // informational only (no booking-rule behavior reads this in this
  // change). Null means unset, the overwhelmingly common case.
  paymentArrangementSetAt: Date | null;
  paymentArrangementSetBy: string | null;
  paymentArrangementNote: string | null;

  progress?: StudentProgress; // Attached by enrollment read paths
  otherSchoolHours?: OtherSchoolHours[]; // The same; the removed ones too, oldest first
  paymentSummary?: EnrollmentPaymentSummary; // Derived from payments, attached by enrollment read paths
  certificateExists?: boolean; // Attached only on the reopen response - enrollment-scoped (certificates.enrollment_id)
  // classroom driver_education only: which curriculum days (1-4) have a
  // present=true de_attendance row, ACROSS ANY cohort - never scoped to
  // one cohort. Undefined for driver_training and online driver_education
  // (which has no attendance concept at all - manualCompletedHours is its
  // completion signal instead). Attached by the same enrollment read paths
  // as progress/paymentSummary.
  classroomAttendance?: { attendedCurriculumDays: number[]; isComplete: boolean };
  // Was this person a minor AS OF this enrollment's completion date (not
  // today) - tenant-timezone-aware, computed server-side so the frontend
  // never re-derives this date boundary itself. False (not undefined) for
  // a non-completed enrollment. Attached by the same enrollment read paths
  // as progress/paymentSummary.
  wasMinorAtCompletion?: boolean;
  // The SCHOOL's calendar day of completedAt, YYYY-MM-DD text resolved in
  // SQL (tenantLocalDateSql, ARCHITECTURE §97); null when there is no
  // completedAt. Attached only by getEnrollmentsForStudent (the student
  // record), where the "Record certificate" form pre-fills from it.
  completionDate?: string | null;

  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// DRIVER EDUCATION (CLASSROOM) TYPES
// =====================================================
// Phase 3 of the compliance-records arc. Completion is derived entirely
// from de_attendance - never stored as a per-cohort flag - so a student's
// completion is the union of attended curriculum days across ANY cohort,
// which is what makes a cross-cohort make-up representable. See
// docs/ARCHITECTURE.md for the full design rationale.

export interface DeCohort {
  id: string;
  tenantId: string;
  name: string;
  teacherInstructorId: string | null;
  capacity: number;
  // Light, cosmetic bookkeeping only - never gates completion logic.
  status: 'scheduled' | 'completed' | 'cancelled';
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DeCohortSession {
  id: string;
  tenantId: string;
  cohortId: string;
  curriculumDay: 1 | 2 | 3 | 4;
  sessionDate: Date;
  startTime: string;
  endTime: string;
}

export interface DeCohortEnrollment {
  id: string;
  tenantId: string;
  cohortId: string;
  enrollmentId: string; // The student's driver_education enrollment
  joinedAt: Date;
}

export interface DeAttendanceRecord {
  id: string;
  tenantId: string;
  enrollmentId: string;
  sessionId: string; // May belong to a DIFFERENT cohort than the student's home one (a make-up)
  present: boolean;
  recordedBy: string | null;
  recordedAt: Date;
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
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// A guardian search result with disambiguating context - who they're
// already linked to - so a human can tell two same-name guardians apart
// before deciding to link one (Constraint B: matching never links).
export interface GuardianCandidate extends Guardian {
  linkedStudentNames: string[];
}

// =====================================================
// LEAD & FOLLOW-UP TYPES
// =====================================================

export interface Lead {
  id: string;
  tenantId: string;

  // Contact
  fullName: string;
  email: string | null;
  phone: string;

  // Qualification
  source: 'website' | 'referral' | 'google_ads' | 'facebook' | 'instagram' | 'walk_in' | 'phone' | 'other' | null;
  status: 'new' | 'contacted' | 'interested' | 'enrolled' | 'lost';
  interestLevel: 'hot' | 'warm' | 'cold' | null;
  preferredContactMethod: 'email' | 'phone' | 'sms' | 'any' | null;

  // Assignment
  assignedToInstructorId: string | null;
  firstContactDate: Date | null;
  lastContactDate: Date | null;
  nextFollowUpDate: Date | null;

  // Conversion
  convertedToStudentId: string | null;
  conversionDate: Date | null;
  lostReason: string | null;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface FollowUp {
  id: string;
  tenantId: string;

  // Polymorphic relationship
  entityType: 'lead' | 'student' | 'inactive_student';
  leadId: string | null;
  studentId: string | null;

  // Assignment
  assignedTo: string | null;

  // Details
  followUpType: 'call' | 'email' | 'sms' | 'in_person' | null;
  status: 'pending' | 'completed' | 'skipped' | 'rescheduled';

  // Scheduling
  scheduledDate: Date;
  completedDate: Date | null;

  // Outcome
  outcome: 'enrolled' | 'still_interested' | 'not_interested' | 'no_response' | 'callback_requested' | null;
  notes: string | null;
  nextFollowUpDate: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// VEHICLE TYPES
// =====================================================

export interface Vehicle {
  id: string;
  tenantId: string;

  // Ownership
  ownershipType: 'school_owned' | 'instructor_owned' | 'leased';
  ownerInstructorId: string | null;

  // Details
  make: string;
  model: string;
  year: number;
  color: string | null;
  licensePlate: string;
  vin: string | null;

  // Registration & Insurance
  registrationExpiration: Date;
  insuranceProvider: string | null;
  insurancePolicyNumber: string | null;
  insuranceExpiration: Date;

  // DMV Compliance
  dmvInspectionDate: Date | null;
  dmvInspectionExpiration: Date | null;
  hasDualControls: boolean;

  // Operational
  currentMileage: number;
  status: 'active' | 'maintenance' | 'inactive' | 'retired';

  // Maintenance
  lastOilChangeMileage: number | null;
  nextOilChangeMileage: number | null;

  notes: string | null;

  // Audit trail
  createdBy: string | null; // User ID who created this record
  updatedBy: string | null; // User ID who last modified this record
  createdAt: Date;
  updatedAt: Date;
}

export interface VehicleMaintenance {
  id: string;
  tenantId: string;
  vehicleId: string;

  maintenanceType: 'oil_change' | 'tire_rotation' | 'brake_service' | 'inspection' | 'repair' | 'other' | null;
  serviceDate: Date;
  mileageAtService: number;

  cost: number;
  vendor: string | null;

  nextServiceDate: Date | null;
  nextServiceMileage: number | null;

  description: string | null;
  receiptUrl: string | null;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VehicleMileageLog {
  id: string;
  tenantId: string;
  vehicleId: string;
  instructorId: string;

  // Trip details
  tripDate: Date;
  startTime: string | null;
  endTime: string | null;

  // Mileage
  startingOdometer: number;
  endingOdometer: number;
  totalMiles: number; // Computed column

  // Purpose
  lessonId: string | null;
  purpose: 'lesson' | 'pickup_student' | 'vehicle_maintenance' | 'administrative' | 'other' | null;

  // Reimbursement
  reimbursementRate: number | null;
  reimbursementAmount: number; // Computed column
  reimbursementStatus: 'pending' | 'approved' | 'paid' | 'not_applicable';
  paidInPayrollId: string | null;

  // Location
  startLocationAddress: string | null;
  endLocationAddress: string | null;
  routeNotes: string | null;

  // Photos
  odometerPhotoStartUrl: string | null;
  odometerPhotoEndUrl: string | null;

  // Verification
  submittedByInstructorAt: Date | null;
  approvedByAdminId: string | null;
  approvedAt: Date | null;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MileageReimbursementReport {
  id: string;
  tenantId: string;
  instructorId: string;

  // Period
  periodStart: Date;
  periodEnd: Date;

  // Totals
  totalTrips: number;
  totalMiles: number;
  averageRate: number;
  totalReimbursement: number;

  // Status
  status: 'draft' | 'submitted' | 'approved' | 'paid' | 'disputed';

  // Workflow
  submittedByInstructorAt: Date | null;
  reviewedByAdminId: string | null;
  approvedAt: Date | null;
  paidDate: Date | null;
  paidInPayrollId: string | null;

  reportPdfUrl: string | null;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// LESSON TYPES
// =====================================================

export interface Lesson {
  id: string;
  tenantId: string;
  studentId: string;
  // The student's full name only - populated by the list endpoints that
  // join `students` (getAllLessons, getLessonById, getLessonsByInstructor,
  // getLessonsByStatus, getLessonsByDateRange). Deliberately just a name,
  // never phone/email/address/balance, since instructor-role callers hit
  // these same endpoints and must not receive other student fields.
  studentName?: string;
  enrollmentId: string; // The student's active driver_training enrollment at booking time
  instructorId: string;
  vehicleId: string | null;

  // Scheduling
  date: Date;
  startTime: string;
  endTime: string;
  duration: number;
  lessonNumber: number | null;

  // Details
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show';
  // Why it was cancelled (§71): set only on a cancelled lesson, and only
  // when a reason was given (always, for an instructor's cancel).
  cancelReason?: 'student_requested' | 'instructor_or_school' | null;
  lessonType: 'behind_wheel' | 'classroom' | 'road_test_prep';
  // Set by every read of lessons (§121): false on an older lesson of another kind.
  countsAsDriving?: boolean;
  pickupAddress: string | null;
  skillsPracticed: string[] | null;

  // Performance
  studentPerformance: 'excellent' | 'good' | 'needs_improvement' | 'poor' | null;
  instructorRating: number | null;
  notes: string | null;
  // The instructor's after-lesson note (§72) - written only by the lesson's
  // instructor on completion and for 7 days after; separate from `notes`
  // (the office's booking note, which it never overwrites).
  instructorNote?: string | null;
  instructorNoteUpdatedAt?: Date | null;
  // Set by the instructor's own lesson list: can the note still be written?
  instructorNoteEditable?: boolean;
  completionVerified: boolean;

  // Financial
  cost: number;
  // Set at booking time when the student had a completed INTERNAL
  // driver_education enrollment; the amount already subtracted from
  // `cost`, kept for auditability - never a silent price change.
  deDiscountApplied: number | null;

  // Blockchain
  bsvRecordHash: string | null;
  codaRowId: string | null;

  // Audit trail
  createdBy: string | null; // User ID who created this record
  updatedBy: string | null; // User ID who last modified this record
  createdByName?: string | null; // Name of user who created this record
  updatedByName?: string | null; // Name of user who last modified this record
  reviewedBy: string | null; // User ID who set the lesson's review status (completed/no_show/cancelled)
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// FINANCIAL TYPES
// =====================================================

export interface Payment {
  id: string;
  tenantId: string;
  studentId: string;
  enrollmentId: string; // The student's active driver_training enrollment at payment time

  date: Date;
  amount: number;
  paymentMethod: PaymentMethod;
  paymentType: string;
  // The fee it paid, on a payment that was read; null for lessons or a course.
  feeKind?: 'no_show' | 'late_cancellation' | null;

  status: 'pending' | 'confirmed' | 'failed' | 'refunded';
  confirmationDate: Date | null;

  relatedLessonIds: string[] | null;
  invoiceId: string | null;

  bsvTransactionId: string | null;

  receiptSent: boolean;
  receiptUrl: string | null;
  notes: string | null;
  // Free-text reference for a manually-recorded payment - e.g. a Square
  // receipt number, a check number, the last 4 digits of a card. Never
  // validated/parsed, purely an admin-facing lookup aid.
  referenceNumber: string | null;

  codaRowId: string | null;

  // Audit trail
  createdBy: string | null; // User ID who created this record
  updatedBy: string | null; // User ID who last modified this record
  createdAt: Date;
  updatedAt: Date;

  // Payments-adjustments: populated only by getPaymentsByStudent (the
  // payment history endpoint) - optional because most Payment-returning
  // endpoints (create/getById/getAll/etc.) have no need to attach this
  // per-payment, and attaching it everywhere would mean an extra query on
  // every payment read, not just the one view that actually displays it.
  adjustments?: PaymentAdjustment[];
  netPaid?: number;
  displayStatus?: 'paid' | 'partly_refunded' | 'refunded' | 'voided';
  // Payments-list-and-history-ux: populated only by getPaymentsByStudent.
  // createdByName is the staff user who recorded this payment (from the
  // existing created_by column); balanceAfter is the student's combined
  // outstanding balance immediately after this payment, computed
  // server-side in chronological order (see paymentReportingService's
  // getPaymentHistoryRunningBalance) - null only in the same "not
  // computable" case outstandingBalance/creditBalance already use
  // elsewhere (neither of this student's enrollments has a computable
  // totalCost).
  createdByName?: string | null;
  balanceAfter?: number | null;
}

export interface PaymentAdjustment {
  id: string;
  tenantId: string;
  paymentId: string;
  adjustmentType: 'refund' | 'void';
  amount: number;
  reasonCode:
    | 'duplicate_payment'
    | 'entered_in_error'
    | 'wrong_student'
    | 'lesson_cancelled'
    | 'overpaid'
    | 'student_withdrew'
    | 'other';
  note: string | null;
  // How the money went back (migration 011). Required on every new
  // refund; null for a void and for refunds recorded before 011.
  refundMethod: PaymentMethod | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: Date;
  // payments-dates-and-cards: the adjustment's created_at resolved to the
  // tenant's OWN school-local calendar date (YYYY-MM-DD), computed
  // server-side in SQL (see utils/tenantTime.ts's tenantLocalDateSql) -
  // never derive this on the frontend by parsing createdAt with
  // new Date(...), which reads the browser's own local timezone instead
  // of the tenant's.
  createdAtDateLocal: string;
  // Payments-list-and-history-ux, item 9: populated only by
  // getPaymentsByStudent - same running-balance figure as Payment's own
  // balanceAfter, computed right after THIS adjustment event in the same
  // chronological walk.
  balanceAfter?: number | null;
}

export interface Invoice {
  id: string;
  tenantId: string;
  studentId: string;

  invoiceNumber: string;
  issueDate: Date;
  dueDate: Date;

  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountAmount: number;
  discountReason: string | null;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;

  status: 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled' | 'refunded';
  paymentTerms: 'due_on_receipt' | 'net_15' | 'net_30' | 'net_60';

  sentAt: Date | null;
  paidAt: Date | null;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvoiceLineItem {
  id: string;
  invoiceId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  lessonIds: string[] | null;
  createdAt: Date;
}

export interface PaymentPlan {
  id: string;
  tenantId: string;
  studentId: string;

  totalAmount: number;
  downPayment: number;
  numInstallments: number;
  installmentAmount: number;
  frequency: 'weekly' | 'bi_weekly' | 'monthly';

  startDate: Date;
  nextDueDate: Date | null;

  status: 'active' | 'completed' | 'defaulted' | 'cancelled';

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Installment {
  id: string;
  paymentPlanId: string;

  installmentNumber: number;
  dueDate: Date;
  amountDue: number;
  amountPaid: number;

  status: 'pending' | 'paid' | 'late' | 'waived';
  paidDate: Date | null;
  paymentId: string | null;
  lateFee: number;

  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// BLOCKCHAIN & CERTIFICATE TYPES
// =====================================================

export interface BlockchainRecord {
  id: string;
  tenantId: string;

  transactionType: 'payment' | 'certificate' | 'lesson_record' | null;
  transactionHash: string;
  blockchain: 'bsv' | 'mnee';

  paymentId: string | null;
  certificateId: string | null;
  lessonId: string | null;

  amount: number | null;
  dataPayload: any; // JSONB

  status: 'pending' | 'confirmed' | 'failed';
  confirmations: number;
  confirmedAt: Date | null;

  createdAt: Date;
}

// A certificate is a compliance record of DMV certificate-of-completion
// issuance (13 CCR §340.27), attached to an ENROLLMENT (not a person - a
// person can hold a driver_education and a driver_training certificate on
// two different DMV forms). enrollmentId is null only for a void row (a
// spoiled/lost/stolen certificate that never reached a student - the
// §340.27/DL 803 accounting). issuedByInstructorId and recordedBy are
// deliberately different people: the instructor who physically handed the
// certificate over vs. the admin who later entered its serial in the app
// from the returned paper sheet.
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

  // BSV forward-compatibility - no anchoring code, ledgerTxid always null
  // this session, mirroring enrollments.completionHash/ledgerTxid exactly.
  completionHash: string | null;
  ledgerTxid: string | null;

  // §73 (migration 015). The per-certificate salt is never part of this
  // type - publicCertificate strips it before any response.
  fingerprint: string | null;
  preparedBy: string | null;
  approvedBy: string | null;
  approvalRequestId: string | null;
  voidedAt: Date | null;
  voidedBy: string | null;
  reissueOfCertificateId: string | null;

  createdAt: Date;
  updatedAt: Date;
}

// =====================================================
// API RESPONSE TYPES
// =====================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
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

// =====================================================
// DTO (Data Transfer Object) TYPES
// =====================================================

export interface CreateStudentDTO {
  // Required fields
  fullName: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  email: string;
  
  // Contact - at least one required (student phone OR Parent/Guardian phone)
  phone?: string; // Student phone (optional - Parent/Guardian can be primary contact)
  
  // Optional fields (form order: Name → DOB → Address → Phone → Parent/Guardian → Email → Permit → Notes)
  dateOfBirth?: Date;
  address?: string; // Legacy combined address field
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  
  // Parent/Guardian contact
  emergencyContactFirstName?: string; // Parent/Guardian first name
  emergencyContactLastName?: string; // Parent/Guardian last name
  emergencyContactPhone?: string; // Parent/Guardian phone
  emergencyContact2FirstName?: string; // Secondary contact first name (optional)
  emergencyContact2LastName?: string; // Secondary contact last name (optional)
  emergencyContact2Phone?: string; // Secondary contact phone (optional)
  
  // Program details (defaults applied if not provided)
  licenseType?: 'car' | 'motorcycle' | 'commercial'; // Default: 'car'
  hoursRequired?: number; // Default: 6 (California requirement)
  assignedInstructorId?: string;
  
  // Learner's permit
  learnerPermitNumber?: string;
  learnerPermitIssueDate?: Date;
  learnerPermitExpiration?: Date;
  
  notes?: string;
}

export interface UpdateStudentDTO {
  // Personal info
  fullName?: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  email?: string;
  phone?: string | null; // Student phone (can be null if Parent/Guardian is primary contact)
  dateOfBirth?: Date;
  
  // Address
  address?: string; // Legacy combined address field
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  
  // Parent/Guardian contact
  emergencyContactFirstName?: string; // Parent/Guardian first name
  emergencyContactLastName?: string; // Parent/Guardian last name
  emergencyContactPhone?: string; // Parent/Guardian phone
  emergencyContact2FirstName?: string; // Secondary contact first name (optional)
  emergencyContact2LastName?: string; // Secondary contact last name (optional)
  emergencyContact2Phone?: string; // Secondary contact phone (optional)
  
  // Program details
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  hoursRequired?: number;
  status?: 'active' | 'completed' | 'inactive' | 'suspended';
  assignedInstructorId?: string;
  
  // Learner's permit
  learnerPermitNumber?: string;
  learnerPermitIssueDate?: Date;
  learnerPermitExpiration?: Date;
  
  notes?: string;
}

export interface CreateInstructorDTO {
  fullName: string;
  email: string;
  phone: string;
  dateOfBirth?: Date;
  address?: string;
  employmentType: 'w2_employee' | 'independent_contractor';
  hireDate: Date;
  driversLicenseNumber?: string;
  driversLicenseExpiration?: Date;
  instructorLicenseNumber?: string;
  instructorLicenseExpiration?: Date;
  providesOwnVehicle?: boolean;
  hourlyRate?: number;
}

export interface UpdateInstructorDTO {
  fullName?: string;
  email?: string;
  phone?: string;
  address?: string;
  status?: 'active' | 'inactive' | 'on_leave' | 'terminated';
  providesOwnVehicle?: boolean;
  mileageReimbursementRate?: number;
  hourlyRate?: number;
  notes?: string;
}

export interface CreateLessonDTO {
  studentId: string;
  instructorId: string;
  vehicleId?: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  duration: number;
  lessonType: 'behind_wheel' | 'classroom' | 'road_test_prep';
  cost: number;
}

export interface UpdateTenantSettingsDTO {
  businessName?: string;
  businessTagline?: string;
  licenseNumber?: string;
  logoUrl?: string;
  primaryColor?: string;
  secondaryColor?: string;
  accentColor?: string;
  supportEmail?: string;
  supportPhone?: string;
  websiteUrl?: string;
  enableBlockchain?: boolean;
  enableBlockchainPayments?: boolean;
  enableGoogleCalendar?: boolean;
  enableCertificates?: boolean;
  enableMultiPayment?: boolean;
  timezone?: string;
  currencyCode?: string;
  currencySymbol?: string;
}

// =====================================================
// SCHEDULING & AVAILABILITY TYPES
// =====================================================

export interface InstructorAvailability {
  id: string;
  tenantId: string;
  instructorId: string;
  dayOfWeek: number; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  startTime: string; // HH:MM:SS format
  endTime: string; // HH:MM:SS format
  maxStudents: number | null; // Override for max students (null = use tenant default)
  isActive: boolean;
  notes: string | null;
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
  // The full allowed set lives in utils/timeOffReasons.ts (this type used to
  // list only 5 of the 7 values the database allows).
  reason: TimeOffReason;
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
  lessonDurationTemplates: LessonDurationTemplate[]; // pre-configured duration options
  allowBackToBackLessons: boolean;
  defaultWorkStartTime: string; // HH:MM:SS format
  defaultWorkEndTime: string; // HH:MM:SS format
  createdAt: Date;
  updatedAt: Date;
}

// In-app user notification/alert record (distinct from NotificationQueue
// below, which is the outbound email/SMS delivery pipeline).
export interface Notification {
  id: string;
  tenantId: string;
  userId: string;
  type: 'lesson_reminder' | 'lesson_cancelled' | 'lesson_rescheduled' | 'payment_received' |
        'payment_overdue' | 'certificate_issued' | 'instructor_assigned' | 'time_off_approved' |
        'follow_up_due' | 'system' | 'general';
  title: string;
  message: string;
  actionUrl: string | null;
  actionLabel: string | null;
  isRead: boolean;
  readAt: Date | null;
  relatedEntityType: string | null;
  relatedEntityId: string | null;
  createdAt: Date;
}

export interface NotificationQueue {
  id: string;
  tenantId: string;
  notificationType: 'lesson_reminder_24h' | 'lesson_reminder_1h' | 'lesson_booked' | 'lesson_cancelled';
  recipientType: 'student' | 'instructor' | 'admin';
  recipientId: string;
  sendEmail: boolean;
  sendSms: boolean;
  email: string | null;
  phone: string | null;
  subject: string | null;
  message: string;
  lessonId: string | null;
  scheduledFor: Date;
  status: 'pending' | 'sent' | 'failed' | 'cancelled';
  sentAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: Date;
  updatedAt: Date;
}

// Available time slot for booking
export interface TimeSlot {
  date: string; // Date string (YYYY-MM-DD format)
  startTime: string; // ISO 8601 datetime (UTC instant)
  endTime: string; // ISO 8601 datetime (UTC instant)
  startTimeLocal: string; // Tenant wall-clock "HH:MM" - use directly, never derive from startTime's ISO instant
  endTimeLocal: string; // Tenant wall-clock "HH:MM" - use directly, never derive from endTime's ISO instant
  instructorId: string;
  vehicleId: string | null;
  duration: number; // minutes
  available: boolean; // Whether this slot is available for booking
  reason?: string; // Optional reason if unavailable (conflict reason)
}

// Request to find available slots
export interface AvailabilityRequest {
  tenantId: string;
  instructorId?: string; // Optional: specific instructor or any available
  vehicleId?: string; // Optional: specific vehicle or any available
  // First and last day, both included. YYYY-MM-DD is that calendar day at the
  // school; a Date is an instant, and means the school's day at that instant.
  startDate: Date | string;
  endDate: Date | string;
  duration: number; // minutes
  studentId?: string; // Optional: for checking if student has conflicts
  // Internal only: findRankedAvailableSlots resolves the tenant's timezone
  // once and passes it here so findAvailableSlots (called once per
  // candidate instructor) doesn't re-query tenant_settings on every
  // iteration. Callers outside schedulingService should omit this -
  // findAvailableSlots resolves it itself when absent.
  timezone?: string;
  // Internal only, for the same reason: the school's cars, read once for all
  // instructors (services/bookingCars.ts).
  hasCar?: HasCar;
  // Rescheduling an existing lesson: excludes that lesson's own row from
  // the instructor-busy, car-busy and student-busy/student-daily-limit checks
  // below, so searching for a new slot for a lesson never treats that
  // SAME lesson's current slot (and day, for the per-day student limit) as
  // already-occupied. Omitted for every other caller (new bookings).
  excludeLessonId?: string;
  // Times this student is about to book too (§128): they count like booked lessons.
  picked?: PickedTime[];
}

/** A lesson that is picked in the booking form and not booked yet, on the school's clock (§128). */
export interface PickedTime {
  date: string;
  /** HH:MM:SS */
  startTime: string;
  endTime: string;
  instructorId: string;
  pickupAddress?: string | null;
}

// A TimeSlot annotated with proximity info, for the ranked-slots endpoint
export interface RankedTimeSlot extends TimeSlot {
  proximityScore: number; // 0-100, higher = closer
  instructorName: string;
  instructorZip: string | null;
  comingFrom: 'home' | 'lesson';
  // true when this slot is included only because the filter-with-fallback
  // in findRankedAvailableSlots found zero in-service-area results and
  // fell back to every candidate instructor - never affects sort order,
  // only inclusion/labeling (see docs/BLUEPRINTS.md).
  outsideServiceArea: boolean;
}

// Request to find available slots ranked by proximity to a pickup zip
export interface RankedAvailabilityRequest {
  tenantId: string;
  studentId: string;
  pickupZip: string;
  duration: number; // minutes
  // Search window, as YYYY-MM-DD strings in the tenant's timezone. Both
  // optional - when omitted, findRankedAvailableSlots falls back to its
  // documented default (tomorrow through 13 days later, 14 days total),
  // computed server-side via tenantTime.ts exactly as it always has.
  startDate?: string;
  endDate?: string;
  timePreference?: 'any' | 'morning' | 'afternoon' | 'evening';
  instructorId?: string; // Optional: scope to a single instructor
  // Rescheduling an existing lesson - see AvailabilityRequest's identical
  // field for the full reasoning. Threaded straight through to every
  // per-instructor findAvailableSlots call this makes.
  excludeLessonId?: string;
  // See AvailabilityRequest.
  picked?: PickedTime[];
}

// Result of a ranked-slots search
export interface RankedAvailabilityResult {
  slots: RankedTimeSlot[];
  failedInstructors: string[]; // instructor IDs whose slot lookup failed
}

// Conflict detection result
export interface SchedulingConflict {
  type: 'instructor_busy' | 'vehicle_busy' | 'student_busy' | 'outside_working_hours' | 'time_off' | 'buffer_violation' | 'capacity_reached' | 'student_daily_limit';
  message: string;
  conflictingLessonId?: string;
  conflictingTimeOffId?: string;
}

// =====================================================
// GOOGLE CALENDAR INTEGRATION TYPES (Phase 4B)
// =====================================================

export interface InstructorCalendarCredentials {
  id: string;
  tenantId: string;
  instructorId: string;
  googleAccessToken: string;
  googleRefreshToken: string;
  googleTokenExpiry: Date;
  googleCalendarId: string;
  calendarName: string | null;
  syncEnabled: boolean;
  syncDirection: 'to_google' | 'from_google' | 'two_way';
  autoSync: boolean;
  syncIntervalMinutes: number;
  lastSyncAt: Date | null;
  lastSyncStatus: 'pending' | 'success' | 'failed';
  lastSyncError: string | null;
  webhookChannelId: string | null;
  webhookResourceId: string | null;
  webhookExpiration: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CalendarEventMapping {
  id: string;
  tenantId: string;
  lessonId: string | null;
  instructorId: string;
  googleEventId: string;
  googleCalendarId: string;
  eventTitle: string | null;
  eventStart: Date;
  eventEnd: Date;
  eventDescription: string | null;
  eventLocation: string | null;
  lastSyncedAt: Date;
  syncStatus: 'synced' | 'pending' | 'failed' | 'deleted';
  syncDirection: 'to_google' | 'from_google' | null;
  hasConflict: boolean;
  conflictReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ExternalCalendarEvent {
  id: string;
  tenantId: string;
  instructorId: string;
  googleEventId: string;
  googleCalendarId: string;
  eventTitle: string | null;
  eventStart: Date;
  eventEnd: Date;
  eventDescription: string | null;
  eventLocation: string | null;
  allDayEvent: boolean;
  eventStatus: 'confirmed' | 'tentative' | 'cancelled';
  lastFetchedAt: Date;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CalendarSyncLog {
  id: string;
  tenantId: string;
  instructorId: string;
  syncType: 'manual' | 'auto' | 'webhook' | 'initial';
  syncDirection: 'to_google' | 'from_google' | 'two_way';
  status: 'success' | 'partial' | 'failed';
  eventsSynced: number;
  eventsCreated: number;
  eventsUpdated: number;
  eventsDeleted: number;
  conflictsDetected: number;
  errorMessage: string | null;
  errorStack: string | null;
  durationMs: number | null;
  startedAt: Date;
  completedAt: Date | null;
  createdAt: Date;
}

// DTOs for Google Calendar operations
export interface CreateCalendarCredentialsDTO {
  instructorId: string;
  googleAccessToken: string;
  googleRefreshToken: string;
  googleTokenExpiry: Date;
  googleCalendarId: string;
  calendarName?: string;
}

export interface SyncCalendarRequest {
  instructorId: string;
  direction?: 'to_google' | 'from_google' | 'two_way';
  startDate?: Date;
  endDate?: Date;
}

export interface CalendarOAuthTokens {
  access_token: string;
  refresh_token: string;
  expiry_date: number;
  token_type: string;
  scope: string;
}
