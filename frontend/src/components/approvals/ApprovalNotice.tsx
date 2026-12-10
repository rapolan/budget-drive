import React from 'react';
import { ShieldCheck } from 'lucide-react';

/**
 * The line every "request" dialog shows (§73): what happens when it is
 * sent - nothing, until an owner or admin approves it.
 */
export const ApprovalNotice: React.FC<{ what?: string }> = ({ what = 'this' }) => (
  <div className="flex items-start gap-2 rounded-lg bg-status-info-bg p-3" role="note">
    <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" aria-hidden="true" />
    <p className="text-sm text-tx-secondary">
      An owner or admin approves {what} before anything changes. You can follow it under <strong>Approvals</strong>.
    </p>
  </div>
);
