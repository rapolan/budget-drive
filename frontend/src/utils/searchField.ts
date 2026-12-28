/**
 * What makes a box where somebody looks for a student a search field, and nothing a
 * phone, a browser or a password manager offers its owner's own name, phone or email
 * for (docs/ARCHITECTURE.md §129). They also go by the words in the placeholder, the
 * label and the name: those must not say "name", "phone" or "email" either.
 */
export const SEARCH_FIELD = {
  type: 'search',
  name: 'find',
  autoComplete: 'off',
  autoCorrect: 'off',
  spellCheck: false,
  enterKeyHint: 'search',
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const;
