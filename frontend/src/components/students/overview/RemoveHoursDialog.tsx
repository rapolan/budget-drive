import React, { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { Ask } from '@/components/common/Ask';
import { BackPlaces } from '@/components/common/BackPlaces';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { OtherSchoolHours } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { hoursWith, hoursWords } from '@/utils/drivingHours';

/** Hours from another school are never changed: a wrong entry is removed and added again (docs/ARCHITECTURE.md §123). */
export const RemoveHoursDialog: React.FC<{
  student: OverviewStudent;
  enrollmentId: string;
  entry: OtherSchoolHours;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onSaved: (words: string) => void;
}> = ({ student, enrollmentId, entry, fallbackRef, onClose, onSaved }) => {
  const queryClient = useQueryClient();
  const words = hoursWords(entry.hours);
  const remove = useMutation({
    mutationFn: async () => {
      await enrollmentsApi.removeOtherSchoolHours(enrollmentId, entry.id);
      await queryClient.invalidateQueries({ queryKey: ['students'] });
    },
    onSuccess: () => onSaved(`${words} removed`),
  });
  const sendOnce = useSendOnce();
  const close = () => {
    if (!remove.isPending) onClose();
  };
  const held = useRef(false);
  const back = useRef(close);
  held.current = remove.isPending;
  back.current = close;
  // Once: when the numbers are read again behind the question, it would take the hours off twice.
  const { progress } = useRef(student).current;
  return (
    <>
      <BackPlaces places={1} held={held} back={back} />
      <Ask question={words === '1 hour' ? 'Remove this 1 hour?' : `Remove these ${words}?`} no="Keep" yes="Remove" loading={remove.isPending} onNo={close} onYes={() => sendOnce(() => remove.mutateAsync())} fallbackRef={fallbackRef}>
        {progress?.track === 'hours' && <p>{student.firstName || student.fullName} then has {hoursWith(progress, -entry.hours)}.</p>}
        {remove.isError && <p role="alert" className="mt-3 rounded-xl bg-status-danger-bg p-3 text-sm text-status-danger-text">{apiErrorMessage(remove.error, "This didn't save. Try again.")}</p>}
      </Ask>
    </>
  );
};
