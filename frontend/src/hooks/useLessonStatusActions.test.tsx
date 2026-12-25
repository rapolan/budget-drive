import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { installSchool, lessonOn, removeSchool, school, THURSDAY } from '@/test/lessonsPage';
import { useLessonStatusActions, type MarkAction } from './useLessonStatusActions';

beforeEach(() => installSchool());
afterEach(() => removeSchool());

// Everything that shows a fee or a balance is asked for again (docs/ARCHITECTURE.md §107).
const SHOWN = [
  ['fee-flags', 'student', 's'],
  ['fee-flags', 'student', 's', 'history'],
  ['fee-flags', 'instructor', 'i'],
  ['instructor-fee-flags', 'i'],
  ['students'],
  ['students', 's', 'detail'],
  ['student', 's'],
  ['payments'],
  ['payments', 'student', 's'],
  ['payments', 'who-owes-you'],
  ['who-owes-you'],
  ['payment-status', 'e', 150],
  ['close-out-preview', 's'],
  ['approvals', 'summary'],
  ['lessons'],
  ['dashboard', 'review-queue'],
];

it.each(['complete', 'noShow', 'cancel'] as MarkAction[])('%s refreshes fees and balances everywhere', async (action) => {
  const client = new QueryClient();
  SHOWN.forEach((key) => client.setQueryData(key, {}));
  client.setQueryData(['vehicles'], {});
  const lesson = lessonOn(THURSDAY, 'Ava Mitchell', '08:00', '10:00');
  school.lessons = [lesson];
  const { result } = renderHook(() => useLessonStatusActions(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await act(async () => void (await result.current.markLesson(action, lesson.id, true)));
  expect(SHOWN.filter((key) => !client.getQueryState(key)?.isInvalidated)).toEqual([]);
  expect(client.getQueryState(['vehicles'])?.isInvalidated).toBe(false);
});
