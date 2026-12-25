import React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { Sheet } from './Sheet';

/** Completing is on the record and can lead to a certificate, so it is never one tap. */
export const FinishDialog: React.FC<{
  name: string;
  enrollmentId: string;
  /** "Behind the wheel", for a student who is in both programs. */
  program?: string;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onDone: () => void;
}> = ({ name, enrollmentId, program, fallbackRef, onClose, onDone }) => {
  const queryClient = useQueryClient();
  const complete = useMutation({
    mutationFn: () => enrollmentsApi.complete(enrollmentId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['students'] });
      onDone();
    },
  });
  const sendOnce = useSendOnce();
  const close = () => {
    if (!complete.isPending) onClose();
  };
  return (
    <Sheet title={`Mark ${name} complete?`} onClose={close} fallbackRef={fallbackRef}>
      {program && <p className="mt-1 text-[15px] text-tx-secondary">Program: {program}</p>}
      {complete.isError && (
        <p role="alert" className="mt-3 rounded-xl bg-status-danger-bg p-3 text-sm text-status-danger-text">
          {apiErrorMessage(complete.error, "This didn't save. Try again.")}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <Button variant="secondary" onClick={close} disabled={complete.isPending}>Cancel</Button>
        <Button
          onClick={() => sendOnce(() => complete.mutateAsync())}
          loading={complete.isPending}
          className="!bg-status-success-strong !text-on-status-success-strong hover:brightness-90"
        >
          Confirm complete
        </Button>
      </div>
    </Sheet>
  );
};
