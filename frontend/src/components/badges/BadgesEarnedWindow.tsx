import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { schoolName } from '@/components/layout/nav';
import { useTenant } from '@/contexts/TenantContext';
import { useCopy } from '@/hooks/useCopy';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { BadgesEarned } from '@/types';
import { BADGE_NAMES, earnedLines, readyText } from '@/utils/badgeWords';
import { digits } from '@/utils/people';
import { smsLink } from '@/utils/smsLink';
import { BadgeCircle } from './Badges';

/** A link that looks as the main button of a window does. */
const MAIN_LINK = 'inline-flex min-h-[44px] items-center justify-center rounded-full bg-action px-4 py-2 text-center text-[0.9375rem] font-medium text-on-action transition-all hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';

const cardName = (badge: BadgesEarned['badges'][number]['badge']) => (badge === 'golden_ticket' ? 'The Golden Ticket' : BADGE_NAMES[badge]);

/** "Text Ava" opens the device's own Messages; many computers have none, so there the words can be copied too. */
function useTexting(earned: BadgesEarned) {
  const { settings, tenant, tenantType } = useTenant();
  const laptop = useMediaQuery('(min-width: 1024px)');
  const words = readyText(earned, schoolName(settings, tenant, tenantType));
  const { state, copy } = useCopy(words);
  const to = earned.textTo;
  if (!to || !digits(to.phone)) return { buttons: null, said: null };
  return {
    buttons: (
      <>
        {laptop && <Button variant="secondary" onClick={() => void copy()}>{state === 'copied' ? 'Copied' : 'Copy text'}</Button>}
        <a href={smsLink(to.phone, words)} className={MAIN_LINK}>Text {to.firstName ?? 'guardian'}</a>
      </>
    ),
    said: (
      <>
        <p role="status" className="sr-only">{state === 'copied' ? 'Copied' : ''}</p>
        {state === 'refused' && <WindowProblem>Not copied: the browser doesn&apos;t allow it. Copy it yourself: <span className="select-text">{words}</span></WindowProblem>}
      </>
    ),
  };
}

const What: React.FC<{ earned: BadgesEarned; children?: React.ReactNode }> = ({ earned, children }) => (
  <WindowCard className="text-center">
    <ul className="flex flex-wrap justify-center gap-x-6 gap-y-4 pt-2">
      {earned.badges.map(({ badge }) => (
        <li key={badge} className="flex min-w-0 flex-col items-center">
          <BadgeCircle badge={badge} earned size="large" />
          <span className="mt-3 text-lg font-semibold leading-6 text-tx-primary">{cardName(badge)}</span>
        </li>
      ))}
    </ul>
    <div className="mt-1 [overflow-wrap:anywhere]">{earnedLines(earned).map((line) => <p key={line}>{line}</p>)}</div>
    {children}
  </WindowCard>
);

interface WindowProps {
  all: BadgesEarned[];
  onClose: () => void;
}

const OfOne: React.FC<{ earned: BadgesEarned; onClose: () => void }> = ({ earned, onClose }) => {
  const { buttons, said } = useTexting(earned);
  return (
    <GlassWindow
      title={earned.badges.every(({ how }) => how === 'program') ? 'Program completed' : 'Lesson completed'}
      justShows
      onClose={onClose}
      footer={<><Button variant={buttons ? 'secondary' : 'primary'} onClick={onClose}>Done</Button>{buttons}</>}
    >
      <What earned={earned} />
      {said}
    </GlassWindow>
  );
};

const WithText: React.FC<{ earned: BadgesEarned }> = ({ earned }) => {
  const { buttons, said } = useTexting(earned);
  return (
    <What earned={earned}>
      {buttons && <div className="mt-3 flex flex-wrap justify-center gap-2.5 [&>button]:!text-[0.9375rem]">{buttons}</div>}
      {said}
    </What>
  );
};

/** The moment a badge is earned (docs/ARCHITECTURE.md §122). Several students: each on a card, with their own text. */
export const BadgesEarnedWindow: React.FC<WindowProps> = ({ all, onClose }) =>
  all.length === 1 ? (
    <OfOne earned={all[0]} onClose={onClose} />
  ) : (
    <GlassWindow title="Badges earned" justShows onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {all.map((earned) => <WithText key={earned.studentId} earned={earned} />)}
    </GlassWindow>
  );
