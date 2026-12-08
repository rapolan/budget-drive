import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { CANCEL_REASONS, CANCEL_REASON_LABELS, cancelReasonWaivesFee } from '../utils/cancelReasons';

/**
 * Lesson cancel reasons (docs/ARCHITECTURE.md §71) live in three places -
 * the lessons CHECK (migration 012), the backend list and the frontend
 * dialog's list. This fails if any two disagree (same idea as
 * closeOutReasons.test.ts).
 */

const frontendSource = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/utils/cancelReasons.ts'), 'utf8');
const migrationSource = fs.readFileSync(
  path.resolve(__dirname, '../../database/migrations/012_lesson_cancel_reason.sql'),
  'utf8'
);

describe('lesson cancel reasons agree everywhere', () => {
  it('backend, frontend and the lessons CHECK are the same two codes, labels included', () => {
    expect([...CANCEL_REASONS]).toEqual(['student_requested', 'instructor_or_school']);
    const frontend = [...frontendSource.matchAll(/\{ value: '([^']+)', label: '([^']+)' \}/g)].map((m) => ({ value: m[1], label: m[2] }));
    expect(frontend).toEqual(CANCEL_REASONS.map((value) => ({ value, label: CANCEL_REASON_LABELS[value] })));
    const check = migrationSource.match(/lessons_cancel_reason_check\s+CHECK \(cancel_reason IS NULL OR cancel_reason IN \(([^)]*)\)\)/);
    expect(check, 'CHECK found').not.toBeNull();
    expect([...check![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1])).toEqual([...CANCEL_REASONS]);
  });

  it('only "instructor / school cancelled" skips the late-cancellation fee', () => {
    expect(cancelReasonWaivesFee('instructor_or_school')).toBe(true);
    expect(cancelReasonWaivesFee('student_requested')).toBe(false);
    expect(cancelReasonWaivesFee(null)).toBe(false);
    expect(cancelReasonWaivesFee(undefined)).toBe(false);
  });
});
