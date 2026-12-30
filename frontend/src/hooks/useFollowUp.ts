import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { dashboardApi, studentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { contactedMessage, studentName } from '@/utils/studentCards';
import { useSendOnce } from './useSendOnce';

/** Why it didn't save. Of its own failures the server says only "Internal server error". */
const whyNot = (error: unknown): string =>
  isAxiosError(error) && error.response?.status === 500 ? "The server had a problem, so this didn't save. Try again." : apiErrorMessage(error, "This didn't save. Try again.");

/**
 * What the office notes down after a call: "Mark as contacted", which closes
 * the no-show alerts too (§108), and where only that is offered "Dismiss
 * no-show follow-up". One request at a time. For the Call panel (§108) and the
 * student's own page (§111). Whether they were contacted is on the student
 * (`contactedOn`), never in here: a reload must not forget it.
 */
export function useFollowUp(student: OverviewStudent, today: string, onSaved: (words: string) => void) {
  const queryClient = useQueryClient();
  const sendOnce = useSendOnce();
  /** With the student read again. */
  const saved = async (words: string) => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['students'] }), queryClient.invalidateQueries({ queryKey: ['dashboard'] })]);
    onSaved(words);
  };
  const contact = useMutation({
    mutationFn: () => studentsApi.markContacted(student.id),
    onSuccess: (answer) => saved(contactedMessage(student, answer, today)),
  });
  const dismiss = useMutation({
    mutationFn: () => dashboardApi.dismissAlert(student.noShowAlert!.notificationId),
    onSuccess: () => saved(`No-show follow-up for ${studentName(student)} dismissed`),
  });
  const error = contact.error ?? dismiss.error;
  return {
    contact: { isPending: contact.isPending, send: () => sendOnce(() => contact.mutateAsync()) },
    dismiss: { isPending: dismiss.isPending, send: () => sendOnce(() => dismiss.mutateAsync()) },
    busy: contact.isPending || dismiss.isPending,
    failed: error && whyNot(error),
  };
}
