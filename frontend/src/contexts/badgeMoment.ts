import { createContext, useContext, useLayoutEffect } from 'react';
import type { BadgesEarned } from '@/types';

/** What the server answers to marking a lesson or a program completed: `badges` only when that earned any. */
export type Answer = { success?: boolean; badges?: BadgesEarned[] };

interface BadgeMoment {
  /** For the answer of a save, once its own window has closed. */
  celebrate: (answer: Answer | undefined) => void;
  /** Keeps the window away; what it returns lets it come. */
  hold: () => () => void;
}

/** Without a provider nothing is shown, and saving works as ever. */
export const BadgeMomentContext = createContext<BadgeMoment>({ celebrate: () => {}, hold: () => () => {} });

export const useBadgeMoment = () => useContext(BadgeMomentContext);

/** While this is on the page nothing comes in between; what was earned is shown together when it goes. */
export const useHoldBadges = () => {
  const { hold } = useBadgeMoment();
  useLayoutEffect(() => hold(), [hold]);
};
