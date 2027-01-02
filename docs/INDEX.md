# Index of the docs

Find your subject, then open **only** the § named here. ARCHITECTURE.md is 6,000 lines and TESTING.md 5,000: never read either one whole.

- **A** is [ARCHITECTURE.md](ARCHITECTURE.md): how it works and why. **T** is [TESTING.md](TESTING.md): how to try it, and which tests cover it. The line number of a §: `grep -n "^## 106\." docs/ARCHITECTURE.md`, `grep -n "^### 2.144 " docs/TESTING.md`.
- **The § in bold holds today's rule: start there.** The § are mostly in the order they were written. Where two others disagree, trust the higher number, and check the code.
- `services/`, `utils/`, `routes/` and `middleware/` are in `backend/src/`. Everything that begins with `components/`, `pages/`, `hooks/`, `contexts/` or `api/` is in `frontend/src/`.
- A new subject, or a new § that takes over a rule: change its line here in the same PR.

## Rules that touch everything

| Subject | A | T | Main files |
|---|---|---|---|
| Time zone, "today", dates | **§7**, §45, §46, §60, §61, §62 | 2.75, 2.89, 2.90, 2.91 | `utils/tenantTime.ts`, `hooks/useSchoolClock.ts` |
| Who may do and see what | **§72**, §70, §69, §28 | 2.105, 2.103, 2.102 | `middleware/requireRole.ts`, `components/routing/RequireRole.tsx`, `frontend/src/utils/roleRouting.ts` |
| Own school only | §5, §54 | 2.83 | `middleware/tenantContext.ts` |
| Logbook (`audit_log`) | **§72**, §107; the rules: [BLOCKCHAIN.md](BLOCKCHAIN.md) "The record rules" | 2.105, 2.177 | `services/auditService.ts`, `services/lessonAudit.ts`, `services/paymentAudit.ts` |
| Asking for approval | **§73** | 2.106 | `services/approvalService.ts`, `pages/Approvals.tsx` |
| Error answers and logs | §76, **§95** | 2.110, 2.132 | `middleware/errorHandler.ts`, `middleware/loggingMiddleware.ts`, `utils/logger.ts` |
| Checking what comes in | §58, §87 | 2.87, 2.121 | `middleware/validate.ts` |
| BSV (off) | §2, §3, §12, §23 | 2.52, 2.52a | `services/Ledger`, [BLOCKCHAIN.md](BLOCKCHAIN.md) |

## Lessons and booking

| Subject | A | T | Main files |
|---|---|---|---|
| Booking: locks, no double bookings | **§106** | 2.144 | `services/bookingLocks.ts`, `services/lessonService.ts` |
| Which times are offered | **§106**, §118 | 2.144, 2.159 | `utils/bookingRules.ts`, `services/schedulingService.ts` |
| Which car | **§118** | 2.159 | `services/bookingCars.ts` |
| Who teaches | **§130** | 2.172, 2.176 | `components/scheduling/SmartBookingForm` |
| The booking form, also on a phone | **§117**, §129, §120 | 2.158, 2.171, 2.161 | `components/scheduling/SmartBookingForm` |
| Paying while booking | **§127** | 2.169 | `services/lessonService.ts` |
| Several lessons at once | **§128** | 2.170 | `services/lessonService.ts` |
| Moving a lesson | §33, §34, **§119** | 2.56, 2.160 | `components/lessons/LessonDetailsPanel.tsx`, `services/lessonPrice.ts` |
| The lesson window | §36, §37, §38 | 2.58, 2.60, 2.62 | `components/lessons/LessonDetailsPanel.tsx` |
| Completing, cancelling, no-show, correcting | **§107**, §9 | 2.146, 2.29, 2.30 | `services/lessonService.ts`, `components/lessons/CancelLessonDialog.tsx` |
| Cancelling late (24 hours) | §9, **§46** | 2.75 | `services/lessonService.ts`, `utils/tenantTime.ts` |
| Notes after a lesson | §72 | 2.105 | `services/lessonNoteVersions.ts`, `components/lessons/NoteHistory.tsx` |
| The Lessons page: day, week, month, list | **§105** | 2.143, 2.145, 2.147, 2.166 | `pages/Lessons.tsx`, `components/calendar/MonthView.tsx`, `components/calendar/LessonsList.tsx` |
| Weekly hours, time off, scheduling settings | §57, **§58**, §59, §137 | 2.25, 2.86, 2.87, 2.88 | `services/availabilityService.ts`, `components/scheduling/WeeklyAvailabilityGrid.tsx`, `components/scheduling/TimeOffManager.tsx` |
| Pickup ZIP and service areas | **§102**, §10 | 2.140, 2.36 | `utils/zipCode.ts`, `services/instructorServiceAreaService.ts` |

## Home

