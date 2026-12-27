import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TODAY, hours, minor, row } from '@/test/studentsPage';
import type { OverviewStudent } from '@/api/students';
import { shortHours } from '@/utils/drivingHours';
import { FinishDialog } from './FinishDialog';

afterEach(cleanup);

const open = (over: object) => {
  const student = row('Mia Minor', { firstName: 'Mia', ...minor, ...over }) as OverviewStudent;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FinishDialog name="Mia Minor" enrollmentId="btw-1" short={shortHours(student.progress, student, TODAY)} fallbackRef={React.createRef()} onClose={() => {}} onDone={() => {}} />
    </QueryClientProvider>
  );
};

// Finish isn't offered below the hours; a lesson corrected meanwhile can still
// leave this dialog open for somebody who isn't there any more (§122).
it.each<[string, object, string | null, string]>([
  ['3 of 6', hours(3, 6, 3), "Mia has 3 of 6 driving hours.A minor can't get the DMV certificate before 6 hours.", 'Complete with 3 of 6 hours'],
  ["the student's own hours", hours(4.5, 10, 3), "Mia has 4.5 of 10 driving hours.A minor can't get the DMV certificate before 10 hours.", 'Complete with 4.5 of 10 hours'],
  ['no required hours', hours(4, 0, 2), "Mia has 4 driving hours.The required hours aren't set.", 'Complete with 4 hours'],
  ['reached', hours(6, 6, 6), null, 'Confirm complete'],
])('%s', (_what, over, words, button) => {
  open(over);
  expect(screen.queryByTestId('short-hours')?.textContent ?? null).toBe(words);
  expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
});
