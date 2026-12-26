import { describe, expect, it } from 'vitest';
import { answerText } from './fixtures/answerText';

// What the "not a word about money" checks search (docs/TESTING.md §2.156).
const ID = '827eb875-fee3-4150-8150-0fee15015000';
const row = { id: ID, fullName: 'Mine Owes', createdAt: '2026-12-15T01:50:15.150Z', nextLesson: { id: ID, date: '2026-12-15' } };

describe('answerText', () => {
  it('finds nothing in ids and timestamps, where the plain text does', () => {
    expect(JSON.stringify(row)).toContain('fee');
    expect(JSON.stringify(row)).toContain('150');
    expect(answerText({ data: [row] })).not.toMatch(/fee|150/);
  });

  it.each<[string, object, string]>([
    ['the name of a field', { feeAmount: null }, 'fee'],
    ['the name of a field that holds an id', { feeId: ID }, 'fee'],
    ['the name of a field that holds a time', { feePaidAt: '2026-12-15T01:50:15.150Z' }, 'fee'],
    ['a code', { reason: { code: 'fee' } }, 'fee'],
    ['an amount as a number', { owed: 150 }, '150'],
    ['an amount as text', { owed: '150.00' }, '150'],
    ['words with an id in them', { note: `fee ${ID}` }, 'fee'],
    ['a day', { dateOfBirth: '2010-05-05' }, '2010-05-05'],
  ])('still finds %s', (_what, leak, word) => {
    expect(answerText({ data: [{ ...row, ...leak }] })).toContain(word);
  });
});
