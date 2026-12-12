import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ScanLine, Search } from 'lucide-react';
import { certificateStockApi, instructorsApi, searchApi } from '@/api';
import {
  SERIAL_CHANGED,
  inSentence,
  newWorksheetEntry,
  type SerialRef,
  type WorksheetEntry,
  type WorksheetOutcome,
  type WorksheetResult,
} from '@/api/certificateStock';
import { Button, EmptyState, LoadingSpinner } from '@/components/common';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { formatCalendarDate } from '@/utils/timeFormat';
import { StateChip } from './CertificateStockSection';
import type { StockState } from '@/api/certificateStock';

/**
 * Record from worksheet (docs/ARCHITECTURE.md §74). The office picks the
 * instructor, sees the DL 400D forms they hold, and records what the
 * worksheet says happened to each: Issued (to which student, on which
 * day), Voided (why, and whether the spoiled form came back), or Still
 * with instructor. Everything is saved together or not at all.
 *
 * Issued goes through the existing certificate path on the server. The
 * date of birth and permit number shown are read from the student RECORD
 * and are never edited here: the office ticks that they match the
 * worksheet. Staff without "Staff can issue certificates" send issued
 * forms for approval; voids are recorded directly (owner decision).
 */

interface Row {
  ref: SerialRef;
  // Not on this instructor's list: entered with "Enter another serial".
  extra: { state: StockState; holderName: string | null } | null;
  pendingApproval: boolean;
  entry: WorksheetEntry;
}

const inputClass = 'w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface';

