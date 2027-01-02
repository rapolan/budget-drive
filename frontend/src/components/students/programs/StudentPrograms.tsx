import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Award, Clock, X } from 'lucide-react';
import { certificatesApi, enrollmentsApi, studentsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { WindowCard } from '@/components/common/GlassWindow';
import { Skeleton } from '@/components/common/Skeleton';
import { StatusLabel, type StatusTone } from '@/components/common/StatusLabel';
import { LoadError } from '@/components/home/ListCard';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import type { Certificate, Enrollment, Student } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { hoursLine, hoursWords, shortHours } from '@/utils/drivingHours';
import { dayWords } from '@/utils/studentCards';
import { EXTRA_LESSONS } from '@/utils/studentStatus';
import { toDateOnlyString } from '@/utils/timeFormat';
import { AddBehindTheWheel, AddDriverEducation } from './AddProgram';
import { BirthDateMissing, CertificateStep, CompleteStep, ReopenStep, WithdrawStep, noBirthDate, type BirthDate } from './programSteps';

const NAMES = { driver_training: 'Behind the wheel', driver_education: 'Driver education' } as const;
const STATUS: Record<Enrollment['status'], [string, StatusTone]> = {
  active: ['Active', 'success'],
  completed: ['Completed', 'info'],
  inactive: ['Inactive', 'neutral'],
  suspended: ['Suspended', 'neutral'],
  withdrawn: ['Withdrawn', 'danger'],
};
const CLASS_DAYS = 4;

/** What is done, in words, and how far that is when there is a goal. */
function done(e: Enrollment): { words: string; percent?: number } {
  // No hours to reach, and nothing to press: it ends by itself (§135).
  if (e.isExtra) return { words: e.status === 'active' ? 'Ends by itself when every lesson is marked and paid' : 'Over' };
  if (e.programType === 'driver_training') {
    if (!e.progress) return { words: 'Progress unavailable' };
    return { words: e.progress.track === 'hours' ? `${hoursLine(e.progress)} done` : e.progress.displayLabel, percent: e.progress.percentComplete };
  }
  if (e.deDeliveryMode === 'classroom' && e.classroomAttendance) {
    const days = e.classroomAttendance.attendedCurriculumDays.length;
    return { words: `${days} of ${CLASS_DAYS} class days attended`, percent: (days / CLASS_DAYS) * 100 };
  }
  if (e.manualCompletedHours === null && e.completed) return { words: 'Hours not entered' };
  return { words: `${hoursWords(e.manualCompletedHours ?? 0)} entered by hand` };
}

/** Classroom: only with all four days attended. */
const canBeCompleted = (e: Enrollment) =>
  e.status === 'active' && !e.completed && (e.programType === 'driver_training' || e.deDeliveryMode === 'online' || (e.deDeliveryMode === 'classroom' && Boolean(e.classroomAttendance?.isComplete)));

/** The endpoint wants the sign-in, so a plain link can't do it. */
function download({ content, filename }: { content: string; filename: string }) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

type Kind = 'complete' | 'withdraw' | 'reopen' | 'certificate';
type Open = { kind: Kind; id: string; withdrawn: boolean } | { kind: 'add'; program: keyof typeof NAMES } | null;

const ProgramCard: React.FC<{
  enrollment: Enrollment;
  certificate?: Certificate;
  /** Owner or admin: reopening and certificates, as on the server. */
  isManager: boolean;
  today: string;
  birthDate: BirthDate;
  open?: Kind;
  onOpen: (kind: Kind) => void;
  /** The step that is open. */
  children?: React.ReactNode;
}> = ({ enrollment: e, certificate, isManager, today, birthDate, open, onOpen, children }) => {
  const transcript = useMutation({ mutationFn: () => enrollmentsApi.getWithdrawalTranscript(e.id), onSuccess: download });
  const { words, percent } = done(e);
  const [status, tone] = STATUS[e.status] ?? [e.status, 'neutral'];
  const name = e.isExtra ? EXTRA_LESSONS : NAMES[e.programType];
  const action = (kind: Kind, label: string, title?: string) => (
    <Button variant="secondary" className="!px-4 !text-tx-primary" disabled={open === kind} title={title} onClick={() => onOpen(kind)}>{label}</Button>
  );
  return (
    <WindowCard role="group" aria-label={name} className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <h3 className="min-w-0 text-[17px] font-semibold leading-6 text-tx-primary">{name}</h3>
          <StatusLabel tone={tone}>{status}</StatusLabel>
        </div>
        <p>{words}{e.enrollmentDate && `${e.status !== 'active' ? '. Started' : /^\d/.test(words) ? ', since' : '. Since'} ${dayWords(toDateOnlyString(e.enrollmentDate), today)}`}</p>
        {percent !== undefined && (
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-surface3">
            <div className={`h-full rounded-full ${percent >= 100 ? 'bg-status-success-text' : 'bg-primary'}`} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
          </div>
        )}
        {e.completed && e.completionReason && <p>{e.completionReason}</p>}
        {e.status === 'withdrawn' && e.withdrawnReason && <p className="text-status-danger-text">Withdrawn: {e.withdrawnReason}</p>}
        {certificate && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusLabel tone="warning"><Award className="h-3.5 w-3.5" aria-hidden="true" />{certificate.status === 'issued' ? 'Certificate issued' : 'Certificate void'}</StatusLabel>
            <span className="text-sm">{certificate.serialNumber}, {dayWords(toDateOnlyString(certificate.issueDate), '')}</span>
          </div>
        )}
        {e.completed && !certificate && !e.isExtra && e.wasMinorAtCompletion && (
          <StatusLabel tone="neutral"><Clock className="h-3.5 w-3.5" aria-hidden="true" />Awaiting certificate</StatusLabel>
        )}
      </div>
      {!e.isExtra && <div className="flex flex-wrap gap-2 empty:hidden">
        {canBeCompleted(e) && action('complete', 'Mark completed', e.deDeliveryMode === 'classroom' ? 'All 4 curriculum days attended' : undefined)}
        {/* A training record (13 CCR §340.27), whatever the age, and not only after withdrawing. */}
        {e.programType === 'driver_training' && !e.completed && (
          <Button variant="secondary" className="!px-4 !text-tx-primary" disabled={transcript.isPending} onClick={() => transcript.mutate()}>{transcript.isPending ? 'Generating...' : 'Transcript'}</Button>
        )}
        {e.status === 'active' && action('withdraw', 'Withdraw')}
        {isManager && (e.completed || e.status === 'withdrawn') && action('reopen', 'Reopen')}
        {isManager && e.completed && !certificate && action('certificate', 'Record certificate')}
      </div>}
      {transcript.isError && (noBirthDate(transcript.error) ? <BirthDateMissing birthDate={birthDate} /> : <p role="alert" className="text-status-danger-text">{apiErrorMessage(transcript.error, "The transcript didn't load. Try again.")}</p>)}
      {children}
    </WindowCard>
  );
};

