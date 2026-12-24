import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Handshake } from 'lucide-react';
import { Student } from '@/types';
import { enrollmentsApi } from '@/api';
import { Button } from '@/components/common';
import { PaymentModal } from '@/components/payments/PaymentModal';

interface PaymentNeededBannerProps {
  student: Student;
  lessonCost: number;
}

/**
 * "Payment needed" REMINDER (payment-reminder-only) - shown in
 * ConfirmStep before submit, via the same read-only
 * GET /enrollments/:id/payment-status the check is built on. Purely
 * informational: booking a lesson is NEVER blocked by payment, so "Book
 * lesson" stays enabled regardless of this banner's state, for every
 * booking including a student's very first lesson. Omitted entirely (not
 * rendered) when: there's no active enrollment to check, the enrollment's
 * payments already cover the lesson, or this is a reschedule (ConfirmStep
 * never renders this for `isReschedule` - skipping on reschedule is
 * enforced by the CALLER not mounting this component, not by any logic
 * inside it).
 */
export const PaymentNeededBanner: React.FC<PaymentNeededBannerProps> = ({ student, lessonCost }) => {
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const enrollmentId = student.activeEnrollment?.id;

  const { data, refetch } = useQuery({
    queryKey: ['payment-status', enrollmentId, lessonCost],
    queryFn: () => enrollmentsApi.getPaymentStatus(enrollmentId!, lessonCost),
    enabled: Boolean(enrollmentId) && lessonCost > 0,
  });

  if (!enrollmentId) return null;

  const paymentStatus = data?.data;
  if (!paymentStatus) return null;

  if (paymentStatus.hasPaymentArrangement) {
    return (
      <div className="flex items-start gap-2 p-3 bg-status-info-bg border border-status-info-border rounded-lg">
        <Handshake className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
        <div className="text-sm text-status-info-text">
          Payment arrangement on file. No payment is needed to book.
        </div>
      </div>
    );
  }

  if (paymentStatus.covered) return null;

  return (
    <>
      <div className="flex items-start gap-3 p-4 bg-status-warning-bg border border-status-warning-border rounded-lg">
        <AlertTriangle className="h-5 w-5 text-status-warning-text mt-0.5 flex-shrink-0" />
        <div className="flex-1">
          <h4 className="text-sm font-semibold text-status-warning-text">Payment needed</h4>
          <p className="mt-1 text-sm text-status-warning-text">
            No payment recorded yet for this lesson. You can still book it.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setIsPaymentModalOpen(true)}
          className="flex-shrink-0"
        >
          Record payment
        </Button>
      </div>

      <PaymentModal
        isOpen={isPaymentModalOpen}
        onClose={() => {
          setIsPaymentModalOpen(false);
          // Re-run the check whether the payment was actually saved or
          // the modal was just cancelled - cheap, idempotent, and the
          // only way to clear the banner without PaymentModal needing its
          // own "did it save" signal threaded back out.
          refetch();
        }}
        student={student}
      />
    </>
  );
};
