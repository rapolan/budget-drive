import React, { useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { searchApi } from '@/api';
import { Button } from '@/components/common/Button';
import { useDebounce } from '@/hooks/useDebounce';
import { SEARCH_FIELD } from '@/utils/searchField';
import type { PersonSearchResult } from '@/types';

/**
 * "Find a student": the Students page's own search (name, phone or email), cut
 * to students, opening their page (docs/ARCHITECTURE.md §111).
 */
export const StudentSearch: React.FC<{
  /** Below 1024px it fills SearchScreen: the same box, rules and results, always open. */
  screen?: { inputRef: React.Ref<HTMLInputElement>; close: React.ReactNode; onAddStudent: () => void };
}> = ({ screen }) => {
  const navigate = useNavigate();
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const term = text.trim();
  const settled = useDebounce(term, 400);
  const { data, isError, refetch } = useQuery({
    queryKey: ['search', 'people', settled],
    queryFn: () => searchApi.people(settled),
    enabled: settled.length >= 2,
  });
  // Results for what was typed before must not be on offer: Enter would open
  // the wrong student.
  const current = settled === term;
  const results = current && data ? (data.data ?? []).filter((r) => r.type === 'student') : null;
  const showing = (open || screen !== undefined) && term.length >= 2;

  const choose = (student: PersonSearchResult) => {
    setOpen(false);
    // The screen's own place in the history goes with it: Back is Home again.
    navigate(`/students/${student.id}`, { replace: screen !== undefined });
  };

  const move = (to: number) => {
    setActive(to);
    document.getElementById(`${id}-${to}`)?.scrollIntoView?.({ block: 'nearest' });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (screen) return; // closes the screen
      event.preventDefault(); // the browser would empty the box as well
      if (showing) setOpen(false);
      else setText('');
      return;
    }
    if (event.key === 'ArrowDown' && !showing) {
      setOpen(true);
      return;
    }
    if (!showing || !results?.length) return;
    if (event.key === 'ArrowDown') move((active + 1) % results.length);
    else if (event.key === 'ArrowUp') move((active - 1 + results.length) % results.length);
    else if (event.key === 'Enter') choose(results[active]);
    else return;
    event.preventDefault();
  };

  const message = !showing ? '' : current && isError ? "The search didn't work. Try again." : !results ? 'Searching...' : results.length === 0 ? 'No student matches' : '';

  const box = (
    <>
      <Search className={screen ? 'h-[18px] w-[18px] shrink-0' : 'pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-tx-primary'} aria-hidden="true" />
      <input
        ref={screen?.inputRef}
        {...SEARCH_FIELD}
        role="combobox"
        aria-label="Find a student"
        aria-expanded={showing && Boolean(results?.length)}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={showing && results?.length ? `${id}-${active}` : undefined}
        placeholder="Find a student"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        // 16px on a phone: below that Safari zooms in on the box.
        className={
          screen
            ? '-my-px h-[44px] min-w-0 flex-1 border-none bg-transparent text-base text-tx-primary outline-none placeholder:text-tx-secondary focus:ring-0'
            : 'h-11 w-full rounded-full border border-edge-strong bg-surface/70 pl-10 pr-4 text-sm text-tx-primary placeholder:text-tx-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary'
        }
      />
      {screen && text && (
        // The focus, and with it a phone's keyboard, stays in the box.
        <Button variant="ghost" aria-label="Clear search" className="!w-11 shrink-0 !px-0" onMouseDown={(event) => event.preventDefault()} onClick={() => setText('')}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </>
  );
  const status = (
    <span role="status" className="sr-only">
      {message || (showing && results ? `${results.length} ${results.length === 1 ? 'student' : 'students'} found` : '')}
    </span>
  );
  const list = (
    <ul id={`${id}-list`} role="listbox" aria-label="Students" className={screen ? '' : 'max-h-80 overflow-y-auto overscroll-contain'}>
      {showing &&
        results?.map((student, i) => (
          <li
            key={student.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keeps the focus, and so the list, in place until the click.
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(i)}
            onClick={() => choose(student)}
            className={`min-h-[52px] cursor-pointer px-4 py-2 ${i === active ? 'bg-accent-soft' : ''}`}
          >
            <p className={`${screen ? 'break-words text-base' : 'truncate text-sm'} font-semibold ${i === active ? 'text-primary' : 'text-tx-primary'}`}>
              {student.name}
              {student.archivedAt && ' (archived)'}
            </p>
            <p className={`${screen ? 'break-words text-sm' : 'truncate text-sm'} ${i === active ? 'text-primary' : 'text-tx-secondary'}`}>
              {[student.phone, student.email].filter(Boolean).join(', ') || 'No phone or email'}
            </p>
          </li>
        ))}
    </ul>
  );

  if (screen) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center gap-2 pb-3">
          {/* The same field as on the Students page. */}
          <div className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-full border border-edge-strong bg-surface/60 pl-4 pr-1 text-tx-primary focus-within:ring-2 focus-within:ring-primary">{box}</div>
          {screen.close}
        </div>
        {status}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
          <div className="page-card overflow-hidden">
            {message && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[15px] text-tx-secondary">
                <p aria-hidden="true">{message}</p>
                {current && isError && <Button variant="secondary" onClick={() => void refetch()}>Try again</Button>}
              </div>
            )}
            {list}
            <Button variant="ghost" onClick={screen.onAddStudent} className="min-h-[52px] w-full !justify-start !rounded-none !text-base !font-semibold !text-primary focus-visible:!ring-inset focus-visible:!ring-offset-0">
              Add a student
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={boxRef}
      className="relative w-44 xl:w-80"
      onBlur={(event) => {
        if (!boxRef.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      {box}
      {status}
      <div className={`absolute right-0 top-full z-20 mt-2 w-80 overflow-hidden rounded-[22px] border border-edge bg-surface shadow-xl ${showing ? '' : 'hidden'}`}>
        {message && <p className="px-4 py-3 text-sm text-tx-secondary" aria-hidden="true">{message}</p>}
        {list}
      </div>
    </div>
  );
};
