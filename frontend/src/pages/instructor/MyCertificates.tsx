import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { certificateStockApi } from '@/api';
import { STATE_LABELS, type MyCertificates } from '@/api/certificateStock';
import { PageHeader } from '@/components/common';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { formatCalendarDate } from '@/utils/timeFormat';
import { dayWords } from '@/utils/studentCards';

/** A serial number: a screen reader says it digit by digit. */
const Serial: React.FC<{ number: string }> = ({ number }) => (
  <>
    <span aria-hidden="true" className="tabular-nums">{number}</span>
    <span className="sr-only">{[...number].join(' ')}</span>
  </>
);

const FIRST = 'break-words text-base font-semibold leading-[1.375rem] text-tx-primary [overflow-wrap:anywhere]';
const LINE = 'break-words text-[0.9375rem] leading-5 text-tx-secondary [overflow-wrap:anywhere]';

const Section: React.FC<{ title: string; count: number; children: React.ReactNode }> = ({ title, count, children }) => (
  <section aria-label={title} className="min-w-0">
    <h2 className="mb-2.5 text-lg font-semibold tracking-[-0.01em] text-tx-primary">
      {title} <span className="font-normal text-tx-secondary">{count}</span>
    </h2>
    {children}
  </section>
);

const heldFor = (days: number) => `Held for ${days} day${days === 1 ? '' : 's'}`;

const Holding: React.FC<{ forms: MyCertificates['holding']; day: (date: string) => string }> = ({ forms, day }) => {
  const tooLong = forms.filter((form) => form.heldTooLong);
  const others = forms.filter((form) => !form.heldTooLong);
  return (
    <div className="space-y-2.5">
      {tooLong.length > 0 && (
        <ul aria-label="Held too long" className="space-y-2.5">
          {tooLong.map((form) => (
            <li key={form.serialNumber} className="page-card !border-status-warning-border !bg-status-warning-bg px-[18px] py-2.5">
              <p className={FIRST}><Serial number={form.serialNumber} /></p>
              {/* The office has the worksheet of a form that waits for approval. */}
              <p className="text-[0.9375rem] leading-5 text-status-warning-text">{heldFor(form.daysHeld)}. {form.pendingApproval ? 'Waiting for approval.' : 'Please hand in your worksheet.'}</p>
              <p className="text-[0.9375rem] leading-5 text-status-warning-text">Since {day(form.heldSince)}</p>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="page-card divide-y divide-edge">
          {others.map((form) => (
            <li key={form.serialNumber} className="px-[18px] py-2.5">
              <p className={FIRST}><Serial number={form.serialNumber} /></p>
              <p className={LINE}>Since {day(form.heldSince)}{form.pendingApproval && '. Waiting for approval'}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const HandedIn: React.FC<{ forms: MyCertificates['recorded']; day: (date: string) => string }> = ({ forms, day }) => (
  <ul className="page-card divide-y divide-edge">
    {forms.map((form) => (
      <li key={form.serialNumber} className="flex flex-wrap items-center gap-x-3 px-[18px] py-2.5">
        <div className="min-w-0 flex-1 basis-40">
          <p className={FIRST}>{form.studentName || <Serial number={form.serialNumber} />}</p>
          <p className={LINE}>
            {STATE_LABELS[form.state] ?? form.stateLabel}
            {form.studentName && <>, <Serial number={form.serialNumber} /></>}
          </p>
          {form.note && <p className={LINE}>{form.note}</p>}
        </div>
        {form.stateOn && <p className="ml-auto text-[0.9375rem] leading-5 text-tx-secondary">{day(form.stateOn)}</p>}
      </li>
    ))}
  </ul>
);

/**
 * An instructor's own certificate forms (docs/ARCHITECTURE.md §74),
 * read-only: the DL 400D forms they hold now, and what the office recorded
 * for the ones they handed back on a worksheet. Never a date of birth,
 * permit number or another instructor's forms - the server sends none.
 */
export const InstructorMyCertificatesPage: React.FC = () => {
  const { today } = useSchoolClock();
  const { data, isError, refetch } = useQuery({
    queryKey: ['certificate-stock', 'mine'],
    queryFn: () => certificateStockApi.mine(),
  });
  const day = (date: string) => (today ? dayWords(date, today) : formatCalendarDate(date));
  const both = data && data.recorded.length > 0;

  return (
    <div className="mx-auto w-full max-w-[1400px]">
      <PageHeader className="mb-4 [&_h1]:[overflow-wrap:anywhere]" title="Certificates" />
      {!data && isError && <LoadError what="Your certificates" onRetry={() => void refetch()} />}
      {!data && !isError && (
        <div role="status" aria-label="Loading your certificates" className="space-y-2.5">
          {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} width="100%" height={66} className="!rounded-[22px]" />)}
        </div>
      )}
      {data && (
        <div className={`grid grid-cols-1 items-start gap-x-6 gap-y-6 ${both ? 'lg:grid-cols-2' : ''}`}>
          {data.holding.length > 0 ? (
            <Section title="Forms you hold" count={data.holding.length}><Holding forms={data.holding} day={day} /></Section>
          ) : (
            <section aria-label="Forms you hold" className="page-card px-[18px] py-4">
              <h2 className={FIRST}>You hold no forms</h2>
              <p className={LINE}>The office hands out the DL 400D forms.</p>
            </section>
          )}
          {both && <Section title="Handed in" count={data.recorded.length}><HandedIn forms={data.recorded} day={day} /></Section>}
        </div>
      )}
    </div>
  );
};
