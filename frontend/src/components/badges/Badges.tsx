import React from 'react';
import { Milestone, Palmtree, Ticket, type LucideIcon } from 'lucide-react';
import type { StudentBadge } from '@/types';
import { BADGE_NAMES, badgeLine, badgeSpoken } from '@/utils/badgeWords';

const ICONS: Record<StudentBadge['badge'], LucideIcon> = { mile_one: Milestone, cali_cruiser: Palmtree, golden_ticket: Ticket };
/** In rem, so they grow with larger text. */
const SIZES = { card: ['h-[3.25rem] w-[3.25rem]', 'h-6 w-6'], large: ['h-[5.5rem] w-[5.5rem]', 'h-10 w-10'] };

/** Earned: gold with a dark icon, in dark mode too. Not yet: a dashed line around it. */
export const BadgeCircle: React.FC<{ badge: StudentBadge['badge']; earned: boolean; size?: keyof typeof SIZES }> = ({ badge, earned, size = 'card' }) => {
  const Icon = ICONS[badge];
  const [circle, icon] = SIZES[size];
  return (
    <span
      data-circle
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full ${circle} ${
        earned ? 'bg-gold-gradient-from text-gold-text dark:text-gold-bg' : 'border border-dashed border-edge-strong text-tx-secondary'
      }`}
    >
      <Icon className={icon} />
    </span>
  );
};

/**
 * A student's three badges (docs/ARCHITECTURE.md §122). It knows nothing of who
 * looks or where: give it what GET /students/:id/badges sends and the school's day.
 */
export const Badges: React.FC<{ badges: StudentBadge[]; today: string }> = ({ badges, today }) => (
  // Nearly to the edges, for "Golden Ticket" on one line on a phone. Three beside one another, and fewer only where larger text leaves no room.
  <ul className="-mx-2.5 grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] gap-y-4 pb-1.5 pt-1">
    {badges.map((one) => (
      <li key={one.badge} className="min-w-0 text-center">
        <span className="sr-only">{badgeSpoken(one, today)}</span>
        <div aria-hidden="true" className="flex flex-col items-center">
          <BadgeCircle badge={one.badge} earned={one.earned} />
          <span className="mt-2 text-base font-semibold leading-5 text-tx-primary">{BADGE_NAMES[one.badge]}</span>
          <span className="mt-0.5 text-sm leading-[1.125rem] text-tx-secondary">{badgeLine(one, today)}</span>
        </div>
      </li>
    ))}
  </ul>
);