| Subject | A | T | Main files |
|---|---|---|---|
| Home for the office | **§104** | 2.142, 2.148 | `pages/Dashboard.tsx`, `components/home/ToDo.tsx`, `hooks/useNeedsYou.ts` |
| Lessons to mark: which ones, on Home and on Students | §104, **§108** | 2.148, 2.149, 2.29 | `services/dashboardService.ts` (`loadLessonsToMark`), `components/home/MarkLessons.tsx`, `components/students/overview/MarkStudentLessons.tsx` |
| Number cards | **§132** | 2.174 | `services/pageNumbersService.ts`, `components/common/NumberCards.tsx` |

## Students

| Subject | A | T | Main files |
|---|---|---|---|
| The Students page: groups and the next step | **§108**, §115 | 2.149, 2.156 | `services/studentOverviewService.ts`, `utils/studentNextStep.ts`, `pages/Students.tsx` |
| Ready to finish, and the question before it | **§108**, §122 | 2.149 | `utils/studentNextStep.ts`, `components/students/finish/FinishWindow.tsx`, `frontend/src/utils/finishWords.ts` |
| "Mark as contacted" | **§108** | 2.149 | `services/studentContactService.ts`, `hooks/useFollowUp.ts` |
| A student's own page | **§111**, §126 | 2.152, 2.168 | `pages/Student.tsx`, `components/students/page` |
| Changing a student | **§112**, §113 | 2.153, 2.154 | `components/students/edit`, `components/students/StudentModal.tsx`, `services/studentService.ts` |
| Birth date, minor or adult, email | §50, **§61** | 2.79, 2.90 | `utils/studentDateRules.ts`, `utils/dobRequired.ts` |
| Guardians | **§8** | 2.3b to 2.3k | `services/guardianService.ts`, `services/studentGuardianService.ts` |
| Programs (enrollments) | §11, §15 | 2.43, 2.44, 2.45 | `services/enrollmentService.ts` |
| The Programs window: completing, withdrawing, reopening, adding a program | **§135**, §11 "Reopening a program", §67 | 2.182, 2.45a | `services/enrollmentService.ts`, `components/students/programs` |
| Extra lessons after finishing | **§135** "Extra lessons after finishing", §108, §129, §67 | 2.185 | `services/extraLessons.ts`, `components/scheduling/SmartBookingForm` |
| Hours and progress | **§122**, §121, §123, §6 | 2.163, 2.162, 2.164 | `services/studentProgressService.ts`, `utils/drivingLessons.ts`, `services/otherSchoolHoursService.ts` |
| Badges | **§122** "Badges" | 2.179 | `services/studentBadgeService.ts`, `components/badges/Badges.tsx` |
| Finishing a program | **§109**, §110, §122 | 2.150, 2.151 | `services/programRecords.ts` |
| Dropping a student, writing off | **§67** | 2.99, 2.98 | `services/closeOutService.ts`, `components/students/DropStudentDialog.tsx` |
| Archive | **§124**, §16 | 2.165 | `services/studentService.ts`, `pages/Archive.tsx` |
| Deleting a student | **§66** | 2.97 | `services/studentDeleteRule.ts` |

## Money

| Subject | A | T | Main files |
|---|---|---|---|
| Balances and credit | §39, **§67** | 2.63, 2.99, 2.100 | `services/balanceService.ts`, `components/students/BalanceBox.tsx` |
| Review Queue asks first; a list that didn't load | **§137**, §104 | 2.184, 2.29 | `pages/ReviewQueue.tsx`, `components/home/ListCard.tsx` |
| The Payments page: tabs, one payment, By instructor | **§136** | 2.183 | `services/paymentsPageService.ts`, `pages/Payments.tsx`, `components/payments/page` |
| Recording a payment | §44, §48 | 2.73, 2.77 | `services/paymentService.ts`, `components/payments/PaymentModal.tsx` |
| Confirmed payments are locked | **§73**, §41, §107 | 2.177, 2.106 | `utils/paymentLock.ts`, `services/paymentAudit.ts` |
| Refund, void, correct | **§73**, §41 | 2.66, 2.67, 2.106 | `services/adjustmentService.ts`, `services/creditRefundService.ts` |
| Payment totals and dates | **§98**, §45 | 2.136, 2.74 | `services/paymentReportingService.ts`, `utils/paymentOrder.ts` |
| Fees: no-show and late cancellation | **§72**, §9, §107 | 2.180, 2.178, 2.105 | `services/feeFlagService.ts`, `utils/feeKind.ts`, `components/fees/MarkFeesPaidDialog.tsx` |
| A fee is not lesson money | **§67** | 2.180 | `services/balanceService.ts`, `services/feeAfterVoid.ts` |
| Price of a lesson, price of driver education | §119, **§18** | 2.23, 2.6a, 2.160 | `services/lessonPrice.ts`, `services/enrollmentService.ts` |
| Receipts and export | §39 | 2.63, 2.64 | `services/receiptService.ts`, `utils/csvFormatting.ts` |

## Driver education and certificates

