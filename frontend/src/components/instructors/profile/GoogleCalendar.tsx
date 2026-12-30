import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { googleCalendarApi } from '@/api';
import type { GoogleCalendarStatus } from '@/api/googleCalendar';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { howLongAgo } from '@/utils/howLongAgo';
import { LINE_COLOR, type LineTone } from './lineColor';
import { SettingRow } from './SettingRow';

const statusKey = (instructorId: string) => ['google-calendar-status', instructorId];
const useGoogleStatus = (instructorId: string) =>
  useQuery({ queryKey: statusKey(instructorId), queryFn: () => googleCalendarApi.getStatus(instructorId) });

const FAILED = 'The last sync failed for one or more lessons';
// The server notes the time of a sync that failed too.
const lastSync = (status: GoogleCalendarStatus) => (status.lastSyncAt ? `${status.lastSyncError ? 'Last try' : 'Last sync'} ${howLongAgo(status.lastSyncAt)}` : null);

function rowWords(status: GoogleCalendarStatus | undefined, failed: boolean): { line: string; tone: LineTone; act?: string } {
  if (!status) return failed ? { line: "Couldn't check this now", tone: 'danger' } : { line: 'Checking', tone: 'plain' };
  if (!status.connected) return { line: 'Lessons appear in your calendar', tone: 'plain', act: 'Connect' };
  if (status.reconnectRequired) return { line: 'Access was revoked or expired', tone: 'danger', act: 'Reconnect' };
  if (status.lastSyncError) return { line: FAILED, tone: 'warning' };
  return { line: ['Connected', lastSync(status)].filter(Boolean).join('. '), tone: 'plain' };
}

