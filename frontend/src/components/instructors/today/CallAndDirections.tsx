import React from 'react';
import { Navigation, Phone } from 'lucide-react';
import { ActionMenu } from '@/components/common';
import { callsFor, mapsLink } from '@/utils/instructorDay';
import { digits } from '@/utils/people';
import type { Lesson } from '@/types';
import { callItems } from './menuItems';

const PILL = '!min-h-[44px] min-w-0 flex-1 basis-32 gap-2 !px-3 !text-[0.9375rem] !font-semibold';
/** A link that looks like Button's `soft`. */
const LINK = `inline-flex items-center justify-center rounded-full bg-accent-soft py-2 text-center text-primary transition-all hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${PILL}`;
const icon = 'h-[18px] w-[18px] shrink-0';

/** The two big buttons of the card. With one number to call it says whose it is; with two it asks. */
export const CallAndDirections: React.FC<{ lesson: Lesson }> = ({ lesson }) => {
  const calls = callsFor(lesson);
  const address = lesson.pickupAddress?.trim();
  if (!address && calls.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {address && (
        <a className={LINK} href={mapsLink(address)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${address}`}>
          <Navigation className={icon} aria-hidden="true" />
          Directions
        </a>
      )}
      {calls.length === 1 && (
        <a className={LINK} href={`tel:${digits(calls[0].phone)}`}>
          <Phone className={icon} aria-hidden="true" />
          <span className="min-w-0 break-words">Call {calls[0].name}</span>
        </a>
      )}
      {calls.length > 1 && (
        <ActionMenu label={`Call, ${calls.map((c) => c.name).join(' or ')}`} variant="soft" className={PILL} items={callItems(lesson)}>
          <Phone className={icon} aria-hidden="true" />
          Call
        </ActionMenu>
      )}
    </div>
  );
};
