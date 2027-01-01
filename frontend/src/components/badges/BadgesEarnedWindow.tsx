import React from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { schoolName } from '@/components/layout/nav';
import { useTenant } from '@/contexts/TenantContext';
import { useCopy } from '@/hooks/useCopy';
import type { StudentMoment } from '@/contexts/badgeMoment';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { BadgesEarned, ReadyToFinish } from '@/types';
import { BADGE_NAMES, earnedLines, readyText } from '@/utils/badgeWords';
import { allHoursAreDone, FINISH } from '@/utils/finishWords';
import { digits } from '@/utils/people';
import { smsLink } from '@/utils/smsLink';
import { BadgeCircle } from './Badges';

/** A link that looks as a button of a window does: the main one, or the one beside "Finish program". */
const LINK = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 py-2 text-center text-[0.9375rem] font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface';
const MAIN_LINK = `${LINK} bg-action text-on-action hover:opacity-90`;
const SIDE_LINK = `${LINK} border border-edge-strong bg-surface text-tx-primary hover:bg-surface2`;

const cardName = (badge: BadgesEarned['badges'][number]['badge']) => (badge === 'golden_ticket' ? 'The Golden Ticket' : BADGE_NAMES[badge]);

/** "Text Ava" opens the device's own Messages; many computers have none, so there the words can be copied too. */
function useTexting(earned: BadgesEarned | undefined, link = MAIN_LINK) {
  const { settings, tenant, tenantType } = useTenant();
  const laptop = useMediaQuery('(min-width: 1024px)');
  const words = earned ? readyText(earned, schoolName(settings, tenant, tenantType)) : '';
  const { state, copy } = useCopy(words);
  const to = earned?.textTo;
  if (!to || !digits(to.phone)) return { buttons: null, said: null };
  return {
    buttons: (
      <>
        {laptop && <Button variant="secondary" onClick={() => void copy()}>{state === 'copied' ? 'Copied' : 'Copy text'}</Button>}
        <a href={smsLink(to.phone, words)} className={link}>Text {to.firstName ?? 'guardian'}</a>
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

const What: React.FC<{ earned: BadgesEarned }> = ({ earned }) => (
  <>
    <ul className="flex flex-wrap justify-center gap-x-6 gap-y-4 pt-2">
      {earned.badges.map(({ badge }) => (
        <li key={badge} className="flex min-w-0 flex-col items-center">
          <BadgeCircle badge={badge} earned size="large" />
          <span className="mt-3 text-lg font-semibold leading-6 text-tx-primary">{cardName(badge)}</span>
        </li>
      ))}
    </ul>
    <div className="mt-1 [overflow-wrap:anywhere]">{earnedLines(earned).map((line) => <p key={line}>{line}</p>)}</div>
  </>
);

/** Only the server says who is ready (docs/ARCHITECTURE.md §108); `named`: with others beside them, the button says whose program. */
const Ready: React.FC<{ ready: ReadyToFinish; named?: boolean; onFinish: (ready: ReadyToFinish) => void }> = ({ ready, named, onFinish }) => (
  <div data-testid="ready" className="[overflow-wrap:anywhere]">
    <p className="font-semibold text-tx-primary">{allHoursAreDone(ready.hoursRequired)}</p>
    <p>{ready.firstName} is ready to finish behind the wheel.</p>
    <Button className="mt-3 w-full !text-[0.9375rem]" aria-label={named ? `${FINISH}, ${ready.fullName}` : undefined} onClick={() => onFinish(ready)}>{FINISH}</Button>
  </div>
);

interface WindowProps {
  all: StudentMoment[];
  onClose: () => void;
  onFinish: (ready: ReadyToFinish) => void;
}

const OfOne: React.FC<{ one: StudentMoment } & Omit<WindowProps, 'all'>> = ({ one: { earned, ready }, onClose, onFinish }) => {
  const { buttons, said } = useTexting(earned, ready && SIDE_LINK);
  const program = earned?.badges.every(({ how }) => how === 'program') && !ready;
  return (
    <GlassWindow
      title={program ? 'Program completed' : 'Lesson completed'}
      justShows
      onClose={onClose}
      footer={<><Button variant={buttons || ready ? 'secondary' : 'primary'} onClick={onClose}>Done</Button>{buttons}</>}
    >
      {earned && <WindowCard className="text-center"><What earned={earned} /></WindowCard>}
      {ready && <WindowCard><Ready ready={ready} onFinish={onFinish} /></WindowCard>}
      {said}
    </GlassWindow>
  );
};

/** One of several: on one card what they earned with its text, and that they are ready. */
const OnACard: React.FC<{ one: StudentMoment } & Pick<WindowProps, 'onFinish'>> = ({ one: { earned, ready }, onFinish }) => {
  const { buttons, said } = useTexting(earned, ready && SIDE_LINK);
  return (
    <WindowCard className="text-center">
      {earned && <What earned={earned} />}
      {buttons && <div className="mt-3 flex flex-wrap justify-center gap-2.5 [&>button]:!text-[0.9375rem]">{buttons}</div>}
      {said}
      {ready && <div className={earned ? 'mt-4 border-t border-edge pt-3.5' : ''}><Ready ready={ready} named onFinish={onFinish} /></div>}
    </WindowCard>
  );
};

/** The moment a badge is earned (docs/ARCHITECTURE.md §122), or a program can be finished (§108). Several students: each on a card, with their own text. */
export const BadgesEarnedWindow: React.FC<WindowProps> = ({ all, onClose, onFinish }) =>
  all.length === 1 ? (
    <OfOne one={all[0]} onClose={onClose} onFinish={onFinish} />
  ) : (
    <GlassWindow title={all.some(({ ready }) => ready) ? 'Lessons completed' : 'Badges earned'} justShows onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
      {/* Who can be finished comes first: after a whole day they would be far down. */}
      {[...all].sort((a, b) => Number(!a.ready) - Number(!b.ready)).map((one) => <OnACard key={one.studentId} one={one} onFinish={onFinish} />)}
    </GlassWindow>
  );
