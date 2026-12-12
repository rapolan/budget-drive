import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { certificateStockApi } from '@/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';

/**
 * Dashboard flag (docs/ARCHITECTURE.md §74): certificate forms held by an
 * instructor for more than 45 school days. Office and viewer only (the
 * route refuses instructors), and only for a school with certificates on.
 * Renders nothing when no form is overdue.
 */
export const HeldTooLongAlert: React.FC = () => {
  const { user } = useAuth();
  const { settings } = useTenant();
  const role = user?.role;
  const allowed = role === 'owner' || role === 'admin' || role === 'staff' || role === 'viewer';
  const enabled = allowed && settings?.enableCertificates === true;
  const { data } = useQuery({
    queryKey: ['certificate-stock', 'held-too-long'],
    queryFn: () => certificateStockApi.heldTooLong(),
    enabled,
  });
  if (!enabled || !data || data.count === 0) return null;
  const who = data.instructors.map((i) => `${i.instructorName} (${i.count})`).join(', ');
  const href = role === 'viewer' ? '/certificate-stock' : '/certificates?section=stock';
  return (
    <div role="alert" className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-status-warning-border bg-status-warning-bg p-4">
      <AlertTriangle className="h-5 w-5 flex-shrink-0 text-status-warning-text" />
      <p className="flex-1 text-sm text-status-warning-text">
        {data.count} certificate form{data.count === 1 ? ' has' : 's have'} been with an instructor for more than {data.days} days: {who}.
      </p>
      <Link to={href} className="text-sm font-medium text-primary hover:underline whitespace-nowrap">
        View stock →
      </Link>
    </div>
  );
};
