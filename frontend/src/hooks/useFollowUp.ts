import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { dashboardApi, studentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { useSendOnce } from './useSendOnce';

/**
 * What the office notes down after a call: "Mark as contacted" and "Dismiss
 * no-show follow-up", one request at a time. For the Call panel (§108) and the
 * student's own page (§111).
 */
export function useFollowUp(student: OverviewStudent, name: string, onSaved: (words: string) => void) {
  const queryClient = useQueryClient();
  const [contacted, setContacted] = useState(false);
  const sendOnce = useSendOnce();
  /** With the student read again. */
  const saved = async (words: string) => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['students'] }), queryClient.invalidateQueries({ queryKey: ['dashboard'] })]);
    onSaved(words);
  };
  const contact = useMutation({
    mutationFn: () => studentsApi.update(student.id, { lastContactedAt: new Date() }),
    onSuccess: async () => {
      setContacted(true);
      await saved(`${name} marked as contacted`);
    },
  });
  const dismiss = useMutation({
    mutationFn: () => dashboardApi.dismissAlert(student.noShowAlert!.notificationId),
    onSuccess: () => saved(`No-show follow-up for ${name} dismissed`),
  });
  return {
    contacted,
    contact: { isPending: contact.isPending, send: () => sendOnce(() => contact.mutateAsync()) },
    dismiss: { isPending: dismiss.isPending, send: () => sendOnce(() => dismiss.mutateAsync()) },
    busy: contact.isPending || dismiss.isPending,
    failed: contact.error ?? dismiss.error,
  };
}