/** The kind of program the student isn't in. `before`: one of this kind is over. */
const NotEnrolled: React.FC<{ program: keyof typeof NAMES; before?: boolean; note?: string; onAdd: () => void }> = ({ program, before, note, onAdd }) => (
  <WindowCard role="group" aria-label={`${NAMES[program]}, not enrolled`} className="flex flex-wrap items-center justify-between gap-3">
    <div className="min-w-0 flex-1">
      <h3 className="text-[17px] font-semibold leading-6 text-tx-primary">{NAMES[program]}</h3>
      <p>{before ? 'Not enrolled now' : 'Not enrolled'}</p>
      {note && <p className="text-sm">{note}</p>}
    </div>
    <Button variant="secondary" aria-label={`Add ${NAMES[program].toLowerCase()}`} className="!px-5 !text-tx-primary" onClick={onAdd}>Add</Button>
  </WindowCard>
);

/**
 * A student's programs, each with everything that can be done with it
 * (docs/ARCHITECTURE.md §135): in the Programs window, and on the Enrollments
 * tab of the Full record. One step is open at a time.
 */
export const StudentPrograms: React.FC<{
  student: Student;
  birthDate: BirthDate;
  /** Another button asked for the step that completes this program. */
  completing?: { id: string };
}> = ({ student, birthDate, completing }) => {
  const { user } = useAuth();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const isManager = user?.role === 'owner' || user?.role === 'admin';
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => {
    if (completing) setOpen({ kind: 'complete', id: completing.id, withdrawn: false });
  }, [completing]);
  /** The program that was reopened while it has a certificate. */
  const [stillHasCertificate, setStillHasCertificate] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(null);
    list.current?.focus({ preventScroll: true });
  };

  const programs = useQuery({ queryKey: ['students', student.id, 'enrollments'], queryFn: () => enrollmentsApi.getForStudent(student.id) });
  const enrollments = programs.data?.data ?? [];
  // Only the detail says whether driver education was completed here.
  const detail = useQuery({ queryKey: ['students', student.id, 'detail'], queryFn: () => studentsApi.getById(student.id) });
  const ids = enrollments.map((e) => e.id);
  const certificates = useQuery({
    queryKey: ['students', student.id, 'certificates', ids.join(',')],
    queryFn: () => certificatesApi.getForEnrollments(ids),
    enabled: ids.length > 0,
  });

  if (!programs.data)
    return programs.isError ? (
      <LoadError what="The programs" onRetry={() => void programs.refetch()} />
    ) : (
      <div role="status" aria-label="Loading the programs"><Skeleton width="100%" height={150} className="!rounded-[22px]" /></div>
    );

  const training = enrollments.filter((e) => e.programType === 'driver_training');
  const newest = training.filter((e) => !e.isExtra).sort((a, b) => new Date(b.enrollmentDate).getTime() - new Date(a.enrollmentDate).getTime())[0];
  const deDone = Boolean(detail.data?.data?.hasCompletedInternalDe) || Boolean(newest?.externalDeCompleted);
  const adding = open?.kind === 'add' ? open.program : null;

  return (
    <div ref={list} tabIndex={-1} className="space-y-3 focus:outline-none">
      {programs.isError && <LoadError what="The programs" onRetry={() => void programs.refetch()} />}
      {certificates.isError && <LoadError what="The certificates" onRetry={() => void certificates.refetch()} />}
      {enrollments.map((e) => {
        const step = open && open.kind !== 'add' && open.id === e.id ? open : null;
        // activeEnrollment is behind the wheel, and student.progress is its progress.
        const progress = e.progress ?? (student.activeEnrollment?.id === e.id ? student.progress : undefined);
        return (
          <ProgramCard
            key={e.id}
            enrollment={e}
            certificate={certificates.data?.data?.[e.id]}
            isManager={isManager}
            today={today}
            birthDate={birthDate}
            open={step?.kind}
            onOpen={(kind) => setOpen({ kind, id: e.id, withdrawn: e.status === 'withdrawn' })}
          >
            {stillHasCertificate === e.id && (
              <div role="status" className="flex items-start gap-2 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-text">
                <p className="min-w-0 flex-1">This enrollment had an issued certificate. Reopening did NOT void, unlink, or otherwise change that certificate - handle it separately.</p>
                <Button variant="ghost" aria-label="Close this message" className="-my-2 -mr-2 !w-11 shrink-0 !px-0 !text-status-warning-text" onClick={() => setStillHasCertificate(null)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )}
            {step?.kind === 'complete' && (
              <CompleteStep enrollment={e} name={student.fullName} short={e.programType === 'driver_education' ? null : shortHours(progress, student, tenantNow?.today)} birthDate={birthDate} onClose={close} />
            )}
            {step?.kind === 'withdraw' && <WithdrawStep enrollment={e} onClose={close} />}
            {step?.kind === 'reopen' && <ReopenStep enrollment={e} withdrawn={step.withdrawn} onCertificateExists={() => setStillHasCertificate(e.id)} onClose={close} />}
            {step?.kind === 'certificate' && <CertificateStep enrollment={e} birthDate={birthDate} onClose={close} />}
          </ProgramCard>
        );
      })}
      {!training.some((e) => e.status === 'active') &&
        (adding === 'driver_training' ? (
          <AddBehindTheWheel student={student} deDone={deDone} onClose={close} />
        ) : (
          <NotEnrolled program="driver_training" before={training.length > 0} note={deDone ? undefined : 'Requires driver education to be completed'} onAdd={() => setOpen({ kind: 'add', program: 'driver_training' })} />
        ))}
      {!enrollments.some((e) => e.programType === 'driver_education') &&
        (adding === 'driver_education' ? (
          <AddDriverEducation studentId={student.id} onClose={close} />
        ) : (
          <NotEnrolled program="driver_education" onAdd={() => setOpen({ kind: 'add', program: 'driver_education' })} />
        ))}
    </div>
  );
};
