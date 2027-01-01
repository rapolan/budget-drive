import React, { useEffect, useRef, useState } from 'react';
import { guardiansApi } from '@/api';
import { Button } from '@/components/common/Button';
import { WindowCard } from '@/components/common/GlassWindow';
import { COULD_NOT_ADD, createGuardian, guardiansLike, useGuardianHints, useGuardianSearch, type NewGuardian } from '@/components/guardians/addGuardian';
import { DuplicateGuardianConfirm } from '@/components/guardians/DuplicateGuardianConfirm';
import type { Guardian, GuardianCandidate, GuardianRelationship } from '@/types';
import { guardianName, RELATIONSHIPS } from '@/utils/people';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { studentName } from '@/utils/studentCards';
import { Choice, Field } from './fields';
import { useGuardianPage, type GuardianPageProps } from './guardianPage';
import { PanelForm } from './PanelShell';
import { useEditForm } from './useEditForm';

const LINK = '-ml-3 !px-3 !text-[15px] !font-semibold !text-primary';
type Asked = { matches: Guardian[] } | { added: string; name: string };

const Candidate: React.FC<{ of: GuardianCandidate; onPick: () => void }> = ({ of, onPick }) => (
  <li>
    <Button variant="secondary" onClick={onPick} className="w-full !justify-start !rounded-2xl !px-3.5 text-left !text-tx-primary">
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
        <span className="block font-semibold">{guardianName(of)}</span>
        <span className="block font-normal text-tx-secondary">{[of.phone || of.email, of.linkedStudentNames.length > 0 && `guardian of ${of.linkedStudentNames.join(', ')}`].filter(Boolean).join(', ')}</span>
      </span>
    </Button>
  </li>
);

