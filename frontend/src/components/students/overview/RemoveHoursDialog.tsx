import React, { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { Ask } from '@/components/common/Ask';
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
  // Once: when the numbers are read again behind the question, it would take the hours off twice.
  const { progress } = useRef(student).current;
  return (
    <Ask
      question={words === '1 hour' ? 'Remove this 1 hour?' : `Remove these ${words}?`} no="Keep" yes="Remove" fallbackRef={fallbackRef}
      loading={remove.isPending} problem={remove.isError ? apiErrorMessage(remove.error, "This didn't save. Try again.") : null}
      onNo={onClose} onYes={() => sendOnce(() => remove.mutateAsync())}
    >
      {progress?.track === 'hours' && <p>{student.firstName || student.fullName} then has {hoursWith(progress, -entry.hours)}.</p>}
    </Ask>
  );
};
