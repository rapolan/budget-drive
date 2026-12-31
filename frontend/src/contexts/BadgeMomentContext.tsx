import React, { useCallback, useMemo, useState } from 'react';
import { BadgesEarnedWindow } from '@/components/badges/BadgesEarnedWindow';
import type { BadgesEarned } from '@/types';
import { BadgeMomentContext, type Answer } from './badgeMoment';

/** A student once, also when two saves earned something. */
const together = (all: BadgesEarned[], more: BadgesEarned[]): BadgesEarned[] =>
  more.reduce((list, one) => {
    const at = list.findIndex((other) => other.studentId === one.studentId);
    if (at < 0) return [...list, one];
    const had = list[at].badges;
    const badges = [...had, ...one.badges.filter(({ badge }) => !had.some((b) => b.badge === badge))];
    return list.map((other, i) => (i === at ? { ...one, badges } : other));
  }, all);

/**
 * One window for the badges that were just earned (docs/ARCHITECTURE.md §122),
 * wherever in the app that was. Above the pages, because the window that did the
 * marking has closed by then. Nothing is remembered: a reload shows nothing.
 */
export const BadgeMomentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [earned, setEarned] = useState<BadgesEarned[]>([]);
  const [holds, setHolds] = useState(0);
  const celebrate = useCallback((answer: Answer | undefined) => {
    if (answer?.badges?.length) setEarned((all) => together(all, answer.badges!));
  }, []);
  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, []);
  const moment = useMemo(() => ({ celebrate, hold }), [celebrate, hold]);
  return (
    <BadgeMomentContext.Provider value={moment}>
      {children}
      {earned.length > 0 && holds === 0 && <BadgesEarnedWindow all={earned} onClose={() => setEarned([])} />}
    </BadgeMomentContext.Provider>
  );
};
