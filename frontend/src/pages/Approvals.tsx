import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck } from 'lucide-react';
import { approvalsApi } from '@/api';
import {
  APPROVAL_TYPE_LABELS,
  RECORD_CHANGED,
  type ApprovalRequest,
  type ApprovalView,
  type RecordChangedMeta,
} from '@/api/approvals';
import { BackButton, Button, EmptyState, LoadingSpinner, PageHeader } from '@/components/common';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { formatMoney } from '@/utils/moneyFormat';
import { formatShortDate } from '@/utils/timeFormat';
import { apiErrorCode, apiErrorMessage, apiErrorMeta } from '@/utils/apiErrorMessage';
import { owedTo } from '@/utils/feeFlagLabels';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { ADJUSTMENT_REASON_LABELS } from '@/utils/adjustmentReasons';
import { WRITE_OFF_REASONS } from '@/utils/closeOutReasons';
import type { AdjustmentReasonCode } from '@/types';

/**
 * Approvals (docs/ARCHITECTURE.md §73).
 *   - Owner/admin: "Waiting for approval" (approve, or decline with a
 *     reason), "My requests" and "Decided".
 *   - Staff: "My requests" (their own, with status). When the owner has
 *     turned on "Staff can issue certificates", staff also see prepared
 *     certificates waiting under "Waiting for approval".
 * The server decides who may do what; this page only hides what a role
 * can't use. Approving re-reads the record: if it changed since the
 * request, the server refuses (RECORD_CHANGED) and this page shows both
 * versions until the approver confirms the current one.
 */

type Tab = { view: ApprovalView; label: string };

