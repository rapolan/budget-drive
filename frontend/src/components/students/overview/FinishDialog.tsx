import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { ShortHoursWarning } from '@/components/students/ShortHoursWarning';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import type { ShortHours } from '@/utils/drivingHours';

/** Completing is on the record and can lead to a certificate, so it is never one tap. */
export const FinishDialog: React.FC<{
  name: string;
  enrollmentId: string;
  /** "Behind the wheel", for a student who is in both programs. */
  program?: string;
  /** The required driving hours aren't reached: said first, and on the button. */
  short: ShortHours | null;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onDone: () => void;
}> = ({ name, enrollmentId, program, short, fallbackRef, onClose, onDone }) => {
  const queryClient = useQueryClient();
  const { celebrate } = useBadgeMoment();
  const complete = useMutation({
    mutationFn: () => enrollmentsApi.complete(enrollmentId),
    onSuccess: async (answer) => {
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      onDone();
      celebrate(answer);
    },
  });
  const sendOnce = useSendOnce();
  return (
    <GlassWindow
      title={`Mark ${name} complete?`}
      onClose={onClose}
      saving={complete.isPending}
      fallbackRef={fallbackRef}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={complete.isPending}>Cancel</Button>
          <Button
            onClick={() => sendOnce(() => complete.mutateAsync())}
            loading={complete.isPending}
            className="!bg-status-success-strong !text-on-status-success-strong hover:brightness-90"
          >
            {short?.button ?? 'Confirm complete'}
          </Button>
        </>
      }
    >
      {(short || program) && (
        <WindowCard className="space-y-2.5">
          {short && <ShortHoursWarning short={short} />}
          {program && <p>Program: {program}</p>}
        </WindowCard>
      )}
      {complete.isError && <WindowProblem>{apiErrorMessage(complete.error, "This didn't save. Try again.")}</WindowProblem>}
    </GlassWindow>
  );
};
