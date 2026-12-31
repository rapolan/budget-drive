/**
 * The words about badges (docs/ARCHITECTURE.md §122). The server says which are
 * earned and what is to go; this only says it. A badge is no certificate: nothing
 * here may suggest that somebody passed or may drive.
 */
import type { BadgesEarned, StudentBadge } from '@/types';
import { listed } from './bookingTimes';
import { hoursWords, lessonsWords } from './drivingHours';
import { dayWords } from './studentCards';
import { parseLocalDate } from './timeFormat';

export const BADGE_NAMES: Record<StudentBadge['badge'], string> = { mile_one: 'Mile One', cali_cruiser: 'Cali Cruiser', golden_ticket: 'Golden Ticket' };

/** Under its name: "Dec 9", "Earned" when nobody knows the day, "1 lesson to go". */
export function badgeLine({ earned, earnedOn, toGo }: StudentBadge, today: string): string {
  if (earned) return earnedOn ? dayWords(earnedOn, today) : 'Earned';
  if (typeof toGo === 'number') return `${lessonsWords(toGo)} to go`;
  return toGo === 'completion' ? 'When completed' : toGo === 'later' ? 'Not yet' : 'Not earned';
}

/** For screen readers: "Mile One, earned December 9". */
export function badgeSpoken(badge: StudentBadge, today: string): string {
  const { earned, earnedOn, toGo } = badge;
  const name = BADGE_NAMES[badge.badge];
  if (earned && earnedOn) {
    const thisYear = earnedOn.slice(0, 4) === today.slice(0, 4);
    return `${name}, earned ${parseLocalDate(earnedOn).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(!thisYear && { year: 'numeric' }) })}`;
  }
  if (earned) return `${name}, earned`;
  if (toGo === null) return `${name}, not earned`;
  return `${name}, not earned yet${typeof toGo === 'number' ? `, ${lessonsWords(toGo)} to go` : toGo === 'completion' ? ', when the program is completed' : ''}`;
}

/** What earned them, each said once: "Ava finished all 6 hours." */
export const earnedLines = ({ firstName, hoursRequired, badges }: BadgesEarned): string[] => {
  const hours = hoursWords(hoursRequired ?? undefined);
  const did = {
    first_lesson: 'finished the first driving lesson',
    second_lesson: 'finished the second driving lesson',
    half_hours: `finished half of the ${hours}`,
    all_hours: `finished all ${hours}`,
    program: 'completed the program',
  };
  return [...new Set(badges.map(({ how }) => `${firstName} ${did[how]}.`))];
};

/** The ready text. The app never sends it: the person does, in their own Messages. */
export const readyText = ({ firstName, badges, textTo }: BadgesEarned, school: string): string => {
  const what = `the ${listed(badges.map(({ badge }) => BADGE_NAMES[badge]))} ${badges.length === 1 ? 'badge' : 'badges'} at ${school}`;
  const hi = textTo?.firstName ? `Hi ${textTo.firstName}!` : 'Hi!';
  return textTo?.who === 'student' ? `${hi} You earned ${what}. Great work!` : `${hi} ${firstName} earned ${what}.`;
};
