import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { snakeToCamel, camelToSnake, keysToCamel, keysToSnake } from '../utils/caseConversion';

/** Column names to API names and back (docs/ARCHITECTURE.md §113). */

const NAMES = [
  // a number between two words
  ['emergency_contact_2_first_name', 'emergencyContact2FirstName'],
  ['emergency_contact_2_last_name', 'emergencyContact2LastName'],
  ['emergency_contact_2_phone', 'emergencyContact2Phone'],
  // several digits, and several numbers
  ['contact_12_phone', 'contact12Phone'],
  ['contact_2_phone_10_note', 'contact2Phone10Note'],
  // a number that belongs to the word: no "_" before it
  ['address_line1', 'addressLine1'],
  ['pickup_address_line2', 'pickupAddressLine2'],
  // no digits
  ['first_name', 'firstName'],
  ['student_id', 'studentId'],
  ['id', 'id'],
];

describe('snakeToCamel and camelToSnake', () => {
  it.each(NAMES)('%s <-> %s', (snake, camel) => {
    expect(snakeToCamel(snake)).toBe(camel);
    expect(camelToSnake(camel)).toBe(snake);
  });

  it('a name that is camelCase already stays as it is', () => {
    for (const [, camel] of NAMES) expect(snakeToCamel(camel)).toBe(camel);
  });

  it('whole rows, at any depth', () => {
    const row = { emergency_contact_2_phone: '(555) 010-0200', enrollments: [{ hours_required: '6.00' }], archived_at: null };
    const camel = { emergencyContact2Phone: '(555) 010-0200', enrollments: [{ hoursRequired: '6.00' }], archivedAt: null };
    expect(keysToCamel(row)).toEqual(camel);
    expect(keysToSnake(camel)).toEqual(row);
  });

  it('every column in the migrations survives the way there and back, and no two become one', () => {
    const dir = path.join(__dirname, '../../database/migrations');
    const words = new Set<string>();
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      // `    name type` inside CREATE TABLE, and ADD COLUMN name.
      for (const [, name] of sql.matchAll(/^\s+(?:ADD COLUMN (?:IF NOT EXISTS )?)?([a-z][a-z0-9_]*) (?:uuid|text|jsonb?|integer|numeric|boolean|date|time|timestamp|character|varchar|bigint|smallint)\b/gim)) words.add(name);
    }
    expect(words).toContain('emergency_contact_2_phone');
    expect(words.size).toBeGreaterThan(200);
    for (const name of words) expect(camelToSnake(snakeToCamel(name))).toBe(name);
    expect(new Set([...words].map(snakeToCamel)).size).toBe(words.size);
  });
});
