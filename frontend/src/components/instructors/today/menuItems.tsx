import { Navigation, Phone } from 'lucide-react';
import type { ActionMenuItem } from '@/components/common/ActionMenu';
import type { Lesson } from '@/types';
import { callsFor, mapsLink } from '@/utils/instructorDay';
import { digits } from '@/utils/people';

/** Whom to call, as the lines of a menu: for one of two, with who they are. */
export function callItems(lesson: Pick<Lesson, 'contact' | 'studentName'>, inMenu = false): ActionMenuItem[] {
  return callsFor(lesson).map(({ key, name, who, phone }) => ({
    key: `call-${key}`,
    label: inMenu ? `Call ${name}` : name,
    detail: `${who}, ${phone}`,
    icon: <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />,
    href: `tel:${digits(phone)}`,
  }));
}

/** The "..." of a lesson that is still to come. */
export function lessonItems(lesson: Lesson, onDetails: () => void): ActionMenuItem[] {
  const address = lesson.pickupAddress?.trim();
  return [
    { key: 'details', label: 'Lesson details', onSelect: onDetails },
    ...(address ? [{ key: 'directions', label: 'Directions', icon: <Navigation className="h-4 w-4 shrink-0" aria-hidden="true" />, href: mapsLink(address) }] : []),
    ...callItems(lesson, true),
  ];
}
