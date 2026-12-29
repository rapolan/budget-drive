import { apiClient } from './client';
import type { ApiResponse } from '@/types';

/** The numbers at the top of a page (docs/ARCHITECTURE.md §132), counted by the server for the whole school. */
export interface StudentNumbers {
  newThisMonth: number;
  /** Last month up to the same day. */
  newLastMonth: number;
  lessonBooked: number;
  finishedThisMonth: number;
  finishedLastMonth: number;
}
export interface LessonNumbers {
  today: number;
  thisWeek: number;
  doneThisMonth: number;
  doneMinutesThisMonth: number;
}

/** One that isn't there is a failure, so that it is never shown as a 0. */
async function read<T>(path: string, names: (keyof T & string)[]): Promise<T> {
  const { data } = (await apiClient.get<ApiResponse<Record<string, unknown>>>(path)).data;
  return Object.fromEntries(
    names.map((name) => {
      const value = data?.[name] ?? NaN;
      if (!Number.isFinite(Number(value))) throw new Error(`${path}: no ${name}`);
      return [name, Number(value)];
    })
  ) as T;
}

export const pageNumbersApi = {
  students: () => read<StudentNumbers>('/students/numbers', ['newThisMonth', 'newLastMonth', 'lessonBooked', 'finishedThisMonth', 'finishedLastMonth']),
  /** `instructorId`: only that instructor's. */
  lessons: (instructorId?: string) =>
    read<LessonNumbers>(`/lessons/numbers${instructorId ? `?instructorId=${encodeURIComponent(instructorId)}` : ''}`, ['today', 'thisWeek', 'doneThisMonth', 'doneMinutesThisMonth']),
};