/** Somebody new, or somebody on file already: the same calls and the same check as in the full record. */
export const AddGuardianForm: React.FC<GuardianPageProps> = (page) => {
  const { student, guardians, onDone, onBack } = page;
  const [picked, setPicked] = useState<Guardian | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Guardian[] | null>(null);
  /** Made, but not linked yet: trying again must not make them twice. */
  const made = useRef<{ id: string; as: string } | null>(null);
  /** The office looked at who is on file and said it is somebody else. */
  const separate = useRef('');
  const link = useRef<Guardian | null>(null);

  const linkTo = async (guardianId: string, relationship: string) =>
    guardiansApi.linkToStudent(student.id, { guardianId, relationship: (relationship || undefined) as GuardianRelationship | undefined });

  const form = useEditForm({
    onFile: { firstName: '', lastName: '', email: '', phone: '', relationship: '' },
    always: true,
    send: async (values): Promise<Asked> => {
      const existing = link.current ?? picked;
      link.current = null;
      if (existing) {
        await linkTo(existing.id, values.relationship);
        return { added: existing.id, name: guardianName(existing) };
      }
      const typed = values as unknown as NewGuardian;
      const { relationship: _r, ...who } = typed;
      const as = JSON.stringify(who);
      if (made.current?.as !== as) {
        if (separate.current !== as) {
          const found = await guardiansLike(typed);
          if (found.length > 0) return { matches: found };
        }
        made.current = { id: await createGuardian(typed), as };
      }
      await linkTo(made.current.id, values.relationship);
      return { added: made.current.id, name: guardianName(typed) };
    },
    fieldOf: (said) => (/email or phone|phone/i.test(said) ? 'phone' : /email/i.test(said) ? 'email' : undefined),
    noReason: () => COULD_NOT_ADD,
    onDone: (answer) => {
      if (!answer) return;
      if ('matches' in answer) setMatches(answer.matches);
      else onDone(`${answer.name} added`, answer.added);
    },
  });
  const { values, saving, formRef } = form;
  useGuardianPage(page, form.dirty || Boolean(picked), saving, formRef);
  const here = (candidate: GuardianCandidate) => !guardians?.some((g) => g.id === candidate.id);
  const found = useGuardianSearch(query, searching).filter(here);
  const hints = useGuardianHints(values as unknown as NewGuardian, !picked && !searching && !matches).filter(here);

  // Another view of the page: the focus goes to its top.
  const view = matches ? 'matches' : searching ? 'search' : picked ? 'picked' : 'new';
  const was = useRef(view);
  useEffect(() => {
    if (was.current !== view) formRef.current?.querySelector<HTMLElement>('h2')?.focus();
    was.current = view;
  }, [view, formRef]);

  const pick = (guardian: Guardian) => {
    setPicked(guardian);
    setSearching(false);
  };
  const { onChange: setPhone, ...phone } = form.field('phone');
  const relationship = (
    <Choice label="Relationship" {...form.field('relationship')}>
      <option value="">Not chosen</option>
      {RELATIONSHIPS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
    </Choice>
  );

  return (
    <PanelForm
      title="Add a parent or guardian" of={`For ${studentName(student)}`} save={view === 'matches' || view === 'search' ? null : 'Add guardian'}
      formRef={formRef} onSubmit={view === 'matches' || view === 'search' ? (e) => e.preventDefault() : form.submit} onCancel={onBack} onBack={onBack} saving={saving} problem={form.problem}
    >
      {view === 'matches' && (
        <WindowCard>
          <DuplicateGuardianConfirm
            matches={matches!}
            onLinkExisting={(id) => {
              link.current = matches!.find((m) => m.id === id)!;
              form.submit();
            }}
            onCreateSeparate={() => {
              const { relationship: _r, ...who } = values;
              separate.current = JSON.stringify(who);
              setMatches(null);
              form.submit();
            }}
            onCancel={() => setMatches(null)}
          />
        </WindowCard>
      )}
      {view === 'search' && (
        <WindowCard className="space-y-3">
          <Field label="Search by last name, email or phone" name="guardianSearch" type="search" value={query} onChange={setQuery} />
          {found.length > 0 && <ul aria-label="Guardians on file" className="space-y-2">{found.map((g) => <Candidate key={g.id} of={g} onPick={() => pick(g)} />)}</ul>}
          <Button variant="ghost" className={LINK} onClick={() => setSearching(false)}>Enter somebody new instead</Button>
        </WindowCard>
      )}
      {view === 'picked' && (
        <WindowCard className="space-y-3">
          <div className="flex items-center gap-2 rounded-2xl border border-edge-strong py-1.5 pl-3.5 pr-1">
            <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
              <span className="block font-semibold text-tx-primary">{guardianName(picked!)}</span>
              <span className="block text-sm text-tx-secondary">{picked!.phone || picked!.email}</span>
            </p>
            <Button variant="ghost" className="shrink-0 !px-2.5 !text-[15px] !font-semibold !text-primary" onClick={() => setPicked(null)}>Change</Button>
          </div>
          {relationship}
        </WindowCard>
      )}
      {view === 'new' && (
        <WindowCard className="space-y-3">
          <Button variant="ghost" className={`${LINK} -mt-1`} onClick={() => setSearching(true)}>Choose a guardian on file</Button>
          <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
            <Field label="First name" autoCapitalize="words" {...form.field('firstName')} />
            <Field label="Last name" autoCapitalize="words" {...form.field('lastName')} />
          </div>
          <Field label="Phone" type="tel" inputMode="tel" {...phone} onChange={(value) => setPhone(formatPhoneNumber(value))} />
          <Field label="Email" type="email" inputMode="email" autoCapitalize="none" {...form.field('email')} />
          {relationship}
          {hints.length > 0 && (
            <div>
              <p className="mb-2 text-sm text-tx-secondary">On file already. Is it one of them?</p>
              <ul aria-label="Guardians on file" className="space-y-2">{hints.map((g) => <Candidate key={g.id} of={g} onPick={() => pick(g)} />)}</ul>
            </div>
          )}
        </WindowCard>
      )}
    </PanelForm>
  );
};
