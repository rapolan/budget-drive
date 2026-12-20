/**
 * Training hours rule - the same as the server's validateTrainingHours
 * (backend/src/middleware/validate.ts; fix/phase1-polish,
 * docs/ARCHITECTURE.md section 91): more than 0 and at most 200. The form
 * checks it before sending; the server checks it again.
 */
export const TRAINING_HOURS_MAX = 200;

/** The message for a box value that breaks the rule, else null. '' = not given. */
export const trainingHoursProblem = (value: number | string): string | null => {
  if (typeof value === 'string' && value.trim() === '') return null;
  const n = Number(value);
  if (Number.isNaN(n)) return 'Training hours must be a number.';
  if (n <= 0) return 'Training hours must be more than 0.';
  if (n > TRAINING_HOURS_MAX) return `Training hours must be ${TRAINING_HOURS_MAX} or less.`;
  return null;
};
