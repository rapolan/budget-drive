import React from 'react';
import { Mail, MessageSquare, Phone } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { LoadError } from '@/components/home/ListCard';
import { useFollowUp } from '@/hooks/useFollowUp';
import { callWords, mayMarkContacted, type CardView } from '@/utils/studentCards';
import { digits } from '@/utils/people';
import { useContacts, type Person } from './useContacts';

const LINK =
  'inline-flex h-11 min-w-[44px] items-center justify-center gap-2 rounded-full bg-accent-soft px-4 text-[15px] font-semibold text-primary hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

const PersonRow: React.FC<{ person: Person }> = ({ person: { name, who, phone, email } }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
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
  const { contact, dismiss, busy, failed } = useFollowUp(student, today, onSaved);

  const nobody = known && people.every((p) => !p.phone);

  const mayMark = followUp && canWrite && mayMarkContacted(student);
  const mayDismiss = !followUp && canWrite && student.noShowAlert;
  const listed = people.filter((p) => !nobody || p.email);
  return (
    <GlassWindow
      title={`${followUp ? 'Call' : 'Contact'} ${name}`}
      onClose={onClose}
      saving={busy}
      justShows
      fallbackRef={fallbackRef}
      footer={(mayMark || mayDismiss || onOpenStudent) && (
        <>
          {onOpenStudent && <Button variant="secondary" onClick={onOpenStudent} disabled={busy}>Open student</Button>}
          {mayMark && <Button onClick={contact.send} loading={contact.isPending} disabled={busy}>Mark as contacted</Button>}
          {mayDismiss && <Button variant="secondary" onClick={dismiss.send} loading={dismiss.isPending} disabled={busy}>Dismiss no-show follow-up</Button>}
        </>
      )}
    >
      {followUp && (
        <WindowCard className={view.bold === 'line' ? 'font-semibold !text-status-warning-text' : ''}>
          {canWrite && student.nextStep === 'call' ? callWords(student, today) : view.line}
        </WindowCard>
      )}
      <WindowCard className="space-y-3 empty:hidden">
        {loading && <p role="status">Loading the guardians</p>}
        {guardiansFailed && <LoadError what="The guardians" onRetry={retry} inCard />}
        {nobody && <p className="text-tx-primary">There is no phone number for {name}{asks ? ' or a guardian' : ''}.</p>}
        {listed.length > 0 && (
          <ul className="divide-y divide-edge">
            {listed.map((p) => <PersonRow key={p.key} person={p} />)}
          </ul>
        )}
      </WindowCard>
      {failed && <WindowProblem>{failed}</WindowProblem>}
    </GlassWindow>
  );
};
