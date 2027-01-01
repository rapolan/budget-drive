import React, { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { certificatesApi, enrollmentsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ShortHoursWarning } from '@/components/students/ShortHoursWarning';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { useFormPart } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { Enrollment } from '@/types';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import type { ShortHours } from '@/utils/drivingHours';
import { FINISH, finishTitle } from '@/utils/finishWords';
import { refreshAfterFinish } from '@/utils/refreshAfterFinish';

/**
 * The steps before something changes in a program (docs/ARCHITECTURE.md §135).
 * Each one says what follows, and nothing is sent before its second button.
 */

/** Everything that shows a student's programs reads them again, also after a refusal: the program is not what it said. */
export function useProgramsChanged() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ['students'] });
}

/** Where the birth date is filled in, and what the button to it says. */
export interface BirthDate {
  label: string;
  go: () => void;
}
export const noBirthDate = (error: unknown) => apiErrorCode(error) === 'DOB_REQUIRED';
export const BirthDateMissing: React.FC<{ birthDate?: BirthDate }> = ({ birthDate }) => (
  <div role="alert" className="flex items-start gap-2 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-status-warning-text">
    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
    <div className="min-w-0">
      <p>Add this student&apos;s date of birth to continue.</p>
      {birthDate && <Button variant="ghost" className="-ml-4 !text-status-warning-text underline" onClick={birthDate.go}>{birthDate.label}</Button>}
    </div>
  </div>
);

const LOOK = {
  done: 'border-status-success-border bg-status-success-bg text-status-success-text',
  warning: 'border-status-warning-border bg-status-warning-bg text-status-warning-text',
  danger: 'border-status-danger-border bg-status-danger-bg text-status-danger-text',
};
/** It opens in the card of its program, and comes into view with the focus in it. */
const Step: React.FC<{ tone: keyof typeof LOOK; label: string; children: React.ReactNode }> = ({ tone, label, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <div ref={ref} role="group" aria-label={label} tabIndex={-1} className={`space-y-2.5 rounded-2xl border p-3.5 focus:outline-none ${LOOK[tone]}`}>
      {children}
    </div>
  );
};
const Failed: React.FC<{ children: React.ReactNode }> = ({ children }) => <p role="alert" className="text-status-danger-text">{children}</p>;
const Buttons: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="flex flex-wrap gap-2">{children}</div>;

interface StepProps {
  enrollment: Enrollment;
  onClose: () => void;
}

/** No reason here. Completing can lead to a certificate, and is on the record. */
export const CompleteStep: React.FC<StepProps & { name: string; short: ShortHours | null; birthDate: BirthDate }> = ({ enrollment, name, short, birthDate, onClose }) => {
  const queryClient = useQueryClient();
  const { celebrate } = useBadgeMoment();
  const sendOnce = useSendOnce();
  const complete = useMutation({
    mutationFn: () => enrollmentsApi.complete(enrollment.id),
    onSuccess: (answer) => {
      void refreshAfterFinish(queryClient);
      onClose();
      celebrate(answer);
    },
  });
  useFormPart({ dirty: false, saving: complete.isPending });
  return (
    <Step tone="done" label="Mark completed">
      {short && <ShortHoursWarning short={short} />}
      <p>{finishTitle(name)}</p>
      {complete.isError && (noBirthDate(complete.error) ? <BirthDateMissing birthDate={birthDate} /> : <Failed>{apiErrorMessage(complete.error, "This didn't save. Try again.")}</Failed>)}
      <Buttons>
        <Button variant="secondary" disabled={complete.isPending} onClick={onClose}>Cancel</Button>
        <Button disabled={complete.isPending} onClick={() => sendOnce(() => complete.mutateAsync())}>
          {complete.isPending ? 'Saving...' : (short?.button ?? FINISH)}
        </Button>
      </Buttons>
    </Step>
  );
};

