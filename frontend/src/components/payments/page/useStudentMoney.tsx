import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { studentsApi } from '@/api';
import { ToastContainer } from '@/components/common';
import { useToast } from '@/hooks/useToast';
import { logProblem } from '@/utils/logProblem';
import { PaymentHistoryModal } from '../PaymentHistoryModal';
import { PaymentModal } from '../PaymentModal';

/**
 * Take a payment and a student's payments, for every list of the page. A row
 * only knows the id: the student is asked for when one of the two opens, so the
 * amounts in it are of now.
 */
export function useStudentMoney() {
  const navigate = useNavigate();
  const { toasts, error: toastError, removeToast } = useToast();
  const [open, setOpen] = useState<{ what: 'pay' | 'history'; id: string | null } | null>(null);
  const id = open?.id ?? null;
  const { data, isError, error } = useQuery({
    queryKey: ['students', 'for-payments', id],
    queryFn: () => studentsApi.getById(id!),
    enabled: id !== null,
  });
  const student = (id !== null && data?.data?.id === id && data.data) || null;
  const failed = id !== null && isError && !student;
  const say = useRef(toastError);
  say.current = toastError;
  useEffect(() => {
    if (!failed) return;
    logProblem('Failed to load the student of a payment row:', error);
    say.current('Could not load this student', 'Please try again.');
    setOpen(null);
  }, [failed, error]);

  const close = () => setOpen(null);
  return {
    /** Without a student the form asks who it is for. */
    take: (studentId: string | null) => setOpen({ what: 'pay', id: studentId }),
    history: (studentId: string) => setOpen({ what: 'history', id: studentId }),
    openStudent: (studentId: string) => navigate(`/students/${studentId}`),
    windows: (
      <>
        {open?.what === 'pay' && (id === null || student) && <PaymentModal isOpen onClose={close} student={student} />}
        {open?.what === 'history' && student && (
          <PaymentHistoryModal
            isOpen
            onClose={close}
            student={student}
            onRecordPayment={() => setOpen({ what: 'pay', id: student.id })}
            onViewStudentRecord={(studentId) => navigate(`/students/${studentId}`)}
          />
        )}
        <ToastContainer toasts={toasts} onClose={removeToast} />
      </>
    ) as React.ReactNode,
  };
}
export type StudentMoney = ReturnType<typeof useStudentMoney>;
