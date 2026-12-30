import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from './GlassWindow';

/** A short question over a page, a panel or a form. X, Escape and Back are the answer that changes nothing. */
export const Ask: React.FC<{
  question: string;
  children?: React.ReactNode;
  no: string;
  yes: string;
  /** Yes can be put right again later: its button isn't red. */
  mild?: boolean;
  loading?: boolean;
  problem?: string | null;
  onNo: () => void;
  onYes: () => void;
  fallbackRef?: React.RefObject<HTMLElement | null>;
}> = ({ question, children, no, yes, mild, loading, problem, onNo, onYes, fallbackRef }) => (
  <GlassWindow
    title={question}
    width="sm"
    onClose={onNo}
    saving={loading}
    fallbackRef={fallbackRef}
    footer={
      <>
        <Button variant="secondary" disabled={loading} onClick={onNo}>{no}</Button>
        <Button variant={mild ? 'primary' : 'destructive'} loading={loading} onClick={onYes}>{yes}</Button>
      </>
    }
  >
    {(children || problem) && (
      <>
        {children && <WindowCard>{children}</WindowCard>}
        {problem && <WindowProblem>{problem}</WindowProblem>}
      </>
    )}
  </GlassWindow>
);
