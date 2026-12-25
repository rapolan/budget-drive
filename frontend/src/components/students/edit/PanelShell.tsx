import React, { useEffect, useRef } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { FocusTrap } from '@/components/home/FocusTrap';
import { useVisibleArea } from '@/hooks/useVisibleArea';

/** A short question over the panel. Escape is the answer that changes nothing. */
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

/** The panel itself: beside the page from 1024px up, over the whole screen below it. */
export const PanelShell: React.FC<{ label: string; onEscape: () => void; onOutside: () => void; fallbackRef: React.RefObject<HTMLElement | null>; children: React.ReactNode }> = ({ label, onEscape, onOutside, fallbackRef, children }) => {
  const free = useVisibleArea();
  const ref = useRef<HTMLDivElement>(null);
  // The keyboard came up over the box that is typed in.
  useEffect(() => {
    const at = document.activeElement;
    if (free && at instanceof HTMLElement && at !== ref.current && ref.current?.contains(at)) at.scrollIntoView?.({ block: 'nearest' });
  }, [free]);
  return (
    <div data-modal ref={ref} className="fixed inset-0 z-50">
      {/* The focus stays in the panel, also when it doesn't close. */}
      <div className="absolute inset-0 bg-black/40" data-testid="edit-backdrop" onMouseDown={(e) => e.preventDefault()} onClick={onOutside} />
      <FocusTrap
        label={label}
        onEscape={onEscape}
        fallbackRef={fallbackRef}
        style={free && { bottom: free.bottom, ...(free.top > 0 && { top: free.top }) }}
        className="absolute inset-x-0 bottom-0 top-[var(--env-banner-h,0px)] flex flex-col overflow-hidden bg-surface lg:bottom-4 lg:left-auto lg:right-4 lg:top-[calc(16px+var(--env-banner-h,0px))] lg:w-[440px] lg:rounded-[26px] lg:shadow-[0_12px_48px_rgba(11,18,32,0.28)]"
      >
        {children}
      </FocusTrap>
    </div>
  );
};

interface PanelFormProps {
  title: string;
  /** Whose it is. */
  of: string;
  formRef: React.RefObject<HTMLFormElement>;
  onSubmit: (event: React.FormEvent) => void;
  onClose: () => void;
  onCancel: () => void;
  /** Shows the way back to the panel's first page. */
  onBack?: () => void;
  saving: boolean;
  /** null: nothing to save on this page. */
  save?: string | null;
  problem?: string;
  /** Under another page of the panel; what was typed stays. */
  hidden?: boolean;
  children: React.ReactNode;
}

/** One page of the panel: its name, the fields that scroll, and the buttons that never do. */
export const PanelForm: React.FC<PanelFormProps> = ({ title, of, formRef, onSubmit, onClose, onCancel, onBack, saving, save = 'Save', problem, hidden, children }) => (
  <form ref={formRef} onSubmit={onSubmit} noValidate autoComplete="off" hidden={hidden} className={hidden ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
    <div className="flex items-start gap-1 pb-2 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(12px,env(safe-area-inset-right,0px))] pt-[calc(16px+env(safe-area-inset-top,0px))] lg:pl-6 lg:pr-4">
      {onBack && (
        <Button variant="ghost" aria-label="Back to contact and address" onClick={onBack} className="-ml-3 !w-11 shrink-0 !px-0 !text-tx-primary">
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </Button>
      )}
      <div className="min-w-0 flex-1 pt-1">
        <h2 tabIndex={-1} className="break-words rounded text-xl font-semibold leading-7 text-tx-primary focus:outline-none [overflow-wrap:anywhere]">{title}</h2>
        <p className="break-words text-sm leading-5 text-tx-secondary [overflow-wrap:anywhere]">{of}</p>
      </div>
      <Button variant="ghost" aria-label="Close" onClick={onClose} className="!w-11 shrink-0 !px-0 !text-tx-primary">
        <X className="h-5 w-5" aria-hidden="true" />
      </Button>
    </div>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pb-5 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))] pt-2 lg:px-6">{children}</div>
    <div className="frame-sheet border-t border-edge bg-surface pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))] pt-3 lg:px-6 lg:!pb-4">
      {problem && <p data-problem tabIndex={-1} role="alert" className="mb-3 break-words rounded-xl bg-status-danger-bg px-3.5 py-2.5 text-sm font-medium text-status-danger-text focus:outline-none">{problem}</p>}
      <div className="flex justify-end gap-2.5">
        <Button variant="secondary" className="!text-[15px] !font-semibold !text-tx-primary" onClick={onCancel}>Cancel</Button>
        {save !== null && <Button type="submit" loading={saving} className="!px-[18px] !text-[15px] !font-semibold">{save}</Button>}
      </div>
    </div>
  </form>
);