| Subject | A | T | Main files |
|---|---|---|---|
| Classes and attendance | **§14** | none | `services/classroomService.ts`, `services/classroomAttendanceService.ts`, `pages/Classroom.tsx` |
| Certificates: ready, issue, void | **§13**, §73, §125 | 2.46, 2.47, 2.48, 2.106, 2.167 | `services/certificateService.ts`, `pages/Certificates.tsx` |
| The date on a certificate | **§97** | 2.134, 2.135 | `services/certificateService.ts` |
| Paper forms: stock, worksheet, DL 803 | **§74** | 2.107, 2.108 | `services/certificateStockService.ts`, `pages/CertificateStockView.tsx` |

## Instructors and cars

| Subject | A | T | Main files |
|---|---|---|---|
| What an instructor sees | **§28**, §68, §69, §72 | 2.101, 2.102 | `pages/instructor`, `components/layout/InstructorLayout.tsx` |
| Whose students, past students, contact days | **§28** "Whose students they are" | 2.101 | `services/instructorStudents.ts`, `utils/instructorStudentView.ts` |
| Fees to collect, "Paid to me" | **§72** | 2.178, 2.105 | `services/feeFlagService.ts`, `components/instructors/OwedToYou.tsx` |
| Earnings | §28, §87, §136 (By instructor) | 2.96 | `services/instructorService.ts` |
| License and its warnings | **§10** | 2.34, 2.39 to 2.42 | `services/instructorLicenseNotificationService.ts` |
| Leaving the school | **§93** | 2.127 | `services/instructorDepartureService.ts` |
| Google Calendar and the calendar link, and how long an event keeps a student's details | §29, §90, **§93**, §95 | 2.53, 2.124, 2.127, 2.132 | `services/googleCalendarSyncService.ts`, `services/calendarFeedService.ts`, `services/calendarDetailsService.ts`, `utils/contactDays.ts` |

## School, people and signing in

| Subject | A | T | Main files |
|---|---|---|---|
| Signing in, sessions, two people on one browser | **§64**, §101, §77 | 2.93, 2.139, 2.111 | `services/authService.ts`, `services/sessionService.ts`, `contexts/AuthContext.tsx` |
| Limits on sign-in and requests | **§89** | 2.123 | `middleware/rateLimiter.ts` |
| Team, invites, roles | **§72**, §53, §52 | 2.82, 2.81, 2.105 | `services/userService.ts`, `pages/TeamSettings.tsx` |
| Settings | **§87**, §92, §116 (leaving), §134 | 2.121, 2.126, 2.181 | `services/tenantService.ts`, `pages/Settings.tsx` |
| A new school | [OPERATIONS.md](OPERATIONS.md) 6 | none | `services/tenantSignupService.ts`, `pages/onboarding/Onboarding.tsx` |
| Emails and notifications | **§65**, §51, §54 | 2.95, 2.80, 2.83 | `services/notificationProcessor.ts`, `services/notificationQueueService.ts`, `services/lessonInviteService.ts` |

## The look

| Subject | A | T | Main files |
|---|---|---|---|
| Colors, light and dark | **§99** | 2.137 | `frontend/src/index.css` |
| Tabs, filters, fields, buttons, labels: **the pieces** | **§134** | 2.181 | `components/common/pieceLook.ts`, `components/common/windowLook.ts`, `frontend/src/config/appName.ts`, `frontend/src/__tests__/onlySharedPieces.test.ts` |
| My look | **§100** | 2.138 | `hooks/useMyLook.ts`, `components/profile/MyLookCard.tsx` |
| Frame, menus, page titles | **§103**, §131 | 2.141, 2.173 | `components/layout/nav.ts`, `components/common/PageHeader.tsx` |
| Windows | **§133** | 2.175 | `components/common/GlassWindow.tsx`, `frontend/src/__tests__/onlyGlassWindows.test.ts` |
| Leaving a form with typed work | **§116** | 2.157 | `hooks/useFormDialog.tsx`, `hooks/useLeaving.tsx` |
| Scrolling, Back, swiping | §63, §114, §120 | 2.92, 2.155, 2.161 | `hooks/useBackCloses.ts`, `hooks/useSamePlace.ts` |
| Number boxes | **§86** | 2.120 | `components/common/NumberInput.tsx` |

## Running it

| Subject | Where |
|---|---|
| Set up a local copy, fake data | T 1.1 to 1.10, 2.94 |
| Tests on a real database | T 1.10 |
| Database and migrations | A §25, §26; `backend/database/migrations` |
| Packages and their versions | A §76 to §85, §94, §96 (history); [OPERATIONS.md](OPERATIONS.md) 11 |
| Go-live, backups, staging | [OPERATIONS.md](OPERATIONS.md) 7, 8, 12; A §75, §88 |
| What the app does, in words for a school | [BLUEPRINTS.md](BLUEPRINTS.md) |
| Known issues | T 3 |

## History: only when you need the reason for something old

A §17, §19 to §24, §27, §30 to §32, §35, §40, §42, §43, §47, §49, §55, §56, §71, §78 to §85, §91. A §1 is the overview, §4 is not built.
