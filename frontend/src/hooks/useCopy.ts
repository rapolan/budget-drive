import { useEffect, useState } from 'react';

/** Copies words, and says for a moment that it did; or that the browser refused. */
export const useCopy = (words: string) => {
  const [state, setState] = useState<'copied' | 'refused' | null>(null);
  useEffect(() => {
    if (state !== 'copied') return;
    const over = setTimeout(() => setState(null), 2500);
    return () => clearTimeout(over);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words);
      setState('copied');
    } catch {
      setState('refused');
    }
  };
  return { state, copy };
};
