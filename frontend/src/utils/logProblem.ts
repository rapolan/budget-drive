import { isAxiosError } from 'axios';

/**
 * Writes what went wrong to the browser's console, without personal data. A
 * failed request carries everything that was typed in the form and everything
 * the server answered: of that, only the message, the status and the error's
 * own code are written.
 */
export function logProblem(what: string, error: unknown) {
  if (isAxiosError(error)) console.error(what, error.message, { status: error.response?.status, code: error.code });
  else console.error(what, error instanceof Error ? `${error.name}: ${error.message}` : typeof error);
}
