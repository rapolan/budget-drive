import { useCallback, useRef } from 'react';

/**
 * Sends one save at a time: `sendOnce(() => save.mutateAsync())`.
 *
 * A ref, not isPending: both clicks of a fast double click can land before
 * the page redraws and disables the button. It is free again once the save
 * is done, whether it worked or failed. What went wrong is on the mutation
 * (`save.error`), as with `mutate`.
 */
export function useSendOnce() {
  const sending = useRef(false);
  return useCallback((send: () => Promise<unknown>) => {
    if (sending.current) return;
    sending.current = true;
    const done = () => {
      sending.current = false;
    };
    send().then(done, done);
  }, []);
}
