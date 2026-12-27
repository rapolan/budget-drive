import React, { useState } from 'react';
import { CheckCircle, Clock, XCircle, Calendar, MapPin } from 'lucide-react';
import type { Lesson, Instructor } from '@/types';
import { format12Hour, formatShortDate } from '@/utils/timeFormat';
import { Button } from '@/components/common';
import { cancelReasonLabel } from '@/utils/cancelReasons';
import { notCounted } from '@/utils/lessonKind';

const COLLAPSED_COUNT = 3;

interface LessonHistoryTimelineProps {
  lessons: Lesson[];
  instructors: Instructor[];
}

export const LessonHistoryTimeline: React.FC<LessonHistoryTimelineProps> = ({
  lessons,
  instructors,
}) => {
  const [expanded, setExpanded] = useState(false);

  // Sort lessons by date (most recent first)
  const sortedLessons = [...lessons].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  );

  // Capped to the 3 most relevant (most recent) by default - a long
  // history otherwise makes the tab scroll far past what's usually needed.
  const visibleLessons = expanded ? sortedLessons : sortedLessons.slice(0, COLLAPSED_COUNT);
  const hasMore = sortedLessons.length > COLLAPSED_COUNT;

  const getInstructorName = (instructorId: string): string => {
    const instructor = instructors.find(i => i.id === instructorId);
    return instructor?.fullName || 'Unknown Instructor';
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'completed':
        return <CheckCircle className="h-5 w-5 text-status-success-text" />;
      case 'scheduled':
        return <Clock className="h-5 w-5 text-primary" />;
      case 'cancelled':
        return <XCircle className="h-5 w-5 text-status-danger-text" />;
      default:
        return <Calendar className="h-5 w-5 text-tx-secondary" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'completed':
        return 'bg-status-success-bg border-status-success-border';
      case 'scheduled':
        return 'bg-status-info-bg border-status-info-border';
      case 'cancelled':
        return 'bg-status-danger-bg border-status-danger-border';
      default:
        return 'bg-surface2 border-edge';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'completed':
        return 'Completed';
      case 'scheduled':
        return 'Scheduled';
      case 'cancelled':
        return 'Cancelled';
      default:
        return status;
    }
  };

  if (sortedLessons.length === 0) {
    return (
      <div className="text-center py-12">
        <Calendar className="h-12 w-12 text-tx-muted mx-auto mb-3" />
        <p className="text-sm text-tx-muted">No lessons scheduled yet</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {visibleLessons.map((lesson, index) => (
        <div key={lesson.id} className="relative">
          {/* Timeline connector */}
          {index < visibleLessons.length - 1 && (
            <div
              className="absolute left-6 top-12 bottom-0 w-0.5 bg-surface3"
              style={{ transform: 'translateX(-50%)' }}
            />
          )}

          {/* Lesson Card */}
          <div className={`border rounded-lg p-4 ${getStatusColor(lesson.status)}`}>
            <div className="flex items-start gap-4">
              {/* Status Icon */}
              <div className="flex-shrink-0 mt-1">
                {getStatusIcon(lesson.status)}
              </div>

              {/* Lesson Details */}
              <div className="flex-1 min-w-0">
                {/* Date and Time */}
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <h4 className="text-sm font-semibold text-tx-primary">
                      {formatShortDate(lesson.date)}
                    </h4>
                    <p className="text-xs text-tx-secondary">
                      {format12Hour(lesson.startTime)} - {format12Hour(lesson.endTime)}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-medium px-2 py-1 rounded ${
                      lesson.status === 'completed'
                        ? 'bg-status-success-bg text-status-success-text'
                        : lesson.status === 'scheduled'
                        ? 'bg-status-info-bg text-status-info-text'
                        : 'bg-status-danger-bg text-status-danger-text'
                    }`}
                  >
                    {getStatusLabel(lesson.status)}
                  </span>
                </div>

                {/* Lesson Type */}
                <div className="mb-2">
                  <span className="text-sm text-tx-secondary capitalize">
                    {lesson.lessonType.replace(/_/g, ' ')}
                  </span>
                  {notCounted(lesson) && <p className="text-sm text-tx-muted">{notCounted(lesson)}</p>}
                </div>

                {/* Why it was cancelled (§71), when a reason was given */}
                {lesson.status === 'cancelled' && cancelReasonLabel(lesson.cancelReason) && (
                  <p className="mb-2 text-sm text-status-danger-text">
                    Reason: {cancelReasonLabel(lesson.cancelReason)}
                  </p>
                )}

                {/* Instructor */}
                <div className="flex items-center gap-2 text-sm text-tx-secondary mb-2">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                  <span>{getInstructorName(lesson.instructorId)}</span>
                </div>

                {/* Pickup Location */}
                {lesson.pickupAddress && (
                  <div className="flex items-start gap-2 text-sm text-tx-secondary">
                    <MapPin className="h-4 w-4 mt-0.5 flex-shrink-0" />
                    <span className="truncate">{lesson.pickupAddress}</span>
                  </div>
                )}

                {/* Notes if any */}
                {lesson.notes && (
                  <div className="mt-3 p-2 bg-surface rounded border border-edge">
                    <p className="text-xs text-tx-secondary italic">{lesson.notes}</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ))}

      {hasMore && (
        <div className="flex justify-center pt-2">
          <Button type="button" variant="ghost" onClick={() => setExpanded((e) => !e)}>
            {expanded ? 'Show less' : `Show all (${sortedLessons.length})`}
          </Button>
        </div>
      )}
    </div>
  );
};
