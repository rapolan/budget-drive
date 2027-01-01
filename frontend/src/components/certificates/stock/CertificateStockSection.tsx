import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileText, Package, Send, Undo2, ShieldAlert } from 'lucide-react';
import { certificateStockApi, instructorsApi } from '@/api';
import {
  FORM_TYPE_LABELS,
  SERIAL_CHANGED,
  STATE_LABELS,
  STOCK_FORM_TYPES,
  inSentence,
  type BatchInput,
  type BatchSerial,
  type SerialRef,
  type StockBatchSummary,
  type StockFormType,
  type StockState,
} from '@/api/certificateStock';
import { Button, EmptyState, LoadingSpinner, NumberInput } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { formatCalendarDate } from '@/utils/timeFormat';
import { useTenant } from '@/contexts/TenantContext';
import type { StockPermissions } from './stockPermissions';

/**
 * The certificate Stock screen (docs/ARCHITECTURE.md §74): every batch the
 * school received, reconciled (received = in office + with instructors +
 * issued + issued before BDP + voided + lost), who holds which forms and for
 * how long, and each batch's serials.
 *
 * What a role sees is what the server allows: owner/admin receive; the
 * office hands out, returns and prints DL 803; only the owner marks forms
 * lost or stolen; a viewer reads counts and serials with no student names.
 */
const changedMessage = (err: unknown, fallback: string) =>
  apiErrorCode(err) === SERIAL_CHANGED
    ? 'Someone else changed one of these forms a moment ago. The list has been refreshed - check it and try again.'
    : apiErrorMessage(err, fallback);

