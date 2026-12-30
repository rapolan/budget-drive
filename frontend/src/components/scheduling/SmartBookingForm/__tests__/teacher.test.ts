import { describe, expect, it } from 'vitest';
import type { RankedTimeSlot } from '@/types';
import { teacherFor } from '../teacher';

const slot = (id: string, proximityScore = 70) => ({ instructorId: id, instructorName: id, proximityScore }) as RankedTimeSlot;
const [dana, cleo, ben] = [slot('dana', 100), slot('cleo'), slot('ben', 10)];

describe('who teaches', () => {
  it.each([
    ['nobody is free, nobody was chosen', [], null, 'ask'],
    ['nobody is free, somebody was chosen', [], 'dana', 'ask'],
    ['one is free, nobody was chosen', [ben], null, ben],
    ['several are free, nobody was chosen', [dana, cleo, ben], null, 'ask'],
    ['two are free, nobody was chosen', [dana, ben], null, 'ask'],
    ['the chosen one is free among several, and last', [dana, cleo, ben], 'ben', ben],
    ['the chosen one is the only one', [cleo], 'cleo', cleo],
    ['the chosen one is not free any more, several others are', [dana, cleo], 'ben', 'ask'],
    ['the chosen one is not free any more, and only one other is', [dana], 'ben', 'ask'],
  ] as const)('%s', (_, options, chosen, answer) => {
    expect(teacherFor([...options], chosen)).toBe(answer);
  });
});

describe('nothing else in the form takes an instructor out of a list', () => {
  const sources = import.meta.glob('../*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  // Only the name of the one who is free, drawn; nobody is picked by it.
  const DRAWN = [/time\.options\.length === 1 \? time\.options\[0\]\.instructorName/g, /<p [^>]*>\{options\[0\]\.instructorName\}<\/p>/g, /\{words\(options\[0\]\) && <p [^>]*>\{words\(options\[0\]\)\}<\/p>\}/g];

  it.each(Object.keys(sources).filter((file) => file !== '../teacher.ts'))('%s', (file) => {
    const text = DRAWN.reduce((all, drawn) => all.replace(drawn, ''), sources[file]);
    expect(text.match(/(options|near|now|slots)\s*(\[\s*\d+\s*\]|\.at\(|\.shift\(|\.pop\(|\.slice\(0)/gi)).toBeNull();
    expect(text.match(/\[\s*\w+\s*\]\s*=\s*[\w.]*options\b/gi)).toBeNull();
  });
});