/** With a reason that is required, for withdrawing and reopening. */
const ReasonStep: React.FC<{
  tone: 'warning' | 'danger';
  label: string;
  says: string;
  ask: string;
  placeholder: string;
  send: (reason: string) => Promise<unknown>;
  failed: string;
  yes: string;
  sending: string;
  onClose: () => void;
}> = ({ tone, label, says, ask, placeholder, send, failed, yes, sending, onClose }) => {
  const id = useId();
  const [reason, setReason] = useState('');
  const changed = useProgramsChanged();
  const sendOnce = useSendOnce();
  const save = useMutation({
    mutationFn: () => send(reason),
    onSuccess: () => {
      changed();
      onClose();
    },
    onError: changed,
  });
  useFormPart({ dirty: reason.trim() !== '', saving: save.isPending });
  return (
    <Step tone={tone} label={label}>
      <p className="font-medium">{says}</p>
      {save.isError && <Failed>{apiErrorMessage(save.error, failed)}</Failed>}
      <div>
        <label htmlFor={id} className={WINDOW_LABEL}>{ask}</label>
        <input id={id} type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={WINDOW_FIELD} placeholder={placeholder} />
      </div>
      <Buttons>
        <Button variant="secondary" disabled={save.isPending} onClick={onClose}>Cancel</Button>
        <Button variant={tone === 'danger' ? 'destructive' : 'primary'} disabled={!reason.trim() || save.isPending} onClick={() => sendOnce(() => save.mutateAsync())}>
          {save.isPending ? sending : yes}
        </Button>
      </Buttons>
    </Step>
  );
};

export const WithdrawStep: React.FC<StepProps> = ({ enrollment, onClose }) => (
  <ReasonStep
    tone="danger"
    label="Withdraw"
    says="Withdrawing marks this program as left before completing. An owner or admin can reopen it later, but cancelled lessons don't come back by themselves."
    ask="Reason for withdrawal (required)"
    placeholder="e.g. Moved out of state"
    send={(reason) => enrollmentsApi.withdraw(enrollment.id, reason)}
    failed="This didn't save. Try again."
    yes="Confirm withdraw"
    sending="Withdrawing..."
    onClose={onClose}
  />
);

/** `withdrawn`: as it was when the step opened. Its words stay when a refusal reads the programs again. */
export const ReopenStep: React.FC<StepProps & { withdrawn: boolean; onCertificateExists: () => void }> = ({ enrollment, withdrawn, onCertificateExists, onClose }) => (
  <ReasonStep
    tone="warning"
    label="Reopen"
    says={withdrawn
      ? 'This makes the program active again. Lessons that were cancelled stay cancelled, and a balance that was written off stays written off.'
      : "Reopening clears this enrollment's completion status and requires re-completing it later. If a certificate was already issued for this enrollment, reopening will NOT void or unlink it - that must be handled separately."}
    ask="Reason for reopening (required)"
    placeholder={withdrawn ? 'e.g. The student came back' : 'e.g. Marked complete by mistake'}
    send={async (reason) => {
      const { data } = await enrollmentsApi.reopen(enrollment.id, reason);
      if (data?.certificateExists) onCertificateExists();
    }}
    failed="Only an owner or admin can reopen an enrollment."
    yes="Confirm reopen"
    sending="Reopening..."
    onClose={onClose}
  />
);

/** For any completed program without a certificate, whatever the student's age. */
export const CertificateStep: React.FC<StepProps & { birthDate: BirthDate }> = ({ enrollment, birthDate, onClose }) => {
  const id = useId();
  // The school's day, as the server sent it (§97).
  const completedOn = enrollment.completionDate ?? '';
  const [filledIn] = useState(completedOn);
  const [serialNumber, setSerialNumber] = useState('');
  const [issueDate, setIssueDate] = useState(completedOn);
  const changed = useProgramsChanged();
  const sendOnce = useSendOnce();
  const record = useMutation({
    mutationFn: () => certificatesApi.record(enrollment.id, { serialNumber, issueDate }),
    onSuccess: () => {
      changed();
      onClose();
    },
    onError: changed,
  });
  useFormPart({ dirty: serialNumber.trim() !== '' || issueDate !== filledIn, saving: record.isPending });
  return (
    <Step tone="warning" label="Record certificate">
      <p className="font-medium">Record the serial number from the student&apos;s returned paper record sheet.</p>
      {record.isError && (noBirthDate(record.error) ? <BirthDateMissing birthDate={birthDate} /> : <Failed>{apiErrorMessage(record.error, 'Could not record certificate - check the serial number.')}</Failed>)}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-serial`} className={WINDOW_LABEL}>Serial number</label>
          <input id={`${id}-serial`} type="text" value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className={WINDOW_FIELD} placeholder="CS7218767" />
        </div>
        <div>
          <label htmlFor={`${id}-date`} className={WINDOW_LABEL}>Issue date</label>
          <input id={`${id}-date`} type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className={WINDOW_FIELD} />
        </div>
      </div>
      <Buttons>
        <Button variant="secondary" disabled={record.isPending} onClick={onClose}>Cancel</Button>
        <Button disabled={!serialNumber.trim() || !issueDate || record.isPending} onClick={() => sendOnce(() => record.mutateAsync())}>
          {record.isPending ? 'Recording...' : 'Record certificate'}
        </Button>
      </Buttons>
    </Step>
  );
};
