// Display helpers for the signed-in user's name and avatar initials. Every
// input may be null/empty (an invited user has no name until they set one,
// and email is the only thing always present), so nothing here can throw.

interface NameSource {
  fullName?: string | null;
  email?: string | null;
}

const LETTER = /\p{L}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

function firstMatch(text: string, pattern: RegExp): string | null {
  // Array.from walks code points, so an accented letter or an emoji is never
  // split in half the way text[0] would split a surrogate pair.
  for (const char of Array.from(text)) {
    if (pattern.test(char)) return char;
  }
  return null;
}

export function hasFullName(user: NameSource | null | undefined): boolean {
  return Boolean(user?.fullName && user.fullName.trim());
}

/** The name to show for a person: their full name, else their email, else ''. */
export function getDisplayName(user: NameSource | null | undefined): string {
  if (!user) return '';
  return (user.fullName ?? '').trim() || (user.email ?? '').trim();
}

/**
 * Up to two uppercase initials: first letters of the first and last word of
 * the name ("Sam Rivera" -> "SR", "Mary Jane van der Berg" -> "MB", a single
 * name -> one letter). With no usable name it falls back to the first
 * letter/digit of the email, and finally "?" so an avatar is never blank.
 */
export function getInitials(user: NameSource | null | undefined): string {
  const words = (user?.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const initials = words
    .map((word) => firstMatch(word, LETTER))
    .filter((letter): letter is string => letter !== null);

  if (initials.length > 0) {
    const picked = initials.length === 1 ? [initials[0]] : [initials[0], initials[initials.length - 1]];
    return picked.join('').toLocaleUpperCase();
  }

  const fromEmail = firstMatch((user?.email ?? '').trim(), LETTER_OR_DIGIT);
  return fromEmail ? fromEmail.toLocaleUpperCase() : '?';
}
