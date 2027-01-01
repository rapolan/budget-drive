import React from 'react';
import { Clock, AlertCircle } from 'lucide-react';
import type { Student, Lesson, OtherSchoolHours, StudentBadge } from '@/types';
import { Badges } from '@/components/badges/Badges';
import { hoursLine, hoursWords, lessonsLine } from '@/utils/drivingHours';
import { formatHours } from '@/utils/formatHours';
import { proofOf, whereWords } from '@/utils/hoursElsewhere';
import { notCounted } from '@/utils/lessonKind';
import { EXTRA_LESSONS } from '@/utils/studentStatus';

interface StudentProgressCardProps {
  student: Student;
  lessons: Lesson[];
  /** Hours from another school (§123): read only here, so that the hours add up. */
  elsewhere: OtherSchoolHours[];
  today: string;
  /** Absent: there are none, or they didn't load. */
  badges?: StudentBadge[];
}

export const StudentProgressCard: React.FC<StudentProgressCardProps> = ({ student, lessons, elsewhere, today, badges }) => {
  const progress = student.progress;

  // Lesson-count stats (Completed/Scheduled/Total) are a plain count of the
  // driving lessons, not track-gated progress math - kept local. Older lessons
  // that aren't drives (§121) are in the History tab, not here: the boxes must
  // not say 3 under "2 lessons done".
  // Extra lessons are none of the finished program's (§135): they have a line of their own.
  const drives = lessons.filter(l => l.studentId === student.id && !notCounted(l));
  const studentLessons = drives.filter(l => !l.isExtra);
  const extra = (status: Lesson['status']) => drives.filter(l => l.isExtra && l.status === status).length;
  const extraWords = [[extra('completed'), 'done'], [extra('scheduled'), 'booked']].filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ');
  const completedLessons = studentLessons.filter(l => l.status === 'completed').length;
  const totalLessons = studentLessons.length;
  const scheduledLessons = studentLessons.filter(l => l.status === 'scheduled').length;

  if (!progress) {
    return (
      <div className="bg-surface rounded-lg border border-edge p-6 max-sm:border-0 max-sm:p-0">
        <p className="text-sm text-tx-secondary">Progress unavailable.</p>
      </div>
    );
  }

  const progressPercentage = progress.percentComplete;

  return (
    <div className="bg-surface rounded-lg border border-edge p-6 space-y-6 max-sm:border-0 max-sm:p-0">
      {progress.needsDateOfBirth && (
        <div className="bg-status-warning-bg border border-status-warning-border rounded-lg p-3 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-status-warning-text flex-shrink-0" />
          <span className="text-sm text-status-warning-text">
            Add a date of birth to determine this student's progress track.
          </span>
        </div>
      )}

      {/* Progress Overview */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-medium text-tx-secondary">Training Progress</h3>
          <span className="text-sm font-semibold text-primary">
            {progress.track === 'hours' ? hoursLine(progress) : progress.displayLabel}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-surface3 rounded-full h-3 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              progressPercentage >= 100
                ? 'bg-status-success-text'
                : progressPercentage >= 75
                ? 'bg-primary'
                : 'bg-status-warning-text'
            }`}
            style={{ width: `${progressPercentage}%` }}
          />
        </div>

        {!(progress.track === 'lessons' && progress.lessonsBooked === 0) && (
          <div className="mt-1 text-sm text-tx-muted text-right">
            {progressPercentage.toFixed(1)}% Complete
          </div>
        )}
        {progress.track === 'hours' && <p className="mt-1 text-sm text-tx-secondary">{lessonsLine(progress)}</p>}
      </div>

      {/* Hours requirement (minors only) - the legally meaningful figure for
          California behind-the-wheel training. */}
      {progress.track === 'hours' && (
        <div className="bg-status-info-bg border border-status-info-border rounded-lg p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-status-info-text">Required Hours</span>
            <span className="text-sm font-semibold text-status-info-text">{hoursLine(progress)}</span>
          </div>
          <p className="mt-1 text-sm text-tx-secondary">
            California requires {formatHours(progress.hoursRequired)} behind-the-wheel hours for minors - this is the legally required figure.
          </p>
        </div>
      )}

      {elsewhere.length > 0 && (
        <div>
          <h3 className="text-sm font-medium text-tx-secondary">Hours at another school</h3>
          <ul className="mt-1 space-y-1">
            {elsewhere.map((entry) => (
              <li key={entry.id} className="break-words text-sm text-tx-primary [overflow-wrap:anywhere]">
                {hoursWords(entry.hours)}, {whereWords(entry, today)}. {proofOf(entry).onFile}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <div className="text-center px-1 py-3 sm:p-3 bg-status-success-bg rounded-lg">
          <div className="text-2xl font-bold text-status-success-text">{completedLessons}</div>
          <div className="text-sm text-status-success-text mt-1">Completed</div>
        </div>
        <div className="text-center px-1 py-3 sm:p-3 bg-status-info-bg rounded-lg">
          <div className="text-2xl font-bold text-status-info-text">{scheduledLessons}</div>
          <div className="text-sm text-status-info-text mt-1">Scheduled</div>
        </div>
        <div className="text-center px-1 py-3 sm:p-3 bg-surface2 rounded-lg">
          <div className="text-2xl font-bold text-tx-primary">{totalLessons}</div>
          <div className="text-sm text-tx-secondary mt-1">Total</div>
        </div>
      </div>

      {extraWords && <p className="text-sm text-tx-primary">{EXTRA_LESSONS}: {extraWords}</p>}

      {badges && badges.length > 0 && (
        <div>
          <h3 className="mb-3 text-sm font-medium text-tx-secondary">Badges</h3>
          <Badges badges={badges} today={today} />
        </div>
      )}

      {/* Next Lesson Indicator */}
      {scheduledLessons > 0 && (
        <div className="bg-status-info-bg border border-status-info-border rounded-lg p-3">
          <div className="flex items-center gap-2 text-status-info-text">
            <Clock className="h-4 w-4" />
            <span className="text-sm font-medium">
              {scheduledLessons} lesson{scheduledLessons > 1 ? 's' : ''} scheduled
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
