import React, { useCallback, useMemo, useState } from 'react';
import { BadgesEarnedWindow } from '@/components/badges/BadgesEarnedWindow';
import { FinishWindow } from '@/components/students/finish/FinishWindow';
import type { BadgesEarned, ReadyToFinish } from '@/types';
import { BadgeMomentContext, type Answer, type StudentMoment } from './badgeMoment';

/** The badges of two saves, each once. */
const bothEarned = (had: BadgesEarned | undefined, one: BadgesEarned): BadgesEarned =>
  had ? { ...one, badges: [...had.badges, ...one.badges.filter(({ badge }) => !had.badges.some((b) => b.badge === badge))] } : one;

/** A student once, also when two saves had something of them. */
function together(all: StudentMoment[], { badges = [], ready = [] }: Answer): StudentMoment[] {
  const list = new Map(all.map((one) => [one.studentId, one]));
  const at = ({ studentId, firstName }: BadgesEarned | ReadyToFinish): StudentMoment => list.get(studentId) ?? { studentId, firstName };
  for (const one of badges) list.set(one.studentId, { ...at(one), earned: bothEarned(list.get(one.studentId)?.earned, one) });
  for (const one of ready) list.set(one.studentId, { ...at(one), ready: one });
  return [...list.values()];
}

/**
 * One window for the badges that were just earned (docs/ARCHITECTURE.md §122), and for
 * who can finish the program now (§108), wherever in the app that was. Above the pages,
 * because the window that did the marking has closed by then. Nothing is remembered: a
 * reload shows nothing, and the reminders on Home, Students and the student's page stay.
 */
export const BadgeMomentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [moments, setMoments] = useState<StudentMoment[]>([]);
  const [finishing, setFinishing] = useState<ReadyToFinish | null>(null);
  const [holds, setHolds] = useState(0);
  const celebrate = useCallback((answer: Answer | undefined) => {
    if (answer?.badges?.length || answer?.ready?.length) setMoments((all) => together(all, answer));
  }, []);
  const hold = useCallback(() => {
    setHolds((n) => n + 1);
    return () => setHolds((n) => n - 1);
  }, []);
  const moment = useMemo(() => ({ celebrate, hold }), [celebrate, hold]);
  /** Finished, here or by somebody else: nothing more to ask of this student, and what they had was shown. */
  const finished = () => {
    setMoments((all) => all.filter((one) => one.studentId !== finishing?.studentId));
    setFinishing(null);
  };
  return (
    <BadgeMomentContext.Provider value={moment}>
      {children}
      {finishing ? (
        <FinishWindow studentId={finishing.studentId} name={finishing.fullName} enrollmentId={finishing.enrollmentId} onClose={() => setFinishing(null)} onDone={finished} onOver={finished} />
      ) : (
        moments.length > 0 && holds === 0 && <BadgesEarnedWindow all={moments} onClose={() => setMoments([])} onFinish={setFinishing} />
      )}
    </BadgeMomentContext.Provider>
  );
};
