import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import { instructorsApi } from '@/api';
import { Button, PageHeader } from '@/components/common';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import { CalendarLink } from '@/components/instructors/profile/CalendarLink';
import { GoogleCalendar, GoogleResult } from '@/components/instructors/profile/GoogleCalendar';
import { LINE_COLOR } from '@/components/instructors/profile/lineColor';
import { SettingRow } from '@/components/instructors/profile/SettingRow';
import { DetailsForm, PasswordForm } from '@/components/profile/AccountForms';
import { MyLookCard } from '@/components/profile/MyLookCard';
import { useAuth } from '@/contexts/AuthContext';
import { useFormDialog } from '@/hooks/useFormDialog';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import type { Instructor } from '@/types';
import { licenseWords } from '@/utils/licenseWords';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { getInitials } from '@/utils/userDisplay';

/** The windows an address can open: from the account menu, and from the note that the name is missing. */
const WINDOWS = { '#my-look': 'look', '#name-and-password': 'account' } as const;
type Opened = (typeof WINDOWS)[keyof typeof WINDOWS];

const License: React.FC<{ title: string; number?: string | null; expiration?: string | Date | null; today: string | null }> = ({ title, number, expiration, today }) => {
  const words = licenseWords(number, expiration, today);
  const card = { plain: '', warning: '!border-status-warning-border !bg-status-warning-bg', danger: '!border-status-danger-border !bg-status-danger-bg' }[words.tone];
  return (
    <section aria-label={title} className={`page-card px-[18px] py-3 ${card}`}>
      <h2 className="text-[0.9375rem] font-normal leading-5 text-tx-secondary">{title}</h2>
      <p className={`break-words text-base font-semibold leading-[1.375rem] [overflow-wrap:anywhere] ${words.line ? 'text-tx-primary' : LINE_COLOR[words.tone]}`}>{words.number}</p>
      {words.line && <p className={`text-[0.9375rem] leading-5 ${LINE_COLOR[words.tone]}`}>{words.line}</p>}
    </section>
  );
};

/** The school's record of the instructor. The office changes it. */
const Record: React.FC<{ instructor: Instructor }> = ({ instructor }) => {
  const address = [instructor.addressLine1, instructor.city, instructor.state, instructor.zipCode].filter(Boolean).join(', ');
  const lines = [instructor.phone && formatPhoneNumber(instructor.phone), instructor.email, (instructor.addressLine1 || instructor.city) && address].filter(Boolean);
  return (
    <section aria-label="Your record at the school" className="page-card divide-y divide-edge">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-[18px] py-4">
        <span aria-hidden="true" className="flex h-[3.75rem] w-[3.75rem] shrink-0 items-center justify-center rounded-full bg-accent-soft text-xl font-semibold text-primary">{getInitials(instructor)}</span>
        <div className="min-w-0 flex-1 basis-40 break-words text-[0.9375rem] leading-5 text-tx-secondary [overflow-wrap:anywhere]">
          <h2 className="mb-0.5 text-[1.375rem] font-semibold leading-7 tracking-[-0.015em] text-tx-primary">{instructor.fullName}</h2>
          {lines.map((line) => <p key={line as string}>{line}</p>)}
        </div>
      </div>
      <p className="px-[18px] py-3 text-[0.9375rem] leading-5 text-tx-secondary">Something wrong? Ask the office to change it.</p>
    </section>
  );
};

/** The sign-in's own name, phone and password: the forms of /profile. */
const AccountWindow: React.FC<{ onClose: () => void; fallbackRef: React.RefObject<HTMLElement | null> }> = ({ onClose, fallbackRef }) => {
  // The two forms tell it what is typed and not saved (useFormPart).
  const { form } = useFormDialog({ label: 'Name and password', dirty: false, saving: false, onClose, fallbackRef });
  return (
    <GlassWindow title="Name and password" form={form}>
      <WindowCard>This is the name of your sign-in. The school&apos;s record on your profile is separate: changing one doesn&apos;t change the other.</WindowCard>
      <DetailsForm inWindow />
      <PasswordForm inWindow />
    </GlassWindow>
  );
};

/**
 * The instructor's one profile (docs/ARCHITECTURE.md §28): the school's record
 * of them, read-only, their license, and the settings of their own sign-in.
 * /profile leads here for an instructor; every other role has it.
 */
export const InstructorMyProfilePage: React.FC = () => {
  const { user, logout } = useAuth();
  const { today } = useSchoolClock();
  const navigate = useNavigate();
  const { hash, key, search } = useLocation();
  const lookRow = useRef<HTMLButtonElement>(null);
  const accountRow = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const close = () => setOpened(null);

  // Taken out of the address, so that Back and a reload don't open it again. `key` is new for every click.
  useEffect(() => {
    if (!(hash in WINDOWS)) return;
    navigate({ search, hash: '' }, { replace: true });
    setOpened(WINDOWS[hash as keyof typeof WINDOWS]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, key]);

  const id = user?.instructorId;
  const { data, isError, refetch } = useQuery({
    queryKey: ['instructor-me'],
    queryFn: () => instructorsApi.getMe(),
    enabled: Boolean(id),
  });
  const instructor = data?.data;

  return (
    <div className="mx-auto w-full max-w-[1400px]">
      <PageHeader className="mb-4" title="Profile" />
      <div className="grid grid-cols-1 items-start gap-x-6 gap-y-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          {id && <GoogleResult instructorId={id} />}
          {!id ? (
            <p className="page-card px-[18px] py-5 text-base text-tx-primary">Your sign-in has no instructor record. Ask the office.</p>
          ) : instructor ? (
            <>
              <Record instructor={instructor} />
              <License title="Instructor license" number={instructor.instructorLicenseNumber} expiration={instructor.instructorLicenseExpiration} today={today} />
              {instructor.isDeTeacher && <License title="Driver education credential" number={instructor.deCredentialNumber} expiration={instructor.deCredentialExpiration} today={today} />}
            </>
          ) : isError ? (
            <LoadError what="Your record" onRetry={() => void refetch()} />
          ) : (
            <div role="status" aria-label="Loading your profile" className="space-y-3">
              <Skeleton width="100%" height={150} className="!rounded-[22px]" />
              <Skeleton width="100%" height={82} className="!rounded-[22px]" />
            </div>
          )}
        </div>
        <div className="min-w-0">
          <section aria-label="Settings">
            <h2 className="mb-2.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary lg:sr-only">Settings</h2>
            <ul className="page-card divide-y divide-edge">
              {id && <GoogleCalendar instructorId={id} />}
              {id && <CalendarLink instructorId={id} />}
              <SettingRow ref={lookRow} title="Look" line="Light or dark, color" onClick={() => setOpened('look')} />
              <SettingRow ref={accountRow} title="Name and password" onClick={() => setOpened('account')} />
            </ul>
          </section>
          <div className="mt-3 flex justify-center">
            <Button variant="ghost" className="!text-base !font-semibold !text-tx-secondary" onClick={() => void logout()}>Sign out</Button>
          </div>
        </div>
      </div>
      {opened === 'look' && (
        <GlassWindow title="Look" onClose={close} fallbackRef={lookRow} justShows>
          <MyLookCard inWindow />
        </GlassWindow>
      )}
      {opened === 'account' && <AccountWindow onClose={close} fallbackRef={accountRow} />}
    </div>
  );
};