export const ApprovalsPage: React.FC = () => {
  const { user } = useAuth();
  const { settings } = useTenant();
  const isOwnerAdmin = user?.role === 'owner' || user?.role === 'admin';
  const staffMayDecide = user?.role === 'staff' && settings?.staffCanIssueCertificates === true;

  const tabs: Tab[] = isOwnerAdmin
    ? [
        { view: 'waiting', label: 'Waiting for approval' },
        { view: 'mine', label: 'My requests' },
        { view: 'decided', label: 'Decided' },
      ]
    : staffMayDecide
      ? [
          { view: 'mine', label: 'My requests' },
          { view: 'waiting', label: 'Certificates to approve' },
        ]
      : [{ view: 'mine', label: 'My requests' }];

  const [view, setView] = useState<ApprovalView>(tabs[0].view);
  const canDecide = view === 'waiting';

  const { data: requests = [], isLoading } = useQuery({
    queryKey: ['approvals', 'list', view],
    queryFn: () => approvalsApi.list(view),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        back={<BackButton to="/" />}
        title="Approvals"
        subtitle={
          isOwnerAdmin
            ? 'Requests from staff. Nothing changes until you approve; declining needs a reason.'
            : 'What you have asked for, and what was decided. Nothing changes until an owner or admin approves.'
        }
      />

      {tabs.length > 1 && (
        <div role="tablist" aria-label="Approvals" className="flex flex-wrap gap-2 border-b border-edge pb-2">
          {tabs.map((t) => (
            <Button
              key={t.view}
              role="tab"
              aria-selected={view === t.view}
              size="sm"
              variant={view === t.view ? 'primary' : 'ghost'}
              onClick={() => setView(t.view)}
            >
              {t.label}
            </Button>
          ))}
        </div>
      )}

      {isLoading && (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      )}

      {!isLoading && requests.length === 0 && (
        <EmptyState
          icon={<ClipboardCheck className="h-10 w-10" />}
          title={view === 'waiting' ? 'Nothing waiting' : 'No requests'}
          description={
            view === 'waiting'
              ? 'There is nothing to approve right now.'
              : view === 'mine'
                ? 'Requests you make from a student or payment show here with their status.'
                : 'Approved and declined requests show here.'
          }
        />
      )}

      {!isLoading && requests.length > 0 && (
        <ul className="space-y-3">
          {requests.map((r) => (
            <li key={r.id}>
              <ApprovalCard request={r} canDecide={canDecide} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

const STATUS_CLASSES: Record<ApprovalRequest['status'], string> = {
  pending: 'text-status-warning-text bg-status-warning-bg border-status-warning-border',
  approved: 'text-status-success-text bg-status-success-bg border-status-success-border',
  declined: 'text-status-danger-text bg-status-danger-bg border-status-danger-border',
};
const STATUS_LABELS: Record<ApprovalRequest['status'], string> = {
  pending: 'Waiting',
  approved: 'Approved',
  declined: 'Declined',
};

interface ApprovalCardProps {
  request: ApprovalRequest;
  canDecide: boolean;
}

export const ApprovalCard: React.FC<ApprovalCardProps> = ({ request: r, canDecide }) => {
  const queryClient = useQueryClient();
  const [declining, setDeclining] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [changed, setChanged] = useState<RecordChangedMeta | null>(null);

  const invalidate = () => {
    // A decision can change payments, balances, fees and certificates.
    refreshFeeViews(queryClient);
    queryClient.invalidateQueries({ queryKey: ['certificates'] });
  };

  const approve = useMutation({
    mutationFn: (confirmHash: string | null) => approvalsApi.approve(r.id, confirmHash),
    onSuccess: () => {
      setChanged(null);
      invalidate();
    },
    onError: (err) => {
      if (apiErrorCode(err) === RECORD_CHANGED) {
        setChanged(apiErrorMeta<RecordChangedMeta>(err) ?? null);
      }
    },
  });

  const decline = useMutation({
    mutationFn: () => approvalsApi.decline(r.id, declineReason.trim()),
    onSuccess: () => {
      setDeclining(false);
      invalidate();
    },
  });

  const busy = approve.isPending || decline.isPending;
  const error = approve.error ?? decline.error;
  const showError = error && apiErrorCode(error) !== RECORD_CHANGED;

  return (
    <article className="page-card p-4 space-y-3" aria-label={APPROVAL_TYPE_LABELS[r.requestType]}>
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-tx-primary">
            {APPROVAL_TYPE_LABELS[r.requestType]}
            {r.amount !== null && ` - ${formatMoney(r.amount)}`}
            {r.owedToName && `, ${owedTo([r.owedToName])}`}
          </p>
          {r.studentName && <p className="text-sm text-tx-secondary truncate">{r.studentName}</p>}
          <p className="text-xs text-tx-muted">
            Asked by {r.requestedByName ?? 'someone'} on {formatShortDate(r.requestedOn)}
          </p>
        </div>
        <span
          className={`self-start text-xs font-medium border px-2 py-0.5 rounded-full ${STATUS_CLASSES[r.status]}`}
        >
          {STATUS_LABELS[r.status]}
        </span>
      </div>

      {(r.note || r.reasonCode) && (
        <p className="text-sm text-tx-secondary break-words">
          <span className="text-tx-muted">Reason: </span>
          {[reasonLabel(r), r.note].filter(Boolean).join(' - ')}
        </p>
      )}

      {r.status !== 'pending' && (
        <p className="text-xs text-tx-muted">
          {STATUS_LABELS[r.status]} by {r.decidedByName ?? 'someone'}
          {r.decidedOn && ` on ${formatShortDate(r.decidedOn)}`}
          {r.reconfirmed && ' (record had changed; confirmed again)'}
          {r.decisionReason && ` - ${r.decisionReason}`}
        </p>
      )}

      {changed && <RecordChangedCompare meta={changed} />}

      {canDecide && r.status === 'pending' && !declining && (
        <div className="flex flex-wrap gap-2">
          {changed ? (
            <Button size="sm" variant="primary" loading={approve.isPending} disabled={busy} onClick={() => approve.mutate(changed.currentHash)}>
              Approve as it is now
            </Button>
          ) : (
            <Button size="sm" variant="primary" loading={approve.isPending} disabled={busy} onClick={() => approve.mutate(null)}>
              Approve
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setDeclining(true);
              setDeclineReason('');
            }}
          >
            Decline
          </Button>
        </div>
      )}

      {declining && (
        <div className="space-y-2 border-t border-edge pt-3">
          <label htmlFor={`decline-${r.id}`} className="block text-xs font-medium text-tx-secondary">
            Why are you declining? (the requester sees this)
          </label>
          <input
            id={`decline-${r.id}`}
            type="text"
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface"
          />
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDeclining(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              loading={decline.isPending}
              disabled={!declineReason.trim() || busy}
              onClick={() => decline.mutate()}
            >
              Decline request
            </Button>
          </div>
        </div>
      )}

      {showError && (
        <p role="alert" className="text-sm text-status-danger-text">
          {apiErrorMessage(error, 'Something went wrong. Nothing was changed.')}
        </p>
      )}
    </article>
  );
};

/** The reason as the dialogs label it, never the stored code. */
function reasonLabel(r: ApprovalRequest): string | null {
  if (!r.reasonCode) return null;
  if (r.requestType === 'write_off') {
    return WRITE_OFF_REASONS.find((w) => w.value === r.reasonCode)?.label ?? r.reasonCode;
  }
  return ADJUSTMENT_REASON_LABELS[r.reasonCode as AdjustmentReasonCode] ?? r.reasonCode.replace(/_/g, ' ');
}

/** Flatten a snapshot to "a.b" -> printable value, for the side-by-side. */
function flatten(value: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      flatten(v, prefix ? `${prefix}.${k}` : k, out);
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => flatten(v, `${prefix}[${i + 1}]`, out));
  } else {
    out[prefix] = value === null || value === undefined ? '-' : String(value);
  }
  return out;
}

function humanize(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\./g, ' > ')
    .replace(/^./, (c) => c.toUpperCase());
}

const RecordChangedCompare: React.FC<{ meta: RecordChangedMeta }> = ({ meta }) => {
  const before = flatten(meta.requested);
  const now = flatten(meta.current);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]);
  return (
    <div role="alert" className="rounded-lg border border-status-warning-border bg-status-warning-bg p-3 space-y-2">
      <p className="text-sm font-medium text-status-warning-text">
        This record changed after the request was made. Check the current version before approving.
      </p>
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-tx-muted">
              <th className="py-1 pr-3 font-medium">What</th>
              <th className="py-1 pr-3 font-medium">When asked</th>
              <th className="py-1 font-medium">Now</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-t border-status-warning-border">
                <td className="py-1 pr-3 text-tx-secondary">{humanize(k)}</td>
                <td className="py-1 pr-3 text-tx-primary break-all">{before[k] ?? '-'}</td>
                <td className="py-1 text-tx-primary break-all">{now[k] ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
