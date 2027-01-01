import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import { isOffice } from '@/components/layout/nav';
import { BirthDateMissing } from '@/components/students/programs/programSteps';
import { ShortHoursWarning } from '@/components/students/ShortHoursWarning';
import { useAuth } from '@/contexts/AuthContext';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { studentOf } from '@/hooks/studentOf';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { shortHours } from '@/utils/drivingHours';
import { FINISH, finishedWords, finishMoney, finishTitle, programOf, whatFollows } from '@/utils/finishWords';
import { refreshAfterFinish } from '@/utils/refreshAfterFinish';

/** The program, how far it is, and the money; with what to know before it is finished. */
const Program: React.FC<{ student: OverviewStudent; program: 'btw' | 'de'; canSeeMoney: boolean }> = ({ student, program, canSeeMoney }) => (
  <WindowCard className="space-y-0.5">
    <p className="font-semibold text-tx-primary">{programOf(program)}</p>
    <p>{finishedWords(student, program)}</p>
    {canSeeMoney && finishMoney(student).map(({ words, due }) => <p key={words} className={due ? 'font-semibold text-status-warning-text' : ''}>{words}</p>)}
  </WindowCard>
);

/**
 * The one question before a program is finished (docs/ARCHITECTURE.md §108), for every
 * Finish button. Completing is on the record and can lead to a certificate, so it is
 * never one tap. What it says is read from the server when it opens: a list can be old.
 */
export const FinishWindow: React.FC<{
  studentId: string;
  name: string;
  enrollmentId: string;
  fallbackRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onDone: () => void;
  /** Closed after "Already finished". Absent: as Cancel. */
  onOver?: () => void;
  /** Where the birth date is filled in; absent where there is no such place. */
  onBirthDate?: () => void;
}> = ({ studentId, name, enrollmentId, fallbackRef, onClose, onDone, onOver = onClose, onBirthDate }) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { today } = useSchoolClock();
  const { celebrate } = useBadgeMoment();
  const [already, setAlready] = useState(false);
  const query = useQuery(studentOf(studentId));
  const complete = useMutation({
    mutationFn: () => enrollmentsApi.complete(enrollmentId),
    onSuccess: (answer) => {
      void refreshAfterFinish(queryClient);
      if (answer.alreadyComplete) return setAlready(true);
      onDone();
      celebrate(answer);
    },
    // A refusal: the program is not what the window said.
    onError: () => void refreshAfterFinish(queryClient),
  });
  const sendOnce = useSendOnce();

  // Never what was kept from before: the answer that came since the window opened.
  const student = query.isFetchedAfterMount ? query.data : undefined;
  const follows = student?.finishing?.find((p) => p.enrollmentId === enrollmentId);
  const sending = complete.isPending;
  // Finished (or withdrawn, or deleted) in another tab or by somebody else.
  const over = already || (student !== undefined && !follows && !sending);
  const program = student?.deEnrollment?.id === enrollmentId ? 'de' : 'btw';
  const short = student && follows && program === 'btw' ? shortHours(student.progress, student, today) : null;
  const finished = already || student?.activeEnrollment?.completed || student?.deEnrollment?.completed || student?.lifecycleStatus === 'completed';

  return (
    <GlassWindow
      title={finishTitle(name)}
      onClose={over ? onOver : onClose}
      saving={sending}
      fallbackRef={fallbackRef}
      footer={over ? (
        <Button onClick={onOver}>Done</Button>
      ) : (
        <>
          <Button variant="secondary" onClick={onClose} disabled={sending}>Cancel</Button>
          <Button onClick={() => sendOnce(() => complete.mutateAsync())} loading={sending} disabled={!follows}>{short?.button ?? FINISH}</Button>
        </>
      )}
    >
      {over ? (
        <WindowCard role="status">
          <p className="font-semibold text-tx-primary">{finished ? 'Already finished' : 'This program is not open any more'}</p>
          <p>{finished ? 'Somebody finished this program before you, or you did in another tab. Nothing was saved twice.' : 'It was changed in the meantime. Nothing was saved.'}</p>
        </WindowCard>
      ) : student && follows ? (
        <>
          {(short || !student.dateOfBirth) && (
            <WindowCard className="space-y-2.5">
              {short && <ShortHoursWarning short={short} />}
              {!student.dateOfBirth && <BirthDateMissing birthDate={onBirthDate && { label: 'Add birth date', go: onBirthDate }} />}
            </WindowCard>
          )}
          <Program student={student} program={program} canSeeMoney={isOffice(user?.role)} />
          <WindowCard data-testid="follows"><p>{whatFollows(student, follows)}</p></WindowCard>
        </>
      ) : query.isError ? (
        <WindowCard><LoadError inCard what="This program" onRetry={() => query.refetch()} /></WindowCard>
      ) : (
        <div role="status" aria-label="Loading the program" className="space-y-3">
          <Skeleton width="100%" height={98} className="!rounded-[22px]" />
          <Skeleton width="100%" height={54} className="!rounded-[22px]" />
        </div>
      )}
      {complete.isError && !over && <WindowProblem>{apiErrorMessage(complete.error, "This didn't save. Try again.")}</WindowProblem>}
    </GlassWindow>
  );
};
