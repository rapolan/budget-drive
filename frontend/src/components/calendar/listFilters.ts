import type { DateRangeValue } from '@/components/common';
import type { Lesson } from '@/types';

export type StatusFilter = 'all' | 'today' | Lesson['status'];
export interface ListFilters {
  search: string;
  status: StatusFilter;
  range: DateRangeValue;
  page: number;
}
export const NO_FILTERS: ListFilters = { search: '', status: 'scheduled', range: { start: '', end: '', preset: 'all' }, page: 1 };
