import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail, MessageSquare, Phone } from 'lucide-react';
import { dashboardApi, guardiansApi, studentsApi } from '@/api';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { LoadError } from '@/components/home/ListCard';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { isMinor, mayHaveGuardians, type CardView } from '@/utils/studentCards';
import { Sheet } from './Sheet';

interface Person {
  key: string;
  name: string;
  who: string;
  phone?: string | null;
  email?: string | null;
}

const LINK =
  'inline-flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-full bg-accent-soft px-4 text-sm font-semibold text-primary hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';
const digits = (phone: string) => phone.replace(/[^\d+]/g, '');

const relation = (word: string | null) => {
  const words = (word ?? 'guardian').replace(/_/g, ' ');
  return words === 'other' ? 'Guardian' : words[0].toUpperCase() + words.slice(1);
};

const PersonRow: React.FC<{ person: Person }> = ({ person: { name, who, phone, email } }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
    <div className="min-w-0 flex-1 basis-36">
      <p className="break-words text-base font-semibold text-tx-primary">{name}</p>
      <p className="text-sm text-tx-secondary">{who}</p>
      <p className="text-[15px] text-tx-primary">{phone || <span className="text-tx-secondary">No phone number</span>}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {phone && (
        <>
          <a href={`tel:${digits(phone)}`} aria-label={`Call ${name}`} className={LINK}>
            <Phone className="h-4 w-4" aria-hidden="true" />Call
          </a>
          <a href={`sms:${digits(phone)}`} aria-label={`Text ${name}`} className={LINK}>
            <MessageSquare className="h-4 w-4" aria-hidden="true" />Text
          </a>
        </>
      )}
      {email && (
        <a href={`mailto:${email}`} aria-label={`Email ${name}`} title={email} className={`${LINK} !px-0 w-11`}>
          <Mail className="h-4 w-4" aria-hidden="true" />
        </a>
      )}
    </div>
  </li>
);

interface CallPanelProps {
  /** As the list has them now: after a save, their next reason. */
  student: OverviewStudent;
  view: CardView;
  today: string;
  /** false: only the numbers ("Call, text or email" in the menu). */
  followUp: boolean;
  canWrite: boolean;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  /** After a save, with the list read again. */
  onSaved: (words: string) => void;
  onOpenStudent?: () => void;
}

/** Whom to call and why, and what to note down after it. For a minor the guardians come first. */
export const CallPanel: React.FC<CallPanelProps> = ({ student, view, today, followUp, canWrite, fallbackRef, onClose, onSaved, onOpenStudent }) => {
  const queryClient = useQueryClient();
  const { name } = view;
  const askGuardians = mayHaveGuardians(student, today);
  const guardians = useQuery({
    queryKey: ['students', student.id, 'guardians'],
    queryFn: () => guardiansApi.getForStudent(student.id),
    enabled: askGuardians,
  });

  const [contacted, setContacted] = useState(false);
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
  const sendOnce = useSendOnce();
  const busy = contact.isPending || dismiss.isPending;
  const failed = contact.error ?? dismiss.error;

  const self: Person = { key: 'student', name, who: 'Student', phone: student.phone, email: student.email };
  const theirs: Person[] = [...(guardians.data?.data ?? [])]
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
    .map((g) => ({
      key: g.id,
      name: [g.firstName, g.lastName].filter(Boolean).join(' ') || 'Guardian',
      who: relation(g.relationship),
      phone: g.phone,
      email: g.email,
    }));
  const people = isMinor(student, today) ? [...theirs, self] : [self, ...theirs];
  const known = !askGuardians || guardians.isSuccess;
  const nobody = known && people.every((p) => !p.phone);

  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Sheet title={`${followUp ? 'Call' : 'Contact'} ${name}`} onClose={close} fallbackRef={fallbackRef}>
      {followUp && <p className={`text-[15px] ${view.bold === 'line' ? 'font-semibold text-status-warning-text' : 'text-tx-secondary'}`}>{view.line}</p>}
      {askGuardians && guardians.isPending && <p role="status" className="py-3 text-sm text-tx-secondary">Loading the guardians</p>}
      {guardians.isError && <LoadError what="The guardians" onRetry={() => guardians.refetch()} inCard />}
      {nobody && <p className="py-3 text-[15px] text-tx-primary">There is no phone number for {name}{askGuardians ? ' or a guardian' : ''}.</p>}
      <ul className="divide-y divide-edge">
        {people.filter((p) => !nobody || p.email).map((p) => <PersonRow key={p.key} person={p} />)}
      </ul>

      {contacted && followUp && !busy && (
        <p className="mb-3 rounded-xl bg-surface2 p-3 text-sm text-tx-primary">
          Marked as contacted.{' '}
          {student.noShowAlert
            ? 'Dismiss the no-show follow-up too to take this student off the list.'
            : student.reason?.code === 'permit_expired'
              ? 'This student stays on the list until the permit date is updated.'
              : null}
        </p>
      )}
      {failed && (
        <p role="alert" className="mb-3 rounded-xl bg-status-danger-bg p-3 text-sm text-status-danger-text">
          {apiErrorMessage(failed, "This didn't save. Try again.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2.5 border-t border-edge pt-4">
        {followUp && canWrite && !contacted && (
          <Button onClick={() => sendOnce(() => contact.mutateAsync())} loading={contact.isPending} disabled={busy}>Mark as contacted</Button>
        )}
        {canWrite && student.noShowAlert && (
          <Button variant="secondary" onClick={() => sendOnce(() => dismiss.mutateAsync())} loading={dismiss.isPending} disabled={busy}>Dismiss no-show follow-up</Button>
        )}
        {onOpenStudent && <Button variant="secondary" onClick={onOpenStudent} disabled={busy}>Open student</Button>}
      </div>
    </Sheet>
  );
};
