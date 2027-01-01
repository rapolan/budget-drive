import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowPage, WindowProblem } from '@/components/common/GlassWindow';
import type { useLeaving } from '@/hooks/useLeaving';

/**
 * The window of a form of useEditForm (docs/ARCHITECTURE.md §112). The ways out are the
 * form's own (`leaving`), and so is its place in the history: it is one window with
 * several pages, and the phone's Back goes back over those first.
 */
export const PanelShell: React.FC<{
  label: string;
  leaving: ReturnType<typeof useLeaving>;
  /** Something typed on one of its pages isn't saved. */
  dirty: boolean;
  saving: boolean;
  /** Its places in the history, when what opened it hasn't given it one. */
  places?: React.ReactNode;
  fallbackRef: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}> = ({ label, leaving: { close, stepBack, question }, dirty, saving, places, fallbackRef, children }) => (
  <GlassWindow
    title={label}
    pages
    form={{ label, unsaved: dirty, saving, close, escape: stepBack, fallbackRef, around: (content) => <>{places}{content}{question}</> }}
  >
    {children}
  </GlassWindow>
);

interface PanelFormProps {
  title: string;
  /** Whose it is. */
  of: string;
  formRef: React.RefObject<HTMLFormElement>;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
  /** Shows the way back to the panel's first page. */
  onBack?: () => void;
  saving: boolean;
  /** null: nothing to save on this page. */
  save?: string | null;
  problem?: string;
  /** Under another page of the panel; what was typed stays. */
  hidden?: boolean;
  /** On <WindowCard>s. */
  children: React.ReactNode;
}

/** One page of the panel: its name, the fields that scroll, and the buttons that never do. */
export const PanelForm: React.FC<PanelFormProps> = ({ title, of, formRef, onSubmit, onCancel, onBack, saving, save = 'Save', problem, hidden, children }) => (
  <WindowPage
    title={title}
    line={of}
    formRef={formRef}
    onSubmit={onSubmit}
    back={onBack && { label: 'Back to contact and address', onBack }}
    hidden={hidden}
    footer={
      <>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        {save !== null && <Button type="submit" loading={saving}>{save}</Button>}
      </>
    }
  >
    {children}
    {problem && <WindowProblem>{problem}</WindowProblem>}
  </WindowPage>
);
