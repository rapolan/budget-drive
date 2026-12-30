import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient, useQuery, useQueries } from '@tanstack/react-query';
import {
  X, User, TrendingUp, History, Phone, Mail, MapPin,
  CheckCircle, AlertCircle, FileText, Users, Plus, Search, GraduationCap, DollarSign, UserCheck, LogOut
} from 'lucide-react';
import { studentsApi, lessonsApi, instructorsApi, guardiansApi, feeFlagsApi, enrollmentsApi, certificatesApi, classroomApi, dashboardApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import type { Student, CreateStudentInput, Guardian, GuardianCandidate, GuardianRelationship, Lesson, ProgramType, StudentChanges } from '@/types';
import { changesOf, pickupUnused, withOldAddress } from './edit/studentChanges';
import { isChanged, same, type Values } from '@/utils/formChanges';
import { StudentProgressCard } from './StudentProgressCard';
import { ShortHoursWarning } from './ShortHoursWarning';
import { LessonHistoryTimeline } from './LessonHistoryTimeline';
import { GuardianSubPanel, type DisplayGuardian } from './GuardianSubPanel';
import { EnrollmentSubPanel } from './EnrollmentSubPanel';
import { CloseOutPanel } from './CloseOutPanel';
import { DropStudentDialog } from './DropStudentDialog';
import { BalanceBox } from './BalanceBox';
import { BalanceChip, LifecycleStatusChip } from './StudentHeaderChips';
import { DuplicateGuardianConfirm } from '@/components/guardians/DuplicateGuardianConfirm';
import { COULD_NOT_ADD, createGuardian, guardiansLike, useGuardianHints, useGuardianSearch } from '@/components/guardians/addGuardian';
import { MarkFeesPaidDialog } from '@/components/fees/MarkFeesPaidDialog';
import { StudentFeeHistory } from '@/components/fees/StudentFeeHistory';
import { ModalShell } from '@/components/common/ModalShell';
import { Button } from '@/components/common/Button';
import { NumberInput } from '@/components/common/NumberInput';
import { useTenant } from '@/contexts/TenantContext';
import { useAuth } from '@/contexts/AuthContext';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { formatShortDate, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import { calculateAge } from '@/utils/age';
import { entriesOf } from '@/utils/hoursElsewhere';
import { trainingHoursProblem } from '@/utils/trainingHours';
import { needsTurning18Alert } from '@/utils/turning18';
import { adultEmailProblem, defaultHoursOf, fullNameOf, hasRequiredContact as isReachable, hoursOnFile, isWholePhone } from '@/utils/studentRules';
import { RELATIONSHIPS } from '@/utils/people';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import { shortHours } from '@/utils/drivingHours';
import { isReadyToMarkComplete, MARK_COMPLETE_BUTTON_CLASSES } from '@/utils/studentActionEligibility';
import { getNeedsAttentionReasons } from '@/utils/studentStatus';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';

type TabType = 'details' | 'progress' | 'enrollments' | 'history';

// 'fields' is the default landing spot for "+ Add guardian" - blank
// first/last/email/phone fields, since most guardians being added are new
// people, not a returning sibling's existing guardian (the rarer case,
// reached instead via the "Link existing guardian" action into 'search').
type GuardianSelectionMode = 'fields' | 'search' | 'selected-existing';

// A guardian staged locally in create mode - nothing hits the database
// until the whole form is submitted, at which point every staged guardian
// is sent to createWithGuardian in a SINGLE request (Constraint A: one
// atomic transaction for the student + however many guardians were staged,
// never N separate calls). key is a client-generated id since there's no
// real guardian id yet for a 'new' entry (an 'existing' entry's key is the
// real guardianId).
type StagedGuardian =
  | { key: string; mode: 'existing'; guardianId: string; display: GuardianCandidate; relationship: GuardianRelationship | ''; isPrimary: boolean }
  | { key: string; mode: 'new'; firstName: string; lastName: string; email: string; phone: string; relationship: GuardianRelationship | ''; isPrimary: boolean };

/** The form as the edit panels compare and send it (§112); the full name follows from its parts. */
const asValues = ({ fullName: _fullName, initialEnrollment: _initialEnrollment, ...fields }: CreateStudentInput): Values =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'boolean' ? value : String(value ?? '')]));

let stagedGuardianKeySeq = 0;
function nextStagedGuardianKey(): string {
  stagedGuardianKeySeq += 1;
  return `staged-${stagedGuardianKeySeq}`;
}

export interface GuardianPrefill {
  guardianId: string;
  lastName?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  emergencyContactFirstName?: string;
  emergencyContactLastName?: string;
  emergencyContactPhone?: string;
}

interface StudentModalProps {
  student: Student | null;
  onClose: () => void;
  // Single booking entry point - prefills the form from the student's
  // most recent lesson (duration/pickup, never the instructor: §130) when one exists, or opens a plain blank booking otherwise.
  // There is no separate "Book Again" affordance; prefill-or-not is
  // decided by lesson history alone, not by which button was clicked.
  onBookLesson?: (student: Student, mostRecentLesson: Lesson | null) => void;
  // Create-mode shortcut for the Classroom roster's "Add student" panel's
  // "New student" tab - pre-sets the program toggle to Driver Education /
  // Classroom / this cohort, so the submit button itself reads "Create &
  // enroll in [cohortName]" (one action, not a separate post-creation
  // step). Only meaningful when student is null (create mode).
  initialEnrollmentPreset?: { cohortId: string; cohortName: string };
  prefillFromGuardian?: GuardianPrefill;
  // Opens that guardian's own detail view (Students.tsx's guardian modal) -
  // only meaningful in edit mode, where GuardianSubPanel's rows are real
  // linked guardians (key === guardian id). Create mode's staged rows have
  // no real guardian to view yet, so the name isn't clickable there.
  onViewGuardian?: (guardianId: string) => void;
  // Which tab to land on when opening in edit mode - defaults to
  // 'details'. The Students list's "Waive" fee action passes 'progress'
  // so it lands directly on the existing waive-with-reason flow there,
  // instead of duplicating that flow inline in the list.
  initialTab?: 'details' | 'progress' | 'enrollments' | 'history';
  // Owner/admin (the page knows the role): shows "Drop student" in the
  // header, Refund credit / Write off in the Balance box and write-off
  // reversal on the Enrollments tab (§67; internally "close-out"). The
  // server gates every one of these routes too.
  canCloseOut?: boolean;
  // Owner/admin/staff: the Balance box (and Record payment / History).
  canSeeMoney?: boolean;
  /** Gets the focus when the button that opened the form is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
  /** For what the page opens in place of this form: the same question first. */
  leaveRef?: React.MutableRefObject<((then: () => void) => void) | null>;
}

