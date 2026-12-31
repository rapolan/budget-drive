import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Award, CheckCircle2, Ban, X, LayoutList, LayoutGrid, Eye } from 'lucide-react';
import { certificatesApi, approvalsApi, certificateStockApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import type { AwaitingCertificateEntry, CertificateLogEntry, DeReadyForIssuanceEntry } from '@/api/certificates';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { Button, EmptyState, LoadingSpinner, ModalShell, PageHeader, Tabs } from '@/components/common';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { TabItem } from '@/components/common';
import { CertificateView } from '@/components/certificates/CertificateView';
import { formatShortDate } from '@/utils/timeFormat';
import { useTenant } from '@/contexts/TenantContext';
import { useAuth } from '@/contexts/AuthContext';
import { useSessionState } from '@/hooks/useSessionState';
import { useSearchParams } from 'react-router-dom';
import type { StockFormType } from '@/api/certificateStock';
import { CertificateStockSection } from '@/components/certificates/stock/CertificateStockSection';
import { stockPermissionsFor } from '@/components/certificates/stock/stockPermissions';
import { WorksheetSection } from '@/components/certificates/stock/WorksheetSection';

// The page's sections (§74): the existing log and worklists, the stock of
// blank forms, and recording an instructor's worksheet.
type Section = 'log' | 'stock' | 'worksheet';
const isSection = (v: string): v is Section => v === 'log' || v === 'stock' || v === 'worksheet';
const SECTION_ITEMS: TabItem<Section>[] = [
  { value: 'log', label: 'Log' },
  { value: 'stock', label: 'Stock' },
  { value: 'worksheet', label: 'Record from worksheet' },
];

type LogViewMode = 'table' | 'cards';
const isLogViewMode = (v: string): v is LogViewMode => v === 'table' || v === 'cards';

type ProgramTab = 'btw' | 'de';
const isProgramTab = (v: string): v is ProgramTab => v === 'btw' || v === 'de';

// The unified log's program-filter buckets - BTW is DL_400D, DE is either
// classroom (DL_400B) or online (DL_400C) delivery. 'all' shows every
// form_type; the log itself never splits into two datasets (item 3).
type LogProgramFilter = 'all' | 'btw' | 'de';
const formTypeMatchesProgram = (formType: string, filter: LogProgramFilter): boolean => {
  if (filter === 'all') return true;
  if (filter === 'btw') return formType === 'DL_400D';
  return formType === 'DL_400B' || formType === 'DL_400C';
};

const PROGRAM_TAB_ITEMS: TabItem<ProgramTab>[] = [
  { value: 'btw', label: 'Behind-the-Wheel' },
  { value: 'de', label: 'Driver Education' },
];

/**
 * Certificate issuance tracking (13 CCR §340.27) for both programs. BTW
 * (DL 400D) is a reconciliation workflow: instructors hand a physical
 * certificate to a student at their final lesson and write the serial on
 * the student's paper record sheet; sheets come back to the admin, who
 * works the BTW worklist to enter each serial against the enrollment it
 * belongs to. DE (DL 400B classroom / DL 400C online) is immediate
 * issuance: a student surfaces the moment their cohort completes (or they
 * complete online), and the admin issues right then - see the Driver
 * Education tab's worklist. Both programs share ONE certificates table,
 * ONE issued/void log (filterable by program, never split), and the same
 * digital certificate view and void-handling flow.
 */
export const CertificatesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { settings } = useTenant();
  // §73: owner/admin issue. Staff PREPARE (the form is checked and sent to
  // an owner/admin to approve and issue) - unless the owner turned on
  // "Staff can issue certificates", when staff issue directly (logged).
  // Voiding an issued certificate, and recording a blank void, stay
  // owner/admin; staff may ask for a void.
  const isOwnerAdmin = user?.role === 'owner' || user?.role === 'admin';
  const isStaff = user?.role === 'staff';
  const canIssue = isOwnerAdmin || (isStaff && settings?.staffCanIssueCertificates === true);
  const canPrepare = isStaff && !canIssue;
  const [voidingCertificate, setVoidingCertificate] = React.useState<CertificateLogEntry | null>(null);
  // ?section=stock (the Dashboard's held-too-long alert) opens that section.
  const [searchParams] = useSearchParams();
  const linkedSection = searchParams.get('section');
  const [section, setSection] = useSessionState<Section>('certificates-section', 'log', isSection);
  React.useEffect(() => {
    if (linkedSection && isSection(linkedSection)) setSection(linkedSection);
  }, [linkedSection, setSection]);

  // Open requests, to mark rows already sent for review (staff: their
  // own; owner/admin: what is waiting for them).
  const { data: openRequests = [] } = useQuery({
    queryKey: ['approvals', 'list', isOwnerAdmin ? 'waiting' : 'mine'],
    queryFn: () => approvalsApi.list(isOwnerAdmin ? 'waiting' : 'mine'),
    enabled: isOwnerAdmin || isStaff,
  });
  const pendingIssue = React.useMemo(
    () => new Set(openRequests.filter((r) => r.status === 'pending' && r.requestType === 'certificate_issue').map((r) => r.subjectId)),
    [openRequests]
  );
  const pendingVoid = React.useMemo(
    () => new Set(openRequests.filter((r) => r.status === 'pending' && r.requestType === 'certificate_void').map((r) => r.subjectId)),
    [openRequests]
  );
  const [isVoiding, setIsVoiding] = React.useState(false);
  const [programTab, setProgramTab] = useSessionState<ProgramTab>('certificates-program-tab', 'btw', isProgramTab);
  // Instructor filter for the worklist - NOT a date filter (item 1). Sheets
  // arrive on no fixed schedule, so the admin needs to narrow by whose
  // stack of paper they're holding, not by when students finished.
  const [worklistInstructorId, setWorklistInstructorId] = React.useState<string>('all');

  const { data: worklistData, isLoading: worklistLoading } = useQuery({
    queryKey: ['certificates', 'worklist'],
    queryFn: () => certificatesApi.getWorklist(),
    enabled: programTab === 'btw',
  });
  const { data: deWorklistData, isLoading: deWorklistLoading } = useQuery({
    queryKey: ['certificates', 'de-worklist'],
    queryFn: () => certificatesApi.getDeWorklist(),
    enabled: programTab === 'de',
  });
  const { data: countsData } = useQuery({
    queryKey: ['certificates', 'counts'],
    queryFn: () => certificatesApi.getCounts(),
  });

  const btwRows = useOpenRow<AwaitingCertificateEntry>(worklistData?.data);
  const deRows = useOpenRow<DeReadyForIssuanceEntry>(deWorklistData?.data);
  const worklist = btwRows.rows;
  const deWorklist = deRows.rows;
  const counts = countsData?.data || { issued: 0, void: 0 };

  // Only instructors who actually have an awaiting student - never list one
  // with nothing pending, per item 1's explicit requirement.
  const worklistInstructors = React.useMemo(() => {
    const byId = new Map<string, string>();
    for (const entry of worklist) {
      if (entry.suggestedInstructorId && entry.suggestedInstructorName) {
        byId.set(entry.suggestedInstructorId, entry.suggestedInstructorName);
      }
    }
    return Array.from(byId.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [worklist]);

  const filteredWorklist = React.useMemo(() => {
    if (worklistInstructorId === 'all') return worklist;
    return worklist.filter((entry) => entry.suggestedInstructorId === worklistInstructorId);
  }, [worklist, worklistInstructorId]);

  const activeWorklistInstructorName = worklistInstructors.find((i) => i.id === worklistInstructorId)?.name ?? null;

  // Same instructor-filter pattern for the DE worklist.
  const [deWorklistInstructorId, setDeWorklistInstructorId] = React.useState<string>('all');

  const deWorklistInstructors = React.useMemo(() => {
    const byId = new Map<string, string>();
    for (const entry of deWorklist) {
      if (entry.suggestedInstructorId && entry.suggestedInstructorName) {
        byId.set(entry.suggestedInstructorId, entry.suggestedInstructorName);
      }
    }
    return Array.from(byId.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [deWorklist]);

  const filteredDeWorklist = React.useMemo(() => {
    if (deWorklistInstructorId === 'all') return deWorklist;
    return deWorklist.filter((entry) => entry.suggestedInstructorId === deWorklistInstructorId);
  }, [deWorklist, deWorklistInstructorId]);

  const activeDeWorklistInstructorName =
    deWorklistInstructors.find((i) => i.id === deWorklistInstructorId)?.name ?? null;

  // Issued log - same instructor-filter pattern as the worklist (item 2),
  // plus a table/card view toggle (item 3), plus a program filter (item 3:
  // ONE unified log, filterable by program - never a data split).
  const [logInstructorId, setLogInstructorId] = React.useState<string>('all');
  const [logProgramFilter, setLogProgramFilter] = useSessionState<LogProgramFilter>(
    'certificates-log-program-filter',
    'all',
    (v): v is LogProgramFilter => v === 'all' || v === 'btw' || v === 'de'
  );
  const [logViewMode, setLogViewMode] = useSessionState<LogViewMode>(
    'certificates-log-view-mode',
    'table',
    isLogViewMode
  );

  const { data: logData, isLoading: logLoading } = useQuery({
    queryKey: ['certificates', 'log'],
    queryFn: () => certificatesApi.getLog(),
  });

  const log: CertificateLogEntry[] = React.useMemo(() => logData?.data || [], [logData]);

  // Only instructors who actually appear on an issued record - a void has
  // no instructor by construction, so it never contributes an option here.
  const logInstructors = React.useMemo(() => {
    const byId = new Map<string, string>();
    for (const entry of log) {
      if (entry.instructorId && entry.instructorName) {
        byId.set(entry.instructorId, entry.instructorName);
      }
    }
    return Array.from(byId.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [log]);

  // A void record isn't attributable to an instructor (recordVoid never
  // sets issued_by_instructor_id) - it shows under "All" and disappears
  // once a specific instructor is selected, same as it would if an
  // instructor asked "show only what I issued." The program filter applies
  // alongside it - both are view filters over the one unified log.
  const filteredLog = React.useMemo(() => {
    return log.filter((entry) => {
      if (logInstructorId !== 'all' && entry.instructorId !== logInstructorId) return false;
      if (!formTypeMatchesProgram(entry.formType, logProgramFilter)) return false;
      return true;
    });
  }, [log, logInstructorId, logProgramFilter]);

  const activeLogInstructorName = logInstructors.find((i) => i.id === logInstructorId)?.name ?? null;

  // The digital certificate view - only issued records have a document to
  // show (a void was never handed to a student, see getCertificateDetail).
  const [viewingCertificateId, setViewingCertificateId] = React.useState<string | null>(null);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['certificates', 'worklist'] });
    queryClient.invalidateQueries({ queryKey: ['certificates', 'de-worklist'] });
    queryClient.invalidateQueries({ queryKey: ['certificates', 'log'] });
    queryClient.invalidateQueries({ queryKey: ['certificates', 'counts'] });
    queryClient.invalidateQueries({ queryKey: ['approvals'] });
  };

  // Staff "Prepare for review": nothing is recorded until an owner/admin
  // approves; the server re-checks hours, lessons, dates and the serial.
  const prepare = (
    enrollmentId: string,
    mode: 'record' | 'complete_and_issue',
    data: { serialNumber: string; issueDate: string; issuedByInstructorId?: string | null }
  ) =>
    approvalsApi.create(
      newApprovalRequest('certificate_issue', enrollmentId, {
        details: {
          serialNumber: data.serialNumber,
          issueDate: data.issueDate,
          issuedByInstructorId: data.issuedByInstructorId ?? null,
          mode,
        },
      })
    );

  const closeRow = () => {
    btwRows.close();
    deRows.close();
  };

  const recordMutation = useMutation({
    mutationFn: async ({ enrollmentId, serialNumber, issueDate, issuedByInstructorId }: {
      enrollmentId: string;
      serialNumber: string;
      issueDate: string;
      issuedByInstructorId?: string | null;
    }): Promise<unknown> =>
      canPrepare
        ? prepare(enrollmentId, 'record', { serialNumber, issueDate, issuedByInstructorId })
        : certificatesApi.record(enrollmentId, { serialNumber, issueDate, issuedByInstructorId }),
    onSuccess: () => {
      invalidate();
      closeRow();
    },
    // Refused: the record is not what the list says (withdrawn, already issued).
    onError: invalidate,
  });

  // Classroom DE's combined action - marks the enrollment complete and
  // records the certificate atomically, in one request (item 2).
  const completeAndIssueMutation = useMutation({
    mutationFn: async ({ enrollmentId, serialNumber, issueDate, issuedByInstructorId }: {
      enrollmentId: string;
      serialNumber: string;
      issueDate: string;
      issuedByInstructorId?: string | null;
    }): Promise<unknown> =>
      canPrepare
        ? prepare(enrollmentId, 'complete_and_issue', { serialNumber, issueDate, issuedByInstructorId })
        : certificatesApi.completeAndIssueDeCertificate(enrollmentId, { serialNumber, issueDate, issuedByInstructorId }),
    onSuccess: () => {
      invalidate();
      closeRow();
    },
    // Refused: the record is not what the list says (withdrawn, already issued).
    onError: invalidate,
  });

  // Of the row it is about, and of the last try only.
  const refusalOf = (enrollmentId: string): string | null => {
    const refused = [recordMutation, completeAndIssueMutation].find((m) => m.isError && m.variables.enrollmentId === enrollmentId);
    return refused ? apiErrorMessage(refused.error, 'Could not record certificate - check the serial number.') : null;
  };
  const clearRefusals = () => {
    for (const m of [recordMutation, completeAndIssueMutation]) if (m.isError) m.reset();
  };

  const voidMutation = useMutation({
    mutationFn: ({ serialNumber, voidReason, issueDate }: { serialNumber: string; voidReason: string; issueDate: string }) =>
      certificatesApi.recordVoid({ serialNumber, voidReason, issueDate }),
    onSuccess: () => {
      invalidate();
      setIsVoiding(false);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Certificates"
        subtitle={
          programTab === 'btw'
            ? 'Record certificate serials from returned paper sheets, and log any voided, lost, or stolen certificate.'
            : 'Issue Driver Education certificates as cohorts and online students complete, and log any voided, lost, or stolen certificate.'
        }
        actions={
          isOwnerAdmin ? (
            <Button variant="secondary" size="sm" onClick={() => setIsVoiding(true)}>
              <Ban className="h-4 w-4" />
              Record void
            </Button>
          ) : (
            <p className="text-xs text-tx-secondary sm:max-w-xs">
              {canPrepare
                ? 'You prepare certificates; an owner or admin approves and issues them.'
                : 'You can issue certificates. Voiding is done by an owner or admin.'}
            </p>
          )
        }
      />

      <Tabs items={SECTION_ITEMS} activeValue={section} onChange={setSection} aria-label="Certificates section" />

      {section === 'stock' && <CertificateStockSection permissions={stockPermissionsFor(user?.role)} />}
      {section === 'worksheet' && <WorksheetSection issuesDirectly={canIssue} />}

      {section === 'log' && (
      <>
      <Tabs items={PROGRAM_TAB_ITEMS} activeValue={programTab} onChange={setProgramTab} aria-label="Program" />

      <div className="grid grid-cols-2 gap-4 max-w-md">
        <div className="page-card p-4">
          <div className="flex items-center gap-2 text-status-success-text">
            <CheckCircle2 className="h-4 w-4" />
            <span className="text-xs font-medium">Issued</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-tx-primary">{counts.issued}</p>
        </div>
        <div className="page-card p-4">
          <div className="flex items-center gap-2 text-status-warning-text">
            <Ban className="h-4 w-4" />
            <span className="text-xs font-medium">Void</span>
          </div>
          <p className="mt-1 text-2xl font-bold text-tx-primary">{counts.void}</p>
        </div>
      </div>

      {isOwnerAdmin && isVoiding && (
        <VoidForm
          onCancel={() => setIsVoiding(false)}
          onSubmit={(data) => voidMutation.mutate(data)}
          isPending={voidMutation.isPending}
          error={voidMutation.isError ? 'Could not record void - check the serial number and reason.' : null}
        />
      )}

      {programTab === 'btw' && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <h2 className="text-sm font-semibold text-tx-primary">Awaiting certificate</h2>

            {worklistInstructors.length > 0 && (
              <div className="flex items-center gap-2">
                <label htmlFor="worklist-instructor-filter" className="text-xs font-medium text-tx-secondary">
                  Instructor
                </label>
                <select
                  id="worklist-instructor-filter"
                  value={worklistInstructorId}
                  onChange={(e) => setWorklistInstructorId(e.target.value)}
                  className="px-3 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface"
                >
                  <option value="all">All</option>
                  {worklistInstructors.map((instructor) => (
                    <option key={instructor.id} value={instructor.id}>
                      {instructor.name}
                    </option>
                  ))}
                </select>
                {activeWorklistInstructorName && (
                  <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-info-bg text-status-info-text whitespace-nowrap">
                    Showing: {activeWorklistInstructorName}
                  </span>
                )}
              </div>
            )}
          </div>

          {worklistLoading && (
            <div className="flex justify-center py-12">
              <LoadingSpinner />
            </div>
          )}

          {!worklistLoading && worklist.length === 0 && (
            <EmptyState
              icon={<Award className="h-10 w-10" />}
              title="Nothing awaiting a certificate"
              description="Every completed minor enrollment has a certificate recorded."
            />
          )}

          {!worklistLoading && worklist.length > 0 && filteredWorklist.length === 0 && (
            <EmptyState
              icon={<Award className="h-10 w-10" />}
              title="Nothing awaiting a certificate for this instructor"
              description="Try a different instructor, or switch back to All."
            />
          )}

          {!worklistLoading && filteredWorklist.length > 0 && (
            <div className="page-card divide-y divide-edge overflow-hidden">
              {filteredWorklist.map((entry) => (
                <WorklistRow
                  key={entry.enrollmentId}
                  entry={entry}
                  canIssue={canIssue || canPrepare}
                  prepareOnly={canPrepare}
                  pendingReview={pendingIssue.has(entry.enrollmentId)}
                  isExpanded={btwRows.openId === entry.enrollmentId}
                  onToggle={() => {
                    clearRefusals();
                    btwRows.toggle(entry);
                  }}
                  onRecord={(data) => {
                    clearRefusals();
                    recordMutation.mutate({ enrollmentId: entry.enrollmentId, ...data });
                  }}
                  isPending={recordMutation.isPending}
                  error={refusalOf(entry.enrollmentId)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {programTab === 'de' && (
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <h2 className="text-sm font-semibold text-tx-primary">Ready for issuance</h2>

            {deWorklistInstructors.length > 0 && (
              <div className="flex items-center gap-2">
                <label htmlFor="de-worklist-instructor-filter" className="text-xs font-medium text-tx-secondary">
                  Instructor
                </label>
                <select
                  id="de-worklist-instructor-filter"
                  value={deWorklistInstructorId}
                  onChange={(e) => setDeWorklistInstructorId(e.target.value)}
                  className="px-3 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface"
                >
                  <option value="all">All</option>
                  {deWorklistInstructors.map((instructor) => (
                    <option key={instructor.id} value={instructor.id}>
                      {instructor.name}
                    </option>
                  ))}
                </select>
                {activeDeWorklistInstructorName && (
                  <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-info-bg text-status-info-text whitespace-nowrap">
                    Showing: {activeDeWorklistInstructorName}
                  </span>
                )}
              </div>
            )}
          </div>

          {deWorklistLoading && (
            <div className="flex justify-center py-12">
              <LoadingSpinner />
            </div>
          )}

          {!deWorklistLoading && deWorklist.length === 0 && (
            <EmptyState
              icon={<Award className="h-10 w-10" />}
              title="Nothing ready for issuance"
              description="Completed DE students with no certificate yet, and classroom cohorts that just hit 4/4 attendance, will show up here."
            />
          )}

          {!deWorklistLoading && deWorklist.length > 0 && filteredDeWorklist.length === 0 && (
            <EmptyState
              icon={<Award className="h-10 w-10" />}
              title="Nothing ready for issuance for this instructor"
              description="Try a different instructor, or switch back to All."
            />
          )}

          {!deWorklistLoading && filteredDeWorklist.length > 0 && (
            <div className="page-card divide-y divide-edge overflow-hidden">
              {filteredDeWorklist.map((entry) => (
                <DeWorklistRow
                  key={entry.enrollmentId}
                  entry={entry}
                  canIssue={canIssue || canPrepare}
                  prepareOnly={canPrepare}
                  pendingReview={pendingIssue.has(entry.enrollmentId)}
                  isExpanded={deRows.openId === entry.enrollmentId}
                  onToggle={() => {
                    clearRefusals();
                    deRows.toggle(entry);
                  }}
                  onRecord={(data) => {
                    clearRefusals();
                    recordMutation.mutate({ enrollmentId: entry.enrollmentId, ...data });
                  }}
                  onCompleteAndIssue={(data) => {
                    clearRefusals();
                    completeAndIssueMutation.mutate({ enrollmentId: entry.enrollmentId, ...data });
                  }}
                  isPending={recordMutation.isPending || completeAndIssueMutation.isPending}
                  error={refusalOf(entry.enrollmentId)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="text-sm font-semibold text-tx-primary">Certificate log</h2>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="log-program-filter" className="text-xs font-medium text-tx-secondary">
                Program
              </label>
              <select
                id="log-program-filter"
                value={logProgramFilter}
                onChange={(e) => setLogProgramFilter(e.target.value as LogProgramFilter)}
                className="px-3 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface"
              >
                <option value="all">All</option>
                <option value="btw">Behind-the-Wheel</option>
                <option value="de">Driver Education</option>
              </select>
            </div>

            {logInstructors.length > 0 && (
              <div className="flex items-center gap-2">
                <label htmlFor="log-instructor-filter" className="text-xs font-medium text-tx-secondary">
                  Instructor
                </label>
                <select
                  id="log-instructor-filter"
                  value={logInstructorId}
                  onChange={(e) => setLogInstructorId(e.target.value)}
                  className="px-3 py-1.5 border border-edge-strong rounded-lg text-sm bg-surface"
                >
                  <option value="all">All</option>
                  {logInstructors.map((instructor) => (
                    <option key={instructor.id} value={instructor.id}>
                      {instructor.name}
                    </option>
                  ))}
                </select>
                {activeLogInstructorName && (
                  <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-info-bg text-status-info-text whitespace-nowrap">
                    Showing: {activeLogInstructorName}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center gap-1 border border-edge-strong rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setLogViewMode('table')}
                aria-label="Table view"
                title="Table view"
                className={`p-1.5 rounded-md transition-colors ${logViewMode === 'table' ? 'bg-primary/10 text-primary' : 'text-tx-muted hover:text-tx-secondary'}`}
              >
                <LayoutList className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setLogViewMode('cards')}
                aria-label="Card view"
                title="Card view"
                className={`p-1.5 rounded-md transition-colors ${logViewMode === 'cards' ? 'bg-primary/10 text-primary' : 'text-tx-muted hover:text-tx-secondary'}`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {logLoading && (
          <div className="flex justify-center py-12">
            <LoadingSpinner />
          </div>
        )}

        {!logLoading && log.length === 0 && (
          <EmptyState
            icon={<Award className="h-10 w-10" />}
            title="No certificates recorded yet"
            description="Issued and void certificates will appear here as they're recorded."
          />
        )}

        {!logLoading && log.length > 0 && filteredLog.length === 0 && (
          <EmptyState
            icon={<Award className="h-10 w-10" />}
            title="Nothing recorded for this instructor"
            description="Try a different instructor, or switch back to All. Void records never appear here - they aren't attributable to an instructor."
          />
        )}

        {!logLoading && filteredLog.length > 0 && logViewMode === 'table' && (
          <div className="page-card overflow-hidden overflow-x-auto overscroll-x-contain">
            <table className="w-full">
              <thead className="bg-surface/8">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">Student</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">Serial</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">Issue date</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">Status</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">Instructor</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-tx-secondary">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {filteredLog.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-3 text-sm text-tx-primary">
                      {entry.studentName ?? <span className="text-tx-muted italic">—</span>}
                    </td>
                    <td className="px-4 py-3 text-sm text-tx-primary font-mono">{entry.serialNumber}</td>
                    <td className="px-4 py-3 text-sm text-tx-secondary">{formatShortDate(entry.issueDate.slice(0, 10))}</td>
                    <td className="px-4 py-3">
                      <CertificateStatusBadge status={entry.status} voidReason={entry.voidReason} />
                    </td>
                    <td className="px-4 py-3 text-sm text-tx-secondary">
                      {entry.instructorName ?? <span className="text-tx-muted italic">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {entry.status === 'issued' && (
                          <button
                            type="button"
                            onClick={() => setViewingCertificateId(entry.id)}
                            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
                          >
                            <Eye className="h-4 w-4" />
                            View
                          </button>
                        )}
                        <LogEntryVoidAction
                          entry={entry}
                          canVoid={isOwnerAdmin}
                          canRequestVoid={isStaff}
                          pending={pendingVoid.has(entry.id)}
                          onVoid={() => setVoidingCertificate(entry)}
                        />
                      </div>
                      <CertificateLineage entry={entry} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!logLoading && filteredLog.length > 0 && logViewMode === 'cards' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredLog.map((entry) => (
              <div key={entry.id} className="page-card p-4">
                <div className="flex items-start justify-between gap-2 mb-2">
                  <p className="text-sm font-medium text-tx-primary truncate">
                    {entry.studentName ?? <span className="text-tx-muted italic">Void</span>}
                  </p>
                  <CertificateStatusBadge status={entry.status} voidReason={entry.voidReason} />
                </div>
                <p className="text-xs text-tx-muted font-mono">{entry.serialNumber}</p>
                <p className="text-xs text-tx-muted mt-1">Issued {formatShortDate(entry.issueDate.slice(0, 10))}</p>
                {entry.instructorName && (
                  <p className="text-xs text-tx-muted mt-1">{entry.instructorName}</p>
                )}
                <CertificateLineage entry={entry} />
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  {entry.status === 'issued' && (
                    <button
                      type="button"
                      onClick={() => setViewingCertificateId(entry.id)}
                      className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
                    >
                      <Eye className="h-4 w-4" />
                      View certificate
                    </button>
                  )}
                  <LogEntryVoidAction
                    entry={entry}
                    canVoid={isOwnerAdmin}
                    canRequestVoid={isStaff}
                    pending={pendingVoid.has(entry.id)}
                    onVoid={() => setVoidingCertificate(entry)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {voidingCertificate && (
          <VoidIssuedDialog
            entry={voidingCertificate}
            mode={isOwnerAdmin ? 'direct' : 'request'}
            onClose={() => setVoidingCertificate(null)}
            onDone={() => {
              invalidate();
              setVoidingCertificate(null);
            }}
          />
        )}

        {viewingCertificateId && (
          <CertificateView
            certificateId={viewingCertificateId}
            onClose={() => setViewingCertificateId(null)}
          />
        )}
      </div>
      </>
      )}
    </div>
  );
};

interface CertificateStatusBadgeProps {
  status: 'issued' | 'void';
  voidReason: string | null;
}

const CertificateStatusBadge: React.FC<CertificateStatusBadgeProps> = ({ status, voidReason }) => {
  if (status === 'void') {
    return (
      <span
        className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-warning-bg text-status-warning-text whitespace-nowrap"
        title={voidReason ?? undefined}
      >
        Void
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-success-bg text-status-success-text whitespace-nowrap">
      Issued
    </span>
  );
};

/**
 * The log's void action for an ISSUED certificate (§73): owner/admin
 * "Void" (with an optional reissue in the same step); staff "Request void".
 * A void is never an edit: the old record keeps its serial and reason.
 */
const LogEntryVoidAction: React.FC<{
  entry: CertificateLogEntry;
  canVoid: boolean;
  canRequestVoid: boolean;
  pending: boolean;
  onVoid: () => void;
}> = ({ entry, canVoid, canRequestVoid, pending, onVoid }) => {
  if (entry.status !== 'issued') return null;
  if (pending) return <PendingReviewChip label="Void requested" />;
  if (!canVoid && !canRequestVoid) return null;
  return (
    <Button size="sm" variant="ghost" onClick={onVoid}>
      <Ban className="h-3.5 w-3.5" />
      {canVoid ? 'Void' : 'Request void'}
    </Button>
  );
};

/** "Replaces CS…" / "Replaced by CS…" - the void/reissue pair, by serial. */
const CertificateLineage: React.FC<{ entry: CertificateLogEntry }> = ({ entry }) => {
  if (!entry.reissueOfSerialNumber && !entry.reissuedAsSerialNumber) return null;
  return (
    <p className="mt-1 text-xs text-tx-muted">
      {entry.reissueOfSerialNumber && <>Replaces <span className="font-mono">{entry.reissueOfSerialNumber}</span></>}
      {entry.reissuedAsSerialNumber && <>Replaced by <span className="font-mono">{entry.reissuedAsSerialNumber}</span></>}
    </p>
  );
};

/**
 * Void an issued certificate, optionally issuing its replacement in the
 * same step (a correction is void + reissue, never an edit). Owner/admin
 * act directly; staff send it as a request (nothing changes until approved).
 */
const VoidIssuedDialog: React.FC<{
  entry: CertificateLogEntry;
  mode: 'direct' | 'request';
  onClose: () => void;
  onDone: () => void;
}> = ({ entry, mode, onClose, onDone }) => {
  const isRequest = mode === 'request';
  const { tenantNow } = useTenant();
  const [reason, setReason] = React.useState('');
  const [reissue, setReissue] = React.useState(false);
  const [serialNumber, setSerialNumber] = React.useState('');
  const [issueDate, setIssueDate] = React.useState(() => tenantNow?.today ?? '');
  const [issuedByInstructorId] = React.useState<string | null>(entry.instructorId);

  const mutation = useMutation({
    mutationFn: async () => {
      const replacement = reissue ? { serialNumber: serialNumber.trim(), issueDate, issuedByInstructorId } : null;
      if (isRequest) {
        await approvalsApi.create(
          newApprovalRequest('certificate_void', entry.id, { note: reason.trim(), details: { reissue: replacement } })
        );
        return;
      }
      await certificatesApi.voidIssued(entry.id, { reason: reason.trim(), reissue: replacement });
    },
    onSuccess: onDone,
  });

  const canSubmit = reason.trim().length > 0 && (!reissue || (serialNumber.trim().length > 0 && issueDate.length > 0));

  return (
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">
          {isRequest ? 'Request a certificate void' : 'Void certificate'} <span className="font-mono">{entry.serialNumber}</span>
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close void dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) mutation.mutate();
        }}
        className="px-6 py-5 space-y-4"
      >
        {isRequest && <ApprovalNotice />}
        <p className="text-sm text-tx-secondary">
          {entry.studentName ?? 'This certificate'} - the voided record stays in the log with its serial and your reason.
        </p>
        <div>
          <label htmlFor="void-issued-reason" className="block text-sm font-medium text-tx-secondary mb-1">
            Reason (required)
          </label>
          <input
            id="void-issued-reason"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Misprinted name, wrong date..."
            className="block w-full rounded-lg border border-edge-strong py-2 px-3 bg-surface text-sm"
          />
        </div>
        <div className="flex items-start gap-2">
          <input
            id="void-issued-reissue"
            type="checkbox"
            checked={reissue}
            onChange={(e) => setReissue(e.target.checked)}
            className="mt-1 h-4 w-4"
          />
          <label htmlFor="void-issued-reissue" className="text-sm text-tx-secondary">
            Issue a replacement certificate (a new record with a new serial)
          </label>
        </div>
        {reissue && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="reissue-serial" className="block text-xs font-medium text-tx-secondary mb-1">
                New serial number
              </label>
              <input
                id="reissue-serial"
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
              />
            </div>
            <div>
              <label htmlFor="reissue-date" className="block text-xs font-medium text-tx-secondary mb-1">
                Issue date
              </label>
              <input
                id="reissue-date"
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
              />
            </div>
          </div>
        )}
        {mutation.isError && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">
              {apiErrorMessage(mutation.error, 'Could not void this certificate. Nothing was changed.')}
            </p>
          </div>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={mutation.isPending} disabled={!canSubmit}>
            {isRequest ? 'Ask to void' : reissue ? 'Void & reissue' : 'Void'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};

const PendingReviewChip: React.FC<{ label?: string }> = ({ label = 'Waiting for approval' }) => (
  <span className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold bg-status-warning-bg text-status-warning-text whitespace-nowrap">
    {label}
  </span>
);

/**
 * The rows of a worklist, and which one is open. The open row stays where it
 * was until it is closed, also when the list was loaded again without it: after
 * a refusal ("This program was withdrawn...") the person can read why.
 */
function useOpenRow<T extends { enrollmentId: string }>(loaded: T[] | undefined) {
  const [open, setOpen] = React.useState<{ row: T; index: number } | null>(null);
  const rows = React.useMemo(() => {
    const list = loaded ?? [];
    if (!open || !loaded || list.some((r) => r.enrollmentId === open.row.enrollmentId)) return list;
    return [...list.slice(0, open.index), open.row, ...list.slice(open.index)];
  }, [loaded, open]);
  const openId = open?.row.enrollmentId ?? null;
  return {
    rows,
    openId,
    toggle: (row: T) => setOpen(openId === row.enrollmentId ? null : { row, index: rows.indexOf(row) }),
    close: () => setOpen(null),
  };
}

interface WorklistRowTopProps {
  name: string;
  /** The line under the name. */
  line: string;
  pendingReview: boolean;
  /** What the button says while the form is closed; none when nothing can be done here. */
  action: string | null;
  isExpanded: boolean;
  onToggle: () => void;
}

/** One row of a worklist: the student opens and closes the form, and so does the button beside them. */
const WorklistRowTop: React.FC<WorklistRowTopProps> = ({ name, line, pendingReview, action, isExpanded, onToggle }) => (
  <div className="w-full flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={action ? isExpanded : undefined}
      className="w-full min-w-0 sm:w-auto sm:flex-1 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-left"
    >
      <span className="block flex-1 min-w-0">
        <span className="block text-sm font-medium text-tx-primary truncate">{name}</span>
        <span className="block text-xs text-tx-muted truncate">{line}</span>
      </span>
      {pendingReview && <PendingReviewChip />}
    </button>
    {action && (
      <Button variant="secondary" size="sm" aria-expanded={isExpanded} onClick={onToggle}>
        <Award className="h-3.5 w-3.5" />
        {isExpanded ? 'Cancel' : action}
      </Button>
    )}
  </div>
);

interface WorklistRowProps {
  entry: AwaitingCertificateEntry;
  // Owner/admin (and staff when the school allows it) issue; other staff
  // prepare for review (prepareOnly, §73).
  canIssue: boolean;
  prepareOnly?: boolean;
  // A prepared certificate is waiting for an owner/admin.
  pendingReview?: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onRecord: (data: { serialNumber: string; issueDate: string; issuedByInstructorId?: string | null }) => void;
  isPending: boolean;
  error: string | null;
}

const WorklistRow: React.FC<WorklistRowProps> = ({ entry, canIssue: canAct, prepareOnly = false, pendingReview = false, isExpanded, onToggle, onRecord, isPending, error }) => {
  // Staff whose certificate is already waiting can't send a second one.
  const canIssue = canAct && !(prepareOnly && pendingReview);
  const [serialNumber, setSerialNumber] = React.useState('');
  // completedAt is already the school's day (YYYY-MM-DD) - used exactly as sent.
  const [issueDate, setIssueDate] = React.useState(entry.completedAt ?? '');
  const [issuedByInstructorId, setIssuedByInstructorId] = React.useState(entry.suggestedInstructorId ?? '');

  return (
    <div className="px-5 py-3">
      <WorklistRowTop
        name={entry.studentName}
        line={`${entry.completedAt ? `Completed ${formatShortDate(entry.completedAt)}` : 'Completed'}${entry.suggestedInstructorName ? ` - ${entry.suggestedInstructorName}` : ''}`}
        pendingReview={pendingReview}
        action={canIssue ? (prepareOnly ? 'Prepare for review' : 'Record certificate') : null}
        isExpanded={isExpanded}
        onToggle={onToggle}
      />

      {canIssue && isExpanded && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRecord({ serialNumber, issueDate, issuedByInstructorId: issuedByInstructorId || null });
          }}
          className="mt-3 pt-3 border-t border-edge grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`serial-${entry.enrollmentId}`}>
              Serial number
            </label>
            <input
              id={`serial-${entry.enrollmentId}`}
              type="text"
              required
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
              placeholder="CS7218767"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`issue-date-${entry.enrollmentId}`}>
              Issue date
            </label>
            <input
              id={`issue-date-${entry.enrollmentId}`}
              type="date"
              required
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`instructor-${entry.enrollmentId}`}>
              Issuing instructor ID
            </label>
            <input
              id={`instructor-${entry.enrollmentId}`}
              type="text"
              value={issuedByInstructorId}
              onChange={(e) => setIssuedByInstructorId(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
          </div>
          <div className="sm:col-span-3 flex items-center gap-3">
            <Button type="submit" size="sm" disabled={isPending || !serialNumber || !issueDate}>
              {isPending ? (prepareOnly ? 'Sending...' : 'Recording...') : prepareOnly ? 'Send for review' : 'Record'}
            </Button>
            {error && <p className="text-xs text-status-danger-text">{error}</p>}
          </div>
        </form>
      )}
    </div>
  );
};

interface DeWorklistRowProps {
  entry: DeReadyForIssuanceEntry;
  canIssue: boolean;
  prepareOnly?: boolean;
  pendingReview?: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onRecord: (data: { serialNumber: string; issueDate: string; issuedByInstructorId?: string | null }) => void;
  onCompleteAndIssue: (data: { serialNumber: string; issueDate: string; issuedByInstructorId?: string | null }) => void;
  isPending: boolean;
  error: string | null;
}

// A DE worklist entry is either 'attendance_complete' (classroom, 4/4
// days, not yet marked complete - the combined "Complete & issue"
// action) or 'completed' (already completed, no cert yet - the plain
// record-certificate form, same as BTW). Same expandable-row shell as
// WorklistRow, different action per readyReason.
const DeWorklistRow: React.FC<DeWorklistRowProps> = ({
  entry,
  canIssue: canAct,
  prepareOnly = false,
  pendingReview = false,
  isExpanded,
  onToggle,
  onRecord,
  onCompleteAndIssue,
  isPending,
  error,
}) => {
  const [serialNumber, setSerialNumber] = React.useState('');
  // readyAt is already the school's day (YYYY-MM-DD) - used exactly as sent.
  const [issueDate, setIssueDate] = React.useState(entry.readyAt ?? '');
  const [issuedByInstructorId, setIssuedByInstructorId] = React.useState(entry.suggestedInstructorId ?? '');

  const canIssue = canAct && !(prepareOnly && pendingReview);
  const isCombinedAction = entry.readyReason === 'attendance_complete';
  const deliveryLabel = entry.deDeliveryMode === 'classroom' ? 'Classroom' : 'Online';

  return (
    <div className="px-5 py-3">
      <WorklistRowTop
        name={entry.studentName}
        line={[
          deliveryLabel,
          entry.cohortName,
          `${isCombinedAction ? '4/4 days attended' : 'Completed'}${entry.readyAt ? ` ${formatShortDate(entry.readyAt)}` : ''}`,
          entry.suggestedInstructorName,
        ].filter(Boolean).join(' - ')}
        pendingReview={pendingReview}
        action={canIssue ? (prepareOnly ? 'Prepare for review' : isCombinedAction ? 'Complete & issue certificate' : 'Record certificate') : null}
        isExpanded={isExpanded}
        onToggle={onToggle}
      />

      {canIssue && isExpanded && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = { serialNumber, issueDate, issuedByInstructorId: issuedByInstructorId || null };
            if (isCombinedAction) {
              onCompleteAndIssue(data);
            } else {
              onRecord(data);
            }
          }}
          className="mt-3 pt-3 border-t border-edge grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`de-serial-${entry.enrollmentId}`}>
              Serial number
            </label>
            <input
              id={`de-serial-${entry.enrollmentId}`}
              type="text"
              required
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
              placeholder="CS7218767"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
            <NextFromStock
              formType={entry.deDeliveryMode === 'classroom' ? 'DL_400B' : 'DL_400C'}
              current={serialNumber}
              onUse={setSerialNumber}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`de-issue-date-${entry.enrollmentId}`}>
              Issue date
            </label>
            <input
              id={`de-issue-date-${entry.enrollmentId}`}
              type="date"
              required
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor={`de-instructor-${entry.enrollmentId}`}>
              Issuing instructor ID
            </label>
            <input
              id={`de-instructor-${entry.enrollmentId}`}
              type="text"
              value={issuedByInstructorId}
              onChange={(e) => setIssuedByInstructorId(e.target.value)}
              placeholder="Optional"
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
            />
          </div>
          <div className="sm:col-span-3 flex items-center gap-3">
            <Button type="submit" size="sm" disabled={isPending || !serialNumber || !issueDate}>
              {isPending ? (prepareOnly ? 'Sending...' : 'Recording...') : prepareOnly ? 'Send for review' : isCombinedAction ? 'Complete & issue' : 'Record'}
            </Button>
            {error && <p className="text-xs text-status-danger-text">{error}</p>}
          </div>
        </form>
      )}
    </div>
  );
};

/**
 * Classroom issue (§74): DL 400B / 400C forms stay in the office, so the
 * next unused one in stock is suggested. With no stock of that form type
 * entered yet, the serial is typed as before.
 */
const NextFromStock: React.FC<{ formType: StockFormType; current: string; onUse: (serial: string) => void }> = ({
  formType,
  current,
  onUse,
}) => {
  const { data, isLoading } = useQuery({
    queryKey: ['certificate-stock', 'next', formType, 1],
    queryFn: () => certificateStockApi.next(formType, 1),
  });
  if (isLoading) return null;
  const next = data?.[0];
  if (!next) {
    return <p className="mt-1 text-xs text-tx-muted">No {formType.replace('_', ' ')} stock entered - type the serial.</p>;
  }
  if (current.trim().toUpperCase() === next.serialNumber) {
    return <p className="mt-1 text-xs text-tx-muted">Next in office stock.</p>;
  }
  return (
    <button type="button" onClick={() => onUse(next.serialNumber)} className="mt-1 text-xs text-primary hover:underline">
      Use next in stock: <span className="font-mono">{next.serialNumber}</span>
    </button>
  );
};

interface VoidFormProps {
  onCancel: () => void;
  onSubmit: (data: { serialNumber: string; voidReason: string; issueDate: string }) => void;
  isPending: boolean;
  error: string | null;
}

const VoidForm: React.FC<VoidFormProps> = ({ onCancel, onSubmit, isPending, error }) => {
  const [serialNumber, setSerialNumber] = React.useState('');
  const [voidReason, setVoidReason] = React.useState('');
  // Default to the SCHOOL's today (tenantNow.today), never the browser's UTC
  // date - `new Date().toISOString()` already reads tomorrow after ~4-5pm in
  // every US zone (fix/date-display, ARCHITECTURE section 62). If tenantNow
  // hasn't loaded when the form opens, the field fills in once it does,
  // unless the admin has already typed a date.
  const { tenantNow } = useTenant();
  const schoolToday = tenantNow?.today;
  const [issueDate, setIssueDate] = React.useState(() => schoolToday ?? '');
  React.useEffect(() => {
    if (schoolToday) setIssueDate((current) => current || schoolToday);
  }, [schoolToday]);

  return (
    <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-4">
      <div className="flex items-start justify-between gap-2 mb-3">
        <p className="text-sm font-medium text-status-warning-text">
          Record a spoiled, lost, or stolen certificate (13 CCR §340.27 / DL 803 accounting)
        </p>
        <button type="button" onClick={onCancel} className="text-status-warning-text hover:opacity-70 flex-shrink-0">
          <X className="h-4 w-4" />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ serialNumber, voidReason, issueDate });
        }}
        className="grid grid-cols-1 sm:grid-cols-3 gap-3"
      >
        <div>
          <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor="void-serial">
            Serial number
          </label>
          <input
            id="void-serial"
            type="text"
            required
            value={serialNumber}
            onChange={(e) => setSerialNumber(e.target.value)}
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor="void-date">
            Date
          </label>
          <input
            id="void-date"
            type="date"
            required
            value={issueDate}
            onChange={(e) => setIssueDate(e.target.value)}
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-tx-secondary mb-1" htmlFor="void-reason">
            Reason
          </label>
          <input
            id="void-reason"
            type="text"
            required
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            placeholder="Damaged, lost, stolen..."
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
          />
        </div>
        <div className="sm:col-span-3 flex items-center gap-3">
          <Button type="submit" variant="secondary" size="sm" disabled={isPending || !serialNumber || !voidReason}>
            {isPending ? 'Recording...' : 'Record void'}
          </Button>
          {error && <p className="text-xs text-status-danger-text">{error}</p>}
        </div>
      </form>
    </div>
  );
};
