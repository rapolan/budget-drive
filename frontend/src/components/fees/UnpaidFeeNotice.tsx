import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import { Button } from '@/components/common';
import { useAuth } from '@/contexts/AuthContext';
import { paymentLeavesFees } from '@/utils/lessonFees';
import { MarkFeesPaidDialog } from './MarkFeesPaidDialog';

interface UnpaidFeeNoticeProps {
  studentId: string;
  /** "Diego" */
  firstName: string;
  studentName: string;
  onSeeFee: () => void;
  /** Gets the focus when the fee was cleared and the button is gone. */
  fallbackRef: React.RefObject<HTMLElement | null>;
}

const SEES_FEES = ['owner', 'admin', 'staff', 'viewer'];
const MARKS_FEES = ['owner', 'admin', 'staff'];

/**
 * In Record Payment: an unpaid fee isn't cleared by the payment (docs/ARCHITECTURE.md §72).
 * "See fee" opens the fee's own window over this one, so nothing typed is lost.
 */
export const UnpaidFeeNotice: React.FC<UnpaidFeeNoticeProps> = ({ studentId, firstName, studentName, onSeeFee, fallbackRef }) => {
  const role = useAuth().user?.role ?? '';
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ['fee-flags', 'student', studentId],
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
    enabled: SEES_FEES.includes(role),
  });
  const fees = (SEES_FEES.includes(role) && data?.data) || [];

  return (
    <>
      {fees.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-status-warning-border bg-status-warning-bg px-4 py-3">
          <p role="status" className="min-w-0 flex-1 basis-48 text-sm text-status-warning-text [overflow-wrap:anywhere]">{paymentLeavesFees(firstName, fees)}</p>
          {MARKS_FEES.includes(role) && (
            <Button
              variant="secondary"
              onClick={() => {
                onSeeFee();
                setOpen(true);
              }}
            >
              {fees.length === 1 ? 'See fee' : 'See fees'}
            </Button>
          )}
        </div>
      )}
      {open && <MarkFeesPaidDialog studentId={studentId} studentName={studentName} onClose={() => setOpen(false)} fallbackRef={fallbackRef} />}
    </>
  );
};
