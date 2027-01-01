import React, { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DollarSign, Users } from 'lucide-react';
import { classroomApi, enrollmentsApi } from '@/api';
import { Button } from '@/components/common/Button';
import { WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { pillLook } from '@/components/common/pieceLook';
import { WINDOW_FIELD, WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import { useTenant } from '@/contexts/TenantContext';
import { useFormPart } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { Student } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { toDateOnlyString } from '@/utils/timeFormat';
import { trainingHoursProblem } from '@/utils/trainingHours';
import { useProgramsChanged } from './programSteps';

const NOT_SAVED = "This didn't save. Try again.";

const AddForm: React.FC<{
  title: string;
  onCancel: () => void;
  onAdd: () => void;
  blocked: boolean;
  saving: boolean;
  error: unknown;
  children: React.ReactNode;
}> = ({ title, onCancel, onAdd, blocked, saving, error, children }) => {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  return (
    <WindowCard className="space-y-3">
      <h3 ref={ref} tabIndex={-1} className="text-[17px] font-semibold text-tx-primary focus:outline-none">{title}</h3>
      {children}
      {error !== null && <WindowProblem>{apiErrorMessage(error, NOT_SAVED)}</WindowProblem>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={saving} onClick={onCancel}>Cancel</Button>
        <Button disabled={saving || blocked} onClick={onAdd}>{saving ? 'Adding...' : 'Add program'}</Button>
      </div>
    </WindowCard>
  );
};

/** Driver education: in class, which is joined at once, or online. */
export const AddDriverEducation: React.FC<{ studentId: string; onClose: () => void }> = ({ studentId, onClose }) => {
  const id = useId();
  const { settings } = useTenant();
  const queryClient = useQueryClient();
  const changed = useProgramsChanged();
  const sendOnce = useSendOnce();
  const [delivery, setDelivery] = useState<'classroom' | 'online' | null>(null);
  const [cohortId, setCohortId] = useState('');
  const [manualHours, setManualHours] = useState('');
  /** null: not typed in, so the school's own fee for this way of teaching. */
  const [typedFee, setTypedFee] = useState<string | null>(null);
  const schoolFee = delivery === 'classroom' ? settings?.defaultDeClassroomCost ?? 150 : settings?.defaultDeOnlineCost ?? 150;
  const fee = typedFee ?? String(schoolFee);

  // Classes are made on the Classroom page; here one is only joined.
  const cohorts = useQuery({ queryKey: ['classroom', 'cohorts'], queryFn: () => classroomApi.getCohorts() });
  const joinable = (cohorts.data?.data ?? []).filter((c) => c.status !== 'cancelled' && c.enrolledCount < c.capacity);

  const add = useMutation({
    mutationFn: async () => {
      const totalCost = fee !== '' ? Number(fee) : undefined;
      const { data } = await enrollmentsApi.create(studentId, {
        programType: 'driver_education',
        ...(delivery === 'classroom'
          ? { deDeliveryMode: 'classroom' as const, totalCost }
          : { deDeliveryMode: 'online' as const, manualCompletedHours: manualHours ? Number(manualHours) : undefined, totalCost }),
      });
      // A second step, on the program that is there now.
      if (delivery === 'classroom' && cohortId && data) await classroomApi.joinCohort(cohortId, data.id);
    },
    onSuccess: () => {
      changed();
      void queryClient.invalidateQueries({ queryKey: ['classroom', 'cohorts'] });
      onClose();
    },
    // The program can be there, with only the class that didn't work.
    onError: changed,
  });
  useFormPart({ dirty: delivery !== null || manualHours !== '' || typedFee !== null, saving: add.isPending });

  return (
    <AddForm
      title="Add driver education"
      onCancel={onClose}
      onAdd={() => sendOnce(() => add.mutateAsync())}
      blocked={delivery === null || (delivery === 'classroom' && !cohortId)}
      saving={add.isPending}
      error={add.error}
    >
      <div>
        <span id={`${id}-delivery`} className={WINDOW_LABEL}>Delivery</span>
        <div role="group" aria-labelledby={`${id}-delivery`} className="flex flex-wrap gap-2">
          {(['classroom', 'online'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={delivery === mode}
              onClick={() => {
                setDelivery(mode);
                setCohortId('');
              }}
              className={`${pillLook(delivery === mode)} capitalize`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>
      {delivery && (
        <div>
          <label htmlFor={`${id}-fee`} className={WINDOW_LABEL}>Course fee</label>
          <div className="relative">
            <DollarSign className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tx-secondary" aria-hidden="true" />
            <input id={`${id}-fee`} type="number" min="0" step="0.01" value={fee} onChange={(e) => setTypedFee(e.target.value)} className={`${WINDOW_FIELD} !pl-8`} placeholder="150.00" />
          </div>
        </div>
      )}
      {delivery === 'classroom' && (
        <div role="group" aria-labelledby={`${id}-class`}>
          <span id={`${id}-class`} className={WINDOW_LABEL}>Join a class</span>
          {cohorts.isError && !cohorts.data ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-status-danger-text">
              The classes didn&apos;t load.
              <Button variant="secondary" onClick={() => void cohorts.refetch()}>Try again</Button>
            </p>
          ) : cohorts.isPending ? (
            <p role="status">Loading the classes...</p>
          ) : joinable.length === 0 ? (
            <p>No upcoming classes with open spots. Create one from the Classroom page first.</p>
          ) : (
            <div className="space-y-1.5">
              {joinable.map((c) => (
                <button key={c.id} type="button" aria-pressed={cohortId === c.id} onClick={() => setCohortId(c.id)} className={`${windowChoice(cohortId === c.id)} w-full !block text-left`}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-words font-medium text-tx-primary">{c.name}</span>
                    <span className="flex items-center gap-1 text-sm text-tx-secondary">
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      {c.capacity - c.enrolledCount} open
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {delivery === 'online' && (
        <div>
          <label htmlFor={`${id}-hours`} className={WINDOW_LABEL}>Hours completed (manually entered - no lesson tracking for online driver education)</label>
          <input id={`${id}-hours`} type="number" min="0" step="0.5" value={manualHours} onChange={(e) => setManualHours(e.target.value)} className={WINDOW_FIELD} placeholder="30" />
        </div>
      )}
    </AddForm>
  );
};

/** Behind the wheel, with the permit if it is there. `deDone`: driver education is completed, here or elsewhere. */
export const AddBehindTheWheel: React.FC<{ student: Student; deDone: boolean; onClose: () => void }> = ({ student, deDone, onClose }) => {
  const id = useId();
  const changed = useProgramsChanged();
  const sendOnce = useSendOnce();
  const onFile = {
    number: student.learnerPermitNumber ?? '',
    issueDate: student.learnerPermitIssueDate ? toDateOnlyString(student.learnerPermitIssueDate) : '',
    expiration: student.learnerPermitExpiration ? toDateOnlyString(student.learnerPermitExpiration) : '',
  };
  const [openedWith] = useState(onFile);
  const [permit, setPermit] = useState(onFile);
  const [elsewhere, setElsewhere] = useState(false);
  const [elsewhereOn, setElsewhereOn] = useState('');
  const [provider, setProvider] = useState('');
  const [hours, setHours] = useState('');
  // The server's rule (§91); an empty box is the school's default.
  const hoursProblem = trainingHoursProblem(hours);

  const add = useMutation({
    mutationFn: () =>
      enrollmentsApi.enrollInBtw(student.id, {
        hoursRequired: hours ? Number(hours) : undefined,
        permit: permit.number || permit.issueDate || permit.expiration
          ? { number: permit.number || undefined, issueDate: permit.issueDate || undefined, expiration: permit.expiration || undefined }
          : undefined,
        externalDeCompleted: elsewhere ? { date: elsewhereOn || undefined, provider: provider || undefined } : undefined,
      }),
    onSuccess: () => {
      changed();
      onClose();
    },
  });
  const permitChanged = (Object.keys(permit) as (keyof typeof permit)[]).some((key) => permit[key] !== openedWith[key]);
  useFormPart({ dirty: elsewhere || hours !== '' || permitChanged, saving: add.isPending });

  const permitField = (key: keyof typeof permit, label: string, type: 'text' | 'date', className = '') => (
    <div className={className}>
      <label htmlFor={`${id}-${key}`} className={WINDOW_LABEL}>{label}</label>
      <input id={`${id}-${key}`} type={type} value={permit[key]} onChange={(e) => setPermit({ ...permit, [key]: e.target.value })} className={WINDOW_FIELD} />
    </div>
  );

  return (
    <AddForm
      title="Add behind the wheel"
      onCancel={onClose}
      onAdd={() => sendOnce(() => add.mutateAsync())}
      blocked={(!deDone && !elsewhere) || Boolean(hoursProblem)}
      saving={add.isPending}
      error={add.error}
    >
      {!deDone && (
        <div className="space-y-2">
          <p>Requires driver education to be completed.</p>
          <label className="flex min-h-[44px] items-center gap-2.5 text-tx-primary">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={elsewhere} onChange={(e) => setElsewhere(e.target.checked)} />
            Record driver education completed elsewhere
          </label>
          {elsewhere && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${id}-elsewhere-on`} className={WINDOW_LABEL}>Completion date</label>
                <input id={`${id}-elsewhere-on`} type="date" value={elsewhereOn} onChange={(e) => setElsewhereOn(e.target.value)} className={WINDOW_FIELD} />
              </div>
              <div>
                <label htmlFor={`${id}-provider`} className={WINDOW_LABEL}>Provider</label>
                <input id={`${id}-provider`} type="text" value={provider} onChange={(e) => setProvider(e.target.value)} className={WINDOW_FIELD} placeholder="School name" />
              </div>
            </div>
          )}
        </div>
      )}
      <div>
        <label htmlFor={`${id}-hours`} className={WINDOW_LABEL}>Hours required</label>
        <input id={`${id}-hours`} type="number" min="0" step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={Boolean(hoursProblem)} className={WINDOW_FIELD} placeholder="6" />
        {hoursProblem && <p className="mt-1 text-sm text-status-danger-text">{hoursProblem}</p>}
      </div>
      {/* Asked for, never required; it can be changed on the student later. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {permitField('number', 'Permit number', 'text', 'sm:col-span-2')}
        {permitField('issueDate', 'Issue date', 'date')}
        {permitField('expiration', 'Expiration', 'date')}
      </div>
    </AddForm>
  );
};
