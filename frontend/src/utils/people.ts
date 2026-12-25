import type { Guardian, LinkedGuardian } from '@/types';

/** A phone number as a tel: or sms: link wants it. */
export const digits = (phone: string): string => phone.replace(/[^\d+]/g, '');

export const relation = (word: string | null): string => {
  const words = (word ?? 'guardian').replace(/_/g, ' ');
  return words === 'other' ? 'Guardian' : words[0].toUpperCase() + words.slice(1);
};

export const guardianName = (g: Pick<Guardian, 'firstName' | 'lastName'>): string => [g.firstName, g.lastName].filter(Boolean).join(' ') || 'Guardian';

export const primaryFirst = (guardians: LinkedGuardian[]): LinkedGuardian[] => [...guardians].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