const Chip: React.FC<{ tone: 'ok' | 'warn' | 'danger' | 'info' | 'muted'; children: React.ReactNode; title?: string }> = ({ tone, children, title }) => {
  const tones = {
    ok: 'bg-status-success-bg text-status-success-text',
    warn: 'bg-status-warning-bg text-status-warning-text',
    danger: 'bg-status-danger-bg text-status-danger-text',
    info: 'bg-status-info-bg text-status-info-text',
    muted: 'bg-surface2 text-tx-secondary',
  };
  return (
    <span title={title} className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${tones[tone]}`}>
      {children}
    </span>
  );
};

const STATE_TONE: Record<StockState, 'ok' | 'warn' | 'danger' | 'info' | 'muted'> = {
  in_office: 'muted',
  with_instructor: 'info',
  issued: 'ok',
  voided: 'warn',
  lost_stolen: 'danger',
  issued_before_bdp: 'muted',
};

export const StateChip: React.FC<{ state: StockState }> = ({ state }) => <Chip tone={STATE_TONE[state]}>{STATE_LABELS[state]}</Chip>;

export const CertificateStockSection: React.FC<{ permissions: StockPermissions }> = ({ permissions }) => {
  const queryClient = useQueryClient();
  const { data: summary, isLoading, isError } = useQuery({
    queryKey: ['certificate-stock', 'summary'],
    queryFn: () => certificateStockApi.summary(),
  });
  const [openBatchId, setOpenBatchId] = React.useState<string | null>(null);
  const [dialog, setDialog] = React.useState<null | 'receive' | 'hand-out'>(null);
  const [returning, setReturning] = React.useState<{ instructorName: string; serials: SerialRef[] } | null>(null);
  const [losing, setLosing] = React.useState<SerialRef[] | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['certificate-stock'] });

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <LoadingSpinner />
      </div>
    );
  }
  if (isError || !summary) {
    return <p className="text-sm text-status-danger-text">Couldn&apos;t load certificate stock.</p>;
  }

  const heldTooLong = summary.withInstructors.reduce((n, h) => n + h.heldTooLongCount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
          <Stat label="Received" value={summary.totals.received} />
          <Stat label="In office" value={summary.totals.inOffice} />
          <Stat label="With instructors" value={summary.totals.withInstructor} />
          <Stat label="Issued" value={summary.totals.issued + summary.totals.issuedBeforeBdp} />
        </div>
        <div className="flex flex-wrap gap-2">
          {permissions.canHandOut && (
            <Button variant="secondary" size="sm" onClick={() => setDialog('hand-out')}>
              <Send className="h-4 w-4" />
              Hand out
            </Button>
          )}
          {permissions.canReceive && (
            <Button size="sm" onClick={() => setDialog('receive')}>
              <Package className="h-4 w-4" />
              Receive forms
            </Button>
          )}
        </div>
      </div>

      {heldTooLong > 0 && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-status-warning-border bg-status-warning-bg p-3">
          <AlertTriangle className="h-5 w-5 flex-shrink-0 text-status-warning-text" />
          <p className="text-sm text-status-warning-text">
            {heldTooLong} form{heldTooLong === 1 ? ' has' : 's have'} been with an instructor for more than {summary.heldTooLongDays} days.
            Ask for the worksheet, or return the forms to the office.
          </p>
        </div>
      )}

      {/* With instructors */}
      <section>
        <h2 className="text-sm font-semibold text-tx-primary mb-3">With instructors</h2>
        {summary.withInstructors.length === 0 ? (
          <p className="text-sm text-tx-muted">No forms are out with instructors.</p>
        ) : (
          <div className="page-card divide-y divide-edge">
            {summary.withInstructors.map((h) => (
              <div key={h.instructorId} className="px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-tx-primary">
                    {h.instructorName} <span className="text-tx-muted font-normal">· {h.count} form{h.count === 1 ? '' : 's'}</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {h.heldTooLongCount > 0 && <Chip tone="warn">{h.heldTooLongCount} over {summary.heldTooLongDays} days</Chip>}
                    {permissions.canHandOut && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setReturning({
                            instructorName: h.instructorName,
                            serials: h.serials.filter((s) => !s.pendingApproval),
                          })
                        }
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        Return to office
                      </Button>
                    )}
                  </div>
                </div>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {h.serials.map((s) => (
                    <li
                      key={s.serialNumber}
                      className={`rounded-md border px-2 py-1 text-xs ${s.heldTooLong ? 'border-status-warning-border bg-status-warning-bg text-status-warning-text' : 'border-edge text-tx-secondary'}`}
                      title={`Handed out ${formatCalendarDate(s.heldSince)}`}
                    >
                      <span className="font-mono">{s.serialNumber}</span> · {s.daysHeld} day{s.daysHeld === 1 ? '' : 's'}
                      {s.pendingApproval && ' · waiting for approval'}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Batches */}
      <section>
        <h2 className="text-sm font-semibold text-tx-primary mb-3">Batches received</h2>
        {summary.batches.length === 0 ? (
          <EmptyState
            icon={<Package className="h-10 w-10" />}
            title="No certificate stock entered yet"
            description={
              permissions.canReceive
                ? 'Use "Receive forms" to enter each DMV shipment: its form type and first and last serial.'
                : 'An owner or admin enters each DMV shipment here.'
            }
          />
        ) : (
          <div className="space-y-3">
            {summary.batches.map((b) => (
              <BatchCard
                key={b.id}
                batch={b}
                permissions={permissions}
                open={openBatchId === b.id}
                onToggle={() => setOpenBatchId(openBatchId === b.id ? null : b.id)}
                onMarkLost={setLosing}
              />
            ))}
          </div>
        )}
      </section>

      {dialog === 'receive' && <ReceiveDialog onClose={() => setDialog(null)} onDone={() => { refresh(); setDialog(null); }} />}
      {dialog === 'hand-out' && <HandOutDialog onClose={() => setDialog(null)} onDone={() => { refresh(); setDialog(null); }} />}
      {returning && (
        <ReturnDialog
          instructorName={returning.instructorName}
          serials={returning.serials}
          onClose={() => setReturning(null)}
          onDone={() => { refresh(); setReturning(null); }}
          onChanged={refresh}
        />
      )}
      {losing && (
        <LostStolenDialog
          serials={losing}
          onClose={() => setLosing(null)}
          onDone={() => { refresh(); setLosing(null); }}
          onChanged={refresh}
        />
      )}
    </div>
  );
};

const Stat: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="page-card p-3">
    <p className="text-xs font-medium text-tx-muted">{label}</p>
    <p className="mt-0.5 text-xl font-bold text-tx-primary">{value}</p>
  </div>
);

const BatchCard: React.FC<{
  batch: StockBatchSummary;
  permissions: StockPermissions;
  open: boolean;
  onToggle: () => void;
  onMarkLost: (serials: SerialRef[]) => void;
}> = ({ batch, permissions, open, onToggle, onMarkLost }) => {
  const c = batch.counts;
  const parts: [string, number][] = [
    ['In office', c.inOffice],
    ['With instructors', c.withInstructor],
    ['Issued', c.issued],
    ['Issued before BDP', c.issuedBeforeBdp],
    ['Voided', c.voided],
    ['Lost or stolen', c.lostStolen],
  ];
  return (
    <div className="page-card">
      <div className="px-4 py-3 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-tx-primary">
            {FORM_TYPE_LABELS[batch.formType]} · <span className="font-mono">{batch.firstSerial}</span>–<span className="font-mono">{batch.lastSerial}</span>
          </p>
          <p className="text-xs text-tx-muted">
            Received {formatCalendarDate(batch.receivedOn)}
            {batch.receivedByName ? ` by ${batch.receivedByName}` : ''}
          </p>
          <p className="mt-1.5 text-xs text-tx-secondary">
            <span className="font-semibold">{batch.quantity} received</span>
            {' = '}
            {parts.map(([label, n], i) => (
              <span key={label}>
                {i > 0 && ' + '}
                {n} {inSentence(label)}
              </span>
            ))}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {batch.addsUp ? (
            <Chip tone="ok">
              <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              Adds up
            </Chip>
          ) : (
            <Chip tone="danger">Doesn&apos;t add up</Chip>
          )}
          {permissions.canPrintDl803 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => window.open(`/certificate-stock/batches/${batch.id}/dl803`, '_blank', 'noopener')}
            >
              <FileText className="h-3.5 w-3.5" />
              DL 803
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onToggle} aria-expanded={open}>
            {open ? 'Hide serials' : 'Serials'}
          </Button>
        </div>
      </div>
      {open && <BatchSerials batchId={batch.id} permissions={permissions} onMarkLost={onMarkLost} />}
    </div>
  );
};

const BatchSerials: React.FC<{ batchId: string; permissions: StockPermissions; onMarkLost: (serials: SerialRef[]) => void }> = ({
  batchId,
  permissions,
  onMarkLost,
}) => {
  const { data = [], isLoading } = useQuery({
    queryKey: ['certificate-stock', 'batch-serials', batchId],
    queryFn: () => certificateStockApi.batchSerials(batchId),
  });
  const [stateFilter, setStateFilter] = React.useState<'all' | StockState>('all');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const rows = stateFilter === 'all' ? data : data.filter((s) => s.state === stateFilter);
  const canLose = (s: BatchSerial) => (s.state === 'in_office' || s.state === 'with_instructor') && !s.pendingApproval;
  const showStudent = data.some((s) => 'studentName' in s);

  const toggle = (serial: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(serial)) next.delete(serial);
      else next.add(serial);
      return next;
    });

  if (isLoading) {
    return (
      <div className="flex justify-center py-6 border-t border-edge">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="border-t border-edge px-4 py-3 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={`state-filter-${batchId}`} className="text-xs font-medium text-tx-secondary">
          Status
        </label>
        <select
          id={`state-filter-${batchId}`}
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value as 'all' | StockState)}
          className="px-3 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface"
        >
          <option value="all">All</option>
          {(Object.keys(STATE_LABELS) as StockState[]).map((s) => (
            <option key={s} value={s}>
              {STATE_LABELS[s]}
            </option>
          ))}
        </select>
        {permissions.canMarkLost && selected.size > 0 && (
          <Button
            size="sm"
            variant="destructive"
            onClick={() =>
              onMarkLost(data.filter((s) => selected.has(s.serialNumber)).map((s) => ({ serialNumber: s.serialNumber, expectedVersion: s.expectedVersion })))
            }
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Mark {selected.size} lost or stolen
          </Button>
        )}
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-tx-secondary">
              {permissions.canMarkLost && <th className="py-2 pr-2"><span className="sr-only">Select</span></th>}
              <th className="py-2 pr-4">Serial</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2 pr-4">Instructor</th>
              {showStudent && <th className="py-2 pr-4">Student</th>}
              <th className="py-2 pr-4">Date</th>
              <th className="py-2">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {rows.map((s) => (
              <tr key={s.serialNumber}>
                {permissions.canMarkLost && (
                  <td className="py-2 pr-2">
                    {canLose(s) && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.serialNumber}`}
                        checked={selected.has(s.serialNumber)}
                        onChange={() => toggle(s.serialNumber)}
                        className="h-4 w-4"
                      />
                    )}
                  </td>
                )}
                <td className="py-2 pr-4 font-mono">{s.serialNumber}</td>
                <td className="py-2 pr-4">
                  <div className="flex flex-wrap gap-1">
                    <StateChip state={s.state} />
                    {s.heldTooLong && <Chip tone="warn">{s.daysHeld} days</Chip>}
                    {s.pendingApproval && <Chip tone="warn">Waiting for approval</Chip>}
                  </div>
                </td>
                <td className="py-2 pr-4 text-tx-secondary">{s.instructorName ?? '—'}</td>
                {showStudent && <td className="py-2 pr-4 text-tx-secondary">{s.studentName ?? '—'}</td>}
                <td className="py-2 pr-4 text-tx-secondary">
                  {s.stateOn ? formatCalendarDate(s.stateOn) : s.heldSince ? formatCalendarDate(s.heldSince) : '—'}
                </td>
                <td className="py-2 text-tx-secondary">
                  {s.note ?? ''}
                  {s.spoiledReturned === true && ' (spoiled form returned)'}
                  {s.spoiledReturned === false && ' (spoiled form not returned)'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

/** Serial numbers stand in the letters where 0 and O, 1 and I are easy to tell apart. */
const SERIAL_FIELD = `${WINDOW_FIELD} font-mono`;
const TWO = 'grid grid-cols-1 gap-3 sm:grid-cols-2';
const TICK = 'h-5 w-5 shrink-0 accent-primary focus:outline-none';

/** What has just come at the end of a window that may be scrolled. */
const intoView = (element: HTMLElement | null) => void element?.scrollIntoView?.({ block: 'nearest' });

/** Receive a batch (owner/admin): shows the count before anything is saved. */
const ReceiveDialog: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const { tenantNow } = useTenant();
  const [openedOn] = React.useState(() => tenantNow?.today ?? '');
  const [formType, setFormType] = React.useState<StockFormType>('DL_400D');
  const [firstSerial, setFirstSerial] = React.useState('');
  const [lastSerial, setLastSerial] = React.useState('');
  const [receivedOn, setReceivedOn] = React.useState(openedOn);
  const [hasBefore, setHasBefore] = React.useState(false);
  const [beforeFirst, setBeforeFirst] = React.useState('');
  const [beforeLast, setBeforeLast] = React.useState('');

  const input = (): BatchInput => ({
    formType,
    firstSerial,
    lastSerial,
    receivedOn,
    issuedBeforeBdp: hasBefore ? { firstSerial: beforeFirst, lastSerial: beforeLast } : null,
  });
  const preview = useMutation({ mutationFn: () => certificateStockApi.previewBatch(input()) });
  const save = useMutation({ mutationFn: () => certificateStockApi.receiveBatch(input()), onSuccess: onDone });
  const sendOnce = useSendOnce();
  // Any change to the range invalidates the count shown.
  const edited = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    preview.reset();
  };

  return (
    <GlassWindow
      title="Receive certificate forms"
      width="lg"
      onClose={onClose}
      saving={save.isPending}
      dirty={Boolean(firstSerial || lastSerial || beforeFirst || beforeLast || hasBefore) || formType !== 'DL_400D' || receivedOn !== openedOn}
      onSubmit={(e) => {
        e.preventDefault();
        if (preview.data) sendOnce(() => save.mutateAsync());
        else preview.mutate();
      }}
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={preview.isPending || save.isPending} disabled={!firstSerial.trim() || !lastSerial.trim() || !receivedOn}>
            {preview.data ? `Add ${preview.data.quantity} forms` : 'Check count'}
          </Button>
        </>
      }
    >
      <WindowCard className="space-y-3">
        <div>
          <label htmlFor="receive-form-type" className={WINDOW_LABEL}>Form type</label>
          <select id="receive-form-type" value={formType} onChange={(e) => edited(setFormType)(e.target.value as StockFormType)} className={WINDOW_FIELD}>
            {STOCK_FORM_TYPES.map((f) => (
              <option key={f} value={f}>
                {FORM_TYPE_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
        <div className={TWO}>
          <div>
            <label htmlFor="receive-first" className={WINDOW_LABEL}>First serial</label>
            <input id="receive-first" value={firstSerial} onChange={(e) => edited(setFirstSerial)(e.target.value)} placeholder="CS7210001" className={SERIAL_FIELD} />
          </div>
          <div>
            <label htmlFor="receive-last" className={WINDOW_LABEL}>Last serial</label>
            <input id="receive-last" value={lastSerial} onChange={(e) => edited(setLastSerial)(e.target.value)} placeholder="CS7210050" className={SERIAL_FIELD} />
          </div>
        </div>
        <div>
          <label htmlFor="receive-date" className={WINDOW_LABEL}>Date received</label>
          <input id="receive-date" type="date" value={receivedOn} onChange={(e) => edited(setReceivedOn)(e.target.value)} className={WINDOW_FIELD} />
        </div>
      </WindowCard>
      <WindowCard className="space-y-3">
        <label className={windowChoice(hasBefore)}>
          <input type="checkbox" checked={hasBefore} onChange={(e) => edited(setHasBefore)(e.target.checked)} className={TICK} />
          Some of these were already issued on paper (before BDP)
        </label>
        {hasBefore && (
          <div className={TWO}>
            <div>
              <label htmlFor="before-first" className={WINDOW_LABEL}>Issued on paper: first</label>
              <input id="before-first" value={beforeFirst} onChange={(e) => edited(setBeforeFirst)(e.target.value)} className={SERIAL_FIELD} />
            </div>
            <div>
              <label htmlFor="before-last" className={WINDOW_LABEL}>Issued on paper: last</label>
              <input id="before-last" value={beforeLast} onChange={(e) => edited(setBeforeLast)(e.target.value)} className={SERIAL_FIELD} />
            </div>
          </div>
        )}
      </WindowCard>
      {/* Always there, so that a screen reader says the count when it comes. */}
      <WindowCard aria-live="polite" className="space-y-1 empty:hidden">
        {preview.data && (
          <>
            <p ref={intoView} className="text-tx-primary">
              <span className="text-lg font-semibold leading-6">{preview.data.quantity} forms</span> (<span className="font-mono">{preview.data.firstSerial}</span> to <span className="font-mono">{preview.data.lastSerial}</span>)
              {preview.data.issuedBeforeBdpQuantity > 0 && `, ${preview.data.issuedBeforeBdpQuantity} of them already issued on paper`}.
            </p>
            <p>A batch can&apos;t be changed or deleted once saved. Check the serials, then save.</p>
          </>
        )}
      </WindowCard>
      {(preview.isError || save.isError) && (
        <WindowProblem>{apiErrorMessage(save.error ?? preview.error, 'Could not add these forms. Nothing was saved.')}</WindowProblem>
      )}
    </GlassWindow>
  );
};

/** Hand DL 400D forms to an instructor: the next N in the office are suggested. */
const HandOutDialog: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const queryClient = useQueryClient();
  const { data: instructorsData } = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll() });
  const instructors = (instructorsData?.data ?? []).filter((i) => i.status === 'active');
  const [instructorId, setInstructorId] = React.useState('');
  const [count, setCount] = React.useState(5);
  const next = useQuery({
    queryKey: ['certificate-stock', 'next', 'DL_400D', count],
    queryFn: () => certificateStockApi.next('DL_400D', count),
    enabled: count > 0,
  });
  const mutation = useMutation({
    mutationFn: () => certificateStockApi.handOut(instructorId, next.data ?? []),
    onSuccess: onDone,
    onError: () => queryClient.invalidateQueries({ queryKey: ['certificate-stock', 'next'] }),
  });
  const sendOnce = useSendOnce();
  const suggested = next.data ?? [];

  return (
    <GlassWindow
      title="Hand out DL 400D forms"
      width="lg"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={instructorId !== '' || count !== 5}
      onSubmit={(e) => {
        e.preventDefault();
        sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={!instructorId || suggested.length === 0}>
            Hand out {suggested.length || ''}
          </Button>
        </>
      }
    >
      <WindowCard className="space-y-3">
        <p>Only behind-the-wheel (DL 400D) forms go out with instructors. DL 400B and 400C stay in the office.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="min-w-0 sm:col-span-2">
            <label htmlFor="hand-out-instructor" className={WINDOW_LABEL}>Instructor</label>
            <select id="hand-out-instructor" value={instructorId} onChange={(e) => setInstructorId(e.target.value)} className={WINDOW_FIELD}>
              <option value="">Choose...</option>
              {instructors.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.fullName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="hand-out-count" className={WINDOW_LABEL}>How many</label>
            <NumberInput
              id="hand-out-count"
              min={1}
              max={100}
              value={count}
              onValueChange={setCount}
              parse={(text) => Math.max(1, Math.min(100, Number(text) || 1))}
              className={WINDOW_FIELD}
            />
          </div>
        </div>
      </WindowCard>
      <WindowCard>
        <p className={WINDOW_LABEL}>Next in the office</p>
        {next.isLoading ? (
          <LoadingSpinner />
        ) : suggested.length === 0 ? (
          <p>No DL 400D forms are in the office.</p>
        ) : (
          <p className="break-words font-mono text-tx-primary">
            {suggested.map((s) => s.serialNumber).join(', ')}
            {suggested.length < count && <span className="font-sans text-tx-secondary"> (only {suggested.length} left)</span>}
          </p>
        )}
      </WindowCard>
      {mutation.isError && <WindowProblem>{changedMessage(mutation.error, 'Could not hand out these forms. Nothing was changed.')}</WindowProblem>}
    </GlassWindow>
  );
};

/** Return unused forms to the office (forms waiting for approval stay out). */
const ReturnDialog: React.FC<{
  instructorName: string;
  serials: SerialRef[];
  onClose: () => void;
  onDone: () => void;
  onChanged: () => void;
}> = ({ instructorName, serials, onClose, onDone, onChanged }) => {
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const mutation = useMutation({
    mutationFn: () => certificateStockApi.returnToOffice(serials.filter((s) => selected.has(s.serialNumber))),
    onSuccess: onDone,
    onError: onChanged,
  });
  const sendOnce = useSendOnce();
  return (
    <GlassWindow
      title={`Return forms from ${instructorName}`}
      onClose={onClose}
      saving={mutation.isPending}
      dirty={selected.size > 0}
      onSubmit={(e) => {
        e.preventDefault();
        sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={selected.size === 0}>
            Return {selected.size || ''} to office
          </Button>
        </>
      }
    >
      <WindowCard>
        <p className="mb-2.5">Tick the unused forms the instructor brought back.</p>
        <ul className="space-y-2">
          {serials.map((s) => (
            <li key={s.serialNumber}>
              <label className={`${windowChoice(selected.has(s.serialNumber))} font-mono`}>
                <input
                  type="checkbox"
                  className={TICK}
                  checked={selected.has(s.serialNumber)}
                  onChange={() =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      if (next.has(s.serialNumber)) next.delete(s.serialNumber);
                      else next.add(s.serialNumber);
                      return next;
                    })
                  }
                />
                {s.serialNumber}
              </label>
            </li>
          ))}
        </ul>
      </WindowCard>
      {mutation.isError && <WindowProblem>{changedMessage(mutation.error, 'Could not return these forms. Nothing was changed.')}</WindowProblem>}
    </GlassWindow>
  );
};

