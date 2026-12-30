import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, Check } from 'lucide-react';
import { pageNumbersApi } from '@/api';
import { NumberCards } from '@/components/common/NumberCards';

const count = (n: number) => n.toLocaleString('en-US');
const lessons = (n: number) => `${count(n)} ${n === 1 ? 'lesson' : 'lessons'}`;

interface LessonNumbersProps {
  today: string | null;
  /** The one chosen in the page's menu; none: the whole school. */
  instructor?: { id: string; name: string };
  /** Off until it is known whether a saved choice still exists. */
  enabled: boolean;
}

/** Lessons today, this week and done this month (docs/ARCHITECTURE.md §132), whatever dates the calendar shows. */
export const LessonNumbers: React.FC<LessonNumbersProps> = ({ today, instructor, enabled }) => {
  const { data, isError } = useQuery({
    // Under ['lessons'], so whatever refreshes the lessons refreshes this. The
    // instructor is in the key: nobody's numbers stand under another name.
    queryKey: ['lessons', 'numbers', instructor?.id ?? 'all', today],
    queryFn: () => pageNumbersApi.lessons(instructor?.id),
    enabled: enabled && today !== null,
  });
  const hours = data && Math.round(data.doneMinutesThisMonth / 6) / 10;

  return (
    <NumberCards
      label={`Lessons in numbers${instructor ? `, ${instructor.name}` : ''}`}
      state={isError ? 'failed' : data ? 'ready' : 'loading'}
      cards={[
        { icon: Calendar, tone: 'accent', label: 'Today', ...(data && { value: count(data.today), sentence: `${lessons(data.today)} today` }) },
        { icon: Calendar, tone: 'violet', label: 'This week', ...(data && { value: count(data.thisWeek), sentence: `${lessons(data.thisWeek)} this week` }) },
        {
          icon: Check, tone: 'success', label: 'Done this month', short: 'Done', room: '00.0 hrs',
          ...(data && {
            value: count(data.doneThisMonth),
            extra: `${count(hours!)} ${hours === 1 ? 'hr' : 'hrs'}`,
            // Whole ones on a phone from 100 on: "104 205.5 hrs" doesn't fit beside each other.
            ...((hours! >= 100 || data.doneThisMonth >= 100) && { shortExtra: `${count(Math.round(hours!))} ${Math.round(hours!) === 1 ? 'hr' : 'hrs'}` }),
            sentence: `${lessons(data.doneThisMonth)} done this month, ${count(hours!)} ${hours === 1 ? 'hour' : 'hours'}`,
          }),
        },
      ]}
    />
  );
};
