/** The ready-made colors, for the school (Settings > Branding) and for each person (My look). */
export const COLOR_PRESETS: readonly { name: string; color: string }[] = [
  { name: 'Ocean Blue', color: '#3B82F6' },
  { name: 'Slate Pro', color: '#475569' },
  { name: 'Emerald', color: '#059669' },
  { name: 'Crimson', color: '#DC2626' },
  { name: 'Midnight', color: '#1E40AF' },
  { name: 'Violet', color: '#7C3AED' },
];

export const sameColor = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
