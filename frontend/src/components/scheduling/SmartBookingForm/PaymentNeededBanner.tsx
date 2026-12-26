import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Student } from '@/types';
import { enrollmentsApi, feeFlagsApi } from '@/api';
import { Button } from '@/components/common';
import { PaymentModal } from '@/components/payments/PaymentModal';
import { formatMoney } from '@/utils/moneyFormat';
import { WRAP } from './parts';

/** Never stops a booking: a fee is a flag on the student, and is collected separately. */
export const UnpaidFeeNote: React.FC<{ studentId: string }> = ({ studentId }) => {
  const { data } = useQuery({
    queryKey: ['fee-flags', 'student', studentId],
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
  });
  const flags = data?.data || [];
  if (flags.length === 0) return null;
  const total = flags.reduce((sum, f) => sum + Number(f.amount), 0);
  return (
    <div className={`page-card px-4 py-3 text-sm leading-[19px] text-tx-secondary ${WRAP}`}>
      <p className="text-[15px] font-semibold leading-5 text-tx-primary">
        {flags.length === 1 ? 'Unpaid fee' : `${flags.length} unpaid fees`}, {formatMoney(total)}
      </p>
      Collected separately. You can still book.
    </div>
  );
};

/**
 * Whether the lesson is paid, from the read-only GET /enrollments/:id/payment-status.
 * A reminder only: booking is never stopped by it, not even for a first lesson.
 * Nothing at all without a program, or when what was paid covers the lesson. The
 * form doesn't use it when a lesson is moved.
 */
export const PaymentNeededBanner: React.FC<{ student: Student; lessonCost: number }> = ({ student, lessonCost }) => {
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const enrollmentId = student.activeEnrollment?.id;

  const { data, refetch } = useQuery({
    queryKey: ['payment-status', enrollmentId, lessonCost],
    queryFn: () => enrollmentsApi.getPaymentStatus(enrollmentId!, lessonCost),
    enabled: Boolean(enrollmentId) && lessonCost > 0,
  });
  const paymentStatus = data?.data;
  if (!enrollmentId || !paymentStatus) return null;

  if (paymentStatus.hasPaymentArrangement) {
    return (
      <div className={`page-card px-4 py-3 text-sm leading-[19px] text-tx-secondary ${WRAP}`}>
        <p className="text-[15px] font-semibold leading-5 text-tx-primary">Payment arrangement on file</p>
        No payment is needed to book.
      </div>
    );
  }
  if (paymentStatus.covered && !isPaymentModalOpen) return null;

  return (
    <>
      <div className="page-card flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5 pl-4 pr-2.5">
        <div className={`text-sm leading-[19px] text-tx-secondary ${WRAP}`}>
          <p className="text-[15px] font-semibold leading-5 text-tx-primary">Not paid yet</p>
          You can still book it.
        </div>
        <Button variant="secondary" className="!font-semibold !text-tx-primary" onClick={() => setIsPaymentModalOpen(true)}>Take a payment</Button>
      </div>
      <PaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => {
          setIsPaymentModalOpen(false);
          // Whether something was paid or not: it asks again either way.
          refetch();
        }}
        student={student}
      />
    </>
  );
};