/** Owner only: final. The DMV must be told (DL 803). */
const LostStolenDialog: React.FC<{ serials: SerialRef[]; onClose: () => void; onDone: () => void; onChanged: () => void }> = ({
  serials,
  onClose,
  onDone,
  onChanged,
}) => {
  const { tenantNow } = useTenant();
  const [openedOn] = React.useState(() => tenantNow?.today ?? '');
  const [lostOn, setLostOn] = React.useState(openedOn);
  const [note, setNote] = React.useState('');
  const [confirmed, setConfirmed] = React.useState(false);
  const mutation = useMutation({
    mutationFn: () => certificateStockApi.markLostStolen(serials, lostOn || null, note.trim() || null),
    onError: onChanged,
  });
  const sendOnce = useSendOnce();

  if (mutation.isSuccess) {
    return (
      <GlassWindow title="Marked lost or stolen" onClose={onDone} footer={<Button onClick={onDone}>Done</Button>}>
        <WindowCard className="space-y-2">
          <p className="text-tx-primary">{mutation.data.message}</p>
          <p>Report the serial numbers to the DMV on the DL 803 for this batch. These forms can never be issued.</p>
        </WindowCard>
      </GlassWindow>
    );
  }

  return (
    <GlassWindow
      title={`Mark ${serials.length} form${serials.length === 1 ? '' : 's'} lost or stolen`}
      onClose={onClose}
      saving={mutation.isPending}
      dirty={note !== '' || confirmed || lostOn !== openedOn}
      onSubmit={(e) => {
        e.preventDefault();
        sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={mutation.isPending} disabled={!lostOn || !note.trim() || !confirmed}>
            Mark lost or stolen
          </Button>
        </>
      }
    >
      <WindowCard>
        <p className="break-words font-mono text-tx-primary">{serials.map((s) => s.serialNumber).join(', ')}</p>
      </WindowCard>
      <WindowCard className="space-y-3">
        <div>
          <label htmlFor="lost-date" className={WINDOW_LABEL}>Date lost or stolen</label>
          <input id="lost-date" type="date" value={lostOn} onChange={(e) => setLostOn(e.target.value)} className={WINDOW_FIELD} />
        </div>
        <div>
          <label htmlFor="lost-note" className={WINDOW_LABEL}>What happened (required)</label>
          <input id="lost-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Stolen from car, police report #..." className={WINDOW_FIELD} />
        </div>
        <label className={windowChoice(confirmed)}>
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className={TICK} />
          I understand this is final and must be reported to the DMV.
        </label>
      </WindowCard>
      {mutation.isError && <WindowProblem>{changedMessage(mutation.error, 'Could not mark these forms. Nothing was changed.')}</WindowProblem>}
    </GlassWindow>
  );
};
