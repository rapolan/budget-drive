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

// One source of truth for "what address does the booking wizard default
// to for this student" - reused by SmartBookingForm's preselected-student
// effect and SetupStep's student-picker dropdown, so they can't diverge.
// A student's own designated pickup address (pickupAddressDifferentFromHome)
// takes priority over their home address when set; the caller (SmartBookingForm)
// still layers "Book again"'s prefilledPickupAddress - the most recent
// lesson's actual pickup point - above whatever this returns, since a past
// lesson's specific location is more relevant to a repeat booking than
// either general default.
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
