import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import { searchApi, studentsApi } from '@/api';
import { Button } from '@/components/common';
import { useDebounce } from '@/hooks/useDebounce';
import type { Student } from '@/types';
import { studentSearch } from '@/utils/bookingTimes';
import { SEARCH_FIELD } from '@/utils/searchField';
import { FIELD, WRAP } from './parts';
import { PersonRow, ReadyToBook } from './ReadyToBook';

/** The most the server sends for one search. */
const MOST = 50;

interface Props {
  text: string;
  onText: (text: string) => void;
  onChoose: (student: Student) => void;
  /** Below 1024px: the keyboard stays shut, and while somebody types the field has the title's place. */
  phone: boolean;
  back: React.ReactNode;
  title: React.ReactNode;
  close: React.ReactNode;
  /** The school's date, for who is an adult; null when it didn't load. */
  today: string | null;
  /** The date is on its way. */
  waiting: boolean;
}

/**
 * "Who is the lesson for?" (§117). The server searches everyone, so a school may
 * have any number of students: one request when the typing stops, and one for
 * the student who is chosen. Until somebody types: who is ready to book (§129).
 */
export const WhoStep: React.FC<Props> = ({ text, onText, onChoose, phone, back, title, close, today, waiting: noDateYet }) => {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // In the second pass: in the first one the dialog takes the focus itself. On a phone
  // the heading gets it (index.tsx): in the field it would open the keyboard.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!drawn) setDrawn(true);
    else if (!phone) input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, not when a tablet is turned
  }, [drawn]);

  const settled = useDebounce(text.trim(), 400);
  const { term, phone: digits } = studentSearch(settled);
  const asking = term.length >= 2;
  const people = useQuery({ queryKey: ['search', 'people', term], queryFn: () => searchApi.people(term), enabled: asking });
  const chosen = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await studentsApi.getById(id);
      if (!data) throw new Error('No student');
      return data;
    },
    onSuccess: onChoose,
  });

  const opening = chosen.isPending ? chosen.variables : null;

  const current = settled === text.trim();
  const found = people.data?.data ?? [];
  const results = current && asking && people.data
    ? found.filter((p) => p.type === 'student' && !p.archivedAt && (!digits || (p.phone ?? '').replace(/\D/g, '').includes(digits)))
    : null;
  const failed = current && asking && people.isError && !people.isFetching;
  const waiting = text.trim().length >= 2 && !results && !failed;
  const status = waiting ? 'Searching' : results ? (results.length === 0 ? 'No student matches' : `${results.length} ${results.length === 1 ? 'student' : 'students'} found`) : '';

  const move = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...(list.current?.querySelectorAll('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (to >= buttons.length || (at < 0 && to < 0)) return;
    event.preventDefault();
    (buttons[to] ?? input.current)?.focus();
  };

  const typing = text.trim() !== '';

  return (
    <div onKeyDown={move}>
      {/* The field is the same one before and after it moves up: the keyboard stays open. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-5">
        {back}
        <div className={typing && phone ? 'sr-only' : WRAP}>{title}</div>
        {close && <div className={`ml-auto shrink-0 ${typing && phone ? 'order-last' : ''}`}>{close}</div>}
        <div className={`relative ${typing && phone ? 'min-w-0 flex-1' : 'w-full'}`}>
          <Search className="pointer-events-none absolute left-[16px] top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-tx-primary" aria-hidden="true" />
          <input
            ref={input}
            {...SEARCH_FIELD}
            aria-label="Find a student"
            placeholder="Find a student"
            value={text}
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => {
              // Only when there is no doubt who is meant.
              if (e.key === 'Enter' && results?.length === 1 && !chosen.isPending) chosen.mutate(results[0].id);
            }}
            className={`${FIELD} h-[52px] !rounded-full !pl-[44px] !pr-3`}
          />
        </div>
      </div>
      <p role="status" className="sr-only">{status}</p>
      {waiting && (
        <p className="mt-4 flex items-center gap-2 text-[15px] text-tx-secondary" aria-hidden="true">
          <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> Searching
        </p>
      )}
      {failed && (
        <div role="alert" className="page-card mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className="text-[15px] text-status-danger-text">The search didn&apos;t work.</p>
          <Button variant="secondary" onClick={() => people.refetch()}>Try again</Button>
        </div>
      )}
      {chosen.isError && <p role="alert" className="mt-4 text-[15px] text-status-danger-text">This student didn&apos;t load. Try again.</p>}
      {results?.length === 0 && <p className="mt-4 text-[15px] text-tx-secondary" aria-hidden="true">No student matches</p>}
      {results && results.length > 0 && (
        <ul ref={list} aria-label="Students" className="page-card mt-4 overflow-hidden">
          {results.map((p) => (
            // The search says nothing about lessons: that would take a request for each of them (§129).
            <PersonRow key={p.id} name={p.name} text={p.phone || 'No phone number'} busy={opening === p.id} disabled={opening !== null} onChoose={() => chosen.mutate(p.id)} />
          ))}
        </ul>
      )}
      {results && found.length >= MOST && <p className="mt-3 text-sm text-tx-secondary">Not everyone is shown. Type more of the name.</p>}
      {!typing && <ReadyToBook today={today} waiting={noDateYet} opening={opening} onChoose={(id) => chosen.mutate(id)} onSearch={() => input.current?.focus()} />}
    </div>
  );
};
