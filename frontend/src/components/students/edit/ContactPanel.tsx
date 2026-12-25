import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { guardiansApi } from '@/api';
import { Button } from '@/components/common/Button';
import type { LinkedGuardian } from '@/types';
import { calculateAge } from '@/utils/age';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { studentName } from '@/utils/studentCards';
import { adultEmailProblem, hasRequiredContact } from '@/utils/studentRules';
import { AddGuardianForm } from './AddGuardianForm';
import { EditGuardianForm } from './EditGuardianForm';
import { Field, Group } from './fields';
import { GuardianList } from './GuardianList';
import { PanelForm, PanelShell } from './PanelShell';
import type { PanelProps } from './StudentEditPanel';
import { TRY_AGAIN, useEditForm } from './useEditForm';
import { useLeaving } from './useLeaving';
import { useSaveStudent } from './useSaveStudent';

/** The same address twice: at home, and where to pick up. */
const ADDRESS = { home: ['addressLine1', 'addressLine2', 'city', 'state', 'zipCode'], pickup: ['pickupAddressLine1', 'pickupAddressLine2', 'pickupCity', 'pickupState', 'pickupZipCode'] } as const;
const REACH = ['phone', 'emergencyContactPhone'];

export const ContactPanel: React.FC<PanelProps & { addGuardian?: boolean }> = ({ student, today, addGuardian, held, back, fallbackRef, onClose, onSaved }) => {
  const queryClient = useQueryClient();
  const guardians = useQuery({ queryKey: ['students', student.id, 'guardians'], queryFn: () => guardiansApi.getForStudent(student.id) });
  const linked = guardians.data?.data;
  // Without a birth date the server treats them as a minor too.
  const adult = (calculateAge(student.dateOfBirth, today) ?? 0) >= 18;
  const send = useSaveStudent(student);

  const form = useEditForm({
    onFile: {
      firstName: student.firstName ?? '',
      middleName: student.middleName ?? '',
      lastName: student.lastName ?? '',
      phone: student.phone ?? '',
      email: student.email ?? '',
      addressLine1: student.addressLine1 ?? '',
      addressLine2: student.addressLine2 ?? '',
      city: student.city ?? '',
      state: student.state ?? '',
      zipCode: student.zipCode ?? '',
      pickupAddressDifferentFromHome: student.pickupAddressDifferentFromHome ?? false,
      pickupAddressLine1: student.pickupAddressLine1 ?? '',
      pickupAddressLine2: student.pickupAddressLine2 ?? '',
      pickupCity: student.pickupCity ?? '',
      pickupState: student.pickupState ?? '',
      pickupZipCode: student.pickupZipCode ?? '',
      emergencyContactFirstName: student.emergencyContactFirstName ?? '',
      emergencyContactLastName: student.emergencyContactLastName ?? '',
      emergencyContactPhone: student.emergencyContactPhone ?? '',
      emergencyContact2FirstName: student.emergencyContact2FirstName ?? '',
      emergencyContact2LastName: student.emergencyContact2LastName ?? '',
      emergencyContact2Phone: student.emergencyContact2Phone ?? '',
    },
    // Only about what changed: nobody is stopped by what was on file already.
    check: (values, changed) => {
      const renamed = changed.some((key) => /^(first|middle|last)Name$/.test(key));
      const reach = changed.find((key) => REACH.includes(key));
      const reachable = !linked || hasRequiredContact(values, adult, linked);
      return {
        firstName: renamed && !values.firstName.trim() ? 'Enter a first name.' : undefined,
        lastName: renamed && !values.lastName.trim() ? 'Enter a last name.' : undefined,
        email: (changed.includes('email') && adultEmailProblem(values.email, adult)) || undefined,
        ...(reach && !reachable && {
          [reach]: `Somebody must be reachable: enter a whole phone number here or for the emergency contact${adult ? '' : ', or add a guardian with a phone or email'}.`,
        }),
      };
    },
    // The pickup address isn't in view, or in use, without its box ticked.
    unused: (key, values) => !values.pickupAddressDifferentFromHome && (ADDRESS.pickup as readonly string[]).includes(key),
    // An old record can hold the address in one line too, which would come back in its place.
    send: (values, changed) => (changed.includes('addressLine1') && !values.addressLine1.trim() && student.address ? send({ ...values, address: '' }, [...changed, 'address']) : send(values, changed)),
    fieldOf: (said) => (/^email/i.test(said) ? 'email' : undefined),
    noReason: (changed) => (changed.includes('email') ? `${TRY_AGAIN} If it keeps failing, check whether another student already has this email.` : TRY_AGAIN),
    onDone: (sent) => (sent ? onSaved('Contact and address saved') : onClose()),
  });

  // ---- The guardians, each saved by itself ------------------------------------------

  const [page, setPage] = useState<{ edit?: LinkedGuardian } | null>(addGuardian ? {} : null);
  const [pageDirty, setPageDirty] = useState(false);
  const [pageSaving, setPageSaving] = useState(false);
  /** Whose row says "Saved", and what was just done. */
  const [done, setDone] = useState<{ id?: string; words: string } | null>(null);
  const [second, setSecond] = useState(Boolean(student.emergencyContact2FirstName || student.emergencyContact2LastName || student.emergencyContact2Phone));
  const opener = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = (next: { edit?: LinkedGuardian }) => {
    opener.current = next.edit?.id ?? 'add';
    setDone(null);
    setPage(next);
  };
  const backToList = () => {
    setPage(null);
    setPageDirty(false);
  };
  // Back on the first page the focus is where it was: on that guardian, or on "Add".
  const wasOn = useRef(page);
  useEffect(() => {
    if (wasOn.current && !page) {
      const list = listRef.current;
      ([...(list?.querySelectorAll<HTMLElement>('[data-guardian]') ?? [])].find((el) => el.dataset.guardian === opener.current) ?? list?.querySelector<HTMLElement>('[data-guardian="add"]'))?.focus();
    }
    wasOn.current = page;
  }, [page]);
  const readAgain = () => {
    for (const key of ['students', 'guardians', 'dashboard']) void queryClient.invalidateQueries({ queryKey: [key] });
  };
  const guardianSaved = (words: string, id?: string, stay?: boolean) => {
    setDone({ id, words });
    readAgain();
    if (stay) return;
    // Removed: their row is about to go.
    opener.current = id ?? 'add';
    backToList();
  };

  const { close, stepBack, question } = useLeaving({
    dirty: form.dirty, saving: form.saving || pageSaving, onClose, held, back, fallbackRef,
    inside: page ? { dirty: pageDirty, onBack: backToList } : undefined,
  });

  const text = (name: Parameters<typeof form.field>[0], label: string, more: object = {}) => <Field label={label} {...form.field(name)} {...more} />;
  const phone = (name: 'phone' | 'emergencyContactPhone' | 'emergencyContact2Phone', label = 'Phone') => {
    const { onChange, ...field } = form.field(name);
    return <Field label={label} type="tel" inputMode="tel" {...field} onChange={(value) => onChange(formatPhoneNumber(value))} />;
  };
  const address = ([street, unit, city, state, zip]: (typeof ADDRESS)['home'] | (typeof ADDRESS)['pickup']) => (
    <>
      {text(street, 'Street')}
      {text(unit, 'Apartment or unit')}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 min-[400px]:grid-cols-[minmax(0,5fr)_minmax(0,2fr)_minmax(0,3fr)]">
        {text(city, 'City', { className: 'max-[399px]:col-span-2' })}
        {text(state, 'State', { maxLength: 2, autoCapitalize: 'characters' })}
        {text(zip, 'ZIP', { maxLength: 10, inputMode: 'numeric' })}
      </div>
    </>
  );
  const addSecond = () => {
    flushSync(() => setSecond(true));
    form.formRef.current?.querySelector<HTMLElement>('[name="emergencyContact2FirstName"]')?.focus();
  };
  const pickup = form.values.pickupAddressDifferentFromHome;
  const common = {
    student, guardians: linked, minor: !adult, onDirty: setPageDirty, onSaving: setPageSaving, onDone: guardianSaved, onBack: stepBack, onClose: close, fallbackRef,
  };

  return (
    <>
      <PanelShell label="Edit contact and address" onEscape={stepBack} onOutside={close} fallbackRef={fallbackRef}>
        <p role="status" className="sr-only">{done?.words}</p>
        <PanelForm
          title="Contact and address" of={studentName(student)} hidden={page !== null}
          formRef={form.formRef} onSubmit={form.submit} onClose={close} onCancel={close} saving={form.saving} problem={form.problem}
        >
          <Group name="Student" quiet>
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              {text('firstName', 'First name', { autoCapitalize: 'words' })}
              {text('middleName', 'Middle name', { autoCapitalize: 'words' })}
              {text('lastName', 'Last name', { className: 'min-[360px]:col-span-2', autoCapitalize: 'words' })}
            </div>
            {phone('phone')}
            {text('email', 'Email', { type: 'email', inputMode: 'email', autoCapitalize: 'none' })}
          </Group>
          <Group name="Home address">
            {!student.addressLine1 && student.address && <p className="break-words text-sm text-tx-secondary">On file in one line: {student.address}</p>}
            {address(ADDRESS.home)}
          </Group>
          <div>
            <label className="flex min-h-[44px] w-fit cursor-pointer items-center gap-2.5 text-base text-tx-primary">
              <input type="checkbox" className="h-[22px] w-[22px] shrink-0 accent-primary" checked={pickup} onChange={(e) => form.set('pickupAddressDifferentFromHome', e.target.checked)} />
              Pick up somewhere else
            </label>
            {pickup && <div className="mt-2"><Group name="Pickup address">{address(ADDRESS.pickup)}</Group></div>}
          </div>
          <div ref={listRef}>
            <GuardianList guardians={linked} failed={guardians.isError} onRetry={() => void guardians.refetch()} doneId={done?.id} onEdit={(edit) => open({ edit })} onAdd={() => open({})} />
          </div>
          <Group name="Emergency contact">
            <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
              {text('emergencyContactFirstName', 'First name', { autoCapitalize: 'words' })}
              {text('emergencyContactLastName', 'Last name', { autoCapitalize: 'words' })}
            </div>
            {phone('emergencyContactPhone')}
          </Group>
          {second ? (
            <Group name="Second emergency contact">
              <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
                {text('emergencyContact2FirstName', 'First name', { autoCapitalize: 'words' })}
                {text('emergencyContact2LastName', 'Last name', { autoCapitalize: 'words' })}
              </div>
              {phone('emergencyContact2Phone')}
            </Group>
          ) : (
            <Button variant="ghost" className="-ml-3 !px-3 !text-[15px] !font-semibold !text-primary" onClick={addSecond}>Add a second emergency contact</Button>
          )}
        </PanelForm>
        {page && (page.edit
          ? <EditGuardianForm {...common} guardian={linked?.find((g) => g.id === page.edit!.id) ?? page.edit} saved={done?.id === page.edit.id} />
          : <AddGuardianForm {...common} />)}
      </PanelShell>
      {question}
    </>
  );
};
