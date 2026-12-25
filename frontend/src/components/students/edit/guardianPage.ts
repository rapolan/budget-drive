import { useEffect } from 'react';
import type { Student, LinkedGuardian } from '@/types';

/** A page of the contact panel about one guardian, which saves by itself. */
export interface GuardianPageProps {
  student: Pick<Student, 'id' | 'firstName' | 'lastName' | 'fullName'>;
  guardians: LinkedGuardian[] | undefined;
  /** Under 18, or without a birth date. */
  minor: boolean;
  onDirty: (dirty: boolean) => void;
  onSaving: (saving: boolean) => void;
  /** Saved. `stay`: the page stays open. */
  onDone: (words: string, id?: string, stay?: boolean) => void;
  onBack: () => void;
  onClose: () => void;
  fallbackRef: React.RefObject<HTMLElement | null>;
}

/** Tells the panel what it must not lose, and takes the focus when the page opens. */
export function useGuardianPage({ onDirty, onSaving }: Pick<GuardianPageProps, 'onDirty' | 'onSaving'>, dirty: boolean, saving: boolean, formRef: React.RefObject<HTMLFormElement>) {
  useEffect(() => onDirty(dirty), [onDirty, dirty]);
  useEffect(() => onSaving(saving), [onSaving, saving]);
  useEffect(() => () => onSaving(false), [onSaving]);
  useEffect(() => formRef.current?.querySelector<HTMLElement>('h2')?.focus(), [formRef]);
}
