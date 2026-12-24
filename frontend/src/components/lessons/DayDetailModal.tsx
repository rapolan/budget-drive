import React from 'react';
import { X, Calendar as CalendarIcon, Clock, User } from 'lucide-react';
import type { Lesson, Instructor } from '@/types';

interface DayDetailModalProps {
  date: Date;
  lessons: Lesson[];
  availability: Array<{ instructorId: string; instructorName: string; startTime: string; endTime: string }>;
  instructors: Instructor[];
  onClose: () => void;
  onLessonClick: (lesson: Lesson) => void;
  onAvailabilityClick?: (instructorId: string, date: Date, startTime: string, endTime: string) => void;
  getStudentName: (id: string) => string;
  getInstructorName: (id: string) => string;
  lessonDuration?: number; // in minutes, defaults to 120
  bufferTime?: number; // in minutes, defaults to 30
  searchTerm?: string;
}

export const DayDetailModal: React.FC<DayDetailModalProps> = ({
  date,
  lessons,
  availability,
  instructors,
  onClose,
  onLessonClick,
  onAvailabilityClick,
  getStudentName,
  getInstructorName,
  lessonDuration = 120,
  bufferTime = 30,
  searchTerm = '',
}) => {
  const formatTime = (time: string) => {
    const [hours, minutes] = time.split(':');
    const hour = parseInt(hours);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const displayHour = hour % 12 || 12;
    return `${displayHour}:${minutes} ${ampm}`;
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'scheduled':
        return <span className="text-xs px-2 py-0.5 rounded-full bg-status-info-bg text-status-info-text">Scheduled</span>;
      case 'completed':
        return <span className="text-xs px-2 py-0.5 rounded-full bg-status-success-bg text-status-success-text">Completed</span>;
      case 'cancelled':
        return <span className="text-xs px-2 py-0.5 rounded-full bg-status-danger-bg text-status-danger-text">Cancelled</span>;
      case 'no_show':
        return <span className="text-xs px-2 py-0.5 rounded-full bg-status-warning-bg text-status-warning-text">No Show</span>;
      default:
        return null;
    }
  };

  // Check if a lesson matches the search term
  const lessonMatchesSearch = (lesson: Lesson): boolean => {
    if (!searchTerm) return false;
    const search = searchTerm.toLowerCase();
    const studentName = getStudentName(lesson.studentId).toLowerCase();
    const instructorName = getInstructorName(lesson.instructorId).toLowerCase();
    return (
      studentName.includes(search) ||
      instructorName.includes(search) ||
      lesson.lessonType.toLowerCase().includes(search) ||
      lesson.status.toLowerCase().includes(search)
    );
  };

  // Helper to convert time string to minutes since midnight
  const timeToMinutes = (time: string): number => {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  };

  // Helper to convert minutes since midnight to time string
  const minutesToTime = (minutes: number): string => {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}`;
  };

  // Check if a time slot overlaps with any booked lesson (including buffer time)
  const isSlotBooked = (instructorId: string, slotStart: string, slotEnd: string): boolean => {
    const slotStartMin = timeToMinutes(slotStart);
    const slotEndMin = timeToMinutes(slotEnd);

    return lessons.some(lesson => {
      if (lesson.instructorId !== instructorId) return false;

      const lessonStartMin = timeToMinutes(lesson.startTime);
      const lessonEndMin = timeToMinutes(lesson.endTime);

      // Check for overlap including buffer time after the lesson
      // A slot conflicts if it starts before the lesson ends + buffer
      return (slotStartMin < lessonEndMin + bufferTime && slotEndMin > lessonStartMin);
    });
  };

  // Break down availability blocks into individual lesson slots
  const breakDownAvailabilityIntoSlots = (
    instructorId: string,
    startTime: string,
    endTime: string
  ): Array<{ startTime: string; endTime: string }> => {
    const slots: Array<{ startTime: string; endTime: string }> = [];
    const startMinutes = timeToMinutes(startTime);
    const endMinutes = timeToMinutes(endTime);

    let currentStart = startMinutes;

    while (currentStart + lessonDuration <= endMinutes) {
      const currentEnd = currentStart + lessonDuration;
      const slotStart = minutesToTime(currentStart);
      const slotEnd = minutesToTime(currentEnd);

      // Only add slot if it's not already booked
      if (!isSlotBooked(instructorId, slotStart, slotEnd)) {
        slots.push({
          startTime: slotStart,
          endTime: slotEnd,
        });
      }

      // Move to next slot: lesson duration + buffer time
      currentStart = currentEnd + bufferTime;
    }

    return slots;
  };

  // Group lessons and availability by instructor
  const instructorSchedules = new Map<string, {
    instructor: Instructor;
    lessons: Lesson[];
    availableSlots: Array<{ startTime: string; endTime: string }>;
  }>();

  // Add lessons to schedule
  lessons.forEach(lesson => {
    const instructor = instructors.find(i => i.id === lesson.instructorId);
    if (!instructor) return;

    if (!instructorSchedules.has(lesson.instructorId)) {
      instructorSchedules.set(lesson.instructorId, {
        instructor,
        lessons: [],
        availableSlots: [],
      });
    }
    instructorSchedules.get(lesson.instructorId)!.lessons.push(lesson);
  });

  // Add availability to schedule - break down into individual lesson slots
  availability.forEach(slot => {
    const instructor = instructors.find(i => i.id === slot.instructorId);
    if (!instructor) return;

    if (!instructorSchedules.has(slot.instructorId)) {
      instructorSchedules.set(slot.instructorId, {
        instructor,
        lessons: [],
        availableSlots: [],
      });
    }

    // Break down the availability block into individual lesson slots
    const individualSlots = breakDownAvailabilityIntoSlots(
      slot.instructorId,
      slot.startTime,
      slot.endTime
    );

    instructorSchedules.get(slot.instructorId)!.availableSlots.push(...individualSlots);
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-3xl max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] overflow-y-auto overscroll-contain rounded-3xl bg-surface/80 backdrop-blur-3xl shadow-[0_4px_40px_-5px_rgba(0,0,0,0.2)] border border-edge-glass/60">
        {/* Header */}
        <div className="sticky top-0 bg-surface/40 backdrop-blur-xl border-b border-edge-glass/40 px-6 py-4 z-10">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2 bg-status-info-bg rounded-lg flex-shrink-0">
                <CalendarIcon className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <h2 className="text-xl font-semibold text-tx-primary truncate">
                  {formatDate(date)}
                </h2>
                <p className="text-sm text-tx-muted">
                  {lessons.length} lesson{lessons.length !== 1 ? 's' : ''} • {availability.length} available slot{availability.length !== 1 ? 's' : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-tx-muted hover:text-tx-secondary hover:bg-surface2 rounded-lg transition-all flex-shrink-0"
              aria-label="Close modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {instructorSchedules.size === 0 ? (
            <div className="text-center py-12 text-tx-muted">
              <CalendarIcon className="mx-auto h-12 w-12 text-tx-muted mb-3" />
              <p>No lessons or availability for this day</p>
            </div>
          ) : (
            Array.from(instructorSchedules.entries())
              .sort((a, b) => a[1].instructor.fullName.localeCompare(b[1].instructor.fullName))
              .map(([instructorId, schedule]) => (
              <div key={instructorId} className="border border-edge rounded-lg overflow-hidden">
                {/* Instructor Header */}
                <div className="bg-surface2 px-4 py-3 border-b border-edge">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <User className="h-4 w-4 text-tx-secondary" />
                      <h3 className="font-semibold text-tx-primary">{schedule.instructor.fullName}</h3>
                    </div>
                    <span className="text-sm text-tx-secondary">
                      {schedule.lessons.length} lesson{schedule.lessons.length !== 1 ? 's' : ''}
                      {schedule.availableSlots.length > 0 && ` • ${schedule.availableSlots.length} available`}
                    </span>
                  </div>
                </div>

                {/* Schedule Items */}
                <div className="divide-y divide-edge">
                  {/* Booked Lessons */}
                  {schedule.lessons
                    .sort((a, b) => a.startTime.localeCompare(b.startTime))
                    .map((lesson) => {
                    const isMatch = lessonMatchesSearch(lesson);
                    return (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => onLessonClick(lesson)}
                      className={`w-full px-4 py-3 hover:bg-surface2 transition-colors text-left ${
                        isMatch ? 'bg-status-warning-bg ring-1 ring-status-warning-border' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3 flex-1">
                          <Clock className="h-4 w-4 text-tx-muted mt-1 flex-shrink-0" />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <span className="font-medium text-tx-primary">
                                {formatTime(lesson.startTime)} - {formatTime(lesson.endTime)}
                              </span>
                              {getStatusBadge(lesson.status)}
                            </div>
                            <p className="text-sm text-tx-secondary">
                              {getStudentName(lesson.studentId)}
                            </p>
                            {lesson.notes && (
                              <p className="text-xs text-tx-muted mt-1 truncate">{lesson.notes}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                  })}

                  {/* Available Slots */}
                  {schedule.availableSlots
                    .sort((a, b) => a.startTime.localeCompare(b.startTime))
                    .map((slot, idx) => (
                    <button
                      key={`avail-${idx}`}
                      type="button"
                      onClick={() => onAvailabilityClick?.(instructorId, date, slot.startTime, slot.endTime)}
                      className="w-full px-4 py-3 hover:bg-status-info-bg transition-colors text-left border-l-2 border-dashed border-status-info-border"
                    >
                      <div className="flex items-start gap-3">
                        <Clock className="h-4 w-4 text-primary mt-1 flex-shrink-0" />
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-medium text-tx-secondary">
                              {formatTime(slot.startTime)} - {formatTime(slot.endTime)}
                            </span>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-status-info-bg text-status-info-text">
                              Available
                            </span>
                          </div>
                          <p className="text-xs text-tx-muted">
                            Click to book this time slot
                          </p>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
