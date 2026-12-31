import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ScanLine, Search } from 'lucide-react';
import { certificateStockApi, instructorsApi, searchApi } from '@/api';
import {
  SERIAL_CHANGED,
  STUDENT_CHANGE_FIELDS,
  inSentence,
  newWorksheetEntry,
  studentChangesFrom,
  studentRecordValues,
  type SerialRef,
  type StudentChangeField,
  type WorksheetEntry,
  type WorksheetOutcome,
  type WorksheetResult,
} from '@/api/certificateStock';
import { Button, EmptyState, LoadingSpinner } from '@/components/common';
import { apiErrorCode, apiErrorMessage, apiErrorMeta } from '@/utils/apiErrorMessage';
import { formatCalendarDate } from '@/utils/timeFormat';
import { hoursWords } from '@/utils/drivingHours';
import { formatHours } from '@/utils/formatHours';
import { StateChip } from './CertificateStockSection';
import type { StockState, StudentBtwEnrollment } from '@/api/certificateStock';

/**
 * Record from worksheet (docs/ARCHITECTURE.md §74). The office picks the
 * instructor, sees the DL 400D forms they hold, and records what the
 * worksheet says happened to each: Issued (to which student, on which
 * day), Voided (why, and whether the spoiled form came back), or Still
 * with instructor. Everything is saved together or not at all.
 *
 * Issued goes through the existing certificate path on the server. The
 * date of birth and permit details shown are read from the student RECORD.
 * A blank one can be filled, and a filled one corrected with Edit; only
 * the changed values are sent, and the server saves them on the student
 * (the student page's own rules) before recording the certificates, in the
 * same transaction. The office ticks that the details, as edited, match the
 * worksheet. Staff without "Staff can issue certificates" send issued forms
 * for approval; voids are recorded directly (owner decision).
 *
 * A refused save names the form it came from (meta.serialNumber): the
 * error shows on that form, and everything typed stays.
 */

/** "4 hours here, 2 at Golden State Driving School", for a student who came with hours (§123). */
const hoursBySchool = ({ hoursCompleted, otherSchools }: StudentBtwEnrollment): string =>
  [`${hoursWords(hoursCompleted)} here`, ...otherSchools.map((s) => `${formatHours(s.hours)} at ${s.schoolName}`)].join(', ');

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
        rows
          .filter((r) => !r.pendingApproval)
          // Student details only ever travel with a form recorded as Issued.
          .map((r) => (r.entry.outcome === 'issued' ? r.entry : { ...r.entry, studentChanges: null }))
      ),
    onSuccess: (res) => {
      setResults(res.data?.results ?? []);
      // Includes each student's details and hours summary (student-btw).
      queryClient.invalidateQueries({ queryKey: ['certificate-stock'] });
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
    },
    onError: (err) => {
      // A refusal can mean that a student's training changed meanwhile (withdrawn, reopened).
      queryClient.invalidateQueries({ queryKey: ['certificate-stock', 'student-btw'] });
      if (apiErrorCode(err) === SERIAL_CHANGED) queryClient.invalidateQueries({ queryKey: ['certificate-stock', 'held', instructorId] });
    },
  });

  const toRecord = rows.filter((r) => !r.pendingApproval && (r.entry.outcome !== 'still_with_instructor' || r.extra));
  const instructorName = instructors.find((i) => i.id === instructorId)?.fullName ?? '';

  // A refusal tied to one form shows on that form; anything else above the button.
  const errorSerial = mutation.isError ? apiErrorMeta<{ serialNumber?: string }>(mutation.error)?.serialNumber : undefined;
  const errorOnForm = errorSerial && rows.some((r) => r.ref.serialNumber === errorSerial) ? errorSerial : null;
  const errorText = mutation.isError
    ? apiErrorCode(mutation.error) === SERIAL_CHANGED
      ? 'Someone else changed one of these forms a moment ago. The list was refreshed - check it and save again.'
      : apiErrorMessage(mutation.error, 'Could not record the worksheet. Nothing was saved.')
    : '';
  const formErrorMessage = errorOnForm ? errorText.replace(`${errorOnForm}: `, '').trim() : '';
  const formErrorText = errorOnForm ? `${formErrorMessage}${/[.!?]$/.test(formErrorMessage) ? '' : '.'} Nothing was saved.` : '';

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
                <WorksheetRow
                  key={r.ref.serialNumber}
                  row={r}
                  instructorName={instructorName}
                  error={errorOnForm === r.ref.serialNumber ? formErrorText : null}
                  onChange={(p) => update(r.ref.serialNumber, p)}
                />
              ))}
            </div>
          )}

          <AnotherSerial
            existing={rows.map((r) => r.ref.serialNumber)}
            instructorId={instructorId}
            onAdd={(row) => setRows((prev) => [...prev, row])}
          />

          {mutation.isError && !errorOnForm && (
            <div role="alert" className="rounded-md bg-status-danger-bg p-3">
              <p className="text-sm text-status-danger-text">{errorText}</p>
            </div>
          )}
          {errorOnForm && (
            <p className="text-sm text-status-danger-text">Nothing was saved. Fix the form marked {errorOnForm} above and record again.</p>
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

const WorksheetRow: React.FC<{
  row: Row;
  instructorName: string;
  error: string | null;
  onChange: (patch: Partial<WorksheetEntry>) => void;
}> = ({ row, instructorName, error, onChange }) => {
  const { entry } = row;
  const serial = row.ref.serialNumber;
  return (
    <fieldset className={`rounded-xl border bg-surface p-4 ${error ? 'border-status-danger-border' : 'border-edge'}`}>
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
      {error && (
        <div role="alert" className="mt-3 flex items-start gap-1.5 rounded-md bg-status-danger-bg p-3 text-sm text-status-danger-text">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          {error}
        </div>
      )}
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
  const open = (btw.data?.enrollments ?? []).filter((e) => e.completed && !e.withdrawn && !e.hasIssuedCertificate);
  const chosen = btw.data?.enrollments.find((e) => e.enrollmentId === entry.enrollmentId) ?? (open.length === 1 ? open[0] : null);
  const incomplete = btw.data && open.length === 0;
  // The only training there is was withdrawn: it can't be marked complete, only reopened.
  const onlyWithdrawn = !!btw.data?.enrollments.length && btw.data.enrollments.every((e) => e.withdrawn);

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
                      onChange({ studentId: p.id, enrollmentId: null, recordMatchesWorksheet: false, studentChanges: null });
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
              onChange({ studentId: null, enrollmentId: null, recordMatchesWorksheet: false, studentChanges: null });
            }}
          >
            Change
          </Button>
        </div>
      )}

      {entry.studentId && btw.isLoading && <LoadingSpinner />}
      {btw.data && (
        <>
          <StudentDetails
            key={btw.data.studentId}
            serial={serial}
            record={studentRecordValues(btw.data)}
            onChange={(studentChanges) => onChange({ studentChanges })}
          />
          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-surface2 p-3 text-sm">
            <div>
              <dt className="text-xs text-tx-muted">BTW hours</dt>
              <dd className="text-tx-primary">
                {chosen && chosen.otherSchools.length > 0 && <span className="block break-words">{hoursBySchool(chosen)}</span>}
                {chosen ? `${formatHours(chosen.hoursTotal)} of ${formatHours(chosen.hoursRequired, '?')}` : '—'}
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
              Completed hours are under the {formatHours(chosen.hoursRequired, '?')} required. Check before issuing.
            </p>
          )}
          {incomplete && (
            <p className="text-xs text-status-danger-text">
              {onlyWithdrawn
                ? 'This program was withdrawn, so no certificate can be issued. Reopen the program first.'
                : 'This student has no completed behind-the-wheel training without a certificate. Mark the training complete first.'}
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
                    Completed {e.completionDate ? formatCalendarDate(e.completionDate) : ''} · {formatHours(e.hoursTotal)} h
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
              The date of birth and permit details on the worksheet match the student record (as edited above)
            </label>
          </div>
        </>
      )}
    </div>
  );
};

