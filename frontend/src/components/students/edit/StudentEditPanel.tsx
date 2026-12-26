import React from 'react';
import type { OverviewStudent } from '@/api/students';
import type { Student } from '@/types';
import { ContactPanel } from './ContactPanel';
import { NotesPanel } from './NotesPanel';
import { PermitPanel } from './PermitPanel';
import type { Held } from '@/hooks/useLeaving';

export type EditPart = 'contact' | 'permit' | 'notes';

export interface PanelProps extends Held {
  /** As the page has them now; it can be read again while the panel is open. */
  student: Student | OverviewStudent;
  today: string;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Saved: what to say about it. The panel is done. */
  onSaved: (words: string) => void;
}

const PANELS: Record<EditPart, React.FC<PanelProps & { addGuardian?: boolean }>> = { contact: ContactPanel, permit: PermitPanel, notes: NotesPanel };

/** One part of a student's record, beside the page (docs/ARCHITECTURE.md §112). */
export const StudentEditPanel: React.FC<PanelProps & { part: EditPart; addGuardian?: boolean }> = ({ part, ...props }) => {
  const Panel = PANELS[part];
  return <Panel {...props} />;
};