export const StudentModal: React.FC<StudentModalProps> = ({ student, onClose, onBookLesson, initialEnrollmentPreset, prefillFromGuardian, onViewGuardian, initialTab, canCloseOut = false, canSeeMoney = false, fallbackRef, leaveRef }) => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { settings, tenantNow } = useTenant();
  // Same tenant-resolved "now" pattern as Students.tsx's statusNow -
  // getNeedsAttentionReasons/computeStudentStatus require an explicit
  // instant, never the browser's own clock (see docs/ARCHITECTURE.md §7).
  // Memoized on the underlying date string, not re-derived as a new Date
  // instance every render, so it's a stable dependency below.
  const attentionNow = useMemo(
    () => (tenantNow ? parseLocalDate(tenantNow.today) : new Date(0)),
    [tenantNow]
  );
  const isEditing = Boolean(student);
  const [createdStudent, setCreatedStudent] = useState<Student | null>(null);
  // Recovery UI for the cohort capacity race (a concurrent admin fills the
  // last spot between when this modal opened and when the join actually
  // runs) - lets the admin immediately retry against a different class
  // instead of leaving an already-created student unenrolled with no
  // in-modal recovery path.
  const [showRetryClassPicker, setShowRetryClassPicker] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>(initialTab ?? 'details');

  // Auto-scroll (create mode only): as each section is filled in, scroll
  // the next one into view instead of requiring the user to scroll
  // manually. scrolledSectionsRef tracks which transitions already fired
  // so re-editing a field after the fact never re-triggers a jump - this
  // is what keeps it from ever fighting the user's own scrolling.
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const addressSectionRef = React.useRef<HTMLDivElement>(null);
  const guardianSectionRef = React.useRef<HTMLDivElement>(null);
  const dobFieldRef = React.useRef<HTMLDivElement>(null);
  const successBlockRef = React.useRef<HTMLDivElement>(null);
  const scrolledSectionsRef = React.useRef<Set<string>>(new Set());

  const scrollSectionIntoView = (ref: React.RefObject<HTMLElement>, key: string) => {
    if (!ref.current || scrolledSectionsRef.current.has(key)) return;
    scrolledSectionsRef.current.add(key);
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Skip the scroll if the target is already sufficiently visible inside
    // the modal's own scroll container - avoids a jarring jump for a user
    // who can already see the next section. Only trusted when the
    // container reports a real (non-zero) layout height - unlaid-out
    // environments (e.g. jsdom in tests) report an all-zero rect, which
    // would otherwise look "already visible" and silently skip every scroll.
    const container = scrollContainerRef.current;
    if (container && container.getBoundingClientRect().height > 0) {
      const containerRect = container.getBoundingClientRect();
      const targetRect = ref.current.getBoundingClientRect();
      const alreadyVisible = targetRect.top >= containerRect.top && targetRect.bottom <= containerRect.bottom;
      if (alreadyVisible) return;
    }
    ref.current.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  // "Add this student's date of birth to continue" banners (student-dob-
  // optional) link here - switches to the Details tab (where the DOB
  // field lives) and scrolls to it, every click, not just once (unlike
  // scrollSectionIntoView above, which is a one-shot auto-scroll-on-
  // condition-met guard - a user re-clicking this link expects it to
  // scroll again, e.g. after dismissing and retrying).
  const goToDobField = () => {
    setActiveTab('details');
    requestAnimationFrame(() => {
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      dobFieldRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'center' });
    });
  };

  // Shared banner for the three backend DOB_REQUIRED gates (complete,
  // record certificate, generate transcript) - same message/link
  // everywhere rather than three independently-worded copies.
  const renderDobRequiredNotice = () => (
    <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-3 flex items-start gap-2">
      <AlertCircle className="h-4 w-4 text-status-warning-text mt-0.5 flex-shrink-0" />
      <div className="flex-1">
        <p className="text-sm text-status-warning-text">Add this student&apos;s date of birth to continue.</p>
        <button
          type="button"
          onClick={goToDobField}
          className="text-sm font-medium text-status-warning-text underline hover:no-underline"
        >
          Go to Details tab
        </button>
      </div>
    </div>
  );

  // Get default hours from tenant settings (California default is 6)
  // Number(): Postgres numeric arrives as "6.00" - the box must show 6 (section 91).
  const defaultHoursRequired = defaultHoursOf(settings);
  const adultHoursDefault = 2; // Adults (18+) typically want fewer lessons

  // Fetch lessons - used by the progress/history tabs AND by the
  // needs-attention summary below, which must be ready on the default
  // 'details' tab (not gated to progress/history) since it renders in the
  // header regardless of which tab is active. Same queryKey Students.tsx
  // uses for the identical purpose, so this shares its cache entry.
  const { data: lessonsData } = useQuery({
    queryKey: ['lessons'],
    queryFn: () => lessonsApi.getAll(1, 1000),
    enabled: isEditing,
  });

  // Same no-show-alert source Students.tsx's row flags read, needed here
  // for the identical reason - shares that query's cache entry (same key).
  const { data: noShowAlertsData } = useQuery({
    queryKey: ['dashboard', 'no-show-alerts'],
    queryFn: () => dashboardApi.getNoShowAlerts(),
    enabled: isEditing,
  });
  const noShowStudentIds = useMemo(
    () => new Set((noShowAlertsData?.data || []).map(a => a.studentId)),
    [noShowAlertsData]
  );

  const { data: instructorsData } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
    enabled: isEditing && activeTab === 'history',
  });

  // The list-response `student` prop only carries activeEnrollment (a
  // narrow summary for studentStatus.ts) - the external DE prerequisite
  // fields (Item 3) and the full enrollments list (Item 4) both live on the
  // full enrollment record, only attached by the detail endpoint. Fetched
  // lazily, same pattern as lessons/instructors above.
  const { data: enrollmentsData } = useQuery({
    queryKey: ['students', student?.id, 'enrollments'],
    queryFn: () => enrollmentsApi.getForStudent(student!.id),
    enabled: isEditing && (activeTab === 'progress' || activeTab === 'enrollments') && !!student,
  });
  const enrollments = enrollmentsData?.data ?? [];
  const driverTrainingEnrollment = enrollments.find(
    e => e.programType === 'driver_training' && e.status === 'active'
  );

  // "Enroll in BTW" eligibility (item 5) - hasCompletedInternalDe only
  // exists on the detail-endpoint Student, not the list-response prop (see
  // the comment above) - fetched lazily, same enablement as enrollments.
  const { data: studentDetailData } = useQuery({
    queryKey: ['students', student?.id, 'detail'],
    queryFn: () => studentsApi.getById(student!.id),
    // Owner/admin also need it on open, for the header's Drop student button
    // (closeOutAvailable), and owner/admin/staff for the Balance box -
    // refreshed by every money/drop action's ['students'] invalidation, so
    // it never offers Drop twice or shows a stale balance.
    enabled: isEditing && !!student && (activeTab === 'enrollments' || canCloseOut || canSeeMoney),
  });
  const closeOutAvailable = (studentDetailData?.data ?? student)?.closeOutAvailable === true;
  const hasCompletedInternalDe = studentDetailData?.data?.hasCompletedInternalDe ?? false;
  // Drop student (§67) - opened from the header.
  const [isClosingOut, setIsClosingOut] = useState(false);

  // Header chips (§67): the lifecycle status for every role, and the
  // Balance chip only for roles that see money (never instructors) - both
  // straight from the server's student row, the detail one once loaded.
  const headerStudent = studentDetailData?.data ?? student;
  const headerLifecycle = headerStudent?.lifecycleStatus;
  const showBalanceChip = canSeeMoney && headerStudent?.balance?.hasMoneyHistory === true;
  // The Balance chip opens the Enrollments tab and moves focus to the
  // Balance box once it has rendered there.
  const balanceBoxRef = React.useRef<HTMLElement>(null);
  const [focusBalanceBox, setFocusBalanceBox] = useState(false);
  const openBalanceBox = () => {
    setActiveTab('enrollments');
    setFocusBalanceBox(true);
  };
  useEffect(() => {
    if (!focusBalanceBox || activeTab !== 'enrollments' || !balanceBoxRef.current) return;
    const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    balanceBoxRef.current.scrollIntoView?.({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'start' });
    balanceBoxRef.current.focus({ preventScroll: true });
    setFocusBalanceBox(false);
    // studentDetailData: the box may render a moment later, once the record loads.
  }, [focusBalanceBox, activeTab, studentDetailData]);

  const studentLessons = lessonsData?.data?.filter(l => l.studentId === student?.id) || [];
  const instructors = instructorsData?.data || [];

  // "Book again" is only offered when this student has a prior lesson to
  // prefill from - scoped, cheap query rather than reusing the bulk
  // lessonsData above (which is itself gated to the progress/history tabs
  // and would require opening one of those tabs just to know whether the
  // button should appear).
  const { data: mostRecentLessonData } = useQuery({
    queryKey: ['lessons', 'most-recent', student?.id],
    queryFn: () => lessonsApi.getMostRecentByStudent(student!.id),
    enabled: isEditing && !!student,
  });
  const mostRecentLesson = mostRecentLessonData?.data ?? null;

  // Siblings, derived from shared guardians. 1 + G queries per open (G =
  // this student's guardian count, typically 1-2) - fine at this app's
  // scale; each query is independently cached, so opening two siblings'
  // modals doesn't re-fetch the same guardian's student list twice.
  const { data: myGuardiansData } = useQuery({
    queryKey: ['students', student?.id, 'guardians'],
    queryFn: () => guardiansApi.getForStudent(student!.id),
    enabled: isEditing,
  });
  const guardianIdsForSiblings = (myGuardiansData?.data ?? []).map(g => g.id);
  const siblingQueries = useQueries({
    queries: guardianIdsForSiblings.map(gId => ({
      queryKey: ['guardians', gId, 'students'],
      queryFn: () => guardiansApi.getStudentsForGuardian(gId),
      enabled: isEditing,
    })),
  });
  const siblings = useMemo(() => {
    const seen = new Map<string, Student>();
    siblingQueries.forEach(q => (q.data?.data ?? []).forEach((s: Student) => {
      if (s.id !== student?.id) seen.set(s.id, s);
    }));
    return Array.from(seen.values());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(siblingQueries.map(q => q.data)), student?.id]);

  // GuardianSubPanel's DisplayGuardian shape for edit mode - real linked
  // guardians, keyed by their real guardian id.
  const editGuardianRows: DisplayGuardian[] = (myGuardiansData?.data ?? []).map(g => ({
    key: g.id,
    firstName: g.firstName,
    lastName: g.lastName,
    email: g.email,
    phone: g.phone,
    relationship: g.relationship,
    isPrimary: g.isPrimary,
  }));

  const [formData, setFormData] = useState<CreateStudentInput>({
    fullName: '',
    firstName: '',
    lastName: prefillFromGuardian?.lastName || '',
    middleName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    address: '',
    addressLine1: prefillFromGuardian?.addressLine1 || '',
    addressLine2: prefillFromGuardian?.addressLine2 || '',
    city: prefillFromGuardian?.city || '',
    state: prefillFromGuardian?.state || '',
    zipCode: prefillFromGuardian?.zipCode || '',
    pickupAddressDifferentFromHome: false,
    pickupAddressLine1: '',
    pickupAddressLine2: '',
    pickupCity: '',
    pickupState: '',
    pickupZipCode: '',
    emergencyContactFirstName: prefillFromGuardian?.emergencyContactFirstName || '',
    emergencyContactLastName: prefillFromGuardian?.emergencyContactLastName || '',
    emergencyContactPhone: prefillFromGuardian?.emergencyContactPhone || '',
    emergencyContact2FirstName: '',
    emergencyContact2LastName: '',
    emergencyContact2Phone: '',
    hoursRequired: defaultHoursRequired,
    learnerPermitNumber: '',
    learnerPermitIssueDate: '',
    learnerPermitExpiration: '',
    notes: '',
  });
  // What a new student's form opened with (§116). An edit has openedWith, below.
  const [blank] = useState(formData);
  /** The hours the form filled in last, by itself. */
  const filledInHours = React.useRef(defaultHoursRequired);

  // Calculate student age from formData, on the SCHOOL's calendar day
  // (tenantNow.today) - never the browser's (fix/date-decisions, section 61).
  // Unknown until tenantNow loads, and unknown is treated as a minor.
  const studentAge = calculateAge(formData.dateOfBirth || '', tenantNow?.today);
  const isAdult = studentAge !== null && studentAge >= 18;

  // Needs-attention reasons for the header summary below - the SAME
  // computation Students.tsx's row-flag tooltip reads (studentStatus.ts),
  // so the list and this detail view can never disagree about why a
  // student is flagged. Empty for a create-in-progress (no student yet).
  const attentionReasons = useMemo(
    () => (isEditing && student
      ? getNeedsAttentionReasons(student, lessonsData?.data || [], attentionNow, noShowStudentIds)
      : []),
    [isEditing, student, lessonsData, attentionNow, noShowStudentIds]
  );

  // --- Program toggle (create mode only) - sets up the student's FIRST
  // enrollment in the same step as creation. Behind-the-Wheel (default)
  // matches today's behavior exactly (no fields, no change). Driver
  // Education reveals delivery mode; Classroom additionally reveals an
  // inline cohort picker (optional - "assign later" stays valid). The
  // DE-before-BTW prerequisite is operational knowledge the admin handles
  // on the call, never enforced here.
  const [initialProgramType, setInitialProgramType] = useState<'driver_training' | 'driver_education'>(
    initialEnrollmentPreset ? 'driver_education' : 'driver_training'
  );
  const [initialDeliveryMode, setInitialDeliveryMode] = useState<'classroom' | 'online' | null>(
    initialEnrollmentPreset ? 'classroom' : null
  );
  const [initialCohortId, setInitialCohortId] = useState<string>(initialEnrollmentPreset?.cohortId ?? '');
  // DE's one flat course fee, prefilled from the tenant's classroom/online
  // default the moment a delivery mode is picked - same "prefill, admin
  // can override, never re-prefill after a manual edit" relationship
  // defaultLessonCost has to a lesson's cost (SmartBookingForm's
  // costTouched pattern).
  const [initialDeCost, setInitialDeCost] = useState<string>('');
  const [initialDeCostTouched, setInitialDeCostTouched] = useState(false);
  const defaultDeCost = String(
    (initialDeliveryMode === 'classroom' ? settings?.defaultDeClassroomCost : settings?.defaultDeOnlineCost) ?? 150
  );

  useEffect(() => {
    if (initialProgramType !== 'driver_education' || !initialDeliveryMode || initialDeCostTouched) return;
    setInitialDeCost(defaultDeCost);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProgramType, initialDeliveryMode, settings?.defaultDeClassroomCost, settings?.defaultDeOnlineCost]);

  const { data: joinableCohortsForCreateData } = useQuery({
    queryKey: ['classroom', 'cohorts'],
    queryFn: () => classroomApi.getCohorts(),
    enabled: !isEditing && initialProgramType === 'driver_education' && initialDeliveryMode === 'classroom',
  });
  const joinableCohortsForCreate = joinableCohortsForCreateData?.data?.filter((c) => c.status !== 'cancelled') ?? [];

  // Gates the program-specific fields below (permit, training hours,
  // address required-ness): true only while creating a new student with
  // Driver Education selected. A DE student has no learner's permit yet -
  // they earn it BY completing DE, which is the prerequisite for BTW - so
  // permit/hours fields (BTW-only concepts) never show here. Editing an
  // existing student always shows the full field set regardless of which
  // program(s) they're enrolled in, since edit mode isn't tied to a
  // single "which program am I creating" choice the way create mode is.
  const isDriverEducationCreate = !isEditing && initialProgramType === 'driver_education';

  // --- Guardian selection ---
  // Constraint C: selecting a candidate or "create new" only sets local
  // state here - the actual link/create only happens on explicit
  // confirmation (handleSubmit for create mode, submitGuardianForEdit for
  // edit mode). The picker itself (guardianMode/guardianQuery/etc) is
  // shared between create and edit mode - same UI, same Constraint B
  // query-routing, just a different "on confirm" destination.
  const [guardianMode, setGuardianMode] = useState<GuardianSelectionMode>(
    prefillFromGuardian ? 'selected-existing' : 'fields'
  );
  const [guardianQuery, setGuardianQuery] = useState('');
  const [selectedGuardianId, setSelectedGuardianId] = useState<string | null>(
    prefillFromGuardian?.guardianId ?? null
  );
  const [selectedGuardian, setSelectedGuardian] = useState<GuardianCandidate | null>(null);
  const [newGuardianFields, setNewGuardianFields] = useState({
    firstName: '',
    lastName: prefillFromGuardian?.lastName || '',
    email: '',
    phone: '',
    relationship: '' as GuardianRelationship | '',
  });
  const [guardianRelationship, setGuardianRelationship] = useState<GuardianRelationship | ''>('');
  const [sameAsGuardian, setSameAsGuardian] = useState(false);
  // Which linked/staged guardian "same as guardian" should copy from, once
  // 2+ guardians make the source ambiguous. Unset (null) is fine when there's
  // 0 or 1 guardian - the single-guardian case doesn't need a selection.
  const [sameAsGuardianId, setSameAsGuardianId] = useState<string | null>(null);

  // Progressive emergency contacts: the whole block is collapsed behind a
  // checkbox, unchecked by default when empty and checked automatically
  // when the incoming student/formData already has emergency-contact data
  // (so nothing existing is ever hidden from view). Unchecking never
  // clears already-entered data, matching "same as guardian"'s existing
  // non-destructive-uncheck behavior.
  const [emergencyContactEnabled, setEmergencyContactEnabled] = useState(
    Boolean(prefillFromGuardian?.emergencyContactFirstName || prefillFromGuardian?.emergencyContactPhone)
  );
  const [showDuplicateConfirm, setShowDuplicateConfirm] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<Guardian[]>([]);
  const [stagingError, setStagingError] = useState('');

  // Create mode: guardians staged locally, nothing persisted until submit
  // (item 4). Edit mode: the picker is opened on demand via the sub-panel's
  // "+ Add guardian" affordance. Both modes use the same isAddingGuardian
  // flag to control whether the picker is showing; create mode starts with
  // it open only when there's nothing staged yet and no prefill (matching
  // the old "always visible in create mode" behavior for the common
  // single-guardian case), and edit mode always starts closed.
  const [stagedGuardians, setStagedGuardians] = useState<StagedGuardian[]>(() => {
    if (!prefillFromGuardian) return [];
    return [{
      key: prefillFromGuardian.guardianId,
      mode: 'existing',
      guardianId: prefillFromGuardian.guardianId,
      display: {
        id: prefillFromGuardian.guardianId,
        tenantId: '',
        firstName: null,
        lastName: prefillFromGuardian.lastName ?? null,
        email: null,
        phone: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        linkedStudentNames: [],
      },
      relationship: '',
      isPrimary: true,
    }];
  });
  const [isAddingGuardian, setIsAddingGuardian] = useState(!isEditing && !prefillFromGuardian);

  const [stagedAtFirst] = useState(stagedGuardians);

  const picker = {
    ...newGuardianFields,
    query: guardianMode === 'search' ? guardianQuery : '',
    selected: selectedGuardianId ?? '',
    selectedAs: guardianRelationship,
  };
  // It can still hold what was added last time it was open.
  const [pickerOpenedWith, setPickerOpenedWith] = useState(picker);
  const openPicker = () => {
    setPickerOpenedWith(picker);
    setIsAddingGuardian(true);
  };

  const isPickerOpen = isAddingGuardian;

  // GuardianSubPanel's DisplayGuardian shape for create mode - staged
  // guardians, keyed by their client-generated key (or the real guardianId
  // for a staged 'existing' entry).
  const stagedGuardianRows: DisplayGuardian[] = stagedGuardians.map(g => ({
    key: g.key,
    firstName: g.mode === 'existing' ? g.display.firstName : g.firstName || null,
    lastName: g.mode === 'existing' ? g.display.lastName : g.lastName || null,
    email: g.mode === 'existing' ? g.display.email : g.email || null,
    phone: g.mode === 'existing' ? g.display.phone : g.phone || null,
    relationship: g.relationship || null,
    isPrimary: g.isPrimary,
  }));

  // Source list for "same as guardian" - the real linked guardians in edit
  // mode, or the locally-staged ones in create mode. Same list the sub-panel
  // itself renders, so the radio options always match what's on screen.
  const availableGuardiansForCopy: DisplayGuardian[] = isEditing ? editGuardianRows : stagedGuardianRows;

  const candidates = useGuardianSearch(guardianQuery, isPickerOpen && guardianMode === 'search');

  // Inline match hint (item 2): while the user types into the blank
  // guardian fields, keep calling the same candidate endpoint the type-ahead
  // uses (Constraint B - backend does all matching, this just routes params)
  // so a returning family's existing guardian can surface as an unobtrusive
  // suggestion instead of only being reachable through "Link existing
  // guardian". Debounced the same way as the search box.
  const newGuardianHintCandidates = useGuardianHints(newGuardianFields, isPickerOpen && guardianMode === 'fields');

  const handleSelectCandidate = (candidate: GuardianCandidate) => {
    setSelectedGuardianId(candidate.id);
    setSelectedGuardian(candidate);
    setGuardianMode('selected-existing');
  };

  const handleLinkExistingGuardian = () => {
    setGuardianMode('search');
  };

  const handleUseFields = () => {
    setNewGuardianFields(prev => ({
      ...prev,
      // Prefill lastName once from the student's own last name, on first
      // entry into the fields, not re-synced afterward so it doesn't
      // clobber an in-progress edit.
      lastName: prev.lastName || formData.lastName || '',
    }));
    setGuardianMode('fields');
  };

  const handleResetGuardianSelection = () => {
    setGuardianMode('fields');
    setGuardianQuery('');
    setSelectedGuardianId(null);
    setSelectedGuardian(null);
  };

  // Update hoursRequired when settings load
  useEffect(() => {
    if (!student && defaultHoursRequired) {
      filledInHours.current = defaultHoursRequired;
      setFormData(prev => ({ ...prev, hoursRequired: defaultHoursRequired }));
    }
  }, [defaultHoursRequired, student]);

  // Auto-adjust hours based on age (only for new students)
  // Under 18: Use default hours (CA requires 6 hours)
  // 18+: Default to fewer hours (adults typically want 1-2 lessons)
  useEffect(() => {
    if (!student && formData.dateOfBirth) {
      const age = calculateAge(formData.dateOfBirth, tenantNow?.today);
      if (age !== null) {
        const suggestedHours = age >= 18 ? adultHoursDefault : defaultHoursRequired;
        filledInHours.current = suggestedHours;
        setFormData(prev => ({ ...prev, hoursRequired: suggestedHours }));
      }
    }
  }, [formData.dateOfBirth, student, defaultHoursRequired, adultHoursDefault, tenantNow?.today]);

  // What the edit form opened with: an edit sends only what is different from
  // it (§113), so it never puts back what a colleague changed meanwhile, and
  // never asks the server for hours it can't change (§87).
  const openedWith = React.useRef<Values>({});

  useEffect(() => {
    if (student) {
      // The program's own hours (activeEnrollment - the one the list shows);
      // progress only carries them on the minors' hours track (§87).
      // Number(): the API sends Postgres numeric as "6.00" - the box shows 6
      // and "unchanged" compares numbers (section 91).
      const hours = hoursOnFile(student, defaultHoursRequired);
      const onFile: CreateStudentInput = {
        fullName: student.fullName,
        firstName: student.firstName || '',
        lastName: student.lastName || '',
        middleName: student.middleName || '',
        email: student.email,
        phone: student.phone || undefined,
        dateOfBirth: student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().split('T')[0] : '',
        address: student.address || '',
        addressLine1: student.addressLine1 || '',
        addressLine2: student.addressLine2 || '',
        city: student.city || '',
        state: student.state || '',
        zipCode: student.zipCode || '',
        pickupAddressDifferentFromHome: student.pickupAddressDifferentFromHome ?? false,
        pickupAddressLine1: student.pickupAddressLine1 || '',
        pickupAddressLine2: student.pickupAddressLine2 || '',
        pickupCity: student.pickupCity || '',
        pickupState: student.pickupState || '',
        pickupZipCode: student.pickupZipCode || '',
        emergencyContactFirstName: student.emergencyContactFirstName || '',
        emergencyContactLastName: student.emergencyContactLastName || '',
        emergencyContactPhone: student.emergencyContactPhone || '',
        emergencyContact2FirstName: student.emergencyContact2FirstName || '',
        emergencyContact2LastName: student.emergencyContact2LastName || '',
        emergencyContact2Phone: student.emergencyContact2Phone || '',
        // hoursRequired moved off the student onto their driver_training
        // enrollment - read via activeEnrollment / progress (above).
        hoursRequired: hours,
        learnerPermitNumber: student.learnerPermitNumber || '',
        learnerPermitIssueDate: student.learnerPermitIssueDate
          ? new Date(student.learnerPermitIssueDate).toISOString().split('T')[0]
          : '',
        learnerPermitExpiration: student.learnerPermitExpiration
          ? new Date(student.learnerPermitExpiration).toISOString().split('T')[0]
          : '',
        notes: student.notes || '',
      };
      openedWith.current = asValues(onFile);
      setFormData(onFile);
      if (
        student.emergencyContactFirstName || student.emergencyContactLastName || student.emergencyContactPhone ||
        student.emergencyContact2FirstName || student.emergencyContact2LastName || student.emergencyContact2Phone
      ) {
        setEmergencyContactEnabled(true);
      }
    }
  }, [student, defaultHoursRequired]);

  const createMutation = useMutation({
    mutationFn: (data: CreateStudentInput) => studentsApi.create(data),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      // Store the created student to show success options
      if (response.data) {
        setCreatedStudent(response.data);
      } else {
        onClose();
      }
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Create student error:', error);
    },
  });

  // Constraint A: the only entry point for creating a student together
  // with a guardian - one atomic backend call, never create + a separate
  // link request.
  const createWithGuardianMutation = useMutation({
    mutationFn: studentsApi.createWithGuardian,
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['guardians'] });
      if (response.data) {
        setCreatedStudent(response.data.student);
      } else {
        onClose();
      }
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Create student with guardian error:', error);
    },
  });

  // The cohort-join step of the creation-time toggle: the student (with
  // its driver_education/classroom enrollment) already exists by the time
  // this runs - joining is a second, explicit step against that
  // enrollment's own id, via the identical race-safe joinCohort every
  // other entry point uses (the roster's Existing-student add, the
  // enrollment sub-panel's "add later" flow). Looks up the new student's
  // enrollments rather than trusting either create response to already
  // carry the enrollment id, since createStudentWithGuardian's response
  // shape doesn't include it (createStudent's does, via getStudentById,
  // but a single lookup here keeps both create paths identical).
  const joinCohortAfterCreateMutation = useMutation({
    mutationFn: async ({ studentId, cohortId }: { studentId: string; cohortId: string }) => {
      const enrollmentsResponse = await enrollmentsApi.getForStudent(studentId);
      const deEnrollment = enrollmentsResponse.data?.find((e) => e.programType === 'driver_education');
      if (!deEnrollment) {
        throw new Error('driver_education enrollment not found for the newly created student');
      }
      await classroomApi.joinCohort(cohortId, deEnrollment.id);
    },
    onSuccess: (_data, { cohortId }) => {
      queryClient.invalidateQueries({ queryKey: ['classroom', 'cohorts'] });
      queryClient.invalidateQueries({ queryKey: ['classroom', 'cohort-roster', cohortId] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (changes: StudentChanges) => studentsApi.update(student!.id, changes),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
    onError: (error: Error & { response?: { status?: number; data?: { error?: string } } }) => {
      // A deliberate refusal (4xx: e.g. hours locked by a certificate) is shown
      // on screen from updateMutation.error and is not a bug - no console
      // error (section 91). Anything else is still logged for debugging.
      const status = error.response?.status;
      if (status !== undefined && status >= 400 && status < 500) return;
      console.error('Update student error:', error);
    },
  });

  // Edit-mode guardian actions - the student already exists, so each of
  // these calls the API immediately rather than staging anything (contrast
  // with create mode's stagedGuardians, item 4). All four invalidate both
  // this student's guardian list and the siblings-driving query.
  const invalidateGuardianQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['students', student?.id, 'guardians'] });
    queryClient.invalidateQueries({ queryKey: ['students'] });
    queryClient.invalidateQueries({ queryKey: ['guardians'] });
  };

  const linkGuardianMutation = useMutation({
    mutationFn: (data: { guardianId: string; relationship?: GuardianRelationship; isPrimary?: boolean }) =>
      guardiansApi.linkToStudent(student!.id, data),
    onSuccess: () => {
      invalidateGuardianQueries();
      setIsAddingGuardian(false);
      handleResetGuardianSelection();
    },
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Link guardian error:', error);
    },
  });

  const unlinkGuardianMutation = useMutation({
    mutationFn: (guardianId: string) => guardiansApi.unlinkFromStudent(student!.id, guardianId),
    onSuccess: () => invalidateGuardianQueries(),
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Unlink guardian error:', error);
    },
  });

  const updateRelationshipMutation = useMutation({
    mutationFn: ({ guardianId, relationship }: { guardianId: string; relationship: GuardianRelationship | null }) =>
      guardiansApi.updateRelationship(student!.id, guardianId, relationship),
    onSuccess: () => invalidateGuardianQueries(),
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Update guardian relationship error:', error);
    },
  });

  const setPrimaryGuardianMutation = useMutation({
    mutationFn: (guardianId: string) => guardiansApi.setPrimary(student!.id, guardianId),
    onSuccess: () => invalidateGuardianQueries(),
    onError: (error: Error & { response?: { data?: { error?: string } } }) => {
      console.error('Set primary guardian error:', error);
    },
  });

  // Turning-18 admin actions: keep on hours track / switch to lessons track /
  // mark complete. trackOverride/completion moved to the enrollment
  // (Constraint A/D) - both act on the student's active driver_training
  // enrollment, not the student record itself. Both refetch the student
  // list so the alert clears immediately once resolved.
  const trackOverrideMutation = useMutation({
    mutationFn: (trackOverride: 'hours' | 'lessons') =>
      enrollmentsApi.update(student!.activeEnrollment!.id, { trackOverride }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
    },
  });

  // No reason on the complete path (item 1) - enrollmentsApi.complete's
  // reason parameter is optional; only reopen/withdraw require one.
  const sendCompleteOnce = useSendOnce();
  const completeMutation = useMutation({
    mutationFn: () => enrollmentsApi.complete(student!.activeEnrollment!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
  });

  // Archive early (Phase 4) - seals a completed record now, before the
  // eligibility worklist's own trigger would naturally fire. Closes the
  // modal since an archived student no longer belongs in the working
  // Students list this modal was opened from.
  const [showArchiveEarlyConfirm, setArchiveEarlyConfirm] = useState(false);
  /** Asked again, it doesn't still say why it failed before. */
  const setShowArchiveEarlyConfirm = (asking: boolean) => {
    archiveEarlyMutation.reset();
    setArchiveEarlyConfirm(asking);
  };
  const archiveEarlyMutation = useMutation({
    mutationFn: () => studentsApi.archive(student!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      onClose();
    },
  });

  // Hold active (Phase 4) - excludes this student from the archive
  // worklist with no auto-expiry; a required reason keeps a later review
  // (the Archive page's Held tab) meaningful rather than a bare flag.
  const [showArchiveHoldForm, setShowArchiveHoldForm] = useState(false);
  const [archiveHoldReason, setArchiveHoldReason] = useState('');
  const archiveHoldMutation = useMutation({
    mutationFn: () => studentsApi.archiveHold(student!.id, archiveHoldReason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      setShowArchiveHoldForm(false);
      setArchiveHoldReason('');
    },
  });

  const clearArchiveHoldMutation = useMutation({
    mutationFn: () => studentsApi.clearArchiveHold(student!.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
    },
  });

  // Enrollments tab (Item 4) - add / complete / reopen. "Add" is always an
  // explicit two-step action: a click reveals the form (isAddingProgramType),
  // nothing is sent until the form's own "Add enrollment" button is clicked.
  const [isAddingProgramType, setIsAddingProgramType] = useState<ProgramType | null>(null);
  const [completingEnrollmentId, setCompletingEnrollmentId] = useState<string | null>(null);
  // Too few driving hours: said before completing, never a refusal (ARCHITECTURE §122).
  const shortOf = (enrollmentId: string | null | undefined) => {
    if (!student || !enrollmentId) return null;
    const enrollment = enrollments.find((e) => e.id === enrollmentId);
    // activeEnrollment is behind the wheel, and student.progress is its progress.
    const progress = enrollment?.progress ?? (student.activeEnrollment?.id === enrollmentId ? student.progress : undefined);
    return enrollment?.programType === 'driver_education' ? null : shortHours(progress, student, tenantNow?.today);
  };
  const completingShort = shortOf(completingEnrollmentId);
  const turned18Short = shortOf(student?.activeEnrollment?.id);

  // Reopen is a guarded write server-side (requires a reason, owner/admin
  // only) - the UI mirrors that: a confirm step naming the consequences up
  // front (certificateExists is only known AFTER the call - the backend has
  // no pre-flight check endpoint - so the warning is stated generically in
  // the confirm step, then surfaced concretely if the response confirms a
  // certificate exists; the endpoint does NOT touch the certificate itself,
  // see enrollmentService.reopenEnrollment's TODO).
  const [reopeningEnrollmentId, setReopeningEnrollmentId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenedCertificateNotice, setReopenedCertificateNotice] = useState<string | null>(null);

  const invalidateEnrollmentQueries = () => {
    queryClient.invalidateQueries({ queryKey: ['students', student?.id, 'enrollments'] });
    queryClient.invalidateQueries({ queryKey: ['students'] });
  };

  // Only fetched while actively adding a driver_education enrollment - the
  // "join a class" picker's data source. Cohort CREATION never happens
  // here, only from the Classroom page - this is read-only.
  const { data: joinableCohortsData } = useQuery({
    queryKey: ['classroom', 'cohorts'],
    queryFn: () => classroomApi.getCohorts(),
    enabled: isAddingProgramType === 'driver_education',
  });
  const joinableCohorts = useMemo(
    () => (joinableCohortsData?.data || []).filter((c) => c.status !== 'cancelled' && c.enrolledCount < c.capacity),
    [joinableCohortsData]
  );

  const createEnrollmentMutation = useMutation({
    mutationFn: async (data: {
      programType: ProgramType;
      hoursRequired?: number;
      manualCompletedHours?: number;
      deDeliveryMode?: 'classroom' | 'online';
      joinCohortId?: string;
      totalCost?: number;
    }) => {
      const { joinCohortId, ...enrollmentData } = data;
      const response = await enrollmentsApi.create(student!.id, enrollmentData);
      // Joining is a second, explicit step against the just-created
      // enrollment's own id - never implicit, and never bundled into the
      // enrollment-creation endpoint itself.
      if (joinCohortId && response.data) {
        await classroomApi.joinCohort(joinCohortId, response.data.id);
      }
      return response;
    },
    onSuccess: () => {
      invalidateEnrollmentQueries();
      queryClient.invalidateQueries({ queryKey: ['classroom', 'cohorts'] });
      setIsAddingProgramType(null);
    },
  });

  // Directional DE -> BTW (item 5) - a distinct action from the generic
  // "Add driver training enrollment" flow above: it can carry a permit and
  // an external-DE-completion stamp, written atomically server-side in one
  // transaction (enrollmentsApi.enrollInBtw / enrollInBtw service function).
  const [isEnrollingBtw, setIsEnrollingBtw] = useState(false);
  const enrollInBtwMutation = useMutation({
    mutationFn: (data: Parameters<typeof enrollmentsApi.enrollInBtw>[1]) =>
      enrollmentsApi.enrollInBtw(student!.id, data),
    onSuccess: () => {
      invalidateEnrollmentQueries();
      queryClient.invalidateQueries({ queryKey: ['students', student?.id, 'detail'] });
      setIsEnrollingBtw(false);
    },
  });

  // No reason on the complete path (item 1) - enrollmentsApi.complete's
  // reason parameter is optional; only reopen/withdraw require one.
  const completeEnrollmentMutation = useMutation({
    mutationFn: ({ id }: { id: string }) => enrollmentsApi.complete(id),
    onSuccess: () => {
      invalidateEnrollmentQueries();
      setCompletingEnrollmentId(null);
    },
  });
  const completeEnrollmentIsDobRequired = apiErrorCode(completeEnrollmentMutation.error) === 'DOB_REQUIRED';

  const reopenEnrollmentMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => enrollmentsApi.reopen(id, reason),
    onSuccess: (response) => {
      invalidateEnrollmentQueries();
      setReopeningEnrollmentId(null);
      setReopenReason('');
      if (response.data?.certificateExists) {
        setReopenedCertificateNotice(
          'This enrollment had an issued certificate. Reopening did NOT void, unlink, or otherwise change that certificate - handle it separately.'
        );
      }
    },
  });

  // Withdraw is a guarded write server-side (requires a reason, owner/admin
  // only) - same shape as reopen. Only callable on an active enrollment.
  const [withdrawingEnrollmentId, setWithdrawingEnrollmentId] = useState<string | null>(null);
  const [withdrawReason, setWithdrawReason] = useState('');

  const withdrawEnrollmentMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => enrollmentsApi.withdraw(id, reason),
    onSuccess: () => {
      invalidateEnrollmentQueries();
      setWithdrawingEnrollmentId(null);
      setWithdrawReason('');
    },
  });

  // Recording a certificate has NO age check - available for any completed
  // enrollment, not just the ones the certificates worklist surfaces.
  const [recordingCertificateEnrollmentId, setRecordingCertificateEnrollmentId] = useState<string | null>(null);
  const [certificateSerialNumber, setCertificateSerialNumber] = useState('');
  const [certificateIssueDate, setCertificateIssueDate] = useState('');

  const { data: certificatesData } = useQuery({
    queryKey: ['students', student?.id, 'certificates', enrollments.map(e => e.id).join(',')],
    queryFn: () => certificatesApi.getForEnrollments(enrollments.map(e => e.id)),
    enabled: isEditing && activeTab === 'enrollments' && !!student && enrollments.length > 0,
  });
  const certificatesByEnrollmentId = certificatesData?.data ?? {};

  const recordCertificateMutation = useMutation({
    mutationFn: ({ id, serialNumber, issueDate }: { id: string; serialNumber: string; issueDate: string }) =>
      certificatesApi.record(id, { serialNumber, issueDate }),
    onSuccess: () => {
      invalidateEnrollmentQueries();
      queryClient.invalidateQueries({ queryKey: ['students', student?.id, 'certificates'] });
      setRecordingCertificateEnrollmentId(null);
      setCertificateSerialNumber('');
      setCertificateIssueDate('');
    },
  });
  const recordCertificateIsDobRequired = apiErrorCode(recordCertificateMutation.error) === 'DOB_REQUIRED';

  // A training-received transcript (13 CCR §340.27) triggers a direct
  // browser download - the endpoint is authenticated (unlike the public
  // .ics feed), so a plain <a href> wouldn't carry the axios client's auth
  // header; fetch the blob through apiClient, then hand the browser a
  // client-side object URL to save.
  const [generatingTranscriptEnrollmentId, setGeneratingTranscriptEnrollmentId] = useState<string | null>(null);

  const generateTranscriptMutation = useMutation({
    mutationFn: (enrollmentId: string) => enrollmentsApi.getWithdrawalTranscript(enrollmentId),
    onMutate: (enrollmentId: string) => setGeneratingTranscriptEnrollmentId(enrollmentId),
    onSuccess: ({ content, filename }) => {
      const blob = new Blob([content], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    },
    onSettled: () => setGeneratingTranscriptEnrollmentId(null),
  });
  const generateTranscriptIsDobRequired = apiErrorCode(generateTranscriptMutation.error) === 'DOB_REQUIRED';

  const { data: feeFlagsData } = useQuery({
    queryKey: ['fee-flags', 'student', student?.id],
    queryFn: () => feeFlagsApi.getOutstandingForStudent(student!.id),
    enabled: !!student?.id,
  });
  const outstandingFeeFlags = feeFlagsData?.data || [];

  const waiveFeeFlagMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => feeFlagsApi.waive(id, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fee-flags', 'student', student?.id] });
    },
  });

  // §73: staff ASK to waive a fee owed to the school; an owner/admin
  // approves. Nothing changes until then. A fee owed to the instructor
  // can't be asked for at all (the server refuses it too).
  const [waiveRequestSent, setWaiveRequestSent] = useState<string | null>(null);
  const requestWaiverMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      approvalsApi.create(newApprovalRequest('fee_waiver', id, { note: reason })),
    onSuccess: (_data, { id }) => {
      setWaiveRequestSent(id);
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
    },
  });

  const recordFeeFlagPaymentMutation = useMutation({
    mutationFn: (id: string) => feeFlagsApi.recordPayment(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fee-flags', 'student', student?.id] });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
    },
  });

  // "Paid" for ALL of this student's outstanding fees at once, for the
  // persistent actions bar - the same MarkFeesPaidDialog as the Students
  // list's per-row fee action (feeFlagService.markStudentFeesPaid is the
  // single source of truth: payee-aware per flag, one transaction).
  const [markingFeesPaid, setMarkingFeesPaid] = useState(false);
  // Read from the signed-in role here, not from props, so the modal behaves
  // the same wherever it is opened (Students, Dashboard, Classroom roster).
  // Waive, undoing "Paid to instructor" and issuing a certificate are
  // owner/admin only (§72); marking fees paid and the fee history are for
  // the office (owner/admin/staff).
  const { user: currentUser } = useAuth();
  const canManageFees = currentUser?.role === 'owner' || currentUser?.role === 'admin';
  const canTakeFees = canManageFees || currentUser?.role === 'staff';
  const canRequestWaiver = currentUser?.role === 'staff';

  const [waivingFeeFlagId, setWaivingFeeFlagId] = useState<string | null>(null);
  const [waiveReason, setWaiveReason] = useState('');

  const [validationError, setValidationError] = useState<string>('');
  const [showCompletionPrompt, setShowCompletionPrompt] = useState(false);

  // External driver_education prerequisite (Item 3) - display + edit on the
  // driver_training enrollment, no booking gate. Local edit state mirrors
  // the fee-flag waive form's pattern: a toggle plus draft fields, nothing
  // sent until explicit save.
  const [isEditingExternalDe, setIsEditingExternalDe] = useState(false);
  const [externalDeCompleted, setExternalDeCompleted] = useState(false);
  const [externalDeCompletedDate, setExternalDeCompletedDate] = useState('');
  const [externalDeProvider, setExternalDeProvider] = useState('');

  const externalDeMutation = useMutation({
    mutationFn: () =>
      enrollmentsApi.update(driverTrainingEnrollment!.id, {
        externalDeCompleted,
        externalDeCompletedDate: externalDeCompleted ? (externalDeCompletedDate || null) : null,
        externalDeProvider: externalDeCompleted ? (externalDeProvider.trim() || null) : null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['students', student?.id, 'enrollments'] });
      setIsEditingExternalDe(false);
    },
  });

  const externalDeOnFile = {
    externalDeCompleted: driverTrainingEnrollment?.externalDeCompleted ?? false,
    externalDeCompletedDate: driverTrainingEnrollment?.externalDeCompletedDate
      ? new Date(driverTrainingEnrollment.externalDeCompletedDate).toISOString().split('T')[0]
      : '',
    externalDeProvider: driverTrainingEnrollment?.externalDeProvider ?? '',
  };
  const startEditingExternalDe = () => {
    setExternalDeCompleted(externalDeOnFile.externalDeCompleted);
    setExternalDeCompletedDate(externalDeOnFile.externalDeCompletedDate);
    setExternalDeProvider(externalDeOnFile.externalDeProvider);
    setIsEditingExternalDe(true);
  };

  // Get error message from mutation
  const errorMessage = validationError ||
                       createMutation.error?.response?.data?.error ||
                       createWithGuardianMutation.error?.response?.data?.error ||
                       updateMutation.error?.response?.data?.error ||
                       (createMutation.isError ? 'Failed to create student' : '') ||
                       (createWithGuardianMutation.isError ? 'Failed to create student' : '') ||
                       (updateMutation.isError ? 'Failed to update student' : '');

  // Sends every STAGED guardian to createWithGuardian in a single request -
  // one atomic transaction for the student + however many guardians were
  // staged (Constraint A), never N separate calls. Any guardian still sitting
  // in the picker (not yet staged) is ignored - the user must click
  // "Add Guardian" to stage it first, same as any other staged entry.
  const submitWithStagedGuardians = async (submitData: CreateStudentInput): Promise<string | undefined> => {
    const response = await createWithGuardianMutation.mutateAsync({
      student: submitData,
      guardians: stagedGuardians.map(g =>
        g.mode === 'existing'
          ? { mode: 'existing' as const, guardianId: g.guardianId, relationship: g.relationship || undefined, isPrimary: g.isPrimary }
          : {
              mode: 'new' as const,
              firstName: g.firstName || undefined,
              lastName: g.lastName || undefined,
              email: g.email || undefined,
              phone: g.phone || undefined,
              relationship: g.relationship || undefined,
              isPrimary: g.isPrimary,
            }
      ),
    });
    return response.data?.student.id;
  };

  // Any failure in the exact-match/create/link sequence below (429 from the
  // rate limiter, a network blip, a 500) must be visible - the "Add
  // Guardian" button's only loading/label state is driven by
  // linkGuardianMutation.isPending, which is never reached if an earlier
  // await throws, so an unguarded throw here previously looked like the
  // button doing nothing at all.
  const guardianActionErrorMessage = (err: unknown): string => apiErrorMessage(err, COULD_NOT_ADD);

  // Edit-mode analogue of submitWithGuardian: the student already exists,
  // so a new guardian is created (or an existing one linked) via
  // guardiansApi.create + linkToStudent rather than the atomic
  // createWithGuardian transaction - Constraint A only governs creating a
  // student together with its guardian(s), not adding a guardian to an
  // already-existing student. Runs the same duplicate-check flow first.
  const submitGuardianForEdit = async (skipDuplicateCheck = false) => {
    setStagingError('');

    try {
      if (guardianMode === 'fields' && !skipDuplicateCheck) {
        const matches = await guardiansLike(newGuardianFields);
        if (matches.length > 0) {
          setDuplicateMatches(matches);
          setShowDuplicateConfirm(true);
          return; // halt - wait for an explicit choice in the confirm panel
        }
      }

      if (guardianMode === 'selected-existing') {
        await linkGuardianMutation.mutateAsync({
          guardianId: selectedGuardianId!,
          relationship: guardianRelationship || undefined,
        });
      } else {
        await linkGuardianMutation.mutateAsync({
          guardianId: await createGuardian(newGuardianFields),
          relationship: newGuardianFields.relationship || undefined,
        });
      }
    } catch (err) {
      setStagingError(guardianActionErrorMessage(err));
    }
  };

  // Create-mode analogue: stages the picker's current selection locally
  // instead of hitting the API - nothing persists until the whole form is
  // submitted (item 4). Still runs the duplicate-check flow per staged
  // guardian (Constraint C), and additionally prevents staging the same
  // guardian twice (same guardianId for 'existing', or the same non-empty
  // email/phone for 'new') so the rejection is immediate rather than only
  // surfacing at submit time.
  const stageGuardian = async (skipDuplicateCheck = false) => {
    setStagingError('');

    try {
      if (guardianMode === 'selected-existing') {
        if (stagedGuardians.some(g => g.mode === 'existing' && g.guardianId === selectedGuardianId)) {
          setStagingError('This guardian is already staged for this student.');
          return;
        }
        setStagedGuardians(prev => [...prev, {
          key: selectedGuardianId!,
          mode: 'existing',
          guardianId: selectedGuardianId!,
          display: selectedGuardian!,
          relationship: guardianRelationship,
          isPrimary: prev.length === 0,
        }]);
      } else {
        const email = newGuardianFields.email.trim().toLowerCase();
        const phone = newGuardianFields.phone.trim();
        const isDuplicateStaged = stagedGuardians.some(g => {
          if (g.mode !== 'new') return false;
          return (email && g.email.trim().toLowerCase() === email) || (phone && g.phone.trim() === phone);
        });
        if (isDuplicateStaged) {
          setStagingError('A guardian with this email or phone is already staged for this student.');
          return;
        }

        if (!skipDuplicateCheck && (email || phone)) {
          const matches = await guardiansLike(newGuardianFields);
          if (matches.length > 0) {
            setDuplicateMatches(matches);
            setShowDuplicateConfirm(true);
            return; // halt - wait for an explicit choice in the confirm panel
          }
        }

        setStagedGuardians(prev => [...prev, {
          key: nextStagedGuardianKey(),
          mode: 'new',
          firstName: newGuardianFields.firstName,
          lastName: newGuardianFields.lastName,
          email: newGuardianFields.email,
          phone: newGuardianFields.phone,
          relationship: newGuardianFields.relationship,
          isPrimary: prev.length === 0,
        }]);
      }

      setIsAddingGuardian(false);
      handleResetGuardianSelection();
    } catch (err) {
      setStagingError(guardianActionErrorMessage(err));
    }
  };

  /** What an edit has changed, the way it is saved. */
  const changedFields = () => {
    const values = asValues(formData);
    return Object.keys(values).filter((key) => !same(key, values[key], openedWith.current[key] ?? '') && !pickupUnused(key, values));
  };

  // ---- Leaving (§116) ------------------------------------------------------

  const guardianTyped =
    isPickerOpen &&
    isChanged(
      // The student's own last name is filled in by itself.
      { ...picker, lastName: picker.lastName === formData.lastName ? pickerOpenedWith.lastName : picker.lastName },
      pickerOpenedWith
    );
  const newStudentChanged = () => {
    const { hoursRequired, ...fields } = formData;
    const { hoursRequired: _hours, ...blankFields } = blank;
    const staged = (list: StagedGuardian[]) => JSON.stringify(list.map(({ key, relationship, isPrimary }) => [key, relationship, isPrimary]));
    return (
      isChanged(fields, blankFields) ||
      (Number(hoursRequired) || 0) !== filledInHours.current ||
      staged(stagedGuardians) !== staged(stagedAtFirst) ||
      initialProgramType !== (initialEnrollmentPreset ? 'driver_education' : 'driver_training') ||
      (initialProgramType === 'driver_education' &&
        (initialDeliveryMode !== (initialEnrollmentPreset ? 'classroom' : null) ||
          initialCohortId !== (initialEnrollmentPreset?.cohortId ?? '') ||
          (initialDeCostTouched && initialDeCost !== defaultDeCost)))
    );
  };
  // The small forms on the other tabs, while they are open.
  const tabTyped =
    (waivingFeeFlagId !== null && waiveReason.trim() !== '') ||
    (showArchiveHoldForm && archiveHoldReason.trim() !== '') ||
    (reopeningEnrollmentId !== null && reopenReason.trim() !== '') ||
    (withdrawingEnrollmentId !== null && withdrawReason.trim() !== '') ||
    (recordingCertificateEnrollmentId !== null &&
      (certificateSerialNumber.trim() !== '' ||
        certificateIssueDate !== (enrollments.find((e) => e.id === recordingCertificateEnrollmentId)?.completionDate ?? ''))) ||
    (isEditingExternalDe && isChanged({ externalDeCompleted, externalDeCompletedDate, externalDeProvider }, externalDeOnFile));

  const { close, leaveFor, dialog } = useFormDialog({
    label: student ? `Full record of ${student.fullName}` : 'Add a student',
    // Added: what is on the screen is saved.
    dirty: isEditing
      ? (openedWith.current.firstName !== undefined && changedFields().length > 0) || guardianTyped || tabTyped
      : !createdStudent && (newStudentChanged() || guardianTyped),
    saving: [
      createMutation, createWithGuardianMutation, joinCohortAfterCreateMutation, updateMutation, linkGuardianMutation, completeMutation,
      archiveEarlyMutation, archiveHoldMutation, createEnrollmentMutation, enrollInBtwMutation, completeEnrollmentMutation,
      reopenEnrollmentMutation, withdrawEnrollmentMutation, recordCertificateMutation, waiveFeeFlagMutation, requestWaiverMutation,
      externalDeMutation,
    ].some((save) => save.isPending),
    onClose,
    fallbackRef,
  });

  useEffect(() => {
    if (!leaveRef) return;
    leaveRef.current = leaveFor;
    return () => void (leaveRef.current = null);
  });

  const sendOnce = useSendOnce();
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // A failure is shown from the mutation that failed.
    sendOnce(submit);
  };

  const submit = async () => {
    setValidationError('');

    // Date of birth is deliberately NOT required (student-dob-optional) -
    // a student can be created with it unknown and added later via this
    // same form's edit mode. Treated as a minor everywhere age matters
    // until it's known.

    // Email is required for adults (18+); optional for minors, whose
    // guardian's email is the contact. Mirrors the backend's age-gated
    // check in studentService.createStudent/updateStudent.
    const emailProblem = adultEmailProblem(formData.email, isAdult);
    if (emailProblem) {
      setValidationError(emailProblem);
      return;
    }

    if (isEditing) {
      const values = asValues(formData);
      const changed = changedFields();
      if (changed.length === 0) return onClose();
      const changes = changesOf(...withOldAddress(values, changed, student?.address));
      // Same rule as the server (section 91), only for hours that changed.
      const hoursProblem = changes.hoursRequired == null ? null : trainingHoursProblem(changes.hoursRequired);
      const nameProblem = 'fullName' in changes && !(changes.firstName && changes.lastName) ? 'Enter a first and last name.' : null;
      if (nameProblem || hoursProblem) {
        setValidationError(nameProblem ?? hoursProblem!);
        return;
      }
      try {
        await updateMutation.mutateAsync(changes);
      } catch {
        // Shown from updateMutation.error (the server's own reason); the form
        // stays open with what was typed.
      }
      return;
    }

    // Generate fullName from structured fields
    const generatedFullName = fullNameOf(formData.firstName, formData.middleName, formData.lastName);

    const submitData: CreateStudentInput = {
      ...formData,
      fullName: generatedFullName,
      initialEnrollment: initialProgramType === 'driver_education'
        ? {
            programType: 'driver_education',
            deDeliveryMode: initialDeliveryMode ?? 'classroom',
            totalCost: initialDeCost !== '' ? parseFloat(initialDeCost) : undefined,
          }
        : { programType: 'driver_training' },
    };
    // Same rule as the server (section 91), only for hours actually being
    // sent from the box on screen (a Driver Education create hides it).
    if (!isDriverEducationCreate && submitData.hoursRequired !== undefined && submitData.hoursRequired !== null) {
      const hoursProblem = trainingHoursProblem(submitData.hoursRequired);
      if (hoursProblem) {
        setValidationError(hoursProblem);
        return;
      }
    }

    let newStudentId: string | undefined;
    if (stagedGuardians.length > 0) {
      newStudentId = await submitWithStagedGuardians(submitData);
    } else {
      const response = await createMutation.mutateAsync(submitData);
      newStudentId = response.data?.id;
    }

    // Cohort join is a second, explicit step against the just-created
    // student's driver_education enrollment - never bundled into the
    // creation request itself (matches every other joinCohort entry
    // point). Only fires when Classroom delivery AND a cohort were both
    // selected - the cohort is optional ("assign later" stays valid). A
    // rejection here (e.g. a capacity race - see "Try a different class"
    // below) is deliberately swallowed: the mutation's own isError/error
    // state already drives the recovery UI, and mutateAsync's rethrow
    // would otherwise be an unhandled rejection with nothing further for
    // handleSubmit itself to do about it.
    if (newStudentId && initialProgramType === 'driver_education' && initialDeliveryMode === 'classroom' && initialCohortId) {
      try {
        await joinCohortAfterCreateMutation.mutateAsync({ studentId: newStudentId, cohortId: initialCohortId });
      } catch {
        // Handled via joinCohortAfterCreateMutation.isError in the JSX below.
      }
    }
  };

  // Duplicate-confirm panel actions (Constraint C: both require an
  // explicit click; nothing here links automatically). Branches on
  // isEditing: edit mode links to the already-existing student immediately
  // (see submitGuardianForEdit above); create mode stages the guardian
  // (skipping its own duplicate check, since the match was already found
  // and explicitly resolved here) - the student itself isn't created until
  // the whole form is submitted, same as any other staged guardian.
  const handleLinkExistingFromDuplicate = async (guardianId: string) => {
    setSelectedGuardianId(guardianId);
    setGuardianMode('selected-existing');
    setShowDuplicateConfirm(false);

    if (isEditing) {
      await linkGuardianMutation.mutateAsync({
        guardianId,
        relationship: guardianRelationship || undefined,
      });
      return;
    }

    const match = duplicateMatches.find(m => m.id === guardianId);
    setStagedGuardians(prev => [...prev, {
      key: guardianId,
      mode: 'existing',
      guardianId,
      display: { ...(match as Guardian), linkedStudentNames: [] },
      relationship: guardianRelationship,
      isPrimary: prev.length === 0,
    }]);
    setIsAddingGuardian(false);
    handleResetGuardianSelection();
  };

  const handleCreateSeparateFromDuplicate = async () => {
    setShowDuplicateConfirm(false);

    if (isEditing) {
      await submitGuardianForEdit(true);
      return;
    }

    await stageGuardian(true);
  };

  const copyEmergencyContactFrom = (source: { firstName?: string | null; lastName?: string | null; phone?: string | null }) => {
    setFormData(prev => ({
      ...prev,
      emergencyContactFirstName: source.firstName || prev.emergencyContactFirstName,
      emergencyContactLastName: source.lastName || prev.emergencyContactLastName,
      emergencyContactPhone: source.phone || prev.emergencyContactPhone,
    }));
  };

  // Guardian-count-aware: 0 guardians has nothing to copy from and the
  // option doesn't render at all; exactly 1 copies immediately on check,
  // same as before; 2+ is ambiguous, so checking just reveals a radio list
  // (handled by handleSameAsGuardianSelect) instead of copying right away.
  const handleSameAsGuardianToggle = (checked: boolean) => {
    setSameAsGuardian(checked);
    if (!checked) {
      setSameAsGuardianId(null);
      return;
    }

    if (availableGuardiansForCopy.length === 1) {
      copyEmergencyContactFrom(availableGuardiansForCopy[0]);
      setSameAsGuardianId(availableGuardiansForCopy[0].key);
      return;
    }
  };

  const handleSameAsGuardianSelect = (key: string) => {
    setSameAsGuardianId(key);
    const source = availableGuardiansForCopy.find(g => g.key === key);
    if (source) copyEmergencyContactFrom(source);
  };

  // The student's own phone or the emergency contact's.
  const hasAtLeastOnePhone = isWholePhone(formData.phone) || isWholePhone(formData.emergencyContactPhone);

  // A minor's real point of contact is often their guardian - staged (create
  // mode) or linked (edit mode), the same list the sub-panel renders. An
  // adult's email is covered separately by the isAdult clause below.
  const hasRequiredContact = isReachable(formData, isAdult, availableGuardiansForCopy);

  // Create-mode only - editing an already-complete record should never
  // auto-scroll, since the user isn't filling it out top-to-bottom.
  const basicInfoComplete =
    !isEditing && !!formData.firstName && !!formData.lastName && (hasAtLeastOnePhone || !!formData.email);
  useEffect(() => {
    if (basicInfoComplete) scrollSectionIntoView(addressSectionRef, 'address');
  }, [basicInfoComplete]);

  const addressComplete = !isEditing && !!formData.addressLine1 && !!formData.city && !!formData.zipCode;
  useEffect(() => {
    if (addressComplete) scrollSectionIntoView(guardianSectionRef, 'guardian');
  }, [addressComplete]);

  // On successful creation, scroll to the bottom so Close/Book Lesson are
  // visible without the user having to scroll manually.
  useEffect(() => {
    if (!createdStudent) return;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    successBlockRef.current?.scrollIntoView({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'end' });
  }, [createdStudent]);

  return dialog(
    <ModalShell maxWidth="max-w-2xl" contentRef={scrollContainerRef}>
        {/* Header - Clean & Minimal. No backdrop-blur-xl here - a sticky
            header pinned over scrolling content keeps a live composited
            blur surface that costs a recomposite every scroll frame; see
            the lesson-edit-redesign investigation (ModalShell.tsx). */}
        <div className="sticky top-0 bg-surface/95 border-b border-edge-glass/40 px-6 py-4 z-10">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-12 w-12 rounded-full bg-accent-soft text-primary flex items-center justify-center font-semibold text-lg flex-shrink-0">
                {isEditing && student
                  ? student.fullName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
                  : <User className="h-5 w-5" />
                }
              </div>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-tx-primary truncate">
                  {isEditing && student ? student.fullName : 'New Student'}
                </h2>
                {!isEditing && (
                  <p className="text-sm text-tx-muted">Fill in the details below</p>
                )}
                {isEditing && student?.email && (
                  <p className="text-sm text-tx-muted truncate">{student.email}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {/* Book Lesson - single entry point. When this student has a
                  prior lesson, the booking form is prefilled from it
                  (duration/pickup, never the instructor: §130), and
                  all of it can still be changed; with no history
                  it opens a plain blank booking. Not gated on mostRecentLesson
                  - always shown once onBookLesson is provided. */}
              {isEditing && student && onBookLesson && (
                <Button
                  type="button"
                  onClick={() =>
                    leaveFor(() => {
                      onBookLesson(student, mostRecentLesson);
                      onClose();
                    })
                  }
                >
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline">Book Lesson</span>
                  <span className="sm:hidden">Book</span>
                </Button>
              )}
              {/* Drop student (§67) - owner/admin only, and only when the
                  server says it is available for this student (the same
                  rule it enforces: never for a completed, dropped or
                  archived student). */}
              {isEditing && student && canCloseOut && closeOutAvailable && (
                <Button type="button" variant="secondary" onClick={() => setIsClosingOut(true)}>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Drop student</span>
                  <span className="sr-only sm:hidden">Drop student</span>
                </Button>
              )}
              <button
                type="button"
                onClick={close}
                className="p-2 text-tx-muted hover:text-tx-secondary hover:bg-surface2 rounded-lg transition-all"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          {/* Chip row: the lifecycle status (every role), the Balance chip
              (roles that see money; it jumps to the Balance box on the
              Enrollments tab), then the needs-attention summary - same
              reasons/labels as the Students list row flag (studentStatus.ts's
              getNeedsAttentionReasons), surfaced here instead of only a hover
              tooltip. Its own full-width line under the name row, so on a
              phone the header buttons never cover it (indented under the
              name from sm up). Renders nothing when there is no chip. */}
          {isEditing && student && (headerLifecycle || showBalanceChip || attentionReasons.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 mt-2 sm:pl-[60px]">
              <LifecycleStatusChip status={headerLifecycle} />
              {showBalanceChip && (
                <BalanceChip balance={headerStudent?.balance} lifecycleStatus={headerLifecycle} onOpen={openBalanceBox} />
              )}
              {attentionReasons.map((reason) => {
                const Icon = reason.label === 'Needs guardian'
                  ? UserCheck
                  : reason.label === 'Fee due'
                  ? DollarSign
                  : Phone;
                return (
                  <span
                    key={reason.label}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold leading-none bg-status-warning-bg text-status-warning-text"
                    title={reason.title}
                  >
                    <Icon className="h-3 w-3" />
                    {reason.label}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Tabs - Only show for existing students - Minimal pill style */}
        {isEditing && (
          <div className="px-6 py-3 bg-surface/20 border-b border-edge-glass/30 backdrop-blur-sm">
            <nav className="flex gap-1 bg-surface/40 border border-edge-glass/50 p-1 rounded-xl" aria-label="Tabs">
              <button
                type="button"
                onClick={() => setActiveTab('details')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md font-medium text-sm transition-all ${
                  activeTab === 'details'
                    ? 'bg-surface text-tx-primary shadow-sm'
                    : 'text-tx-secondary hover:text-tx-primary'
                }`}
              >
                <User className="h-4 w-4" />
                Details
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('progress')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md font-medium text-sm transition-all ${
                  activeTab === 'progress'
                    ? 'bg-surface text-tx-primary shadow-sm'
                    : 'text-tx-secondary hover:text-tx-primary'
                }`}
              >
                <TrendingUp className="h-4 w-4" />
                Progress
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('enrollments')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md font-medium text-sm transition-all ${
                  activeTab === 'enrollments'
                    ? 'bg-surface text-tx-primary shadow-sm'
                    : 'text-tx-secondary hover:text-tx-primary'
                }`}
              >
                <GraduationCap className="h-4 w-4" />
                Enrollments
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-md font-medium text-sm transition-all ${
                  activeTab === 'history'
                    ? 'bg-surface text-tx-primary shadow-sm'
                    : 'text-tx-secondary hover:text-tx-primary'
                }`}
              >
                <History className="h-4 w-4" />
                History
              </button>
            </nav>
          </div>
        )}

        {/* Persistent actions bar (Item 2) - Mark Complete and the fee
            Paid/Waive actions, visible regardless of which tab is active.
            "Edit" isn't included here - this whole modal already IS the
            edit surface, so a separate Edit action would be redundant.
            "Book Lesson" already lives in the header above, always
            visible - not duplicated here. Mark Complete routes to the
            existing Enrollments-tab confirm flow (switches tabs and
            opens it) rather than acting instantly or rebuilding that
            flow inline - completion is an audit-recorded compliance
            event, never a casual toggle (a confirm step, no reason -
            item 1), matching the list's own guarded shape. "Waive"
            similarly routes to the Progress tab's existing
            waive-with-reason form rather than duplicating it here; only
            "Mark Paid" acts directly, since it needs no reason. Same
            eligibility (isReadyToMarkComplete) and same fee endpoint
            (feeFlagsApi.markStudentFeesPaid) as the Students list - one
            source of truth for what each action does and when it shows. */}
        {isEditing && student && (isReadyToMarkComplete(student, studentLessons) || outstandingFeeFlags.length > 0) && (
          <div className="px-6 py-3 bg-surface2/40 border-b border-edge-glass/30 flex flex-wrap items-center gap-2">
            {isReadyToMarkComplete(student, studentLessons) && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('enrollments');
                  if (student.activeEnrollment) {
                    setCompletingEnrollmentId(student.activeEnrollment.id);
                  }
                }}
                className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg ${MARK_COMPLETE_BUTTON_CLASSES}`}
              >
                <GraduationCap className="h-4 w-4" />
                Mark Complete
              </button>
            )}
            {outstandingFeeFlags.length > 0 && (
              <>
                <span className="flex items-center gap-1.5 text-sm font-medium text-status-danger-text">
                  <DollarSign className="h-4 w-4" />
                  {outstandingFeeFlags.length} outstanding fee{outstandingFeeFlags.length === 1 ? '' : 's'}
                  {' '}(${outstandingFeeFlags.reduce((sum, f) => sum + Number(f.amount), 0).toFixed(2)})
                </span>
                {canTakeFees && (
                  <Button type="button" size="sm" onClick={() => setMarkingFeesPaid(true)}>
                    Mark Paid
                  </Button>
                )}
                {canManageFees && (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setActiveTab('progress')}>
                    Waive
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {markingFeesPaid && student && (
          <MarkFeesPaidDialog
            studentId={student.id}
            studentName={student.fullName}
            onClose={() => setMarkingFeesPaid(false)}
          />
        )}

        {/* Tab Content */}
        <div className="p-6">
          {/* Details Tab */}
          {activeTab === 'details' && showDuplicateConfirm && (
            <DuplicateGuardianConfirm
              matches={duplicateMatches}
              onLinkExisting={handleLinkExistingFromDuplicate}
              onCreateSeparate={handleCreateSeparateFromDuplicate}
              onCancel={() => setShowDuplicateConfirm(false)}
            />
          )}

          {activeTab === 'details' && !showDuplicateConfirm && (
            <form onSubmit={handleSubmit} className="space-y-6" autoComplete="off" data-lpignore="true" data-form-type="other">

              {/* Program toggle - create mode only. Sets up the student's
                  FIRST enrollment in this same step; the enrollment
                  sub-panel's "add another enrollment later" stays
                  available for the other program afterward. */}
              {!isEditing && (
                <div className="space-y-3">
                  <div>
                    <span id="initial-program-type-label" className="block text-sm font-semibold text-tx-primary uppercase tracking-wide mb-1.5">
                      Enrolling in
                    </span>
                    <div role="group" aria-labelledby="initial-program-type-label" className="flex gap-2">
                      {([
                        { value: 'driver_training' as const, label: 'Behind-the-Wheel' },
                        { value: 'driver_education' as const, label: 'Driver Education' },
                      ]).map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={initialProgramType === option.value}
                          onClick={() => {
                            setInitialProgramType(option.value);
                            if (option.value === 'driver_training') {
                              setInitialDeliveryMode(null);
                              setInitialCohortId('');
                            } else if (!initialDeliveryMode) {
                              setInitialDeliveryMode('classroom');
                            }
                          }}
                          className={`px-3 py-1.5 text-sm rounded-full border transition-colors ${
                            initialProgramType === option.value
                              ? 'bg-accent-soft text-primary border-primary'
                              : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                          }`}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {initialProgramType === 'driver_education' && (
                    <div className="bg-surface2 rounded-lg p-4 space-y-3">
                      <p className="text-sm font-medium text-tx-primary">Driver Education details</p>

                      <div>
                        <span id="initial-delivery-mode-label" className="block text-xs font-medium text-tx-secondary mb-1">Delivery</span>
                        <div role="group" aria-labelledby="initial-delivery-mode-label" className="flex gap-2">
                          {(['classroom', 'online'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              aria-pressed={initialDeliveryMode === mode}
                              onClick={() => {
                                setInitialDeliveryMode(mode);
                                setInitialCohortId('');
                              }}
                              className={`px-3 py-1.5 text-xs rounded-full border transition-colors capitalize ${
                                initialDeliveryMode === mode
                                  ? 'bg-accent-soft text-primary border-primary'
                                  : 'bg-surface text-tx-secondary border-edge-strong hover:border-primary'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>

                      {initialDeliveryMode && (
                        <div>
                          <label htmlFor="initial-de-cost" className="block text-xs font-medium text-tx-secondary mb-1">
                            Course fee
                          </label>
                          <div className="relative">
                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                              <DollarSign className="h-4 w-4 text-tx-muted" />
                            </div>
                            <input
                              id="initial-de-cost"
                              type="number"
                              min="0"
                              step="0.01"
                              value={initialDeCost}
                              onChange={(e) => {
                                setInitialDeCostTouched(true);
                                setInitialDeCost(e.target.value);
                              }}
                              className="w-full pl-8 pr-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
                              placeholder="150.00"
                            />
                          </div>
                        </div>
                      )}

                      {initialDeliveryMode === 'classroom' && (
                        <div>
                          <label htmlFor="initial-cohort-picker" className="block text-xs font-medium text-tx-secondary mb-1">
                            Class (optional - assign later if undecided)
                          </label>
                          {joinableCohortsForCreate.length === 0 ? (
                            <p className="text-xs text-tx-muted italic">
                              No upcoming classes yet. Create one from the Classroom page, or leave unassigned for now.
                            </p>
                          ) : (
                            <div id="initial-cohort-picker" className="space-y-1.5">
                              {joinableCohortsForCreate.map((c) => {
                                const remaining = c.capacity - c.enrolledCount;
                                const isFull = remaining <= 0;
                                const remainingColorClass =
                                  remaining <= 0
                                    ? 'text-status-danger-text'
                                    : remaining <= 2
                                    ? 'text-status-warning-text'
                                    : 'text-status-success-text';
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    disabled={isFull}
                                    onClick={() => setInitialCohortId(initialCohortId === c.id ? '' : c.id)}
                                    className={`w-full text-left px-3 py-2 rounded-lg border text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                      initialCohortId === c.id
                                        ? 'border-primary bg-status-info-bg'
                                        : 'border-edge-strong bg-surface hover:bg-surface2'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium text-tx-primary">{c.name}</span>
                                      <span className={`flex items-center gap-1 text-xs ${remainingColorClass}`}>
                                        <Users className="h-3 w-3" />
                                        {isFull ? 'Full' : `${c.enrolledCount}/${c.capacity}`}
                                      </span>
                                    </div>
                                    {c.sessions.length > 0 && (
                                      <p className="text-xs text-tx-muted mt-0.5">
                                        {formatShortDate(c.sessions[0].sessionDate)} - {formatShortDate(c.sessions[c.sessions.length - 1].sessionDate)}
                                        {c.teacherInstructorId ? '' : ' - no teacher assigned yet'}
                                      </p>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Section 1: Basic Info */}
              <div className="space-y-4">
                <h3 className="text-sm font-semibold text-tx-primary uppercase tracking-wide">Basic Info</h3>

                {/* Name */}
                <div>
                  <label className="block text-sm font-medium text-tx-secondary mb-1.5">
                    Full Name <span className="text-status-danger-text">*</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      name="student_firstname_input"
                      value={formData.firstName || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, firstName: e.target.value }))}
                      required
                      autoComplete="given-name"
                      className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="First"
                    />
                    <input
                      type="text"
                      name="student_middlename_input"
                      value={formData.middleName || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, middleName: e.target.value }))}
                      autoComplete="additional-name"
                      className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="Middle"
                    />
                    <input
                      type="text"
                      name="student_lastname_input"
                      value={formData.lastName || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, lastName: e.target.value }))}
                      required
                      autoComplete="family-name"
                      className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="Last"
                    />
                  </div>
                </div>

                {/* Email & Phone */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-tx-secondary mb-1.5">
                      Email{' '}
                      {isAdult ? (
                        <span className="text-status-danger-text">*</span>
                      ) : (
                        <span className="text-xs font-normal text-tx-muted">(optional for minors)</span>
                      )}
                    </label>
                    <input
                      type="email"
                      name="student_email_input"
                      value={formData.email || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                      required={isAdult}
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder={isAdult ? 'email@example.com' : "email@example.com (or use guardian's email below)"}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-tx-secondary mb-1.5">
                      Phone
                    </label>
                    <input
                      type="tel"
                      name="student_phone_input"
                      value={formData.phone || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, phone: formatPhoneNumber(e.target.value) }))}
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="(555) 123-4567"
                    />
                  </div>
                </div>

                {/* DOB & Hours */}
                <div ref={dobFieldRef} className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-tx-secondary mb-1.5">
                      Date of Birth
                    </label>
                    <input
                      type="date"
                      name="student_dob_input"
                      value={formData.dateOfBirth}
                      onChange={(e) => setFormData(prev => ({ ...prev, dateOfBirth: e.target.value }))}
                      title="Date of Birth"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                    />
                  </div>
                  <div>
                    {/* Training hours is a Behind-the-Wheel concept (the
                        6-hour requirement) - never shown while creating a
                        Driver Education student, who has no hours-required
                        field of this kind. The age badge stays visible
                        either way; it's just context, not a BTW-specific
                        input. */}
                    {isDriverEducationCreate ? (
                      studentAge !== null && (
                        <div className="flex items-center h-full pt-6">
                          <span className={`text-xs px-2 py-1 rounded ${isAdult ? 'bg-status-info-bg text-status-info-text' : 'bg-status-warning-bg text-status-warning-text'}`}>
                            {isAdult ? `Adult (${studentAge})` : `Minor (${studentAge})`}
                          </span>
                        </div>
                      )
                    ) : (
                      <>
                        <label className="block text-sm font-medium text-tx-secondary mb-1.5">Training Hours</label>
                        <div className="flex items-center gap-2">
                          <NumberInput
                            name="hoursRequired"
                            title="Training hours required"
                            value={formData.hoursRequired}
                            onValueChange={(hoursRequired) => setFormData(prev => ({ ...prev, hoursRequired }))}
                            min="0"
                            step="0.5"
                            className="w-20 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                          />
                          <span className="text-sm text-tx-muted">hrs</span>
                          {studentAge !== null && (
                            <span className={`text-xs px-2 py-1 rounded ${isAdult ? 'bg-status-info-bg text-status-info-text' : 'bg-status-warning-bg text-status-warning-text'}`}>
                              {isAdult ? `Adult (${studentAge})` : `Minor (${studentAge})`}
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Section 2: Address. Not required to submit on either
                  program (matches existing behavior - no required
                  attribute has ever been set here); Driver Education gets
                  an explicit "(optional)" hint since BTW is the program
                  that actually uses this address for pickup/proximity, so
                  a DE admin can safely skip it rather than wonder. Still
                  fully present and fillable for DE - recorded if known,
                  just never blocking submission. */}
              <div ref={addressSectionRef} className="space-y-4 pt-4 border-t border-edge">
                <h3 className="text-sm font-semibold text-tx-primary uppercase tracking-wide flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-tx-muted" />
                  Home Address
                  {isDriverEducationCreate && (
                    <span className="text-xs font-normal text-tx-muted normal-case">(optional)</span>
                  )}
                </h3>

                <div className="space-y-3">
                  <input
                    type="text"
                    name="student_street_input"
                    value={formData.addressLine1}
                    onChange={(e) => setFormData(prev => ({ ...prev, addressLine1: e.target.value }))}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                    placeholder="Street address"
                  />
                  <input
                    type="text"
                    name="student_unit_input"
                    value={formData.addressLine2}
                    onChange={(e) => setFormData(prev => ({ ...prev, addressLine2: e.target.value }))}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                    placeholder="Apt, Suite, Unit (optional)"
                  />
                  <div className="grid grid-cols-6 gap-2">
                    <input
                      type="text"
                      name="student_city_input"
                      value={formData.city}
                      onChange={(e) => setFormData(prev => ({ ...prev, city: e.target.value }))}
                      autoComplete="new-password"
                      className="col-span-3 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="City"
                    />
                    <input
                      type="text"
                      name="student_state_input"
                      value={formData.state}
                      onChange={(e) => setFormData(prev => ({ ...prev, state: e.target.value }))}
                      autoComplete="new-password"
                      className="col-span-1 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm text-center"
                      placeholder="CA"
                      maxLength={2}
                    />
                    <input
                      type="text"
                      name="student_zip_input"
                      value={formData.zipCode}
                      onChange={(e) => setFormData(prev => ({ ...prev, zipCode: e.target.value }))}
                      autoComplete="new-password"
                      className="col-span-2 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="ZIP"
                      maxLength={10}
                    />
                  </div>
                </div>
                <input type="hidden" name="address" value={formData.address} />

                {/* Pickup location toggle - off (default) means the booking
                    wizard keeps falling back to the home address above,
                    unchanged from before this feature. On reveals a
                    separate structured pickup address that populates the
                    wizard's pickup location for this student instead. */}
                <label className="flex items-center gap-2 text-sm text-tx-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.pickupAddressDifferentFromHome ?? false}
                    onChange={(e) => setFormData(prev => ({ ...prev, pickupAddressDifferentFromHome: e.target.checked }))}
                    className="h-4 w-4 rounded border-edge-strong text-primary focus:ring-primary"
                  />
                  Pickup location is different from home address
                </label>

                {formData.pickupAddressDifferentFromHome && (
                  <div className="space-y-3 pl-1 border-l-2 border-edge pl-4">
                    <input
                      type="text"
                      name="student_pickup_street_input"
                      value={formData.pickupAddressLine1 || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, pickupAddressLine1: e.target.value }))}
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="Pickup street address"
                    />
                    <input
                      type="text"
                      name="student_pickup_unit_input"
                      value={formData.pickupAddressLine2 || ''}
                      onChange={(e) => setFormData(prev => ({ ...prev, pickupAddressLine2: e.target.value }))}
                      autoComplete="new-password"
                      className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                      placeholder="Apt, Suite, Unit (optional)"
                    />
                    <div className="grid grid-cols-6 gap-2">
                      <input
                        type="text"
                        name="student_pickup_city_input"
                        value={formData.pickupCity || ''}
                        onChange={(e) => setFormData(prev => ({ ...prev, pickupCity: e.target.value }))}
                        autoComplete="new-password"
                        className="col-span-3 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        placeholder="City"
                      />
                      <input
                        type="text"
                        name="student_pickup_state_input"
                        value={formData.pickupState || ''}
                        onChange={(e) => setFormData(prev => ({ ...prev, pickupState: e.target.value }))}
                        autoComplete="new-password"
                        className="col-span-1 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm text-center"
                        placeholder="CA"
                        maxLength={2}
                      />
                      <input
                        type="text"
                        name="student_pickup_zip_input"
                        value={formData.pickupZipCode || ''}
                        onChange={(e) => setFormData(prev => ({ ...prev, pickupZipCode: e.target.value }))}
                        autoComplete="new-password"
                        className="col-span-2 px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        placeholder="ZIP"
                        maxLength={10}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Section 3: Guardian (structured, linked record) */}
              <div ref={guardianSectionRef} className="space-y-4 pt-4 border-t border-edge">
                <h3 className="text-sm font-semibold text-tx-primary uppercase tracking-wide flex items-center gap-2">
                  <Users className="h-4 w-4 text-tx-muted" />
                  Guardian
                  {/* Red asterisk ONLY for a minor (required before program
                      completion) - never shown for an adult, where a
                      guardian is optional. An unknown DOB (studentAge ===
                      null) already makes isAdult false, so it's treated
                      as a minor here too - the safest assumption
                      (student-dob-optional) - rather than suppressed. */}
                  {!isAdult && (
                    <span className="text-status-danger-text" title="Required for minors before their program can be marked complete">
                      *
                    </span>
                  )}
                </h3>

                {/* Existing-record warning - kept verbatim for correcting
                    records created before this feature existed. */}
                {isEditing && student?.needsGuardian && (
                  <div className="bg-status-warning-bg border border-status-warning-border rounded-lg px-4 py-3 flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 text-status-warning-text mt-0.5 flex-shrink-0" />
                    <p className="text-sm text-status-warning-text">
                      This student needs a linked guardian record before their program can be marked complete.
                    </p>
                  </div>
                )}

                {/* The same sub-panel in both modes: real linked guardians
                    in edit mode (immediate API calls), staged guardians in
                    create mode (nothing persisted until submit - item 4).
                    This is also what lets existing/seeded students finally
                    get guardians through the UI - previously the whole
                    picker was create-mode-only. */}
                <GuardianSubPanel
                  guardians={isEditing ? editGuardianRows : stagedGuardianRows}
                  isMinor={!isAdult}
                  isAddingGuardian={isAddingGuardian}
                  onAddClick={openPicker}
                  onViewGuardian={isEditing ? onViewGuardian : undefined}
                  onUnlink={(key) => {
                    if (isEditing) {
                      unlinkGuardianMutation.mutate(key);
                    } else {
                      setStagedGuardians(prev => {
                        const next = prev.filter(g => g.key !== key);
                        // If the removed guardian was primary, the first
                        // remaining staged guardian becomes primary by
                        // default (mirrors the backend's own default when
                        // none is explicitly marked).
                        if (next.length > 0 && !next.some(g => g.isPrimary)) {
                          next[0] = { ...next[0], isPrimary: true };
                        }
                        return next;
                      });
                    }
                  }}
                  onChangeRelationship={(key, relationship) => {
                    if (isEditing) {
                      updateRelationshipMutation.mutate({ guardianId: key, relationship });
                    } else {
                      setStagedGuardians(prev => prev.map(g =>
                        g.key === key ? { ...g, relationship: (relationship ?? '') as GuardianRelationship | '' } : g
                      ));
                    }
                  }}
                  onSetPrimary={(key) => {
                    if (isEditing) {
                      setPrimaryGuardianMutation.mutate(key);
                    } else {
                      setStagedGuardians(prev => prev.map(g => ({ ...g, isPrimary: g.key === key })));
                    }
                  }}
                />

                {/* Guardian picker - shown only while isAddingGuardian
                    (opened via the sub-panel's "+ Add guardian" above, in
                    either mode). */}
                {isPickerOpen && (
                  <div className="space-y-3">
                    {(isEditing || stagedGuardians.length > 0) && (
                      <button
                        type="button"
                        onClick={() => { setIsAddingGuardian(false); handleResetGuardianSelection(); }}
                        className="text-xs text-tx-muted hover:text-tx-secondary"
                      >
                        Cancel
                      </button>
                    )}

                    {guardianMode === 'search' && (
                      <div className="space-y-2">
                        <div className="flex items-center rounded-lg border border-edge-strong bg-surface px-3 py-2">
                          <Search className="h-4 w-4 text-tx-muted flex-shrink-0" />
                          <input
                            type="text"
                            name="guardian_search_input"
                            value={guardianQuery}
                            onChange={(e) => setGuardianQuery(e.target.value)}
                            autoComplete="off"
                            className="ml-2 flex-1 border-none bg-transparent outline-none text-sm text-tx-primary placeholder-gray-400"
                            placeholder="Search by name, email, or phone..."
                          />
                        </div>

                        {candidates.length > 0 && (
                          <div className="space-y-1.5">
                            {candidates.map((candidate) => (
                              <button
                                type="button"
                                key={candidate.id}
                                onClick={() => handleSelectCandidate(candidate)}
                                className="w-full text-left px-3 py-2 bg-surface2 rounded-lg hover:bg-surface3 transition-colors"
                              >
                                <div className="text-sm font-medium text-tx-primary">
                                  {candidate.firstName} {candidate.lastName}
                                  {' · '}
                                  <span className="text-tx-muted font-normal">
                                    {candidate.email || candidate.phone}
                                  </span>
                                </div>
                                {candidate.linkedStudentNames.length > 0 && (
                                  <div className="text-xs text-tx-muted mt-0.5">
                                    Parent of: {candidate.linkedStudentNames.join(', ')}
                                  </div>
                                )}
                              </button>
                            ))}
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={handleUseFields}
                          className="w-full text-left px-3 py-2 border border-dashed border-edge-strong rounded-lg text-sm text-primary hover:bg-surface2 transition-colors flex items-center gap-2"
                        >
                          <Plus className="h-4 w-4" />
                          Create new guardian instead
                        </button>
                      </div>
                    )}

                    {guardianMode === 'selected-existing' && selectedGuardian && (
                      <div className="flex items-center justify-between gap-3 px-3 py-2 bg-status-info-bg rounded-lg">
                        <div className="text-sm text-tx-primary">
                          <span className="font-medium">
                            {selectedGuardian.firstName} {selectedGuardian.lastName}
                          </span>{' '}
                          <span className="text-tx-muted">
                            {selectedGuardian.email || selectedGuardian.phone}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={handleResetGuardianSelection}
                          className="text-xs text-primary hover:text-primary flex-shrink-0"
                        >
                          Change
                        </button>
                      </div>
                    )}

                    {(guardianMode === 'selected-existing' || guardianMode === 'fields') && (
                      <div>
                        <label className="block text-sm font-medium text-tx-secondary mb-1.5">Relationship</label>
                        <select
                          value={guardianMode === 'fields' ? newGuardianFields.relationship : guardianRelationship}
                          onChange={(e) => {
                            const value = e.target.value as GuardianRelationship | '';
                            if (guardianMode === 'fields') {
                              setNewGuardianFields(prev => ({ ...prev, relationship: value }));
                            } else {
                              setGuardianRelationship(value);
                            }
                          }}
                          className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm bg-surface"
                        >
                          <option value="">Select relationship...</option>
                          {RELATIONSHIPS.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      </div>
                    )}

                    {guardianMode === 'fields' && (
                      <div className="space-y-3 p-3 bg-surface2 rounded-lg">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-tx-secondary uppercase tracking-wide">New Guardian</span>
                          <button
                            type="button"
                            onClick={handleLinkExistingGuardian}
                            className="flex items-center gap-1.5 text-xs text-primary hover:text-primary"
                          >
                            <Search className="h-3.5 w-3.5" />
                            Link existing guardian
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={newGuardianFields.firstName}
                            onChange={(e) => setNewGuardianFields(prev => ({ ...prev, firstName: e.target.value }))}
                            autoComplete="new-password"
                            className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                            placeholder="First"
                          />
                          <input
                            type="text"
                            value={newGuardianFields.lastName}
                            onChange={(e) => setNewGuardianFields(prev => ({ ...prev, lastName: e.target.value }))}
                            autoComplete="new-password"
                            className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                            placeholder="Last"
                          />
                        </div>

                        {/* Progressive reveal: phone/email stay hidden
                            until the admin actually starts entering this
                            guardian (a first or last name typed) - keeps
                            the block light until engaged, matching the
                            create-form's overall progressive-disclosure
                            style (Emergency Contact section below does the
                            same). Once revealed, grouped under one label
                            so it reads as "this guardian's contact info,"
                            not two unrelated fields. This is the SAME
                            newGuardianFields state the submit path already
                            sends to createWithGuardian/linkGuardian - no
                            parallel data path - so once captured, it's
                            exactly what feeds student.primaryGuardian and
                            the "(Guardian)" contact-fallback display
                            elsewhere in the app (getStudentContactDisplay). */}
                        {(newGuardianFields.firstName.trim() || newGuardianFields.lastName.trim()) && (
                          <div className="space-y-1.5">
                            <span className="block text-xs font-medium text-tx-secondary">Guardian's contact info</span>
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                type="email"
                                value={newGuardianFields.email}
                                onChange={(e) => setNewGuardianFields(prev => ({ ...prev, email: e.target.value }))}
                                autoComplete="new-password"
                                className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                                placeholder="email@example.com"
                              />
                              <input
                                type="tel"
                                value={newGuardianFields.phone}
                                onChange={(e) => setNewGuardianFields(prev => ({ ...prev, phone: formatPhoneNumber(e.target.value) }))}
                                autoComplete="new-password"
                                className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                                placeholder="(555) 123-4567"
                              />
                            </div>
                          </div>
                        )}

                        {/* Item 2: inline match hint. Purely a rendering of
                            what the backend candidate endpoint returns
                            (Constraint B) - clicking it links, same as
                            picking a candidate from the search picker;
                            ignoring it and submitting anyway still hits the
                            save-time exact-match backstop (item 3). */}
                        {newGuardianHintCandidates.length > 0 && (
                          <div className="space-y-1 pt-1 border-t border-edge">
                            {newGuardianHintCandidates.map((candidate) => (
                              <button
                                type="button"
                                key={candidate.id}
                                onClick={() => handleSelectCandidate(candidate)}
                                className="w-full text-left px-2 py-1.5 rounded-md text-xs text-tx-secondary hover:bg-surface3 transition-colors"
                              >
                                <span className="font-medium text-tx-primary">
                                  {candidate.firstName} {candidate.lastName}
                                </span>
                                {candidate.linkedStudentNames.length > 0 && (
                                  <> · parent of {candidate.linkedStudentNames.join(', ')}</>
                                )}
                                {' '}already exists -{' '}
                                <span className="text-primary font-medium">link instead?</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {stagingError && (
                      <p className="text-xs text-status-danger-text">{stagingError}</p>
                    )}

                    {/* Neither mode confirms an add through the student
                        form's own submit - edit mode has no form submit at
                        all for this, and create mode's submit sends every
                        ALREADY-staged guardian in one shot (item 4), so
                        staging one more is a separate, explicit action too.
                        Edit mode calls the API immediately; create mode
                        pushes into stagedGuardians - nothing hits the
                        database until the whole form is submitted. */}
                    {(guardianMode === 'selected-existing' || guardianMode === 'fields') && (
                      <Button
                        type="button"
                        onClick={() => (isEditing ? submitGuardianForEdit() : stageGuardian())}
                        disabled={linkGuardianMutation.isPending}
                        size="sm" className="w-full"
                      >
                        {linkGuardianMutation.isPending ? 'Adding...' : 'Add Guardian'}
                      </Button>
                    )}
                  </div>
                )}

                {isEditing && siblings.length > 0 && (
                  <p className="text-sm text-tx-secondary">
                    <span className="font-medium text-tx-primary">Siblings:</span>{' '}
                    {siblings.map(s => s.fullName).join(', ')}
                  </p>
                )}
              </div>

              {/* Section 3b: Emergency Contact - structurally separate
                  free-text fields, distinct from a linked guardian record.
                  Progressive disclosure: collapsed behind a checkbox unless
                  data already exists, so an empty form doesn't front-load
                  fields most students won't need. */}
              <div className="space-y-4 pt-4 border-t border-edge">
                <h3 className="text-sm font-semibold text-tx-primary uppercase tracking-wide flex items-center gap-2">
                  <Users className="h-4 w-4 text-tx-muted" />
                  Emergency Contact
                  {!hasRequiredContact && (
                    <span className="text-xs font-normal text-status-danger-text normal-case">
                      {isAdult
                        ? '* Phone required if student has none'
                        : '* Phone required here, or add a guardian with a phone or email'}
                    </span>
                  )}
                </h3>

                <label className="flex items-center gap-2 text-sm text-tx-secondary">
                  <input
                    type="checkbox"
                    checked={emergencyContactEnabled}
                    onChange={(e) => setEmergencyContactEnabled(e.target.checked)}
                    className="rounded border-edge-strong text-primary focus:ring-primary"
                  />
                  Add an emergency contact
                </label>

                {emergencyContactEnabled && (
                  <>
                    {availableGuardiansForCopy.length > 0 && (
                      <div className="space-y-2">
                        <label className="flex items-center gap-2 text-sm text-tx-secondary">
                          <input
                            type="checkbox"
                            checked={sameAsGuardian}
                            onChange={(e) => handleSameAsGuardianToggle(e.target.checked)}
                            className="rounded border-edge-strong text-primary focus:ring-primary"
                          />
                          Same as guardian{availableGuardiansForCopy.length > 1 ? '' : ' above'}
                        </label>

                        {sameAsGuardian && availableGuardiansForCopy.length > 1 && (
                          <div className="pl-6 space-y-1.5">
                            {availableGuardiansForCopy.map(g => (
                              <label key={g.key} className="flex items-center gap-2 text-sm text-tx-secondary">
                                <input
                                  type="radio"
                                  name="same_as_guardian_choice"
                                  checked={sameAsGuardianId === g.key}
                                  onChange={() => handleSameAsGuardianSelect(g.key)}
                                  className="border-edge-strong text-primary focus:ring-primary"
                                />
                                {[g.firstName, g.lastName].filter(Boolean).join(' ') || 'Unnamed guardian'}
                                {g.relationship ? ` (${g.relationship})` : ''}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-medium text-tx-secondary mb-1.5">Name</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          name="guardian_firstname_input"
                          value={formData.emergencyContactFirstName}
                          onChange={(e) => setFormData(prev => ({ ...prev, emergencyContactFirstName: e.target.value }))}
                          autoComplete="new-password"
                          className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                          placeholder="First"
                        />
                        <input
                          type="text"
                          name="guardian_lastname_input"
                          value={formData.emergencyContactLastName}
                          onChange={(e) => setFormData(prev => ({ ...prev, emergencyContactLastName: e.target.value }))}
                          autoComplete="new-password"
                          className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                          placeholder="Last"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-tx-secondary mb-1.5">Phone</label>
                      <input
                        type="tel"
                        name="guardian_phone_input"
                        value={formData.emergencyContactPhone}
                        onChange={(e) => setFormData(prev => ({ ...prev, emergencyContactPhone: formatPhoneNumber(e.target.value) }))}
                        autoComplete="new-password"
                        className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        placeholder="(555) 123-4567"
                      />
                    </div>

                    {/* Secondary contact - optional, and only offered once
                        the first contact has something to distinguish it from. */}
                    {(formData.emergencyContact2FirstName || formData.emergencyContact2LastName || formData.emergencyContact2Phone) ? (
                      <div className="space-y-3">
                        <div>
                          <label className="block text-sm font-medium text-tx-secondary mb-1.5">Secondary Contact Name</label>
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              name="guardian2_firstname_input"
                              value={formData.emergencyContact2FirstName}
                              onChange={(e) => setFormData(prev => ({ ...prev, emergencyContact2FirstName: e.target.value }))}
                              autoComplete="new-password"
                              className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                              placeholder="First"
                            />
                            <input
                              type="text"
                              name="guardian2_lastname_input"
                              value={formData.emergencyContact2LastName}
                              onChange={(e) => setFormData(prev => ({ ...prev, emergencyContact2LastName: e.target.value }))}
                              autoComplete="new-password"
                              className="px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                              placeholder="Last"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-tx-secondary mb-1.5">Secondary Contact Phone</label>
                          <input
                            type="tel"
                            name="guardian2_phone_input"
                            value={formData.emergencyContact2Phone}
                            onChange={(e) => setFormData(prev => ({ ...prev, emergencyContact2Phone: formatPhoneNumber(e.target.value) }))}
                            autoComplete="new-password"
                            className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                            placeholder="(555) 123-4567"
                          />
                        </div>
                      </div>
                    ) : (
                      (formData.emergencyContactFirstName || formData.emergencyContactPhone) && (
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, emergencyContact2FirstName: ' ' }))}
                          className="text-sm text-primary hover:text-primary"
                        >
                          + Add secondary contact
                        </button>
                      )
                    )}
                  </>
                )}
              </div>

              {/* Section 4: Permit & Notes. The learner's-permit fields are
                  a Behind-the-Wheel concept - a Driver Education student
                  doesn't have a permit yet, they earn one BY completing DE
                  (the permit is then the prerequisite for enrolling in
                  BTW). Hidden entirely while creating a DE student; the
                  learner_permit_* columns stay NULL, which is correct (no
                  permit yet), not a missing value. When that student later
                  adds a BTW enrollment from the enrollment sub-panel, that
                  flow is where the permit gets captured - not here. Notes
                  stays visible for both programs. */}
              <div className="space-y-4 pt-4 border-t border-edge">
                {!isDriverEducationCreate && (
                  <>
                    <h3 className="text-sm font-semibold text-tx-primary uppercase tracking-wide flex items-center gap-2">
                      <FileText className="h-4 w-4 text-tx-muted" />
                      Learner's Permit
                      <span className="text-xs font-normal text-tx-muted normal-case">(optional)</span>
                    </h3>

                    {/* items-start: Issue date/Expiration are each wrapped in a
                        div with a caption span below the input, taller than the
                        bare Permit # input's own cell - without this, grid's
                        default align-items: stretch stretches the Permit #
                        input's height to match those taller cells, making it
                        look oversized next to its own sibling date fields. */}
                    <div className="grid grid-cols-3 gap-2 items-start">
                      <input
                        type="text"
                        name="permit_number_input"
                        value={formData.learnerPermitNumber}
                        onChange={(e) => setFormData(prev => ({ ...prev, learnerPermitNumber: e.target.value }))}
                        autoComplete="new-password"
                        className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        placeholder="Permit #"
                      />
                      <div>
                        <input
                          type="date"
                          name="permit_issue_input"
                          value={formData.learnerPermitIssueDate}
                          onChange={(e) => setFormData(prev => ({ ...prev, learnerPermitIssueDate: e.target.value }))}
                          title="Issue Date"
                          autoComplete="new-password"
                          className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        />
                        <span className="text-xs text-tx-muted">Issue date</span>
                      </div>
                      <div>
                        <input
                          type="date"
                          name="permit_expiry_input"
                          value={formData.learnerPermitExpiration}
                          onChange={(e) => setFormData(prev => ({ ...prev, learnerPermitExpiration: e.target.value }))}
                          title="Expiration Date"
                          autoComplete="new-password"
                          className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm"
                        />
                        <span className="text-xs text-tx-muted">Expiration</span>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-sm font-medium text-tx-secondary mb-1.5">Notes</label>
                  <textarea
                    name="student_notes_input"
                    value={formData.notes}
                    onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
                    rows={2}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 border border-edge-strong rounded-lg focus:ring-2 focus:ring-primary focus:border-primary text-sm resize-none"
                    placeholder="Learning preferences, special requirements..."
                  />
                </div>
              </div>

              {/* Error Message */}
              {errorMessage && (
                <div className="bg-status-danger-bg rounded-lg px-4 py-3 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-status-danger-text mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-status-danger-text">{errorMessage}</p>
                </div>
              )}

              {/* Actions */}
              {!createdStudent ? (
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-edge">
                  <button
                    type="button"
                    onClick={close}
                    className="px-4 py-2.5 text-sm font-medium text-tx-secondary border border-edge rounded-lg hover:bg-surface2 transition-all"
                  >
                    Cancel
                  </button>
                  <Button
                    type="submit"
                    disabled={createMutation.isPending || createWithGuardianMutation.isPending || updateMutation.isPending || joinCohortAfterCreateMutation.isPending || !formData.firstName || !formData.lastName || !hasRequiredContact || (isAdult && !formData.email)}
                  >
                    {createMutation.isPending || createWithGuardianMutation.isPending || updateMutation.isPending || joinCohortAfterCreateMutation.isPending
                      ? 'Saving...'
                      : isEditing
                      ? 'Save Changes'
                      : !isEditing && initialProgramType === 'driver_education' && initialDeliveryMode === 'classroom' && initialCohortId
                      ? `Create & enroll in ${joinableCohortsForCreate.find((c) => c.id === initialCohortId)?.name ?? 'class'}`
                      : !isEditing && initialProgramType === 'driver_education'
                      ? 'Create & enroll'
                      : 'Create Student'}
                  </Button>
                </div>
              ) : (
                <div ref={successBlockRef} className="pt-4 border-t border-edge">
                  <div className="bg-status-success-bg border border-status-success-border rounded-xl p-4 mb-4">
                    <div className="flex items-center gap-3">
                      <div className="p-2 bg-status-success-bg rounded-full">
                        <CheckCircle className="h-5 w-5 text-status-success-text" />
                      </div>
                      <div>
                        <p className="text-status-success-text font-medium">Student Added!</p>
                        <p className="text-status-success-text text-sm">
                          {initialProgramType === 'driver_education'
                            ? initialCohortId
                              ? `${createdStudent.fullName} is enrolled in Driver Education and assigned to their class`
                              : `${createdStudent.fullName} is enrolled in Driver Education - assign them to a class when ready`
                            : `${createdStudent.fullName} is ready for their first lesson`}
                        </p>
                      </div>
                    </div>
                  </div>
                  {joinCohortAfterCreateMutation.isError && !showRetryClassPicker && (
                    <div className="bg-status-danger-bg rounded-lg px-4 py-3 mb-4 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 text-status-danger-text mt-0.5 flex-shrink-0" />
                        <p className="text-sm text-status-danger-text">
                          {(joinCohortAfterCreateMutation.error as Error & { response?: { data?: { error?: string } } })?.response?.data?.error
                            || 'The student was created, but could not be enrolled in the cohort - assign them from the Classroom page instead.'}
                        </p>
                      </div>
                      {/* A capacity race between two admins is the realistic cause here
                          (the picker's capacity snapshot is only as fresh as when this
                          modal opened) - offer an immediate retry against a different
                          class rather than leaving the admin to separately navigate to
                          the Classroom page for a student who's already been created. */}
                      <button
                        type="button"
                        onClick={() => setShowRetryClassPicker(true)}
                        className="text-sm font-medium text-status-danger-text underline hover:no-underline"
                      >
                        Try a different class
                      </button>
                    </div>
                  )}

                  {showRetryClassPicker && (
                    <div className="bg-surface2 border border-edge-strong rounded-lg p-4 mb-4 space-y-2">
                      <p className="text-sm font-medium text-tx-primary">Pick a different class</p>
                      {joinableCohortsForCreate.length === 0 ? (
                        <p className="text-xs text-tx-muted">No other classes with room right now.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {joinableCohortsForCreate
                            .filter((c) => c.enrolledCount < c.capacity)
                            .map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                disabled={joinCohortAfterCreateMutation.isPending}
                                onClick={() => {
                                  if (!createdStudent) return;
                                  joinCohortAfterCreateMutation.mutate(
                                    { studentId: createdStudent.id, cohortId: c.id },
                                    { onSuccess: () => setShowRetryClassPicker(false) }
                                  );
                                }}
                                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm border border-edge-strong rounded-lg bg-surface hover:bg-surface2 transition-colors disabled:opacity-50"
                              >
                                <span>{c.name}</span>
                                <span className="text-xs text-tx-muted">{c.enrolledCount}/{c.capacity}</span>
                              </button>
                            ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowRetryClassPicker(false)}
                        className="text-xs text-tx-muted hover:text-tx-secondary"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={close}
                      className="px-4 py-2.5 text-sm font-medium text-tx-secondary border border-edge rounded-lg hover:bg-surface2 transition-all"
                    >
                      Close
                    </button>
                    {/* Program-aware: a Driver Education student doesn't
                        book lessons, so "Book Lesson" only ever applies
                        to a Behind-the-Wheel creation. DE with no cohort
                        picked at creation still needs a class assigned -
                        "Go to Classroom" sends the admin there directly.
                        DE WITH a cohort already picked is fully done in
                        one step (creation + enrollment + join all
                        already happened) - no further action needed
                        beyond Close. */}
                    {initialProgramType === 'driver_training' && onBookLesson && (
                      <Button
                        type="button"
                        onClick={() => {
                          onBookLesson(createdStudent, null);
                          onClose();
                        }}
                      >
                        <Plus className="h-4 w-4" />
                        Book Lesson
                      </Button>
                    )}
                    {initialProgramType === 'driver_education' && !initialCohortId && (
                      <Button
                        type="button"
                        onClick={() => {
                          navigate('/classroom');
                          onClose();
                        }}
                      >
                        <GraduationCap className="h-4 w-4" />
                        Go to Classroom
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </form>
          )}

          {/* Progress Tab */}
          {activeTab === 'progress' && isEditing && student && (
            <div className="space-y-6">
              <StudentProgressCard student={student} lessons={studentLessons} elsewhere={entriesOf(student, enrollments)} today={tenantNow?.today ?? ''} />

              {/* Turning-18 admin actions - only shown when the student is
                  under-booked to finish on the hours track past 18 */}
              {needsTurning18Alert(student, tenantNow?.today) && (
                <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-3">
                  <p className="text-sm font-medium text-status-warning-text">
                    {student.fullName} turned 18 - confirm whether they'll finish their remaining hours.
                  </p>
                  {!showCompletionPrompt ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => trackOverrideMutation.mutate('hours')}
                        disabled={trackOverrideMutation.isPending}
                        className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors disabled:opacity-50"
                      >
                        Keep on hours track
                      </button>
                      <button
                        type="button"
                        onClick={() => trackOverrideMutation.mutate('lessons')}
                        disabled={trackOverrideMutation.isPending}
                        className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors disabled:opacity-50"
                      >
                        Switch to lessons track
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCompletionPrompt(true)}
                        className="px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors"
                      >
                        Mark program complete
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* No reason field on the complete path (item 1) - only
                          a confirm step, to guard against a misclick given
                          completion triggers certificates and is itself
                          audit-recorded. Reopen (below) is unchanged and
                          still requires a reason. */}
                      {turned18Short && <ShortHoursWarning short={turned18Short} />}
                      <p className="text-sm text-status-warning-text">
                        Mark {student.fullName} complete?
                      </p>
                      {completeMutation.isError && (
                        <p role="alert" className="text-sm text-status-danger-text">
                          {apiErrorMessage(completeMutation.error, "This didn't save. Try again.")}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setShowCompletionPrompt(false)}
                          className="min-h-[44px] px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => leaveFor(() => sendCompleteOnce(() => completeMutation.mutateAsync()))}
                          disabled={completeMutation.isPending}
                          className="min-h-[44px] px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                        >
                          {completeMutation.isPending ? 'Saving...' : (turned18Short?.button ?? 'Confirm Complete')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* External driver_education prerequisite (Item 3) - display
                  only, no booking gate. Lives on the driver_training
                  enrollment since that's the program DE is a prerequisite
                  for. */}
              {driverTrainingEnrollment && (
                <div className="bg-surface border border-edge rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-tx-primary">Driver Education (external)</p>
                    {!isEditingExternalDe && (
                      <button
                        type="button"
                        onClick={startEditingExternalDe}
                        className="text-sm font-medium text-primary hover:underline"
                      >
                        Edit
                      </button>
                    )}
                  </div>

                  {!isEditingExternalDe ? (
                    <p className="text-sm text-tx-secondary">
                      {driverTrainingEnrollment.externalDeCompleted ? (
                        <>
                          Completed
                          {driverTrainingEnrollment.externalDeCompletedDate && (
                            <> on {parseLocalDate(toDateOnlyString(driverTrainingEnrollment.externalDeCompletedDate)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</>
                          )}
                          {driverTrainingEnrollment.externalDeProvider && (
                            <> - {driverTrainingEnrollment.externalDeProvider}</>
                          )}
                        </>
                      ) : (
                        'Not recorded as completed elsewhere'
                      )}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <label className="flex items-center gap-2 text-sm text-tx-primary">
                        <input
                          type="checkbox"
                          checked={externalDeCompleted}
                          onChange={(e) => setExternalDeCompleted(e.target.checked)}
                          className="rounded border-edge-strong"
                        />
                        Completed driver education elsewhere
                      </label>
                      {externalDeCompleted && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label htmlFor="external-de-completed-date" className="block text-xs font-medium text-tx-secondary mb-1">Completion date</label>
                            <input
                              id="external-de-completed-date"
                              type="date"
                              value={externalDeCompletedDate}
                              onChange={(e) => setExternalDeCompletedDate(e.target.value)}
                              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
                            />
                          </div>
                          <div>
                            <label htmlFor="external-de-provider" className="block text-xs font-medium text-tx-secondary mb-1">Provider (optional)</label>
                            <input
                              id="external-de-provider"
                              type="text"
                              value={externalDeProvider}
                              onChange={(e) => setExternalDeProvider(e.target.value)}
                              placeholder="e.g. Acme Driving School"
                              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
                            />
                          </div>
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditingExternalDe(false)}
                          className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                        >
                          Cancel
                        </button>
                        <Button
                          type="button"
                          onClick={() => externalDeMutation.mutate()}
                          disabled={externalDeMutation.isPending}
                          size="sm"
                        >
                          {externalDeMutation.isPending ? 'Saving...' : 'Save'}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Outstanding fee flags - never a payment record, see
                  Constraint A. Displays prominently but never blocks
                  anything on the student record. */}
              {outstandingFeeFlags.length > 0 && (
                <div className="bg-status-danger-bg border border-status-danger-border rounded-lg p-4 space-y-3">
                  <p className="text-sm font-semibold text-status-danger-text">
                    Outstanding fee{outstandingFeeFlags.length === 1 ? '' : 's'}
                  </p>
                  <div className="space-y-2">
                    {outstandingFeeFlags.map((flag) => (
                      <div key={flag.id} className="bg-surface rounded-lg p-3 space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-medium text-tx-primary">
                              ${Number(flag.amount).toFixed(2)} - {flag.reason}
                            </p>
                            <p className="text-xs text-tx-muted">
                              {new Date(flag.createdAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {/* The flag's own payee, fixed when it was
                                created - never the current setting (§72). */}
                            {canTakeFees && flag.payee === 'school' && (
                              <Button
                                type="button"
                                onClick={() => recordFeeFlagPaymentMutation.mutate(flag.id)}
                                disabled={recordFeeFlagPaymentMutation.isPending}
                                size="sm"
                              >
                                Record payment
                              </Button>
                            )}
                            {canManageFees && waivingFeeFlagId !== flag.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setWaivingFeeFlagId(flag.id);
                                  setWaiveReason('');
                                }}
                                className="px-3 py-1.5 text-xs font-medium bg-surface2 text-tx-secondary rounded-lg hover:bg-surface3 transition-colors"
                              >
                                Waive
                              </button>
                            )}
                            {canRequestWaiver && flag.payee === 'school' && waivingFeeFlagId !== flag.id && (
                              waiveRequestSent === flag.id ? (
                                <span className="text-xs text-tx-muted">Waiver requested</span>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setWaivingFeeFlagId(flag.id);
                                    setWaiveReason('');
                                    requestWaiverMutation.reset();
                                  }}
                                >
                                  Request waiver
                                </Button>
                              )
                            )}
                          </div>
                        </div>
                        {waivingFeeFlagId === flag.id && (
                          <div className="space-y-2 pt-2 border-t border-edge">
                            <label className="block text-xs font-medium text-tx-secondary">
                              Reason for waiving
                            </label>
                            <input
                              type="text"
                              value={waiveReason}
                              onChange={(e) => setWaiveReason(e.target.value)}
                              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
                              placeholder="e.g. first offense, goodwill"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setWaivingFeeFlagId(null)}
                                className="px-3 py-1.5 text-xs font-medium bg-surface2 text-tx-secondary rounded-lg hover:bg-surface3 transition-colors"
                              >
                                Cancel
                              </button>
                              {canManageFees ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    waiveFeeFlagMutation.mutate({ id: flag.id, reason: waiveReason });
                                    setWaivingFeeFlagId(null);
                                  }}
                                  disabled={!waiveReason.trim() || waiveFeeFlagMutation.isPending}
                                  className="px-3 py-1.5 text-xs font-medium bg-status-danger-strong text-on-status-danger-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                                >
                                  Confirm Waive
                                </button>
                              ) : (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="primary"
                                  disabled={!waiveReason.trim()}
                                  loading={requestWaiverMutation.isPending}
                                  onClick={() =>
                                    requestWaiverMutation.mutate(
                                      { id: flag.id, reason: waiveReason.trim() },
                                      { onSuccess: () => setWaivingFeeFlagId(null) }
                                    )
                                  }
                                >
                                  Ask to waive
                                </Button>
                              )}
                            </div>
                            {!canManageFees && (
                              <p className="text-xs text-tx-muted">An owner or admin approves this before anything changes.</p>
                            )}
                            {requestWaiverMutation.isError && (
                              <p role="alert" className="text-xs text-status-danger-text">
                                {apiErrorMessage(requestWaiverMutation.error, 'Could not send the request.')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Paid, paid to instructor, waived, cleared - with who
                  marked each one (§72). */}
              {isEditing && student && canTakeFees && (
                <StudentFeeHistory studentId={student.id} canUndo={canManageFees} />
              )}

              {/* Quick Contact Actions - Minimal style */}
              <div className="flex flex-wrap gap-2">
                {student.phone && (
                  <a
                    href={`tel:${student.phone}`}
                    className="flex items-center gap-2 px-4 py-2.5 bg-surface2 text-tx-secondary rounded-lg hover:bg-surface3 transition-colors text-sm font-medium"
                  >
                    <Phone className="h-4 w-4 text-green-600" />
                    Call
                  </a>
                )}
                <a
                  href={`mailto:${student.email}`}
                  className="flex items-center gap-2 px-4 py-2.5 bg-surface2 text-tx-secondary rounded-lg hover:bg-surface3 transition-colors text-sm font-medium"
                >
                  <Mail className="h-4 w-4 text-primary" />
                  Email
                </a>
                {(student.address || student.addressLine1) && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(student.addressLine1 || student.address || '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 px-4 py-2.5 bg-surface2 text-tx-secondary rounded-lg hover:bg-surface3 transition-colors text-sm font-medium"
                  >
                    <MapPin className="h-4 w-4 text-purple-600" />
                    Map
                  </a>
                )}
              </div>

              {/* Archive (Phase 4) - manual overrides. Archive early seals
                  a completed record now, before the eligibility worklist's
                  own trigger fires. Hold active keeps a known returner off
                  that worklist, with no auto-expiry - reviewed on the
                  Archive page's Held tab instead of a silent timer. */}
              {!student.archivedAt && enrollments.some((e) => e.completed) && (
                <div className="border-t border-edge pt-4 space-y-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-tx-secondary">Archive</p>

                  {student.archiveHeld ? (
                    <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-2">
                      <p className="text-sm font-medium text-status-warning-text">
                        Held from the archive worklist{student.archiveHoldReason ? `: ${student.archiveHoldReason}` : ''}
                      </p>
                      <button
                        type="button"
                        onClick={() => clearArchiveHoldMutation.mutate()}
                        disabled={clearArchiveHoldMutation.isPending}
                        className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors disabled:opacity-50"
                      >
                        Clear hold
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {!showArchiveEarlyConfirm && !showArchiveHoldForm && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowArchiveEarlyConfirm(true)}
                            className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                          >
                            Archive early
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowArchiveHoldForm(true)}
                            className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                          >
                            Hold active
                          </button>
                        </>
                      )}

                      {showArchiveEarlyConfirm && (
                        <div className="w-full bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-2">
                          <p className="text-sm font-medium text-status-warning-text">
                            Seal {student.fullName}'s record now? This removes them from the working Students list -
                            fully reversible via Restore on the Archive page.
                          </p>
                          {archiveEarlyMutation.isError && (
                            <p role="alert" className="text-sm font-medium text-status-danger-text">
                              {apiErrorMessage(archiveEarlyMutation.error, 'Could not archive this student. Please try again.')}
                            </p>
                          )}
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setShowArchiveEarlyConfirm(false)}
                              className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => leaveFor(() => archiveEarlyMutation.mutate())}
                              disabled={archiveEarlyMutation.isPending}
                              className="px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                            >
                              {archiveEarlyMutation.isPending ? 'Archiving...' : 'Confirm archive'}
                            </button>
                          </div>
                        </div>
                      )}

                      {showArchiveHoldForm && (
                        <div className="w-full bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-2">
                          <label className="block text-xs font-medium text-status-warning-text" htmlFor="archive-hold-reason">
                            Reason for holding (required)
                          </label>
                          <input
                            id="archive-hold-reason"
                            type="text"
                            value={archiveHoldReason}
                            onChange={(e) => setArchiveHoldReason(e.target.value)}
                            placeholder="e.g. Family said they're returning in the fall"
                            className="w-full px-3 py-2 border border-status-warning-border rounded-lg text-sm bg-surface"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setShowArchiveHoldForm(false);
                                setArchiveHoldReason('');
                              }}
                              className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => archiveHoldMutation.mutate()}
                              disabled={!archiveHoldReason.trim() || archiveHoldMutation.isPending}
                              className="px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                            >
                              Confirm hold
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Enrollments Tab (Item 4) - the person's enrollments list, each
              with its own progress/status, plus explicit add/complete/reopen
              actions on the shared sub-panel. */}
          {activeTab === 'enrollments' && isEditing && student && (
            <div className="space-y-4">
              {/* The Balance box (§67) - first on this tab, above the
                  enrollment cards, for any student with money history. The
                  header's Balance chip scrolls to and focuses it. */}
              <BalanceBox
                ref={balanceBoxRef}
                student={studentDetailData?.data ?? student}
                canSeeMoney={canSeeMoney}
                canManageMoney={canCloseOut}
                // §73: staff (who see money but can't close out) ask instead.
                canRequestMoney={canSeeMoney && !canCloseOut}
              />
              <CloseOutPanel
                studentId={student.id}
                closeOut={studentDetailData?.data?.closeOut ?? null}
                hasMoneyHistory={canSeeMoney && studentDetailData?.data?.balance?.hasMoneyHistory === true}
                archived={Boolean(studentDetailData?.data?.archivedAt)}
                canManage={canCloseOut && !!studentDetailData?.data}
              />
              {reopenedCertificateNotice && (
                <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-3 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 text-status-warning-text mt-0.5 flex-shrink-0" />
                  <div className="flex-1 flex items-start justify-between gap-2">
                    <p className="text-sm text-status-warning-text">{reopenedCertificateNotice}</p>
                    <button
                      type="button"
                      onClick={() => setReopenedCertificateNotice(null)}
                      className="text-status-warning-text hover:opacity-70 flex-shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}

              <EnrollmentSubPanel
                enrollments={enrollments}
                canAddDriverEducation={!enrollments.some(e => e.programType === 'driver_education')}
                canAddDriverTraining={!enrollments.some(e => e.programType === 'driver_training' && e.status === 'active')}
                isAddingProgramType={isAddingProgramType}
                onStartAdd={(programType) => setIsAddingProgramType(programType)}
                onCancelAdd={() => setIsAddingProgramType(null)}
                onConfirmAdd={(data) =>
                  createEnrollmentMutation.mutate({ programType: isAddingProgramType!, ...data })
                }
                isAddPending={createEnrollmentMutation.isPending}
                joinableCohorts={joinableCohorts}
                onStartComplete={(enrollmentId) => setCompletingEnrollmentId(enrollmentId)}
                onStartReopen={(enrollmentId) => setReopeningEnrollmentId(enrollmentId)}
                completingEnrollmentId={completingEnrollmentId}
                reopeningEnrollmentId={reopeningEnrollmentId}
                onStartWithdraw={(enrollmentId) => setWithdrawingEnrollmentId(enrollmentId)}
                withdrawingEnrollmentId={withdrawingEnrollmentId}
                onStartRecordCertificate={canManageFees ? (enrollmentId) => {
                  const enrollment = enrollments.find(e => e.id === enrollmentId);
                  // The school's day, as the server sent it (ARCHITECTURE §97).
                  setCertificateIssueDate(enrollment?.completionDate ?? '');
                  setRecordingCertificateEnrollmentId(enrollmentId);
                } : undefined}
                recordingCertificateEnrollmentId={recordingCertificateEnrollmentId}
                certificatesByEnrollmentId={certificatesByEnrollmentId}
                onGenerateTranscript={(enrollmentId) => generateTranscriptMutation.mutate(enrollmentId)}
                generatingTranscriptEnrollmentId={generatingTranscriptEnrollmentId}
                hasCompletedInternalDe={hasCompletedInternalDe}
                mostRecentExternalDeCompleted={
                  enrollments
                    .filter(e => e.programType === 'driver_training')
                    .sort((a, b) => new Date(b.enrollmentDate).getTime() - new Date(a.enrollmentDate).getTime())[0]
                    ?.externalDeCompleted
                }
                isEnrollingBtw={isEnrollingBtw}
                onStartEnrollInBtw={() => setIsEnrollingBtw(true)}
                onCancelEnrollInBtw={() => setIsEnrollingBtw(false)}
                onConfirmEnrollInBtw={(data) => enrollInBtwMutation.mutate(data)}
                isEnrollInBtwPending={enrollInBtwMutation.isPending}
                currentPermit={{
                  number: student?.learnerPermitNumber,
                  issueDate: student?.learnerPermitIssueDate
                    ? new Date(student.learnerPermitIssueDate).toISOString().slice(0, 10)
                    : undefined,
                  expiration: student?.learnerPermitExpiration
                    ? new Date(student.learnerPermitExpiration).toISOString().slice(0, 10)
                    : undefined,
                }}
              />

              {/* Transcript generation has no confirm step of its own (a
                  direct click-to-download action in EnrollmentSubPanel) -
                  surfaced here instead, right below where that button
                  lives. */}
              {generateTranscriptIsDobRequired && renderDobRequiredNotice()}

              {/* Complete confirm - mirrors the Progress tab's turning-18
                  completion prompt. No reason field on this path (item 1) -
                  just a confirm step, to guard against a misclick given
                  completion triggers certificates and is itself
                  audit-recorded. Reopen (below) is unchanged and still
                  requires a reason. */}
              {completingEnrollmentId && (
                <div className="bg-status-success-bg border border-status-success-border rounded-lg p-4 space-y-2">
                  {completingShort && <ShortHoursWarning short={completingShort} />}
                  <p className="text-sm text-status-success-text">
                    Mark {student.fullName} complete?
                  </p>
                  {completeEnrollmentIsDobRequired && renderDobRequiredNotice()}
                  {completeEnrollmentMutation.isError &&
                    !completeEnrollmentIsDobRequired &&
                    completeEnrollmentMutation.variables.id === completingEnrollmentId && (
                      <p role="alert" className="text-sm text-status-danger-text">
                        {apiErrorMessage(completeEnrollmentMutation.error, "This didn't save. Try again.")}
                      </p>
                    )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setCompletingEnrollmentId(null)}
                      className="min-h-[44px] px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => sendCompleteOnce(() => completeEnrollmentMutation.mutateAsync({ id: completingEnrollmentId }))}
                      disabled={completeEnrollmentMutation.isPending}
                      className="min-h-[44px] px-3 py-2 text-sm font-medium bg-status-success-strong text-on-status-success-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                    >
                      {completeEnrollmentMutation.isPending ? 'Saving...' : (completingShort?.button ?? 'Confirm complete')}
                    </button>
                  </div>
                </div>
              )}

              {/* Reopen confirm - guarded: requires a reason, states the
                  consequences up front, warns generically about certificates
                  (concrete confirmation only known after the call succeeds -
                  see reopenedCertificateNotice above). */}
              {reopeningEnrollmentId && (
                <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-2">
                  <p className="text-sm font-medium text-status-warning-text">
                    Reopening clears this enrollment's completion status and requires re-completing it later.
                    If a certificate was already issued for this enrollment, reopening will NOT void or unlink
                    it - that must be handled separately.
                  </p>
                  {reopenEnrollmentMutation.isError && (
                    <p className="text-sm text-status-danger-text">
                      {(reopenEnrollmentMutation.error as Error & { response?: { data?: { error?: string } } })
                        ?.response?.data?.error || 'Only an owner or admin can reopen an enrollment.'}
                    </p>
                  )}
                  <label className="block text-xs font-medium text-status-warning-text">
                    Reason for reopening (required)
                  </label>
                  <input
                    type="text"
                    value={reopenReason}
                    onChange={(e) => setReopenReason(e.target.value)}
                    className="w-full px-3 py-2 border border-status-warning-border rounded-lg text-sm bg-surface"
                    placeholder="e.g. Marked complete by mistake"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setReopeningEnrollmentId(null);
                        setReopenReason('');
                      }}
                      className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => reopenEnrollmentMutation.mutate({ id: reopeningEnrollmentId, reason: reopenReason })}
                      disabled={!reopenReason.trim() || reopenEnrollmentMutation.isPending}
                      className="px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                    >
                      {reopenEnrollmentMutation.isPending ? 'Reopening...' : 'Confirm reopen'}
                    </button>
                  </div>
                </div>
              )}

              {/* Withdraw confirm - guarded: requires a reason, only shown
                  for an active enrollment. A minor who withdraws before
                  completing is entitled to a training-received transcript
                  under 13 CCR §340.27 - generated separately from the
                  student record, not part of this confirm step. */}
              {withdrawingEnrollmentId && (
                <div className="bg-status-danger-bg border border-status-danger-border rounded-lg p-4 space-y-2">
                  <p className="text-sm font-medium text-status-danger-text">
                    Withdrawing marks this enrollment as left before completing. This is separate from completion
                    and cannot be undone through the app - a withdrawn enrollment stays withdrawn.
                  </p>
                  {withdrawEnrollmentMutation.isError && (
                    <p className="text-sm text-status-danger-text">
                      {(withdrawEnrollmentMutation.error as Error & { response?: { data?: { error?: string } } })
                        ?.response?.data?.error || 'Only an owner or admin can withdraw an enrollment.'}
                    </p>
                  )}
                  <label className="block text-xs font-medium text-status-danger-text">
                    Reason for withdrawal (required)
                  </label>
                  <input
                    type="text"
                    value={withdrawReason}
                    onChange={(e) => setWithdrawReason(e.target.value)}
                    className="w-full px-3 py-2 border border-status-danger-border rounded-lg text-sm bg-surface"
                    placeholder="e.g. Moved out of state"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setWithdrawingEnrollmentId(null);
                        setWithdrawReason('');
                      }}
                      className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => withdrawEnrollmentMutation.mutate({ id: withdrawingEnrollmentId, reason: withdrawReason })}
                      disabled={!withdrawReason.trim() || withdrawEnrollmentMutation.isPending}
                      className="px-3 py-2 text-sm font-medium bg-status-danger-strong text-on-status-danger-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                    >
                      {withdrawEnrollmentMutation.isPending ? 'Withdrawing...' : 'Confirm withdraw'}
                    </button>
                  </div>
                </div>
              )}

              {/* Record certificate confirm - no age check, shown for any
                  completed enrollment with no certificate yet. Issue date
                  pre-fills to the enrollment's completion date, editable -
                  same form shape as the certificates worklist row. */}
              {recordingCertificateEnrollmentId && (
                <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-4 space-y-2">
                  <p className="text-sm font-medium text-status-warning-text">
                    Record the serial number from the student's returned paper record sheet.
                  </p>
                  {recordCertificateIsDobRequired && renderDobRequiredNotice()}
                  {recordCertificateMutation.isError && !recordCertificateIsDobRequired && (
                    <p className="text-sm text-status-danger-text">
                      Could not record certificate - check the serial number.
                    </p>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-status-warning-text mb-1">
                        Serial number
                      </label>
                      <input
                        type="text"
                        value={certificateSerialNumber}
                        onChange={(e) => setCertificateSerialNumber(e.target.value)}
                        className="w-full px-3 py-2 border border-status-warning-border rounded-lg text-sm bg-surface"
                        placeholder="CS7218767"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-status-warning-text mb-1">
                        Issue date
                      </label>
                      <input
                        type="date"
                        value={certificateIssueDate}
                        onChange={(e) => setCertificateIssueDate(e.target.value)}
                        className="w-full px-3 py-2 border border-status-warning-border rounded-lg text-sm bg-surface"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRecordingCertificateEnrollmentId(null);
                        setCertificateSerialNumber('');
                        setCertificateIssueDate('');
                      }}
                      className="px-3 py-2 text-sm font-medium bg-surface border border-edge-strong rounded-lg hover:bg-surface2 transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        recordCertificateMutation.mutate({
                          id: recordingCertificateEnrollmentId,
                          serialNumber: certificateSerialNumber,
                          issueDate: certificateIssueDate,
                        })
                      }
                      disabled={!certificateSerialNumber.trim() || !certificateIssueDate || recordCertificateMutation.isPending}
                      className="px-3 py-2 text-sm font-medium bg-status-warning-strong text-on-status-warning-strong rounded-lg hover:brightness-90 transition-colors disabled:opacity-50"
                    >
                      {recordCertificateMutation.isPending ? 'Recording...' : 'Record certificate'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* History Tab */}
          {activeTab === 'history' && isEditing && student && (
            <div className="space-y-4">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-tx-primary">Lesson History</h3>
                <span className="text-sm text-tx-muted">
                  {studentLessons.length} total lesson{studentLessons.length !== 1 ? 's' : ''}
                </span>
              </div>
              <LessonHistoryTimeline lessons={studentLessons} instructors={instructors} />
            </div>
          )}
        </div>

        {/* Drop student (§67), opened from the header's Drop student button. */}
        {isEditing && student && (
          <DropStudentDialog
            student={isClosingOut ? { id: student.id, fullName: student.fullName } : null}
            onClose={() => setIsClosingOut(false)}
          />
        )}
    </ModalShell>
  );
};
