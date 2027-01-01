import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { guardiansApi } from '@/api';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { WindowCard } from '@/components/common/GlassWindow';
import { useSendOnce } from '@/hooks/useSendOnce';
import type { GuardianRelationship, LinkedGuardian } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { guardianName, RELATIONSHIPS } from '@/utils/people';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { studentName } from '@/utils/studentCards';
import { Choice, Field } from './fields';
import { SavedMark } from './GuardianList';
import { useGuardianPage, type GuardianPageProps } from './guardianPage';
import { PanelForm } from './PanelShell';
import { saved as asSaved } from './studentChanges';
import { TRY_AGAIN, useEditForm } from './useEditForm';

const and = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** `saved`: something on this page was just saved while it stayed open. */
export const EditGuardianForm: React.FC<GuardianPageProps & { guardian: LinkedGuardian; saved: boolean }> = ({ guardian, saved, ...page }) => {
  const { student, guardians, minor, onDone, onBack, fallbackRef } = page;
  const name = guardianName(guardian);
  // Who else it changes for: said before anything can be saved.
  const family = useQuery({ queryKey: ['guardians', guardian.id, 'students'], queryFn: () => guardiansApi.getStudentsForGuardian(guardian.id) });
  const others = (family.data?.data ?? []).filter((s) => s.id !== student.id).map((s) => s.fullName);

  const form = useEditForm({
    onFile: { firstName: guardian.firstName ?? '', lastName: guardian.lastName ?? '', phone: guardian.phone ?? '', email: guardian.email ?? '', relationship: guardian.relationship ?? '' },
    send: async (values, changed) => {
      const own = changed.filter((key) => key !== 'relationship');
      if (own.length > 0) await guardiansApi.update(guardian.id, Object.fromEntries(own.map((key) => [key, asSaved(values[key]) as string | null])));
      if (changed.includes('relationship')) await guardiansApi.updateRelationship(student.id, guardian.id, (values.relationship || null) as GuardianRelationship | null);
      return true;
    },
    fieldOf: (said) => (/phone/i.test(said) ? 'phone' : /email/i.test(said) ? 'email' : undefined),
    onDone: (sent) => (sent ? onDone(`${name} saved`, guardian.id) : onBack()),
  });

  // ---- Make primary and Remove: a click each ------------------------------------------

  const [removing, setRemoving] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState('');
  const sendOnce = useSendOnce();
  const now = (send: () => Promise<unknown>, then: () => void) =>
    sendOnce(async () => {
      setSending(true);
      setFailed('');
      try {
        await send();
        setSending(false);
        then();
      } catch (error) {
        setSending(false);
        setRemoving(false);
        setFailed(apiErrorMessage(error, TRY_AGAIN));
      }
    });
  const only = minor && guardians?.length === 1;
  const { onChange: setPhone, ...phone } = form.field('phone');
  useGuardianPage(page, form.dirty, form.saving || sending, form.formRef);

  return (
    <>
      <PanelForm
        title={`Edit ${name}`} of={`For ${studentName(student)}`} save="Save guardian"
        formRef={form.formRef} onSubmit={form.submit} onCancel={onBack} onBack={onBack} saving={form.saving || sending || family.isPending} problem={form.problem || failed}
      >
        {(others.length > 0 || family.isError) && (
          <WindowCard className="!text-tx-primary">
            {others.length > 0
              ? `Also the guardian of ${and(others)}. A new name, phone or email changes for them too.`
              : 'If a brother or sister has the same guardian, a new name, phone or email changes for them too.'}
          </WindowCard>
        )}
        <WindowCard className="space-y-3">
          <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
            <Field label="First name" autoCapitalize="words" {...form.field('firstName')} />
            <Field label="Last name" autoCapitalize="words" {...form.field('lastName')} />
          </div>
          <Field label="Phone" type="tel" inputMode="tel" {...phone} onChange={(value) => setPhone(formatPhoneNumber(value))} />
          <Field label="Email" type="email" inputMode="email" autoCapitalize="none" {...form.field('email')} />
          <Choice label="Relationship" {...form.field('relationship')}>
            <option value="">Not chosen</option>
            {RELATIONSHIPS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </Choice>
        </WindowCard>
        <WindowCard className="space-y-3">
          <div className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-2">
            {guardian.isPrimary ? (
              <p tabIndex={-1} data-primary className="rounded text-[15px] text-tx-primary focus:outline-none">The primary guardian, called first.</p>
            ) : (
              <Button
                variant="secondary" className="!text-[15px] !text-tx-primary" disabled={sending}
                onClick={() => now(() => guardiansApi.setPrimary(student.id, guardian.id), () => {
                  form.formRef.current?.querySelector<HTMLElement>('h2')?.focus();
                  onDone(`${name} is now the primary guardian`, guardian.id, true);
                })}
              >
                Make primary
              </Button>
            )}
            {saved && <SavedMark />}
          </div>
          <div>
            <Button variant="secondary" className="!text-[15px] !text-status-danger-text" disabled={only || sending} onClick={() => setRemoving(true)}>Remove from {student.firstName || studentName(student)}</Button>
            {only && <p className="mt-1.5 text-sm text-tx-secondary">A minor needs at least one guardian. Add another one first.</p>}
          </div>
        </WindowCard>
      </PanelForm>
      {removing && (
        <Ask
          question={`Remove ${name}?`} no="Keep" yes="Remove" loading={sending} fallbackRef={fallbackRef}
          onNo={() => !sending && setRemoving(false)}
          onYes={() => now(() => guardiansApi.unlinkFromStudent(student.id, guardian.id), () => onDone(`${name} removed`))}
        >
          {name} is no longer a guardian of {studentName(student)}.{others.length > 0 && ` Nothing changes for ${and(others)}.`}
        </Ask>
      )}
    </>
  );
};
