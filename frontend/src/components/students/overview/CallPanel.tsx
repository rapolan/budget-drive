import React from 'react';
import { Mail, MessageSquare, Phone } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { LoadError } from '@/components/home/ListCard';
import { useFollowUp } from '@/hooks/useFollowUp';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { contactedWords, type CardView } from '@/utils/studentCards';
import { digits } from '@/utils/people';
import { Sheet } from './Sheet';
import { useContacts, type Person } from './useContacts';

const LINK =
  'inline-flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-full bg-accent-soft px-4 text-sm font-semibold text-primary hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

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
  /** false: only the numbers, and a no-show follow-up to dismiss ("No-show follow-up" in the menu). */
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
  const { name } = view;
  const { people, asks, loading, failed: guardiansFailed, known, retry } = useContacts(student, today);
  const { contacted, contact, dismiss, busy, failed } = useFollowUp(student, name, onSaved);

  const nobody = known && people.every((p) => !p.phone);

  const close = () => {
    if (!busy) onClose();
  };
  return (
    <Sheet title={`${followUp ? 'Call' : 'Contact'} ${name}`} onClose={close} fallbackRef={fallbackRef}>
      {followUp && <p className={`text-[15px] ${view.bold === 'line' ? 'font-semibold text-status-warning-text' : 'text-tx-secondary'}`}>{view.line}</p>}
      {loading && <p role="status" className="py-3 text-sm text-tx-secondary">Loading the guardians</p>}
      {guardiansFailed && <LoadError what="The guardians" onRetry={retry} inCard />}
      {nobody && <p className="py-3 text-[15px] text-tx-primary">There is no phone number for {name}{asks ? ' or a guardian' : ''}.</p>}
      <ul className="divide-y divide-edge">
        {people.filter((p) => !nobody || p.email).map((p) => <PersonRow key={p.key} person={p} />)}
      </ul>

      {contacted && followUp && !busy && (
        <p className="mb-3 rounded-xl bg-surface2 p-3 text-sm text-tx-primary">
          {contactedWords(student)}
        </p>
      )}
      {failed && (
        <p role="alert" className="mb-3 rounded-xl bg-status-danger-bg p-3 text-sm text-status-danger-text">
          {apiErrorMessage(failed, "This didn't save. Try again.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2.5 border-t border-edge pt-4">
        {followUp && canWrite && !contacted && (
          <Button onClick={contact.send} loading={contact.isPending} disabled={busy}>Mark as contacted</Button>
        )}
        {canWrite && student.noShowAlert && (
          <Button variant="secondary" onClick={dismiss.send} loading={dismiss.isPending} disabled={busy}>Dismiss no-show follow-up</Button>
        )}
        {onOpenStudent && <Button variant="secondary" onClick={onOpenStudent} disabled={busy}>Open student</Button>}
      </div>
    </Sheet>
  );
};
