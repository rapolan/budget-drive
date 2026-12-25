import React from 'react';
import { useTenant } from '@/contexts/TenantContext';
import type { Lesson } from '@/types';
import { DEFAULT_TENANT_TIMEZONE, formatInstantInTenantZone } from '@/utils/timeFormat';

type Moment = Date | string | null | undefined;
const msOf = (moment: Moment) => (moment ? new Date(moment).getTime() : NaN);
const sameMoment = (a: Moment, b: Moment) => Math.abs(msOf(a) - msOf(b)) < 1000;

/**
 * Who made the last change, when that is known. `updatedBy` is only the last
 * person to edit the lesson: marking it, and the instructor's own note, move
 * `updatedAt` on without it. Better no name than the wrong one.
 */
function lastChangedBy(lesson: Lesson): string | null | undefined {
  if (sameMoment(lesson.updatedAt, lesson.reviewedAt)) {
    if (!lesson.reviewedBy) return null;
    if (lesson.reviewedBy === lesson.updatedBy) return lesson.updatedByName;
    return lesson.reviewedBy === lesson.createdBy ? lesson.createdByName : null;
  }
  return sameMoment(lesson.updatedAt, lesson.instructorNoteUpdatedAt) ? null : lesson.updatedByName;
}

const Lines: React.FC<{ lesson: Lesson }> = ({ lesson }) => {
  const { tenantNow } = useTenant();
  const line = (what: string, who: string | null | undefined, when: Date) =>
    `${what}${who ? ` by ${who},` : ''} ${formatInstantInTenantZone(when, tenantNow?.timezone ?? DEFAULT_TENANT_TIMEZONE)}`;
  const changed = msOf(lesson.updatedAt) > msOf(lesson.createdAt) + 1000;
  return (
    <div className="text-xs leading-5 text-tx-secondary">
      <p>{line('Booked', lesson.createdByName, lesson.createdAt)}</p>
      {changed && <p>{line('Last changed', lastChangedBy(lesson), lesson.updatedAt)}</p>}
    </div>
  );
};

/** The end of a lesson's panel. Nothing where the lesson came without the names (Day, Home). */
export const LessonAudit: React.FC<{ lesson: Lesson }> = ({ lesson }) =>
  lesson.createdByName || lesson.updatedByName ? <Lines lesson={lesson} /> : null;