/**
 * The student's date of birth and permit details, from the RECORD. Blank:
 * an input. Filled: the value and Edit, which opens an input holding it.
 * Reports only what changed (studentChangesFrom): never an empty value and
 * never the same value again. Saved on the student when the worksheet is
 * recorded.
 */
const StudentDetails: React.FC<{
  serial: string;
  record: Record<StudentChangeField, string | null>;
  onChange: (changes: ReturnType<typeof studentChangesFrom>) => void;
}> = ({ serial, record, onChange }) => {
  const [drafts, setDrafts] = React.useState<Partial<Record<StudentChangeField, string>>>({});
  const [editing, setEditing] = React.useState<Set<StudentChangeField>>(new Set());
  const setDraft = (field: StudentChangeField, value: string) => {
    const next = { ...drafts, [field]: value };
    setDrafts(next);
    onChange(studentChangesFrom(record, next));
  };

  return (
    <div className="rounded-lg bg-surface2 p-3">
      <p className="mb-2 text-xs text-tx-muted">From the student record. Fill in what is missing, or correct it from the worksheet; it is saved on the student.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {STUDENT_CHANGE_FIELDS.map(({ field, label, type }) => {
          const id = `${field}-${serial}`;
          const stored = record[field];
          const open = !stored || editing.has(field);
          return (
            <div key={field}>
              {open ? (
                <>
                  <label htmlFor={id} className="block text-xs font-medium text-tx-secondary mb-1">
                    {label}
                  </label>
                  <input
                    id={id}
                    type={type}
                    value={drafts[field] ?? stored ?? ''}
                    onChange={(e) => setDraft(field, e.target.value)}
                    className={`${inputClass} ${type === 'text' ? 'font-mono' : ''}`}
                  />
                </>
              ) : (
                <>
                  <p className="text-xs font-medium text-tx-secondary mb-1">{label}</p>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-tx-primary">
                    <span className={type === 'text' ? 'font-mono' : ''}>{type === 'date' ? formatCalendarDate(stored) : stored}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit ${label.toLowerCase()}`}
                      onClick={() => setEditing((prev) => new Set(prev).add(field))}
                    >
                      Edit
                    </Button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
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
