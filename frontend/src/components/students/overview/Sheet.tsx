import React from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { FocusTrap } from '@/components/home/FocusTrap';

/** A small panel over the page: from the bottom on a phone, in the middle from 1024px up. */
export const Sheet: React.FC<{
  title: string;
  /** Whose it is, under the title. */
  of?: string;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}> = ({ title, of, onClose, fallbackRef, children }) => {
  return (
    <div data-modal className="fixed inset-0 z-50 flex items-end justify-center lg:items-center lg:p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} data-testid="sheet-backdrop" />
      <FocusTrap
        label={title}
        onEscape={onClose}
        fallbackRef={fallbackRef}
        className="frame-sheet relative max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface px-5 pt-4 shadow-[0_-12px_32px_rgba(11,18,32,0.14)] supports-[height:100dvh]:max-h-[90dvh] lg:rounded-[26px] lg:!pb-5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 pt-2">
            <h2 className="break-words text-xl font-semibold leading-7 text-tx-primary">{title}</h2>
            {of && <p className="break-words text-sm leading-5 text-tx-secondary [overflow-wrap:anywhere]">{of}</p>}
          </div>
          <Button variant="ghost" aria-label="Close" onClick={onClose} className="-mr-2 !w-11 shrink-0 !px-0">
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
        {children}
      </FocusTrap>
    </div>
  );
};
