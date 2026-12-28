import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, Search } from 'lucide-react';
import { searchApi, studentsApi } from '@/api';
import { Button } from '@/components/common';
import { useDebounce } from '@/hooks/useDebounce';
import type { Student } from '@/types';
import { studentSearch } from '@/utils/bookingTimes';
import { FIELD, WRAP } from './parts';

/** The most the server sends for one search. */
const MOST = 50;

/**
 * "Who is the lesson for?" (§117). The server searches everyone, so a school may
 * have any number of students: one request when the typing stops, and one for
 * the student who is chosen.
 */
export const WhoStep: React.FC<{ text: string; onText: (text: string) => void; onChoose: (student: Student) => void }> = ({ text, onText, onChoose }) => {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  // In the second pass: in the first one the dialog takes the focus itself.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (drawn) input.current?.focus();
    else setDrawn(true);
  }, [drawn]);

  const settled = useDebounce(text.trim(), 400);
  const { term, phone } = studentSearch(settled);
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

  const current = settled === text.trim();
  const found = people.data?.data ?? [];
  const results = current && asking && people.data
    ? found.filter((p) => p.type === 'student' && !p.archivedAt && (!phone || (p.phone ?? '').replace(/\D/g, '').includes(phone)))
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

  return (
    <div onKeyDown={move}>
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-tx-primary" aria-hidden="true" />
        <input
          ref={input}
          type="text"
          aria-label="Student's name, phone or email"
          placeholder="Name, phone or email"
          autoComplete="off"
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            // Only when there is no doubt who is meant.
            if (e.key === 'Enter' && results?.length === 1 && !chosen.isPending) chosen.mutate(results[0].id);
          }}
          className={`${FIELD} h-[52px] !rounded-full !pl-11`}
        />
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
            <li key={p.id} className="border-t border-edge first:border-t-0">
              <button
                type="button"
                disabled={chosen.isPending}
                onClick={() => chosen.mutate(p.id)}
                className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-surface2 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
              >
                <span className={WRAP}>
                  <span className="block text-base font-semibold leading-[1.375rem] text-tx-primary">{p.name}</span>
                  <span className="block text-sm leading-[1.1875rem] text-tx-secondary">{[p.phone, p.email].filter(Boolean).join(', ') || 'No phone or email'}</span>
                </span>
                {chosen.isPending && chosen.variables === p.id && <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {results && found.length >= MOST && <p className="mt-3 text-sm text-tx-secondary">Not everyone is shown. Type more of the name.</p>}
    </div>
  );
};
