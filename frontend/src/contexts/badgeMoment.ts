import { createContext, useContext, useLayoutEffect } from 'react';
import type { BadgesEarned, ReadyToFinish } from '@/types';

/** What the server answers to marking a lesson or a program completed: `badges` only when that earned any, `ready` only when it left somebody ready to finish. */
export type Answer = { success?: boolean; badges?: BadgesEarned[]; ready?: ReadyToFinish[] };

/** What there is to show of one student: a badge, that they are ready to finish, or both. */
export interface StudentMoment {
  studentId: string;
  firstName: string;
  earned?: BadgesEarned;
  ready?: ReadyToFinish;
}

interface BadgeMoment {
  /** For the answer of a save, once its own window has closed. */
  celebrate: (answer: Answer | undefined) => void;
  /** Keeps the window away; what it returns lets it come. */
  hold: () => () => void;
}

/** Without a provider nothing is shown, and saving works as ever. */
export const BadgeMomentContext = createContext<BadgeMoment>({ celebrate: () => {}, hold: () => () => {} });

export const useBadgeMoment = () => useContext(BadgeMomentContext);

/** While this is on the page nothing comes in between; what there is to show is shown together when it goes. */
export const useHoldBadges = () => {
  const { hold } = useBadgeMoment();
  useLayoutEffect(() => hold(), [hold]);
};
