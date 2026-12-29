import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Check, UserPlus } from 'lucide-react';
import { pageNumbersApi } from '@/api';
import { NumberCards } from '@/components/common/NumberCards';

const count = (n: number) => n.toLocaleString('en-US');
const students = (n: number) => (n === 1 ? 'student' : 'students');

/** Against last month up to the same day: "+5", "−3", and nothing for no difference. */
function against(now: number, before: number) {
  const by = now - before;
  const sign = by === 0 ? undefined : `${by > 0 ? '+' : '−'}${count(Math.abs(by))}`;
  return {
    extra: sign && `${sign} on last month`,
    shortExtra: sign,
    words: by === 0 ? 'as many as by this day last month' : `${count(Math.abs(by))} ${by > 0 ? 'more' : 'fewer'} than by this day last month`,
  };
}

/** New, booked and finished students of the whole school (docs/ARCHITECTURE.md §132), whatever is searched or filtered. */
export const StudentNumbers: React.FC<{ today: string | null }> = ({ today }) => {
  const { data, isError } = useQuery({
    // Under ['students'], so whatever refreshes the students refreshes this; `today`: a new day at the school asks again.
    queryKey: ['students', 'numbers', today],
    queryFn: pageNumbersApi.students,
    enabled: today !== null,
  });
  const added = data && against(data.newThisMonth, data.newLastMonth);
  const finished = data && against(data.finishedThisMonth, data.finishedLastMonth);

  return (
    <NumberCards
      label="Students in numbers"
      state={isError ? 'failed' : data ? 'ready' : 'loading'}
      cards={[
        {
          icon: UserPlus, tone: 'accent', label: 'New this month', short: 'New',
          ...(data && { value: count(data.newThisMonth), extra: added!.extra, shortExtra: added!.shortExtra, sentence: `${count(data.newThisMonth)} new ${students(data.newThisMonth)} this month, ${added!.words}` }),
        },
        {
          icon: CalendarDays, tone: 'success', label: 'Lesson booked', short: 'Booked',
          ...(data && { value: count(data.lessonBooked), sentence: `${count(data.lessonBooked)} ${students(data.lessonBooked)} ${data.lessonBooked === 1 ? 'has' : 'have'} a lesson booked` }),
        },
        {
          icon: Check, tone: 'quiet', label: 'Finished this month', short: 'Finished',
          ...(data && { value: count(data.finishedThisMonth), extra: finished!.extra, shortExtra: finished!.shortExtra, sentence: `${count(data.finishedThisMonth)} ${students(data.finishedThisMonth)} finished this month, ${finished!.words}` }),
        },
      ]}
    />
  );
};
