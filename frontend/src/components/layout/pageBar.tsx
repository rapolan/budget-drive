import React from 'react';
import { createPortal } from 'react-dom';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import { useTake } from './pageFrame';

/** The top right corner of the page is this page's own. */
export const PageCorner: React.FC = () => {
  useTake('corner');
  return null;
};

/** A page's own bar, where the usual one floats. Not while the keyboard is up. */
export const PageBar: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => {
  const frame = useTake('bar');
  if (useKeyboardOpen()) return null;
  const bar = (
    <div role="group" aria-label={label} className="frame-bar glass absolute z-30 flex min-h-[68px] items-center gap-1 rounded-[34px] p-1.5 print:hidden">
      {children}
    </div>
  );
  if (!frame) return bar;
  return frame.slot && createPortal(bar, frame.slot);
};
