import { describe, it, expect } from 'vitest';
import { getDisplayName, getInitials, hasFullName } from './userDisplay';

describe('getInitials', () => {
  it.each([
    [{ fullName: 'Sam Rivera', email: 'sam@example.com' }, 'SR'],
    [{ fullName: 'sam rivera', email: 'sam@example.com' }, 'SR'],
    [{ fullName: '  Sam   Rivera  ', email: 'sam@example.com' }, 'SR'],
    [{ fullName: 'Mary Jane van der Berg', email: 'm@example.com' }, 'MB'], // first + last word
    [{ fullName: "Siobhán O'Neil", email: 's@example.com' }, 'SO'], // apostrophe + accent
    [{ fullName: "O'Brien", email: 'o@example.com' }, 'O'], // only a first name -> one letter
    [{ fullName: 'Mary-Jane', email: 'm@example.com' }, 'M'],
    [{ fullName: 'Élodie Brûlé', email: 'e@example.com' }, 'ÉB'],
    [{ fullName: '李小龍', email: 'l@example.com' }, '李'],
    [{ fullName: '"Zoe" Müller', email: 'z@example.com' }, 'ZM'], // leading punctuation skipped
    [{ fullName: 'A'.repeat(500), email: 'a@example.com' }, 'A'], // very long, still fine
  ])('%j -> %s', (user, expected) => {
    expect(getInitials(user)).toBe(expected);
  });

  it('falls back to the first letter of the email when there is no name', () => {
    expect(getInitials({ fullName: null, email: 'pat@example.com' })).toBe('P');
    expect(getInitials({ fullName: '', email: 'pat@example.com' })).toBe('P');
    expect(getInitials({ fullName: '   ', email: 'pat@example.com' })).toBe('P');
    expect(getInitials({ email: '1st.driver@example.com' })).toBe('1');
  });

  it('never throws and never returns an empty string', () => {
    expect(getInitials(null)).toBe('?');
    expect(getInitials(undefined)).toBe('?');
    expect(getInitials({ fullName: null, email: null })).toBe('?');
    expect(getInitials({ fullName: '!!! ---', email: '' })).toBe('?');
    expect(getInitials({ fullName: '😀 😀', email: 'x@example.com' })).toBe('X'); // no letters in the name -> email
  });
});

describe('getDisplayName / hasFullName', () => {
  it('prefers the trimmed full name, then the email, then an empty string', () => {
    expect(getDisplayName({ fullName: '  Sam Rivera ', email: 'sam@example.com' })).toBe('Sam Rivera');
    expect(getDisplayName({ fullName: null, email: 'sam@example.com' })).toBe('sam@example.com');
    expect(getDisplayName({ fullName: '   ', email: 'sam@example.com' })).toBe('sam@example.com');
    expect(getDisplayName(null)).toBe('');
  });

  it('hasFullName is false for null, empty and whitespace-only names', () => {
    expect(hasFullName({ fullName: 'Sam' })).toBe(true);
    expect(hasFullName({ fullName: null })).toBe(false);
    expect(hasFullName({ fullName: '' })).toBe(false);
    expect(hasFullName({ fullName: '  ' })).toBe(false);
    expect(hasFullName(null)).toBe(false);
  });
});
