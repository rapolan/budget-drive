import { useCallback, useRef, useState } from 'react';
import { isChanged } from '@/utils/formChanges';

/**
 * A form that starts from what is saved, while the saved values are fetched
 * again behind it (TenantContext does so on every tab focus and every five
 * minutes). What somebody typed and hasn't saved yet stays; every other box
 * follows the server (docs/ARCHITECTURE.md section 87).
 *
 * - `follow(saved)`: new values from the server.
 * - `sent(form)`: this form was saved, so the next values from the server
 *   replace it, in the way the server wrote them down.
 * - `dirty`: something typed is not saved yet.
 */
export function useSavedForm<T extends object>(initial: T) {
  const [form, setForm] = useState<T>(initial);
  const base = useRef<T>(initial);
  // The same again, to draw with.
  const [lastSaved, setLastSaved] = useState<T>(initial);

  const follow = useCallback((saved: T) => {
    const before = base.current;
    base.current = saved;
    setLastSaved(saved);
    setForm((shown) => {
      const next = { ...saved };
      for (const key of Object.keys(saved) as (keyof T)[]) {
        if (shown[key] !== before[key]) next[key] = shown[key];
      }
      return next;
    });
  }, []);

  const sent = useCallback((saved: T) => {
    base.current = saved;
    setLastSaved(saved);
  }, []);

  return { form, setForm, follow, sent, dirty: isChanged(form, lastSaved) };
}
