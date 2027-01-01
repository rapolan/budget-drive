import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import { Button } from '@/components/common';
import { WindowCard } from '@/components/common/GlassWindow';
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
 * In Take a payment: an unpaid fee isn't cleared by the payment (docs/ARCHITECTURE.md §72).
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
        <WindowCard className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p role="status" className="min-w-0 flex-1 basis-48 font-semibold text-tx-primary [overflow-wrap:anywhere]">{paymentLeavesFees(firstName, fees)}</p>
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
        </WindowCard>
      )}
      {open && <MarkFeesPaidDialog studentId={studentId} studentName={studentName} onClose={() => setOpen(false)} fallbackRef={fallbackRef} />}
    </>
  );
};