export const WorksheetSection: React.FC<{ issuesDirectly: boolean }> = ({ issuesDirectly }) => {
  const queryClient = useQueryClient();
  const { data: instructorsData } = useQuery({ queryKey: ['instructors'], queryFn: () => instructorsApi.getAll() });
  const instructors = instructorsData?.data ?? [];
  const [instructorId, setInstructorId] = React.useState('');
  const held = useQuery({
    queryKey: ['certificate-stock', 'held', instructorId],
    queryFn: () => certificateStockApi.heldBy(instructorId),
    enabled: !!instructorId,
  });
  const [rows, setRows] = React.useState<Row[]>([]);
  const [results, setResults] = React.useState<WorksheetResult[] | null>(null);

  // A fresh list each time the instructor's holdings load.
  React.useEffect(() => {
    if (!held.data) return;
    setRows(
      held.data.map((h) => ({
        ref: { serialNumber: h.serialNumber, expectedVersion: h.expectedVersion },
        extra: null,
        pendingApproval: h.pendingApproval,
        entry: newWorksheetEntry(h),
      }))
    );
  }, [held.data]);

  const update = (serial: string, patch: Partial<WorksheetEntry>) =>
    setRows((prev) => prev.map((r) => (r.ref.serialNumber === serial ? { ...r, entry: { ...r.entry, ...patch } } : r)));

  const mutation = useMutation({
    mutationFn: () =>
      certificateStockApi.recordWorksheet(
        instructorId,
        rows.filter((r) => !r.pendingApproval).map((r) => r.entry)
      ),
    onSuccess: (res) => {
      setResults(res.data?.results ?? []);
      queryClient.invalidateQueries({ queryKey: ['certificate-stock'] });
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
    },
    onError: (err) => {
      if (apiErrorCode(err) === SERIAL_CHANGED) queryClient.invalidateQueries({ queryKey: ['certificate-stock', 'held', instructorId] });
    },
  });

  const toRecord = rows.filter((r) => !r.pendingApproval && (r.entry.outcome !== 'still_with_instructor' || r.extra));
  const instructorName = instructors.find((i) => i.id === instructorId)?.fullName ?? '';

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-dashed border-edge-strong bg-surface2 p-4 flex items-start gap-3" aria-disabled="true">
        <ScanLine className="h-5 w-5 text-tx-muted flex-shrink-0" />
        <div>
          <p className="text-sm font-medium text-tx-secondary">Worksheet scan · coming soon</p>
          <p className="text-xs text-tx-muted">For now, enter what the worksheet says below.</p>
        </div>
      </div>

      <div className="max-w-sm">
        <label htmlFor="worksheet-instructor" className="block text-xs font-medium text-tx-secondary mb-1">
          Instructor
        </label>
        <select
          id="worksheet-instructor"
          value={instructorId}
          onChange={(e) => {
            setInstructorId(e.target.value);
            setResults(null);
            mutation.reset();
          }}
          className={inputClass}
        >
          <option value="">Choose the instructor whose worksheet this is...</option>
          {instructors.map((i) => (
            <option key={i.id} value={i.id}>
              {i.fullName}
            </option>
          ))}
        </select>
      </div>

      {results && (
        <div role="status" className="rounded-lg border border-status-success-border bg-status-success-bg p-3 text-sm text-status-success-text">
          Worksheet recorded: {summarize(results)}
        </div>
      )}

      {instructorId && held.isLoading && <LoadingSpinner />}

      {instructorId && held.data && (
        <>
          {rows.length === 0 ? (
            <EmptyState
              icon={<AlertTriangle className="h-10 w-10" />}
              title={`${instructorName} holds no forms`}
              description="If the worksheet lists a serial anyway, enter it below."
            />
          ) : (
            <div className="space-y-3">
              {!issuesDirectly && (
                <p className="text-xs text-tx-muted">
                  Forms you record as Issued are sent to an owner or admin to approve. Voids are recorded straight away.
                </p>
              )}
              {rows.map((r) => (
                <WorksheetRow key={r.ref.serialNumber} row={r} instructorName={instructorName} onChange={(p) => update(r.ref.serialNumber, p)} />
              ))}
            </div>
          )}

          <AnotherSerial
            existing={rows.map((r) => r.ref.serialNumber)}
            instructorId={instructorId}
            onAdd={(row) => setRows((prev) => [...prev, row])}
          />

          {mutation.isError && (
            <div role="alert" className="rounded-md bg-status-danger-bg p-3">
              <p className="text-sm text-status-danger-text">
                {apiErrorCode(mutation.error) === SERIAL_CHANGED
                  ? 'Someone else changed one of these forms a moment ago. The list was refreshed - check it and save again.'
                  : apiErrorMessage(mutation.error, 'Could not record the worksheet. Nothing was saved.')}
              </p>
            </div>
          )}
          <div className="flex justify-end">
            <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={toRecord.length === 0}>
              Record worksheet
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

function summarize(results: WorksheetResult[]): string {
  const n = (s: WorksheetResult['status']) => results.filter((r) => r.status === s).length;
  const parts = [
    n('issued') && `${n('issued')} issued`,
    n('sent_for_approval') && `${n('sent_for_approval')} sent for approval`,
    n('voided') && `${n('voided')} voided`,
    n('unchanged') && `${n('unchanged')} still with the instructor`,
  ].filter(Boolean);
  return parts.join(', ') || 'nothing changed';
}

const OUTCOMES: { value: WorksheetOutcome; label: string }[] = [
  { value: 'issued', label: 'Issued' },
  { value: 'voided', label: 'Voided' },
  { value: 'still_with_instructor', label: 'Still with instructor' },
];

const WorksheetRow: React.FC<{ row: Row; instructorName: string; onChange: (patch: Partial<WorksheetEntry>) => void }> = ({
  row,
  instructorName,
  onChange,
}) => {
  const { entry } = row;
  const serial = row.ref.serialNumber;
  return (
    <fieldset className="rounded-xl border border-edge bg-surface p-4">
      <legend className="sr-only">Form {serial}</legend>
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <p className="font-mono text-sm font-medium text-tx-primary sm:w-32">{serial}</p>
        {row.pendingApproval ? (
          <span className="text-xs text-status-warning-text">Waiting for approval - nothing to record yet.</span>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-2" role="radiogroup" aria-label={`What happened to ${serial}`}>
            {OUTCOMES.filter((o) => !(row.extra && o.value === 'still_with_instructor')).map((o) => (
              <label key={o.value} className="flex items-center gap-1.5 text-sm text-tx-secondary">
                <input
                  type="radio"
                  name={`outcome-${serial}`}
                  value={o.value}
                  checked={entry.outcome === o.value}
                  onChange={() => onChange({ outcome: o.value })}
                  className="h-4 w-4"
                />
                {o.label}
              </label>
            ))}
          </div>
        )}
      </div>
      {row.extra && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-status-warning-text">
          <AlertTriangle className="h-3.5 w-3.5" />
          Not assigned to {instructorName}: <StateChip state={row.extra.state} />
          {row.extra.holderName && <span>({row.extra.holderName})</span>}
        </div>
      )}
      {!row.pendingApproval && entry.outcome === 'issued' && <IssuedFields serial={serial} entry={entry} onChange={onChange} />}
      {!row.pendingApproval && entry.outcome === 'voided' && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor={`void-reason-${serial}`} className="block text-xs font-medium text-tx-secondary mb-1">
              Reason (required)
            </label>
            <input
              id={`void-reason-${serial}`}
              value={entry.voidReason ?? ''}
              onChange={(e) => onChange({ voidReason: e.target.value || null })}
              placeholder="Wrote wrong date, torn..."
              className={inputClass}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-tx-secondary sm:mt-6">
            <input
              type="checkbox"
              checked={entry.spoiledReturned}
              onChange={(e) => onChange({ spoiledReturned: e.target.checked })}
              className="h-4 w-4"
            />
            Spoiled form returned to the office
          </label>
        </div>
      )}
    </fieldset>
  );
};

/** Issued: pick the student; DOB / permit come from their record (read-only); hours warn, never block. */
const IssuedFields: React.FC<{ serial: string; entry: WorksheetEntry; onChange: (patch: Partial<WorksheetEntry>) => void }> = ({
  serial,
  entry,
  onChange,
}) => {
  const [term, setTerm] = React.useState('');
  const [studentName, setStudentName] = React.useState('');
  const search = useQuery({
    queryKey: ['search', 'people', term],
    queryFn: () => searchApi.people(term),
    enabled: term.trim().length >= 2 && !entry.studentId,
  });
  const students = (search.data?.data ?? []).filter((p) => p.type === 'student' && !p.archivedAt).slice(0, 8);
  const btw = useQuery({
    queryKey: ['certificate-stock', 'student-btw', entry.studentId],
    queryFn: () => certificateStockApi.studentBtw(entry.studentId as string),
    enabled: !!entry.studentId,
  });
  const open = (btw.data?.enrollments ?? []).filter((e) => e.completed && !e.hasIssuedCertificate);
  const chosen = btw.data?.enrollments.find((e) => e.enrollmentId === entry.enrollmentId) ?? (open.length === 1 ? open[0] : null);
  const incomplete = btw.data && open.length === 0;

  return (
    <div className="mt-3 space-y-3">
      {!entry.studentId ? (
        <div className="max-w-md">
          <label htmlFor={`student-search-${serial}`} className="block text-xs font-medium text-tx-secondary mb-1">
            Student
          </label>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-tx-muted" />
            <input
              id={`student-search-${serial}`}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Type a name..."
              className={`${inputClass} pl-9`}
            />
          </div>
          {students.length > 0 && (
            <ul className="mt-1 rounded-lg border border-edge bg-surface divide-y divide-edge">
              {students.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm text-tx-primary hover:bg-surface2"
                    onClick={() => {
                      setStudentName(p.name);
                      onChange({ studentId: p.id, enrollmentId: null, recordMatchesWorksheet: false });
                    }}
                  >
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium text-tx-primary">{btw.data?.studentName ?? studentName}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setTerm('');
              onChange({ studentId: null, enrollmentId: null, recordMatchesWorksheet: false });
            }}
          >
            Change
          </Button>
        </div>
      )}

      {entry.studentId && btw.isLoading && <LoadingSpinner />}
      {btw.data && (
        <>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-surface2 p-3 text-sm">
            <div>
              <dt className="text-xs text-tx-muted">Date of birth (record)</dt>
              <dd className="text-tx-primary">{btw.data.dateOfBirth ? formatCalendarDate(btw.data.dateOfBirth) : <span className="text-status-danger-text">Missing</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-tx-muted">Permit number (record)</dt>
              <dd className="text-tx-primary">{btw.data.permitNumber ?? <span className="text-status-warning-text">Not on file</span>}</dd>
            </div>
            <div>
              <dt className="text-xs text-tx-muted">BTW hours</dt>
              <dd className="text-tx-primary">
                {chosen ? `${chosen.hoursCompleted} of ${chosen.hoursRequired ?? '?'}` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-tx-muted">Training</dt>
              <dd className="text-tx-primary">{chosen ? (chosen.completed ? 'Complete' : 'Not complete') : incomplete ? 'Not complete' : '—'}</dd>
            </div>
          </dl>
          {chosen?.underRequired && (
            <p className="flex items-center gap-1.5 text-xs text-status-warning-text">
              <AlertTriangle className="h-3.5 w-3.5" />
              Completed hours are under the {chosen.hoursRequired} required. Check before issuing.
            </p>
          )}
          {incomplete && (
            <p className="text-xs text-status-danger-text">
              This student has no completed behind-the-wheel training without a certificate. Mark the training complete first.
            </p>
          )}
          {open.length > 1 && (
            <div className="max-w-xs">
              <label htmlFor={`enrollment-${serial}`} className="block text-xs font-medium text-tx-secondary mb-1">
                Which training
              </label>
              <select
                id={`enrollment-${serial}`}
                value={entry.enrollmentId ?? ''}
                onChange={(e) => onChange({ enrollmentId: e.target.value || null })}
                className={inputClass}
              >
                <option value="">Choose...</option>
                {open.map((e) => (
                  <option key={e.enrollmentId} value={e.enrollmentId}>
                    Completed {e.completionDate ? formatCalendarDate(e.completionDate) : ''} · {e.hoursCompleted} h
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`issue-date-${serial}`} className="block text-xs font-medium text-tx-secondary mb-1">
                Completion date on the worksheet
              </label>
              <input
                id={`issue-date-${serial}`}
                type="date"
                value={entry.issueDate ?? ''}
                onChange={(e) => onChange({ issueDate: e.target.value || null })}
                className={inputClass}
              />
            </div>
            <label className="flex items-start gap-2 text-sm text-tx-secondary sm:mt-6">
              <input
                type="checkbox"
                checked={entry.recordMatchesWorksheet}
                onChange={(e) => onChange({ recordMatchesWorksheet: e.target.checked })}
                className="mt-0.5 h-4 w-4"
              />
              The date of birth and permit number on the worksheet match the student record
            </label>
          </div>
        </>
      )}
    </div>
  );
};

/** "Enter another serial": warn when not this instructor's; block when already used. */
const AnotherSerial: React.FC<{ existing: string[]; instructorId: string; onAdd: (row: Row) => void }> = ({ existing, instructorId, onAdd }) => {
  const [serial, setSerial] = React.useState('');
  const [confirming, setConfirming] = React.useState<Row | null>(null);
  const lookup = useMutation({
    mutationFn: () => certificateStockApi.lookup(serial),
    onSuccess: (s) => {
      const row: Row = {
        ref: { serialNumber: s.serialNumber, expectedVersion: s.expectedVersion },
        extra: s.state === 'with_instructor' && s.instructorId === instructorId ? null : { state: s.state, holderName: s.instructorName },
        pendingApproval: s.pendingApproval,
        entry: newWorksheetEntry(s, { outcome: 'issued' }),
      };
      if (row.extra) setConfirming(row);
      else {
        onAdd(row);
        setSerial('');
      }
    },
  });
  const blocked =
    lookup.data &&
    (lookup.data.formType !== 'DL_400D'
      ? `${lookup.data.serialNumber} is a ${lookup.data.formType.replace('_', ' ')} form; only DL 400D forms are on worksheets.`
      : !['in_office', 'with_instructor'].includes(lookup.data.state)
        ? `${lookup.data.serialNumber} is already ${inSentence(lookup.data.stateLabel)}. It can't be recorded again.`
        : lookup.data.pendingApproval
          ? `${lookup.data.serialNumber} has a certificate waiting for approval.`
          : null);

  return (
    <div className="rounded-xl border border-edge bg-surface p-4 space-y-3">
      <form
        className="flex flex-col sm:flex-row sm:items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setConfirming(null);
          if (existing.includes(serial.trim().toUpperCase())) return;
          lookup.mutate();
        }}
      >
        <div className="flex-1 max-w-xs">
          <label htmlFor="another-serial" className="block text-xs font-medium text-tx-secondary mb-1">
            Enter another serial
          </label>
          <input id="another-serial" value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="CS7210001" className={`${inputClass} font-mono`} />
        </div>
        <Button type="submit" variant="secondary" size="sm" loading={lookup.isPending} disabled={!serial.trim()}>
          Look up
        </Button>
      </form>
      {lookup.isError && <p className="text-sm text-status-danger-text">{apiErrorMessage(lookup.error, 'That serial is not in stock.')}</p>}
      {blocked && <p className="text-sm text-status-danger-text">{blocked}</p>}
      {confirming && !blocked && (
        <div className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 space-y-2">
          <p className="text-sm text-status-warning-text">
            {confirming.ref.serialNumber} is not assigned to this instructor
            {confirming.extra?.holderName ? ` (it is with ${confirming.extra.holderName})` : ' (it is in the office)'}. Check the serial on the worksheet.
          </p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              onAdd({ ...confirming, entry: { ...confirming.entry, confirmNotAssigned: true } });
              setConfirming(null);
              setSerial('');
            }}
          >
            It&apos;s correct - add it
          </Button>
        </div>
      )}
    </div>
  );
};
