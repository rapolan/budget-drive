import React from 'react';
import { Button } from '@/components/common/Button';
import { FocusTrap } from '@/components/home/FocusTrap';

/** A short question over a panel or a form. Escape is the answer that changes nothing. */
export const Ask: React.FC<{
  question: string;
  children?: React.ReactNode;
  no: string;
  yes: string;
  loading?: boolean;
  onNo: () => void;
  onYes: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
}> = ({ question, children, no, yes, loading, onNo, onYes, fallbackRef }) => (
  <div data-modal className="fixed inset-0 z-[60] flex items-center justify-center p-4">
    <div className="absolute inset-0 bg-black/40" />
    <FocusTrap label={question} onEscape={onNo} fallbackRef={fallbackRef} className="relative max-h-full w-full max-w-sm overflow-y-auto rounded-[26px] bg-surface p-5 shadow-[0_12px_32px_rgba(11,18,32,0.24)]">
      <h2 className="break-words text-xl font-semibold leading-7 text-tx-primary">{question}</h2>
      {children && <div className="mt-2 break-words text-[15px] leading-[21px] text-tx-secondary">{children}</div>}
      <div className="mt-5 flex flex-wrap justify-end gap-2.5">
        <Button variant="secondary" className="!text-tx-primary" onClick={onNo}>{no}</Button>
        <Button variant="destructive" loading={loading} onClick={onYes}>{yes}</Button>
      </div>
    </FocusTrap>
  </div>
);
