import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { calendarFeedApi } from '@/api';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { SettingRow } from './SettingRow';

const HOW = [
  ['Google Calendar', 'Open Google Calendar → Settings → Add calendar → From URL → Paste the link above'],
  ['Apple Calendar', 'File → New Calendar Subscription → Paste the link above'],
  ['Microsoft Outlook', 'Add Calendar → Subscribe from web → Paste the link above'],
];

/**
 * The private link with an instructor's lessons for any calendar app (docs/ARCHITECTURE.md §93).
 * Who has the link can read the lessons, so it stands in this window only: never
 * on the page, in an address or in a log. The office has CalendarFeedSettings.
 */
export const CalendarLink: React.FC<{ instructorId: string }> = ({ instructorId }) => {
  const queryClient = useQueryClient();
  const row = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [showHow, setShowHow] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);

  const query = useQuery({ queryKey: ['calendar-feed-status', instructorId], queryFn: () => calendarFeedApi.getStatus(instructorId) });
  const again = () => queryClient.invalidateQueries({ queryKey: ['calendar-feed-status', instructorId] });
  const setup = useMutation({ mutationFn: () => calendarFeedApi.setup(instructorId), onSuccess: again });
  const regenerate = useMutation({
    mutationFn: () => calendarFeedApi.regenerate(instructorId),
    onSuccess: async () => {
      // The old link is not to be copied any more.
      await again();
      setCopied(null);
      setAsking(false);
    },
  });

  const on = query.data?.hasCalendarFeed ?? false;
  const feedUrl = query.data?.feedUrl || '';

  const openIt = () => {
    setup.reset();
    regenerate.reset();
    setCopied(null);
    setShowHow(false);
    setOpen(true);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied('yes');
    } catch {
      // Selected, so that it can be copied by hand.
      link.current?.select();
      setCopied('failed');
    }
  };

  return (
    <>
      <SettingRow
        ref={row}
        title="Other calendar apps"
        line={query.isError && !query.data ? "Couldn't check this now" : `${on ? 'On. ' : ''}Apple Calendar, Outlook`}
        tone={query.isError && !query.data ? 'danger' : 'plain'}
        onClick={openIt}
      />
      {open && (
        <GlassWindow
          title="Other calendar apps"
          onClose={() => setOpen(false)}
          saving={setup.isPending}
          fallbackRef={row}
          justShows
          footer={
            !query.data ? (
              query.isError && <Button loading={query.isFetching} onClick={() => void query.refetch()}>Try again</Button>
            ) : on ? (
              <>
                <Button variant="secondary" onClick={() => { regenerate.reset(); setAsking(true); }}>Make a new link</Button>
                <Button onClick={() => void copy()}>{copied === 'yes' ? 'Copied' : 'Copy link'}</Button>
              </>
            ) : (
              <Button loading={setup.isPending} onClick={() => setup.mutate()}>Make my link</Button>
            )
          }
        >
          <WindowCard className="space-y-3">
            {!query.data ? (
              <p>{query.isError ? "Your calendar link couldn't be loaded." : 'Loading your calendar link.'}</p>
            ) : (
              <>
                <p>Subscribe to your lessons in any calendar app (Google, Apple, Outlook). They will appear in it automatically.</p>
                {on ? (
                  <div>
                    <label htmlFor="calendar-link" className={WINDOW_LABEL}>Your private link</label>
                    <input id="calendar-link" ref={link} type="text" readOnly value={feedUrl} autoComplete="off" onFocus={(e) => e.target.select()} className={`${WINDOW_FIELD} truncate`} />
                    <p className="mt-1.5">Anyone with this link can see your lessons. Don&apos;t share it.</p>
                  </div>
                ) : (
                  <p>You don&apos;t have a link yet.</p>
                )}
              </>
            )}
            <p role="status" className={copied || regenerate.isSuccess ? '' : 'sr-only'}>
              {copied === 'yes' ? 'Copied. Paste it in your calendar app.' : copied === 'failed' ? "Couldn't copy it. The link is selected: copy it by hand." : regenerate.isSuccess ? 'This is your new link. Subscribe again with it in your calendar app.' : ''}
            </p>
          </WindowCard>
          {on && (
            <WindowCard className="!py-2">
              <Button variant="ghost" className="!px-0 !text-[0.9375rem] !font-semibold !text-primary" aria-expanded={showHow} onClick={() => setShowHow(!showHow)}>
                {showHow ? 'Hide' : 'Show'} setup instructions
              </Button>
              {showHow && (
                <div className="space-y-3 pb-2">
                  {HOW.map(([app, steps]) => (
                    <div key={app}>
                      <h3 className="font-semibold text-tx-primary">{app}</h3>
                      <p>{steps}</p>
                    </div>
                  ))}
                  <p>Calendar apps refresh subscribed calendars periodically (usually every 15-60 minutes). New lessons will appear automatically after the next refresh.</p>
                </div>
              )}
            </WindowCard>
          )}
          {setup.isError && <WindowProblem>{apiErrorMessage(setup.error, "Couldn't make your link. Please try again.")}</WindowProblem>}
        </GlassWindow>
      )}
      {asking && (
        <Ask
          question="Make a new link?"
          no="Keep this one"
          yes="Make a new link"
          loading={regenerate.isPending}
          problem={regenerate.isError ? apiErrorMessage(regenerate.error, "Couldn't make a new link. Please try again.") : null}
          onNo={() => setAsking(false)}
          onYes={() => regenerate.mutate()}
          fallbackRef={row}
        >
          The link you have now stops working. Calendar apps that use it need the new one.
        </Ask>
      )}
    </>
  );
};
