import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  CLOSE_OUT_REASONS,
  CLOSE_OUT_REASON_LABELS,
  WRITE_OFF_REASONS,
  WRITE_OFF_REASON_LABELS,
  WRITE_OFF_REVERSAL_REASONS,
  WRITE_OFF_REVERSAL_REASON_LABELS,
  closeOutWithdrawnReasonText,
} from '../utils/closeOutReasons';

/**
 * Close out student (docs/ARCHITECTURE.md §67): each closed list lives in
 * three places - the database CHECK constraints (migration 010), the
 * backend (utils/closeOutReasons.ts) and the frontend dropdowns
 * (frontend/src/utils/closeOutReasons.ts). This file fails if any two ever
 * disagree, in values, order or labels (same idea as timeOffReasons.test.ts).
 */

const frontendSource = fs.readFileSync(
  path.resolve(__dirname, '../../../frontend/src/utils/closeOutReasons.ts'),
  'utf8'
);
const migrationSource = fs.readFileSync(
  path.resolve(__dirname, '../../database/migrations/010_student_close_out.sql'),
  'utf8'
);

/** [{value, label}] from one `export const NAME = [ ... ]` block. */
function frontendList(name: string): { value: string; label: string }[] {
  const match = frontendSource.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const;`));
  if (!match) throw new Error(`frontend list ${name} not found`);
  return [...match[1].matchAll(/\{ value: '([^']+)', label: '([^']+)' \}/g)].map((m) => ({ value: m[1], label: m[2] }));
}

/** The quoted codes inside one CHECK (...) in the migration. */
function checkCodes(fragment: RegExp): string[] {
  const match = migrationSource.match(fragment);
  if (!match) throw new Error(`CHECK not found: ${fragment}`);
  return [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe('close-out reason lists agree everywhere', () => {
  it('close-out reasons: backend, frontend and the student_close_outs CHECK are the same six codes, labels included', () => {
    expect([...CLOSE_OUT_REASONS]).toEqual([
      'dropped_out',
      'moved_away',
      'switched_school',
      'finished_elsewhere',
      'duplicate_record',
      'other',
    ]);
    expect(frontendList('CLOSE_OUT_REASONS')).toEqual(
      CLOSE_OUT_REASONS.map((value) => ({ value, label: CLOSE_OUT_REASON_LABELS[value] }))
    );
    expect(checkCodes(/student_close_outs_reason_code_check\s+CHECK \(reason_code IN \(([\s\S]*?)\)\)/)).toEqual([
      ...CLOSE_OUT_REASONS,
    ]);
  });

  it('write-off and reversal reasons: backend, frontend and the balance_write_offs CHECK agree', () => {
    expect(frontendList('WRITE_OFF_REASONS')).toEqual(
      WRITE_OFF_REASONS.map((value) => ({ value, label: WRITE_OFF_REASON_LABELS[value] }))
    );
    expect(frontendList('WRITE_OFF_REVERSAL_REASONS')).toEqual(
      WRITE_OFF_REVERSAL_REASONS.map((value) => ({ value, label: WRITE_OFF_REVERSAL_REASON_LABELS[value] }))
    );
    expect(checkCodes(/entry_type = 'write_off' AND reason_code IN \(([^)]*)\)/)).toEqual([...WRITE_OFF_REASONS]);
    expect(checkCodes(/entry_type = 'reversal' AND reason_code IN \(([^)]*)\)/)).toEqual([...WRITE_OFF_REVERSAL_REASONS]);
  });

  it('the withdrawal reason a close-out writes reads as plain language', () => {
    expect(closeOutWithdrawnReasonText('moved_away', null)).toBe('Closed out: Moved away');
    expect(closeOutWithdrawnReasonText('other', '  Family relocating  ')).toBe('Closed out: Other - Family relocating');
  });
});
