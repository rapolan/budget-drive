import { describe, it, expect } from 'vitest';
import * as backendZip from '../utils/zipCode';
// The frontend copy is plain TypeScript with no imports, so the backend's
// Vitest can load it directly. This keeps ONE address table running through
// BOTH copies - if either copy drifts, this file fails. (Backend tests are
// excluded from the backend tsc build, so this cross-package import never
// reaches the compiled server.)
import * as frontendZip from '../../../frontend/src/utils/zipCode';

const COPIES = [
  ['backend', backendZip],
  ['frontend', frontendZip],
] as const;

// [input, expected ZIP]. Fake addresses only.
const ADDRESS_CASES: Array<[string | null | undefined, string | null]> = [
  // A 5-digit street number is never the ZIP
  ['12345 Poway Rd, Poway, CA 92064', '92064'],
  ['12345 Poway Rd, Poway, CA 92064-1234, USA', '92064'],
  ['10500 Main St, San Diego, CA', null],
  ['123 Main St, Suite 10500, San Diego, CA', null],
  // After CA / California, with or without a comma
  ['342 Test Ave, National City, California 91950', '91950'],
  ['12345 Poway Rd, Poway, CA, 92064', '92064'], // resolveStudentPickupAddress shape
  ['12345 Poway Rd, Poway, ca 92064', '92064'],
  // At the end, with an optional +4 and a trailing country
  ['12345 Poway Rd, Poway 92064', '92064'],
  ['12345 Poway Rd, Poway 92064, United States', '92064'],
  // Last in-range 5-digit number that is not the first thing in the text
  ['342 Test Ave 91950, front gate', '91950'],
  // The whole text is a ZIP
  ['91950', '91950'],
  ['91950-1234', '91950'],
  ['  91950  ', '91950'],
  // Unchanged from before
  ['555 Maple Ave, Los Angeles, CA 90008', '90008'],
  ['555 Maple Ave, Los Angeles, CA', null],
  ['90210', '90210'],
  ['90210-1234', '90210'],
  ['789 Original Pickup Rd, 90008', '90008'],
  // Nothing to read
  [null, null],
  [undefined, null],
  ['', null],
  ['   ', null],
];

describe('extractZipCode - backend and frontend give the same answer', () => {
  for (const [name, mod] of COPIES) {
    it.each(ADDRESS_CASES)(`${name}: %j -> %j`, (input, expected) => {
      expect(mod.extractZipCode(input)).toBe(expected);
    });
  }
});

// Every mapped CA prefix plus one unmapped one.
const PREFIXES = [
  '900', '901', '902', '903', '904', '905', '906', '907', '908',
  '910', '911', '912', '913', '914', '915', '916', '917', '918',
  '919', '920', '921', '922', '923', '924', '925', '926', '927', '928',
  '932', '933', '934', '935', '936', '937', '938', '939',
  '940', '941', '942', '943', '944', '945', '946', '947', '948', '949', '950', '951',
  '956', '957', '958',
  '100', // NYC - unmapped
];
const zipFor = (prefix: string) => `${prefix}01`;

describe('calculateProximityScore - backend and frontend give the same answer', () => {
  it('agrees on every pair of prefixes, in both directions', () => {
    for (const a of PREFIXES) {
      for (const b of PREFIXES) {
        expect(
          frontendZip.calculateProximityScore(zipFor(a), zipFor(b)),
          `${a} vs ${b}`
        ).toBe(backendZip.calculateProximityScore(zipFor(a), zipFor(b)));
      }
    }
  });
});

describe('calculateProximityScore - San Diego neighbors', () => {
  const SD = ['919', '920', '921'];

  for (const [name, mod] of COPIES) {
    it(`${name}: 919, 920 and 921 are neighbors of each other, both directions`, () => {
      for (const a of SD) {
        for (const b of SD) {
          if (a === b) continue;
          expect(mod.calculateProximityScore(zipFor(a), zipFor(b)), `${a} vs ${b}`).toBe(50);
        }
      }
    });

    it(`${name}: 91950 with 92101, and 92064 with 91950, score as neighbors both ways`, () => {
      expect(mod.calculateProximityScore('91950', '92101')).toBe(50);
      expect(mod.calculateProximityScore('92101', '91950')).toBe(50);
      expect(mod.calculateProximityScore('92064', '91950')).toBe(50);
      expect(mod.calculateProximityScore('91950', '92064')).toBe(50);
    });

    it(`${name}: SD_EAST (922) is left as it was - not a neighbor of 919/920/921`, () => {
      for (const sd of SD) {
        expect(mod.calculateProximityScore('92201', zipFor(sd))).toBe(30);
        expect(mod.calculateProximityScore(zipFor(sd), '92201')).toBe(30);
      }
    });
  }
});

// The neighbor table exactly as it was before this change, frozen here so
// the test can prove nothing outside the three new San Diego pairs moved.
const OLD_ADJACENT: Record<string, string[]> = {
  LA_CENTRAL: ['LA_WEST', 'LA_EAST', 'LA_NORTH', 'LA_SOUTH'],
  LA_WEST: ['LA_CENTRAL', 'LA_NORTH', 'LA_SOUTH'],
  LA_EAST: ['LA_CENTRAL', 'LA_NORTH', 'LA_SOUTH', 'SAN_BERNARDINO'],
  LA_NORTH: ['LA_CENTRAL', 'LA_WEST', 'LA_EAST'],
  LA_SOUTH: ['LA_CENTRAL', 'LA_WEST', 'LA_EAST', 'OC_NORTH'],
  OC_NORTH: ['LA_SOUTH', 'OC_SOUTH'],
  OC_SOUTH: ['OC_NORTH', 'SD_NORTH'],
  SF: ['EAST_BAY', 'PENINSULA'],
  EAST_BAY: ['SF', 'PENINSULA', 'SOUTH_BAY'],
  PENINSULA: ['SF', 'EAST_BAY', 'SOUTH_BAY'],
  SOUTH_BAY: ['EAST_BAY', 'PENINSULA'],
  RIVERSIDE: ['SAN_BERNARDINO'],
  SAN_BERNARDINO: ['RIVERSIDE', 'LA_EAST'],
};
function oldScore(zip1: string, zip2: string): number {
  if (zip1 === zip2) return 100;
  const r1 = backendZip.getZipRegion(zip1);
  const r2 = backendZip.getZipRegion(zip2);
  if (r1 === 'UNKNOWN' || r2 === 'UNKNOWN') return 50;
  if (r1 === r2) return 70;
  if (OLD_ADJACENT[r1]?.includes(r2)) return 50;
  return 30;
}

describe('calculateProximityScore - nothing else changed', () => {
  const SD_NEW = new Set(['919|920', '920|919', '919|921', '921|919', '920|921', '921|920']);

  it('every pair outside the new San Diego pairs scores exactly as before (incl. all of Los Angeles)', () => {
    for (const a of PREFIXES) {
      for (const b of PREFIXES) {
        if (SD_NEW.has(`${a}|${b}`)) continue;
        expect(backendZip.calculateProximityScore(zipFor(a), zipFor(b)), `${a} vs ${b}`).toBe(
          oldScore(zipFor(a), zipFor(b))
        );
      }
    }
  });

  it('Los Angeles examples keep their scores', () => {
    for (const [, mod] of COPIES) {
      expect(mod.calculateProximityScore('90008', '90008')).toBe(100);
      expect(mod.calculateProximityScore('90008', '90210')).toBe(70);
      expect(mod.calculateProximityScore('90008', '90703')).toBe(50);
      expect(mod.calculateProximityScore('90008', '94102')).toBe(30);
    }
  });
});
