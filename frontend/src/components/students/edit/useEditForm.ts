import { useEffect, useRef, useState } from 'react';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { digits } from '@/utils/people';

export type Values = Record<string, string | boolean>;
type Key<T> = keyof T & string;
/** What was wrong, by the field it is about; `general` when it is about none. */
export type Problems<T> = Partial<Record<Key<T> | 'general', string>>;

export const TRY_AGAIN = "This didn't save. Try again.";

/** Typing a phone number again the way the app writes it, or a space at the end, is no change. */
export const same = (key: string, a: string | boolean, b: string | boolean): boolean => {
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  if (/phone/i.test(key) && a.trim() && b.trim()) return digits(a) === digits(b);
  return a.trim() === b.trim();
};

interface Options<T extends Values, Saved> {
  /** What is saved now. It can change while somebody types: what isn't touched follows it. */
  onFile: T;
  /** The rules of the form, about what changed. The server checks again. */
  check?: (values: T, changed: Key<T>[]) => Problems<T>;
  send: (values: T, changed: Key<T>[]) => Promise<Saved>;
  /** Also when there was nothing to save: then without an answer. */
  onDone: (saved?: Saved) => void;
  /** The field a refusal of the server is about. */
  fieldOf?: (said: string, changed: Key<T>[]) => Key<T> | undefined;
  /** Instead of "This didn't save. Try again.", when the server gives no reason. */
  noReason?: (changed: Key<T>[]) => string;
  /** Not in view or in use now: never sent. */
  unused?: (key: Key<T>, values: T) => boolean;
  /** Sends also when nothing is filled in: the server says what is missing. */
  always?: boolean;
}

/**
 * One form of a panel (docs/ARCHITECTURE.md §112). It holds only what was typed,
 * over what is on file, so a save sends no more than that and a student who is
 * read again meanwhile overwrites nothing.
 */
export function useEditForm<T extends Values, Saved = unknown>({ onFile, check, send, onDone, fieldOf, noReason, unused, always }: Options<T, Saved>) {
  const [typed, setTyped] = useState<Partial<T>>({});
  const [problems, setProblems] = useState<Problems<T>>({});
  const [saving, setSaving] = useState(false);
  const sendOnce = useSendOnce();
  const formRef = useRef<HTMLFormElement>(null);

  const values = { ...onFile, ...typed } as T;
  const changed = (Object.keys(typed) as Key<T>[]).filter((key) => !same(key, values[key], onFile[key]) && !unused?.(key, values));

  // The first field with something wrong gets the focus, else the words themselves.
  const [stopped, setStopped] = useState(0);
  useEffect(() => {
    if (stopped === 0) return;
    const form = formRef.current;
    (form?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form?.querySelector<HTMLElement>('[data-problem]'))?.focus();
  }, [stopped]);
  const stop = (found: Problems<T>) => {
    setProblems(found);
    setStopped((n) => n + 1);
  };

  const set = <K extends Key<T>>(key: K, value: T[K]) => {
    if (saving) return;
    setTyped((now) => {
      const next = { ...now, [key]: value };
      // Back to what is on file: untouched again.
      if (value === onFile[key]) delete next[key];
      return next;
    });
    setProblems((now) => ({ ...now, [key]: undefined, general: undefined }));
  };

  /** What the browser knows and the value doesn't say: half a date reads as an empty one. */
  const unreadable = (): Problems<T> => {
    const found: Problems<T> = {};
    for (const input of formRef.current?.querySelectorAll('input') ?? []) {
      const key = input.name as Key<T>;
      if (input.validity.badInput) found[key] = 'Enter the whole date, or clear it.';
      else if (input.validity.typeMismatch && changed.includes(key)) found[key] = 'Enter a whole email address, like name@example.com.';
    }
    return found;
  };

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (saving) return;
    const found: Problems<T> = { ...check?.(values, changed), ...unreadable() };
    if (Object.values(found).some(Boolean)) return stop(found);
    if (changed.length === 0 && !always) return onDone();
    sendOnce(async () => {
      setSaving(true);
      setProblems({});
      try {
        const saved = await send(values, changed);
        setSaving(false);
        onDone(saved);
      } catch (error) {
        setSaving(false);
        const status = (error as { response?: { status?: number } })?.response?.status;
        // From 500 up it is no reason, only that it went wrong.
        const reason = status !== undefined && status < 500 ? apiErrorMessage(error, '') : '';
        const field = reason ? fieldOf?.(reason, changed) : undefined;
        stop({ [field ?? 'general']: reason || (noReason?.(changed) ?? TRY_AGAIN) } as Problems<T>);
      }
    });
  };

  return {
    values, changed, saving, set, submit, formRef,
    dirty: changed.length > 0,
    problem: problems.general,
    /** Everything a field needs of the form. */
    field: (name: Key<T>) => ({ name, value: String(values[name] ?? ''), problem: problems[name], onChange: (value: string) => set(name, value as T[typeof name]) }),
    reset: () => {
      setTyped({});
      setProblems({});
    },
  };
}
