import React, { useState, useMemo, useRef, forwardRef, useImperativeHandle, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Calendar, Clock, Users, CheckCircle, CalendarDays, TrendingUp } from 'lucide-react';
import { LoadingSpinner } from '@/components/common';
import { instructorsApi, lessonsApi, schedulingApi, studentsApi } from '@/api';
import type { Instructor, Lesson, InstructorAvailability } from '@/types';
import { format12Hour, parseLocalDate, formatLocalDate, addCalendarDays } from '@/utils/timeFormat';
import { useTenant } from '@/contexts/TenantContext';

interface InstructorWeeklyScheduleProps {
  onBookSlot: (instructor: Instructor, date: Date, time: string) => void;
  onViewLesson: (lesson: Lesson) => void;
}

export interface InstructorWeeklyScheduleRef {
  goToPrevious: () => void;
  goToNext: () => void;
  goToToday: () => void;
}

interface TimeSlot {
  time: string;
  endTime: string;
  isAvailable: boolean;
  lesson?: Lesson;
}

interface DaySchedule {
  date: Date;
  dayName: string;
  dayNumber: number;
  slots: TimeSlot[];
}

const LESSON_DURATION_HOURS = 2;
const BUFFER_MINUTES = 30;
const DAYS_OF_WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const InstructorWeeklySchedule = forwardRef<InstructorWeeklyScheduleRef, InstructorWeeklyScheduleProps>(({
  onBookSlot,
  onViewLesson,
}, ref) => {
  const { tenantNow } = useTenant();
  const [selectedInstructor, setSelectedInstructor] = useState<string>('');
  const [compareMode, setCompareMode] = useState(false);
  const [selectedInstructors, setSelectedInstructors] = useState<string[]>([]);
  // Today's <th> in the single-mode grid - scrollIntoView on this element
  // scrolls its nearest scrollable ancestor (the grid's overflow-x-auto
  // container) so today's column (plus the remainder of the week) is
  // visible on open, instead of defaulting to the far-left (Sunday) column
  // with today scrolled out of view.
  const todayColumnRef = useRef<HTMLTableCellElement>(null);
  // Seeded from the tenant's own week start once tenantNow resolves - a
  // fixed placeholder (never the browser's own new Date()) for the brief
  // pre-hydration window (see docs/ARCHITECTURE.md §7).
  const [currentWeekStart, setCurrentWeekStart] = useState<Date>(() =>
    tenantNow ? parseLocalDate(tenantNow.weekStart) : new Date(0)
  );
  useEffect(() => {
    if (tenantNow) setCurrentWeekStart(parseLocalDate(tenantNow.weekStart));
    // Only re-seed on first resolution - navigating weeks shouldn't reset
    // every time TenantContext's own periodic refresh fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!tenantNow]);

  // Fetch instructors
  const { data: instructorsData, isLoading: loadingInstructors } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
  });

  const instructors = instructorsData?.data || [];

  // Fetch students - only fetch a smaller set for better performance
  // We don't need all 1000 students upfront, just those with lessons this week
  const { data: studentsData } = useQuery({
    queryKey: ['students', 'weekly'],
    queryFn: () => studentsApi.getAll(1, 100), // Fetch first 100 students
  });

  const students = studentsData?.data || [];

  // Pre-compute student lookup map for O(1) access instead of O(n) searches
  const studentMap = useMemo(() => {
    const map = new Map<string, typeof students[0]>();
    students.forEach((s) => map.set(s.id, s));
    return map;
  }, [students]);

  // Prefer the lesson's own server-joined studentName (tenant-scoped,
  // present regardless of the 100-student page cap or roster assignment)
  // over the paginated students lookup, which can miss a student past
  // that cap.
  const getStudentName = (lesson: Lesson): string => {
    return lesson.studentName || studentMap.get(lesson.studentId)?.fullName || 'Unknown Student';
  };

  const getStudentInitials = (lesson: Lesson): string => {
    const fullName = lesson.studentName || studentMap.get(lesson.studentId)?.fullName;
    if (!fullName) return '??';
    const names = fullName.split(' ');
    if (names.length === 1) return names[0].substring(0, 2).toUpperCase();
    return (names[0][0] + names[names.length - 1][0]).toUpperCase();
  };

  // Helper function to get lesson type icon
  const getLessonTypeIcon = (lessonType: string): string => {
    switch (lessonType) {
      case 'behind_wheel':
        return '🚗';
      case 'classroom':
        return '📚';
      case 'observation':
        return '👁️';
      case 'road_test':
        return '🎯';
      default:
        return '📝';
    }
  };

  // Fetch lessons for the current week
  const weekEnd = useMemo(() => {
    const end = new Date(currentWeekStart);
    end.setDate(end.getDate() + 6);
    end.setHours(23, 59, 59, 999);
    return end;
  }, [currentWeekStart]);

  const { data: lessonsData, isLoading: loadingLessons, error: lessonsError } = useQuery({
    queryKey: ['lessons', currentWeekStart.toISOString(), weekEnd.toISOString(), selectedInstructor, compareMode, selectedInstructors],
    queryFn: () => lessonsApi.getAll(1, 1000),
    enabled: !!selectedInstructor || (compareMode && selectedInstructors.length > 0),
  });

  // Filter lessons by instructor and date range
  // Only show active lessons (exclude cancelled and no_show) in the schedule
  const lessons = useMemo(() => {
    if (!lessonsData?.data || !selectedInstructor) return [];

    // lesson.date is a DATE-only value - compare as a plain YYYY-MM-DD
    // string against the week's own string boundaries, never by parsing it
    // into a Date and comparing against currentWeekStart/weekEnd (a
    // UTC-midnight vs. local-midnight mismatch risk for roughly half of
    // every browser timezone).
    const weekStartStr = formatLocalDate(currentWeekStart);
    const weekEndStr = formatLocalDate(weekEnd);

    return lessonsData.data.filter((lesson) => {
      const lessonDateStr = String(lesson.date).split('T')[0];
      const isInRange = lessonDateStr >= weekStartStr && lessonDateStr <= weekEndStr;
      const isInstructor = lesson.instructorId === selectedInstructor;
      const isActive = lesson.status === 'scheduled' || lesson.status === 'completed';
      return isInRange && isInstructor && isActive;
    });
  }, [lessonsData, selectedInstructor, currentWeekStart, weekEnd]);

  // Fetch availability for selected instructor (moved before weeklyStats that depends on it)
  const { data: availabilityData, isLoading: loadingAvailability, error: availabilityError } = useQuery({
    queryKey: ['availability', selectedInstructor],
    queryFn: () => schedulingApi.getInstructorAvailability(selectedInstructor),
    enabled: !!selectedInstructor,
  });

  // Calculate weekly stats
  const weeklyStats = useMemo(() => {
    const scheduledLessons = lessons.filter(l => l.status === 'scheduled').length;
    const completedLessons = lessons.filter(l => l.status === 'completed').length;
    const totalLessons = lessons.length;
    
    // Calculate total available slots from availability
    let totalAvailableSlots = 0;
    if (availabilityData) {
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        const date = new Date(currentWeekStart);
        date.setDate(date.getDate() + dayOffset);
        const dayOfWeek = date.getDay();
        const dayAvailability = availabilityData.filter(
          (avail) => avail.dayOfWeek === dayOfWeek && avail.isActive
        );
        if (dayAvailability.length > 0) {
          const avail = dayAvailability[0];
          const [startHours, startMinutes] = avail.startTime.split(':').map(Number);
          const [endHours, endMinutes] = avail.endTime.split(':').map(Number);
          const startInMinutes = startHours * 60 + startMinutes;
          const endInMinutes = endHours * 60 + endMinutes;
          const slotDuration = (LESSON_DURATION_HOURS * 60) + BUFFER_MINUTES;
          const slotsForDay = Math.floor((endInMinutes - startInMinutes) / slotDuration);
          totalAvailableSlots += slotsForDay;
        }
      }
    }

    const openSlots = Math.max(0, totalAvailableSlots - totalLessons);
    const utilizationRate = totalAvailableSlots > 0 
      ? Math.round((totalLessons / totalAvailableSlots) * 100) 
      : 0;

    return {
      scheduledLessons,
      completedLessons,
      totalLessons,
      totalAvailableSlots,
      openSlots,
      utilizationRate
    };
  }, [lessons, availabilityData, currentWeekStart]);

  // Set initial instructor when data loads
  React.useEffect(() => {
    if (instructors.length > 0 && !selectedInstructor) {
      setSelectedInstructor(instructors[0].id.toString());
    }
  }, [instructors, selectedInstructor]);

  // Sync selectedInstructors when switching to compare mode
  React.useEffect(() => {
    if (compareMode && selectedInstructors.length === 0 && selectedInstructor) {
      setSelectedInstructors([selectedInstructor]);
    }
  }, [compareMode, selectedInstructor, selectedInstructors.length]);

  // Toggle instructor selection in compare mode
  const toggleInstructorSelection = (instructorId: string) => {
    setSelectedInstructors(prev => {
      if (prev.includes(instructorId)) {
        // Don't allow deselecting if only one is selected
        if (prev.length === 1) return prev;
        return prev.filter(id => id !== instructorId);
      } else {
        // Max 3 instructors
        if (prev.length >= 3) return prev;
        return [...prev, instructorId];
      }
    });
  };

  // Get instructor colors for compare mode
  const getInstructorColor = (index: number) => {
    const colors = [
      { avatar: 'bg-accent-soft text-primary', border: 'border-primary/30', light: 'bg-primary/10', text: 'text-primary' },
      { avatar: 'bg-purple-500 text-white', border: 'border-purple-200', light: 'bg-purple-50', text: 'text-purple-700' },
      { avatar: 'bg-emerald-500 text-white', border: 'border-emerald-200', light: 'bg-emerald-50', text: 'text-emerald-700' },
    ];
    return colors[index % colors.length];
  };

  const instructor = useMemo(
    () => instructors.find((i) => i.id.toString() === selectedInstructor),
    [instructors, selectedInstructor]
  );

  // Generate time slots based on instructor's availability
  const generateTimeSlots = (availabilities: InstructorAvailability[], dayOfWeek: number): string[] => {
    if (!availabilities || availabilities.length === 0) {
      return [];
    }

    // Filter availability for the specific day of week - use only the FIRST active record
    const dayAvailability = availabilities.filter((avail) => avail.dayOfWeek === dayOfWeek && avail.isActive);

    if (dayAvailability.length === 0) {
      return [];
    }

    // Use only the first availability record to avoid duplicate slots
    const avail = dayAvailability[0];
    const slots: string[] = [];

    const [startHours, startMinutes] = avail.startTime.split(':').map(Number);
    const [endHours, endMinutes] = avail.endTime.split(':').map(Number);

    let currentHour = startHours;
    let currentMinute = startMinutes;

    const endTimeInMinutes = endHours * 60 + endMinutes;

    // Generate slots every (LESSON_DURATION + BUFFER) minutes
    while (currentHour * 60 + currentMinute + (LESSON_DURATION_HOURS * 60) <= endTimeInMinutes) {
      const timeString = `${currentHour.toString().padStart(2, '0')}:${currentMinute.toString().padStart(2, '0')}`;
      slots.push(timeString);

      // Add lesson duration + buffer (2 hours + 30 minutes = 150 minutes)
      currentMinute += (LESSON_DURATION_HOURS * 60) + BUFFER_MINUTES;
      currentHour += Math.floor(currentMinute / 60);
      currentMinute = currentMinute % 60;
    }

    return slots.sort();
  };

  // Build unified time grid across all days
  const allTimeSlots = useMemo(() => {
    if (!availabilityData) return [];

    const allSlots = new Set<string>();

    // Collect all possible time slots from all days
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek++) {
      const slots = generateTimeSlots(availabilityData, dayOfWeek);
      slots.forEach(slot => allSlots.add(slot));
    }

    return Array.from(allSlots).sort();
  }, [availabilityData]);

  // Check if a date is today, against the tenant's own today.
  const isToday = (date: Date): boolean => {
    if (!tenantNow) return false;
    return formatLocalDate(date) === tenantNow.today;
  };

  // Check if a date is in the past, against the tenant's own today.
  const isPast = (date: Date): boolean => {
    if (!tenantNow) return false;
    return formatLocalDate(date) < tenantNow.today;
  };

  // Pre-index lessons by date and time for O(1) lookup instead of O(n) search per slot.
  // l.date is a DATE-only value (no wall-clock time) - keyed by its own
  // plain YYYY-MM-DD string rather than round-tripping through
  // new Date().toDateString(), which UTC-shifts the calendar day for
  // roughly half of every browser timezone.
  const lessonsByDateTime = useMemo(() => {
    const index = new Map<string, typeof lessons[0]>();
    lessons.forEach((l) => {
      const lessonDateStr = String(l.date).split('T')[0];
      const lessonTime = l.startTime.substring(0, 5); // Extract HH:MM from HH:MM:SS
      const key = `${lessonDateStr}-${lessonTime}`;
      index.set(key, l);
    });
    return index;
  }, [lessons]);

  // Calculate daily capacity (lessons per day) for each date
  const dailyCapacity = useMemo(() => {
    const capacityMap = new Map<string, { booked: number; max: number }>();

    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const dateStr = addCalendarDays(formatLocalDate(currentWeekStart), dayOffset);
      const dayOfWeek = parseLocalDate(dateStr).getDay();
      const dayTimeSlots = generateTimeSlots(availabilityData ?? [], dayOfWeek);
      const maxSlots = dayTimeSlots.length;

      // Count booked lessons for this day
      const bookedCount = lessons.filter((l) => String(l.date).split('T')[0] === dateStr).length;

      capacityMap.set(dateStr, { booked: bookedCount, max: maxSlots });
    }

    return capacityMap;
  }, [currentWeekStart, availabilityData, lessons]);

  // Build weekly schedule
  const weeklySchedule = useMemo<DaySchedule[]>(() => {
    if (!instructor || !availabilityData || allTimeSlots.length === 0) return [];

    const schedule: DaySchedule[] = [];
    const weekStartStr = formatLocalDate(currentWeekStart);

    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const dateStr = addCalendarDays(weekStartStr, dayOffset);
      const date = parseLocalDate(dateStr);

      const dayOfWeek = date.getDay(); // 0 = Sunday, 6 = Saturday
      const dayTimeSlots = generateTimeSlots(availabilityData ?? [], dayOfWeek);
      const dayTimeSlotsSet = new Set(dayTimeSlots);

      const daySchedule: DaySchedule = {
        date,
        dayName: DAYS_OF_WEEK[dayOfWeek],
        dayNumber: date.getDate(),
        slots: allTimeSlots.map((time) => {
          // Pure HH:MM arithmetic - this never needed a Date object at all,
          // since both the input and output are already plain time
          // strings. Replaces the old new Date(date); setHours(...) /
          // getHours() round trip (a browser-local-time construction).
          const [hours, minutes] = time.split(':').map(Number);
          const endTotalMinutes = hours * 60 + minutes + LESSON_DURATION_HOURS * 60;
          const endHours = Math.floor(endTotalMinutes / 60) % 24;
          const endMinutes = endTotalMinutes % 60;
          const endTime = `${String(endHours).padStart(2, '0')}:${String(endMinutes).padStart(2, '0')}`;

          // Check if this time slot is available for this day
          const isDayAvailable = dayTimeSlotsSet.has(time);

          // O(1) lesson lookup using pre-computed index
          const lookupKey = `${dateStr}-${time}`;
          const lesson = lessonsByDateTime.get(lookupKey);

          return {
            time,
            endTime,
            isAvailable: isDayAvailable && !lesson,
            lesson,
          };
        }),
      };

      schedule.push(daySchedule);
    }

    return schedule;
  }, [instructor, availabilityData, allTimeSlots, currentWeekStart, lessonsByDateTime]);

  // Scroll the single-mode grid so today's column (and the remainder of the
  // week) is visible on open, rather than defaulting to the far-left
  // (Sunday) column with today scrolled out of view. Re-runs whenever the
  // rendered week changes - a no-op via todayColumnRef being null on weeks
  // that don't contain today, since only today's <th> attaches the ref.
  useEffect(() => {
    const column = todayColumnRef.current;
    if (!column) return;
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    column.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'start',
    });
  }, [weeklySchedule]);

  // Navigation handlers
  const goToPreviousWeek = () => {
    setCurrentWeekStart((prev) => {
      const newDate = new Date(prev);
      newDate.setDate(newDate.getDate() - 7);
      return newDate;
    });
  };

  // 4-weeks-ahead-of-the-tenant's-today booking horizon, shared by
  // goToNextWeek and isNextWeekDisabled so the two can't drift.
  const maxBookableDateStr = tenantNow ? addCalendarDays(tenantNow.today, 28) : null;

  const goToNextWeek = () => {
    if (!maxBookableDateStr) return;
    const nextWeekStr = addCalendarDays(formatLocalDate(currentWeekStart), 7);
    if (nextWeekStr <= maxBookableDateStr) {
      setCurrentWeekStart(parseLocalDate(nextWeekStr));
    }
  };

  const goToToday = () => {
    if (tenantNow) setCurrentWeekStart(parseLocalDate(tenantNow.weekStart));
  };

  // Expose navigation methods via ref
  useImperativeHandle(ref, () => ({
    goToPrevious: goToPreviousWeek,
    goToNext: goToNextWeek,
    goToToday,
  }));

  const formatWeekRange = () => {
    const end = new Date(currentWeekStart);
    end.setDate(end.getDate() + 6);

    const startMonth = currentWeekStart.toLocaleDateString('en-US', { month: 'short' });
    const endMonth = end.toLocaleDateString('en-US', { month: 'short' });
    const startDay = currentWeekStart.getDate();
    const endDay = end.getDate();
    const year = currentWeekStart.getFullYear();

    if (startMonth === endMonth) {
      return `${startMonth} ${startDay}-${endDay}, ${year}`;
    } else {
      return `${startMonth} ${startDay} - ${endMonth} ${endDay}, ${year}`;
    }
  };

  const isNextWeekDisabled = useMemo(() => {
    if (!maxBookableDateStr) return true;
    const nextWeekStr = addCalendarDays(formatLocalDate(currentWeekStart), 7);
    return nextWeekStr > maxBookableDateStr;
  }, [currentWeekStart, maxBookableDateStr]);

  if (loadingInstructors) {
    return (
      <div className="flex justify-center items-center py-12">
        <LoadingSpinner />
      </div>
    );
  }

  if (instructors.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-tx-muted">No instructors found. Add instructors to view schedules.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Stats Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-status-info-bg rounded-xl p-4 border border-status-info-border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-accent-soft rounded-lg">
              <CalendarDays className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold text-status-info-text">{weeklyStats.totalLessons}</p>
              <p className="text-xs text-status-info-text font-medium">Lessons This Week</p>
            </div>
          </div>
        </div>

        <div className="bg-status-success-bg rounded-xl p-4 border border-status-success-border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-status-success-strong rounded-lg">
              <Clock className="h-5 w-5 text-on-status-success-strong" />
            </div>
            <div>
              <p className="text-2xl font-bold text-status-success-text">{weeklyStats.openSlots}</p>
              <p className="text-xs text-status-success-text font-medium">Available Slots</p>
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl p-4 border border-purple-200">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-purple-500 rounded-lg">
              <CheckCircle className="h-5 w-5 text-white" />
            </div>
            <div>
              <p className="text-2xl font-bold text-purple-900">{weeklyStats.completedLessons}</p>
              <p className="text-xs text-purple-600 font-medium">Completed</p>
            </div>
          </div>
        </div>

        <div className="bg-status-warning-bg rounded-xl p-4 border border-status-warning-border">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-status-warning-strong rounded-lg">
              <TrendingUp className="h-5 w-5 text-on-status-warning-strong" />
            </div>
            <div>
              <p className="text-2xl font-bold text-status-warning-text">{weeklyStats.utilizationRate}%</p>
              <p className="text-xs text-status-warning-text font-medium">Utilization</p>
            </div>
          </div>
        </div>
      </div>

      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-surface rounded-xl p-4 border border-edge shadow-sm">
        {/* Mode Toggle + Instructor Selector */}
        <div className="flex items-center gap-3">
          {/* Single/Compare Toggle */}
          <div className="flex rounded-lg border border-edge p-0.5 bg-surface2">
            <button
              onClick={() => setCompareMode(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                !compareMode
                  ? 'bg-surface text-tx-primary shadow-sm'
                  : 'text-tx-muted hover:text-tx-secondary'
              }`}
            >
              Single
            </button>
            <button
              onClick={() => setCompareMode(true)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                compareMode
                  ? 'bg-surface text-tx-primary shadow-sm'
                  : 'text-tx-muted hover:text-tx-secondary'
              }`}
            >
              Compare
            </button>
          </div>

          <div className="h-6 w-px bg-surface3" />

          {/* Instructor Selector */}
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-tx-muted flex-shrink-0" />
            <div className="flex gap-1.5 flex-wrap">
              {instructors.map((inst) => {
                const instId = inst.id.toString();
                const isSelected = compareMode
                  ? selectedInstructors.includes(instId)
                  : instId === selectedInstructor;
                const colorIndex = compareMode ? selectedInstructors.indexOf(instId) : 0;
                const color = getInstructorColor(colorIndex);
                const initials = inst.fullName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
                const firstName = inst.fullName.split(' ')[0];
                const isDisabled = compareMode && !isSelected && selectedInstructors.length >= 3;

                return (
                  <button
                    key={inst.id}
                    onClick={() => {
                      if (compareMode) {
                        toggleInstructorSelection(instId);
                      } else {
                        setSelectedInstructor(instId);
                      }
                    }}
                    disabled={isDisabled}
                    title={compareMode
                      ? isDisabled
                        ? 'Max 3 instructors in compare mode'
                        : `${isSelected ? 'Remove' : 'Add'} ${inst.fullName}`
                      : inst.fullName
                    }
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg transition-all duration-200 ${
                      isSelected
                        ? compareMode
                          ? `${color.light} ${color.text} border-2 ${color.border} shadow-sm`
                          : 'bg-accent-soft text-primary shadow-md'
                        : isDisabled
                        ? 'bg-surface2 text-tx-muted cursor-not-allowed'
                        : 'bg-surface2 text-tx-secondary hover:bg-surface3'
                    }`}
                  >
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold ${
                      isSelected
                        ? compareMode
                          ? color.avatar
                          : 'bg-surface text-primary'
                        : 'bg-surface3 text-tx-secondary'
                    }`}>
                      {initials}
                    </div>
                    <span className="text-xs font-medium hidden sm:inline">{firstName}</span>
                    {compareMode && isSelected && (
                      <span className="ml-1 text-[10px] font-bold opacity-60">
                        {colorIndex + 1}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {compareMode && (
              <span className="text-[10px] text-tx-muted ml-2">
                {selectedInstructors.length}/3
              </span>
            )}
          </div>
        </div>

        {/* Week Navigation */}
        <div className="flex items-center gap-2">
          <button
            onClick={goToToday}
            className="flex items-center gap-1 rounded-lg border border-edge-strong px-3 py-2 text-sm font-medium text-tx-secondary hover:bg-surface2 transition-colors"
          >
            <Calendar className="h-4 w-4" />
            Today
          </button>
          <button
            onClick={goToPreviousWeek}
            className="rounded-lg border border-edge-strong p-2 text-tx-secondary hover:bg-surface2 transition-colors"
            aria-label="Previous week"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="min-w-[180px] text-center text-sm font-semibold text-tx-primary bg-surface2 px-4 py-2 rounded-lg">
            {formatWeekRange()}
          </span>
          <button
            onClick={goToNextWeek}
            disabled={isNextWeekDisabled}
            className="rounded-lg border border-edge-strong p-2 text-tx-secondary hover:bg-surface2 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="Next week"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Loading State */}
      {(loadingLessons || loadingAvailability) && (
        <div className="flex justify-center items-center py-8">
          <LoadingSpinner />
        </div>
      )}

      {/* Error State */}
      {(lessonsError || availabilityError) && (
        <div className="bg-status-danger-bg border border-status-danger-border rounded-lg p-6">
          <div className="flex items-start">
            <div className="flex-shrink-0">
              <svg className="h-6 w-6 text-status-danger-text" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <div className="ml-3 flex-1">
              <h3 className="text-sm font-medium text-status-danger-text">Failed to load schedule</h3>
              <div className="mt-2 text-sm text-status-danger-text">
                {lessonsError ? 'Could not load lessons. ' : ''}
                {availabilityError ? 'Could not load instructor availability. ' : ''}
                Please try again or contact support if the problem persists.
              </div>
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-status-danger-text bg-status-danger-bg hover:bg-red-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500"
                >
                  Retry
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compare Mode View */}
      {compareMode && selectedInstructors.length > 0 && !loadingLessons && (
        <div className="bg-surface rounded-lg shadow-lg overflow-hidden border border-edge p-4">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-tx-secondary">Comparing {selectedInstructors.length} Instructor{selectedInstructors.length > 1 ? 's' : ''}</h3>
            <span className="text-xs text-tx-muted">{formatWeekRange()}</span>
          </div>

          {/* Day headers */}
          <div className="grid gap-2" style={{ gridTemplateColumns: `120px repeat(7, 1fr)` }}>
            <div className="text-xs font-medium text-tx-muted uppercase">Instructor</div>
            {Array.from({ length: 7 }, (_, i) => {
              const date = new Date(currentWeekStart);
              date.setDate(date.getDate() + i);
              const todayColumn = isToday(date);
              return (
                <div
                  key={i}
                  className={`text-center text-xs font-medium uppercase ${
                    todayColumn ? 'text-primary' : 'text-tx-muted'
                  }`}
                >
                  <div>{DAYS_OF_WEEK[date.getDay()].slice(0, 3)}</div>
                  <div className={`text-lg font-bold ${todayColumn ? 'text-primary' : 'text-tx-primary'}`}>
                    {date.getDate()}
                  </div>
                </div>
              );
            })}

            {/* Instructor rows */}
            {selectedInstructors.map((instId, instIndex) => {
              const inst = instructors.find(i => i.id.toString() === instId);
              if (!inst) return null;
              const color = getInstructorColor(instIndex);
              const initials = inst.fullName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);

              return (
                <React.Fragment key={instId}>
                  {/* Instructor name */}
                  <div className="flex items-center gap-2 py-2">
                    <div className={`w-8 h-8 rounded-full ${color.avatar} flex items-center justify-center text-xs font-bold`}>
                      {initials}
                    </div>
                    <span className="text-sm font-medium text-tx-secondary truncate">{inst.fullName.split(' ')[0]}</span>
                  </div>

                  {/* Day cells for this instructor */}
                  {Array.from({ length: 7 }, (_, dayIndex) => {
                    const date = new Date(currentWeekStart);
                    date.setDate(date.getDate() + dayIndex);
                    const todayColumn = isToday(date);
                    const pastDay = isPast(date);

                    // Count lessons for this instructor on this day - lesson.date
                    // is a DATE-only value, compared as a plain string.
                    const dateStr = formatLocalDate(date);
                    const dayLessons = (lessonsData?.data || []).filter(lesson => {
                      return lesson.instructorId === instId &&
                        String(lesson.date).split('T')[0] === dateStr &&
                        (lesson.status === 'scheduled' || lesson.status === 'completed');
                    });

                    const scheduledCount = dayLessons.filter(l => l.status === 'scheduled').length;
                    const completedCount = dayLessons.filter(l => l.status === 'completed').length;

                    return (
                      <div
                        key={dayIndex}
                        className={`p-2 rounded-lg text-center ${
                          todayColumn
                            ? `${color.light} border ${color.border}`
                            : pastDay
                            ? 'bg-surface2'
                            : 'bg-surface2/50'
                        }`}
                      >
                        {dayLessons.length > 0 ? (
                          <div className="space-y-1">
                            <div className={`text-lg font-bold ${color.text}`}>
                              {dayLessons.length}
                            </div>
                            <div className="text-[10px] text-tx-muted">
                              {scheduledCount > 0 && <span className="text-primary">{scheduledCount} sched</span>}
                              {scheduledCount > 0 && completedCount > 0 && ' · '}
                              {completedCount > 0 && <span className="text-status-success-text">{completedCount} done</span>}
                            </div>
                          </div>
                        ) : (
                          <div className="text-tx-muted text-sm">-</div>
                        )}
                      </div>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </div>

          <div className="mt-4 pt-4 border-t border-edge text-center">
            <p className="text-xs text-tx-muted">
              Click on an instructor in Single mode to see detailed schedule
            </p>
          </div>
        </div>
      )}

      {/* Schedule Grid (Single Mode) */}
      {!compareMode && !loadingLessons && !loadingAvailability && instructor && weeklySchedule.length > 0 && (
        <div className="bg-surface rounded-lg shadow-lg overflow-hidden border border-edge">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-edge table-fixed md:table-auto">
              <thead className="bg-surface2">
                <tr>
                  <th className="sticky left-0 bg-surface2 px-4 py-3 text-left text-xs font-medium text-tx-muted uppercase tracking-wider border-r border-edge z-10">
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4" />
                      Time
                    </div>
                  </th>
                  {weeklySchedule.map((day) => {
                    const todayColumn = isToday(day.date);
                    const pastDay = isPast(day.date);
                    const capacity = dailyCapacity.get(formatLocalDate(day.date));
                    const hasCapacity = capacity && capacity.max > 0;
                    const isFull = capacity && capacity.booked >= capacity.max;
                    const capacityPercentage = hasCapacity ? Math.round((capacity.booked / capacity.max) * 100) : 0;

                    return (
                      <th
                        key={day.date.toISOString()}
                        ref={todayColumn ? todayColumnRef : undefined}
                        className={`px-4 py-3 text-center text-xs font-medium uppercase tracking-wider min-w-[140px] relative ${
                          todayColumn
                            ? 'bg-status-info-bg text-status-info-text'
                            : pastDay
                            ? 'bg-surface2 text-tx-muted'
                            : 'bg-surface2 text-tx-muted'
                        }`}
                      >
                        {/* Today indicator bar */}
                        {todayColumn && (
                          <div className="absolute inset-x-0 top-0 h-1 bg-primary"></div>
                        )}
                        <div className="flex items-center justify-center gap-1">
                          <span className={todayColumn ? 'font-bold' : ''}>{day.dayName.slice(0, 3)}</span>
                          {todayColumn && (
                            <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-accent-soft text-primary animate-pulse">
                              TODAY
                            </span>
                          )}
                        </div>
                        <div className={`text-xl font-bold mt-1 ${
                          todayColumn
                            ? 'text-status-info-text bg-status-info-bg w-8 h-8 rounded-full flex items-center justify-center mx-auto'
                            : pastDay
                            ? 'text-tx-muted'
                            : 'text-tx-primary'
                        }`}>
                          {day.dayNumber}
                        </div>
                        {/* Capacity Progress Bar */}
                        {hasCapacity && !pastDay && (
                          <div className="mt-3 px-1">
                            <div className="flex items-center justify-between text-[10px] mb-1">
                              <span className={isFull ? 'text-status-danger-text font-semibold' : 'text-tx-muted'}>
                                {capacity.booked}/{capacity.max}
                              </span>
                              <span className={
                                isFull ? 'text-status-danger-text font-semibold'
                                : capacityPercentage >= 75 ? 'text-status-warning-text'
                                : 'text-status-success-text'
                              }>
                                {capacityPercentage}%
                              </span>
                            </div>
                            <div className="w-full h-2 bg-surface3 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  isFull
                                    ? 'bg-status-danger-text'
                                    : capacityPercentage >= 75
                                    ? 'bg-status-warning-text'
                                    : 'bg-status-success-text'
                                }`}
                                style={{ width: `${capacityPercentage}%` }}
                              ></div>
                            </div>
                          </div>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="bg-surface divide-y divide-edge">
                {weeklySchedule[0]?.slots.map((_, slotIndex) => (
                  <tr key={slotIndex} className="hover:bg-surface2/50 transition-colors">
                    <td className="sticky left-0 bg-surface px-4 py-3 text-sm text-tx-primary border-r border-edge whitespace-nowrap z-10">
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-2 rounded-full bg-surface3"></div>
                        <div>
                          <div className="font-semibold">{format12Hour(weeklySchedule[0].slots[slotIndex].time)}</div>
                          <div className="text-xs text-tx-muted">to {format12Hour(weeklySchedule[0].slots[slotIndex].endTime)}</div>
                        </div>
                      </div>
                    </td>
                    {weeklySchedule.map((day) => {
                      const slot = day.slots[slotIndex];
                      const todayColumn = isToday(day.date);
                      const pastDay = isPast(day.date);

                      return (
                        <td
                          key={day.date.toISOString()}
                          className={`px-2 py-2 transition-colors ${
                            todayColumn
                              ? 'bg-status-info-bg'
                              : pastDay
                              ? 'bg-surface2/50'
                              : ''
                          }`}
                        >
                          {slot.isAvailable ? (
                            <button
                              type="button"
                              onClick={() => onBookSlot(instructor, day.date, slot.time)}
                              disabled={pastDay}
                              className={`w-full rounded-lg px-3 py-4 text-center text-sm font-medium transition-all duration-200 group ${
                                pastDay
                                  ? 'bg-surface2 border border-edge text-tx-muted cursor-not-allowed'
                                  : 'bg-status-success-bg border-2 border-dashed border-status-success-border text-status-success-text hover:border-solid hover:shadow-md hover:scale-[1.02]'
                              }`}
                            >
                              <div className="flex flex-col items-center gap-1">
                                {!pastDay && (
                                  <span className="text-lg group-hover:scale-110 transition-transform">✨</span>
                                )}
                                <span>{pastDay ? 'Past' : 'Available'}</span>
                              </div>
                            </button>
                          ) : slot.lesson ? (
                            <button
                              type="button"
                              onClick={() => onViewLesson(slot.lesson!)}
                              className="w-full rounded-lg bg-status-info-bg border-2 border-status-info-border px-3 py-3 text-center transition-all duration-200 hover:brightness-95 hover:shadow-lg hover:scale-[1.02] group"
                            >
                              <div className="flex items-center justify-center gap-2 mb-1">
                                <div className="flex-shrink-0 w-9 h-9 rounded-full bg-accent-soft text-primary flex items-center justify-center text-xs font-bold shadow-md group-hover:shadow-lg transition-shadow">
                                  {getStudentInitials(slot.lesson)}
                                </div>
                                <span className="text-xl group-hover:scale-110 transition-transform">
                                  {getLessonTypeIcon(slot.lesson.lessonType)}
                                </span>
                              </div>
                              <div className="text-sm font-semibold text-status-info-text truncate">
                                {getStudentName(slot.lesson)}
                              </div>
                              <div className={`text-xs mt-1 px-2 py-0.5 rounded-full inline-block ${
                                slot.lesson.status === 'completed'
                                  ? 'bg-status-success-bg text-status-success-text'
                                  : 'bg-status-info-bg text-status-info-text'
                              }`}>
                                {slot.lesson.status === 'completed' ? '✓ ' : ''}{slot.lesson.status}
                              </div>
                            </button>
                          ) : (
                            <div className={`w-full rounded-lg border px-3 py-4 text-center text-sm ${
                              pastDay
                                ? 'bg-surface2 border-edge text-tx-muted'
                                : 'bg-surface2 border-edge text-tx-muted'
                            }`}>
                              <span className="text-tx-muted">{pastDay ? '—' : '○'}</span>
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Empty State (Single Mode only) */}
      {!compareMode && !loadingLessons && !loadingAvailability && instructor && weeklySchedule.length === 0 && (
        <div className="text-center py-12 bg-surface rounded-lg shadow">
          <p className="text-tx-muted">
            No availability configured for this instructor. Please set up availability in the instructor settings.
          </p>
        </div>
      )}

      {/* Legend (Single Mode only) */}
      {!compareMode && (
      <div className="flex items-center justify-center gap-8 text-sm text-tx-secondary px-4 py-3 bg-surface2 rounded-xl border border-edge">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-lg bg-status-success-bg border-2 border-dashed border-status-success-border flex items-center justify-center text-[10px]">✨</div>
          <span className="font-medium">Available</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-lg bg-status-info-bg border-2 border-status-info-border"></div>
          <span className="font-medium">Booked</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-lg bg-surface2 border border-edge flex items-center justify-center text-tx-muted text-[10px]">○</div>
          <span className="font-medium">Unavailable</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-lg bg-status-info-bg border-t-2 border-primary"></div>
          <span className="font-medium">Today</span>
        </div>
      </div>
      )}
    </div>
  );
});