/** What Google sent the browser back with (?googleCalendar=): said on the page, and gone from the address. */
export const GoogleResult: React.FC<{ instructorId: string }> = ({ instructorId }) => {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  // Kept here: the words stay when the address is cleaned.
  const [result] = useState(() => searchParams.get('googleCalendar'));
  const { data: status } = useGoogleStatus(instructorId);
  useEffect(() => {
    if (!result) return;
    queryClient.invalidateQueries({ queryKey: statusKey(instructorId) });
    const next = new URLSearchParams(searchParams);
    next.delete('googleCalendar');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const box = 'rounded-[22px] border px-[18px] py-3 text-base text-tx-primary';
  if (result === 'denied') return <p role="alert" className={`${box} border-status-warning-border bg-status-warning-bg`}>Google sign-in was cancelled. Your lessons are not being synced to Google Calendar.</p>;
  if (result === 'error') return <p role="alert" className={`${box} border-status-danger-border bg-status-danger-bg`}>Something went wrong connecting your Google Calendar. Please try again.</p>;
  // Only when the server says so too: an old address proves nothing.
  if (result === 'connected' && status?.connected && !status.reconnectRequired) return <p role="status" className={`${box} border-status-success-border bg-status-success-bg`}>Google Calendar is connected.</p>;
  return null;
};

const SOURCE = 'This app is always the source of truth: any edit you make directly in Google Calendar will be overwritten the next time that lesson changes here.';

/**
 * An instructor's own Google Calendar (docs/ARCHITECTURE.md §29): the app writes
 * their lessons into a "Driving Lessons" calendar that it makes in their Google
 * account. One way only. A lesson that failed is tried again when it changes,
 * or with "Resync now", never by itself.
 */
export const GoogleCalendar: React.FC<{ instructorId: string }> = ({ instructorId }) => {
  const queryClient = useQueryClient();
  const row = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const query = useGoogleStatus(instructorId);
  const status = query.data;
  const again = () => queryClient.invalidateQueries({ queryKey: statusKey(instructorId) });

  const connect = useMutation({
    mutationFn: async () => {
      const consentUrl = await googleCalendarApi.getConsentUrl(instructorId);
      if (!consentUrl) throw new Error('no address');
      return consentUrl;
    },
    onSuccess: (consentUrl) => {
      window.location.href = consentUrl;
    },
  });
  const resync = useMutation({ mutationFn: () => googleCalendarApi.resync(instructorId), onSuccess: again });
  const disconnect = useMutation({
    mutationFn: () => googleCalendarApi.disconnect(instructorId),
    onSuccess: () => {
      again();
      setAsking(false);
      setOpen(false);
    },
  });

  const openIt = () => {
    [connect, resync, disconnect].forEach((mutation) => mutation.reset());
    setOpen(true);
  };
  const works = status?.connected && !status.reconnectRequired;
  const busy = connect.isPending || resync.isPending;

  return (
    <>
      <SettingRow ref={row} title="Google Calendar" {...rowWords(status, query.isError)} onClick={openIt} />
      {open && (
        <GlassWindow
          title="Google Calendar"
          onClose={() => setOpen(false)}
          saving={busy}
          fallbackRef={row}
          justShows
          footer={
            !status ? (
              query.isError && <Button loading={query.isFetching} onClick={() => void query.refetch()}>Try again</Button>
            ) : (
              <>
                {status.connected && <Button variant="secondary" disabled={busy} onClick={() => { disconnect.reset(); setAsking(true); }}>Disconnect</Button>}
                {works ? (
                  <Button loading={resync.isPending} onClick={() => resync.mutate()}>Resync now</Button>
                ) : (
                  <Button loading={connect.isPending} onClick={() => connect.mutate()}>{status.connected ? 'Reconnect' : 'Connect Google Calendar'}</Button>
                )}
              </>
            )
          }
        >
          <WindowCard className="space-y-2">
            {!status ? (
              <p>{query.isError ? "Your Google Calendar connection couldn't be checked." : 'Checking your Google Calendar connection.'}</p>
            ) : !status.connected ? (
              <>
                <p>Connect your Google account and this app will create a "Driving Lessons" calendar in it, and keep it updated the moment lessons are booked, changed, or cancelled.</p>
                <p>{SOURCE}</p>
              </>
            ) : status.reconnectRequired ? (
              <>
                <p className={`font-semibold ${LINE_COLOR.danger}`}>Reconnect needed</p>
                <p>Google Calendar access was revoked or expired. Reconnect to resume syncing your lessons.</p>
              </>
            ) : (
              <>
                <p className="font-semibold text-tx-primary">Connected to your "Driving Lessons" calendar in Google</p>
                {lastSync(status) && <p>{lastSync(status)}</p>}
                {status.lastSyncError && (
                  <p className={LINE_COLOR.warning}>{FAILED}. A failed lesson is retried automatically only if it changes again. Use "Resync now" to retry everything right away.</p>
                )}
                <p>{SOURCE}</p>
              </>
            )}
          </WindowCard>
          {/* The server answers the same when some lessons failed: then only the failure is said. */}
          {resync.isSuccess && works && !status?.lastSyncError && <WindowCard role="status">Resync complete.</WindowCard>}
          {connect.isError && <WindowProblem>{apiErrorMessage(connect.error, "Couldn't start the connection with Google. Please try again.")}</WindowProblem>}
          {resync.isError && <WindowProblem>{apiErrorMessage(resync.error, "Couldn't resync. Please try again.")}</WindowProblem>}
        </GlassWindow>
      )}
      {asking && (
        <Ask
          question="Disconnect Google Calendar?"
          no="Keep it"
          yes="Disconnect"
          loading={disconnect.isPending}
          problem={disconnect.isError ? apiErrorMessage(disconnect.error, "Couldn't disconnect. Please try again.") : null}
          onNo={() => setAsking(false)}
          onYes={() => disconnect.mutate()}
          fallbackRef={row}
        >
          New lessons and changes no longer go to Google. If Google still gives access, the "Driving Lessons" calendar is removed there. Your lessons here stay.
        </Ask>
      )}
    </>
  );
};
