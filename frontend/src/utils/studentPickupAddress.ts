import type { Student } from '@/types';
import { extractZipCode } from '@/utils/zipCode';

// The ZIP the booking wizard searches with for a typed pickup address: the
// ZIP read from that address, else the student's saved pickup ZIP, else
// their home ZIP, else none. Recomputed from scratch every time the address
// changes, so a ZIP read from a PREVIOUS address can never stick around.
export function resolvePickupZip(
  address: string | null | undefined,
  student: Pick<Student, 'pickupZipCode' | 'zipCode'> | null | undefined
): string | null {
  return extractZipCode(address) || student?.pickupZipCode || student?.zipCode || null;
}

// A student's own pickup place (pickupAddressDifferentFromHome) before their
// home. startingPickup below still puts the address of the lesson that is booked
// again before both: where somebody was picked up last says more than either.
export function resolveStudentPickupAddress(student: Student): string {
  return ownPickupAddress(student) || homeAddress(student);
}

const oneLine = (line1: string, line2?: string | null, city?: string | null, state?: string | null, zip?: string | null): string =>
  [line1, line2, city && state ? `${city}, ${state}` : city || state, zip].filter(Boolean).join(', ');

/** '' unless the student is picked up somewhere else than at home. */
export const ownPickupAddress = (s: Student): string =>
  s.pickupAddressDifferentFromHome && s.pickupAddressLine1 ? oneLine(s.pickupAddressLine1, s.pickupAddressLine2, s.pickupCity, s.pickupState, s.pickupZipCode) : '';

export const homeAddress = (s: Student): string => (s.addressLine1 ? oneLine(s.addressLine1, s.addressLine2, s.city, s.state, s.zipCode) : s.address || '');

/** "pickup at home": where a lesson starts, in the fewest words that are still right. */
export function pickupWords(lesson: { pickupAddress?: string | null }, student: Student): string | null {
  const at = lesson.pickupAddress?.trim();
  if (!at) return null;
  const same = (saved: string | null | undefined) => Boolean(saved) && at.toLowerCase() === saved!.trim().toLowerCase();
  if (same(homeAddress(student)) || same(student.addressLine1)) return 'pickup at home';
  if (same(ownPickupAddress(student))) return 'pickup at the usual address';
  return `pickup at ${at}`;
}

/** home: where they live. saved: their own pickup place. last: another lesson's address. other: typed. */
export type PickupPlace = 'home' | 'saved' | 'last' | 'other';
export interface Pickup {
  place: PickupPlace;
  address: string;
}

/**
 * What the booking form starts with (§117): the address that came with the
 * lesson, else the student's own (resolveStudentPickupAddress), and which of
 * their places that is.
 */
export function startingPickup(student: Student, carried?: string): Pickup {
  const address = carried || resolveStudentPickupAddress(student);
  const place = address === homeAddress(student) ? 'home' : address === ownPickupAddress(student) ? 'saved' : 'last';
  return { place, address };
}
