import React, { useEffect, useId, useState } from 'react';
import { Check, Copy, Mail, MessageCircle, Phone, type LucideIcon } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { LoadError } from '@/components/home/ListCard';
import { useContacts, type Person } from '@/components/students/overview/useContacts';
import { digits } from '@/utils/people';
import { ignoreSecondTap } from '@/utils/secondTap';

type Way = 'Call' | 'Text' | 'Email';
const WAYS: Record<Way, { icon: LucideIcon; of: 'phone' | 'email'; what: string; href: (to: string) => string }> = {
  Call: { icon: Phone, of: 'phone', what: 'phone number', href: (to) => `tel:${digits(to)}` },
  Text: { icon: MessageCircle, of: 'phone', what: 'phone number', href: (to) => `sms:${digits(to)}` },
  Email: { icon: Mail, of: 'email', what: 'email address', href: (to) => `mailto:${to}` },
};

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';
const FILLED = `flex shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-surface hover:brightness-90 ${FOCUS}`;

/** Offices with a desk phone copy the number, or dial it by hand. */
const useCopy = (words: string) => {
  const [state, setState] = useState<'copied' | 'refused' | null>(null);
  useEffect(() => {
    if (state !== 'copied') return;
    const over = setTimeout(() => setState(null), 2500);
    return () => clearTimeout(over);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words);
      setState('copied');
    } catch {
      setState('refused');
    }
  };
  return { state, copy };
};

const PersonRow: React.FC<{ person: Person; shownName: string; way: Way; wide: boolean }> = ({ person, shownName, way, wide }) => {
  const { icon: Icon, of, what, href } = WAYS[way];
  const to = person[of];
  const { state, copy } = useCopy(to ?? '');
  const link = to && (
    <a href={href(to)} aria-label={`${way} ${person.name}`} className={`${FILLED} ${wide ? 'min-h-[40px] gap-1.5 px-3.5 text-sm' : 'h-[46px] w-[46px]'}`}>
      <Icon className={wide ? 'h-4 w-4' : 'h-[20px] w-[20px]'} aria-hidden="true" />
      {wide && way}
    </a>
  );
  if (!wide)
    return (
      <li className="flex min-h-[66px] items-center gap-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="break-words text-base font-semibold leading-5 text-tx-primary [overflow-wrap:anywhere]">{shownName}</p>
          <p className="break-words text-sm leading-5 text-tx-secondary [overflow-wrap:anywhere]">{person.who}, {to || `no ${what}`}</p>
        </div>
        {link}
      </li>
    );
  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      {/* As wide as its words: a long address has the line to itself. */}
      <div className="min-w-0 max-w-full flex-auto">
        <p className="break-words text-sm leading-[1.125rem] text-tx-secondary [overflow-wrap:anywhere]">{shownName}, {person.who.toLowerCase()}</p>
        {to ? (
          <p className="cursor-text select-text break-words text-lg font-semibold leading-6 text-tx-primary [overflow-wrap:anywhere]">{to}</p>
        ) : (
          <p className="text-[0.9375rem] text-tx-primary">No {what}</p>
        )}
      </div>
      {to && (
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button variant="secondary" aria-label={`${state === 'copied' ? 'Copied' : 'Copy'} ${to}`} onClick={() => void copy()} className="!min-h-[40px] !gap-1.5 !px-3.5 !font-semibold !text-tx-primary dark:!border-tx-muted">
            {state === 'copied' ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            {state === 'copied' ? 'Copied' : 'Copy'}
          </Button>
          {link}
        </div>
      )}
      <p role="status" className="sr-only">{state === 'copied' ? `Copied ${to}` : ''}</p>
      {state === 'refused' && <p role="alert" className="basis-full text-sm text-status-danger-text">Not copied: the browser doesn&apos;t allow it. Select it and copy it yourself.</p>}
    </li>
  );
};

interface ContactPartProps {
  student: OverviewStudent;
  today: string;
  wide: boolean;
  /** undefined: this person may not edit. */
  onEditContact?: (event: React.MouseEvent) => void;
}

/** Call, Text and Email: pressing one opens the people right under them. */
export const ContactPart: React.FC<ContactPartProps> = ({ student, today, wide, onEditContact }) => {
  const [way, setWay] = useState<Way | null>(null);
  const id = useId();
  const { people, guardiansFirst, asks, loading, failed, known, retry } = useContacts(student, today);

  const firstNames = people.map((p) => p.firstName.trim().toLowerCase());
  const shownName = (p: Person) => (firstNames.filter((n) => n === p.firstName.trim().toLowerCase()).length > 1 ? p.name : p.firstName);
  const nobody = way && known && people.every((p) => !p[WAYS[way].of]);
  const guardians = loading ? (
    <p role="status" className="flex min-h-[66px] items-center text-sm text-tx-secondary">Loading the guardians</p>
  ) : failed ? (
    <div className="-mx-[18px]"><LoadError what="The guardians" onRetry={retry} inCard /></div>
  ) : null;

  return (
    <>
      <div role="group" aria-label="Contact" className="grid grid-cols-3 gap-[8px]">
        {(Object.keys(WAYS) as Way[]).map((name) => {
          const { icon: Icon } = WAYS[name];
          const on = way === name;
          return (
            <Button
              key={name}
              variant="ghost"
              aria-expanded={on}
              aria-controls={on ? id : undefined}
              onClick={(event) => {
                ignoreSecondTap(event.nativeEvent);
                setWay(on ? null : name);
              }}
              className={`!min-h-[76px] min-w-0 flex-col !gap-1.5 !rounded-[22px] !px-1 !font-semibold shadow-sm ${
                on ? '!bg-primary !text-surface hover:brightness-90' : 'menu-card !text-tx-primary hover:!bg-accent-soft focus-visible:!bg-accent-soft'
              }`}
            >
              <Icon className={`h-[22px] w-[22px] ${on ? '' : 'text-primary'}`} aria-hidden="true" />
              {name}
            </Button>
          );
        })}
      </div>
      {way && (
        <div id={id} role="group" aria-label={`${way}: whom`} className="menu-card rounded-[22px] px-[18px] shadow-sm">
          {nobody ? (
            <div className="flex min-h-[66px] flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
              <p className="min-w-0 flex-1 basis-40 text-[0.9375rem] leading-5 text-tx-primary">No {WAYS[way].what} for the student{asks ? ' or a guardian' : ''}.</p>
              {onEditContact && <Button variant="secondary" className="!font-semibold !text-tx-primary dark:!border-tx-muted" onClick={onEditContact}>Edit contact info</Button>}
            </div>
          ) : (
            <>
              {guardiansFirst && guardians}
              <ul className="divide-y divide-edge-strong/30">
                {people.map((p) => <PersonRow key={`${way}-${p.key}`} person={p} shownName={shownName(p)} way={way} wide={wide} />)}
              </ul>
              {!guardiansFirst && guardians}
            </>
          )}
        </div>
      )}
    </>
  );
};
