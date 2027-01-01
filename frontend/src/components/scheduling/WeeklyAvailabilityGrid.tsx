import React, { useEffect, useState, useRef } from 'react';
import { Copy } from 'lucide-react';
import { schedulingApi } from '@/api';
import { WeekDayAvailabilityInput } from '@/types';
import { Button } from '@/components/common';
import { formatHours } from '@/utils/formatHours';
import { WINDOW_FIELD } from '@/components/common/windowLook';
import { LoadError } from '@/components/home/ListCard';
import { logProblem } from '@/utils/logProblem';

interface WeeklyAvailabilityGridProps {
  instructorId: string;
  onUpdate?: () => void;
}

const DAYS_OF_WEEK = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
];

// Backend's real scheduling_settings shape (see availabilityService.ts's
// transformSchedulingSettings) - deliberately narrower than the stale,
// mismatched SchedulingSettings type in @/types (that interface describes
// fields this table doesn't have; AvailabilityEditor.tsx worked around the
// same mismatch with an untyped `any`). Only the one field this grid
// actually displays is typed here.
interface RawSchedulingSettings {
  defaultMaxStudentsPerDay?: number;
}

interface DayRow extends WeekDayAvailabilityInput {
  startTime: string;
  endTime: string;
  maxStudents: number | null;
}

const DEFAULT_START = '09:00';
const DEFAULT_END = '17:00';

function blankWeek(): DayRow[] {
  return DAYS_OF_WEEK.map((day) => ({
    dayOfWeek: day.value,
    isActive: false,
    startTime: DEFAULT_START,
    endTime: DEFAULT_END,
    maxStudents: null,
  }));
}

function timeToMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + (minutes || 0);
}

function weeksEqual(a: DayRow[], b: DayRow[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((row, i) => {
    const other = b[i];
    if (row.dayOfWeek !== other.dayOfWeek || row.isActive !== other.isActive) return false;
    if (!row.isActive) return true;
    return (
      row.startTime === other.startTime &&
      row.endTime === other.endTime &&
      row.maxStudents === other.maxStudents
    );
  });
}

/** A new one for each instructor: nothing of the one picked before is left, and an answer or a save that comes late changes nothing here. */
export const WeeklyAvailabilityGrid: React.FC<WeeklyAvailabilityGridProps> = (props) => <WeekOfInstructor key={props.instructorId} {...props} />;

const WeekOfInstructor: React.FC<WeeklyAvailabilityGridProps> = ({
  instructorId,
  onUpdate,
}) => {
  const [days, setDays] = useState<DayRow[]>(blankWeek());
  const [savedDays, setSavedDays] = useState<DayRow[]>(blankWeek());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** Their hours didn't load: no grid, and so nothing to save. */
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [defaultMaxStudents, setDefaultMaxStudents] = useState(3);

  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  useEffect(() => {
    if (!instructorId) return;
    // An answer that comes after another instructor was picked is not theirs:
    // shown, Save would store one instructor's hours on the other.
    let current = true;
    loadWeek(() => current);
    loadSchedulingSettings();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instructorId]);

  const loadSchedulingSettings = async () => {
    try {
      const settings = (await schedulingApi.getSchedulingSettings()) as unknown as RawSchedulingSettings;
      if (settings?.defaultMaxStudentsPerDay) {
        setDefaultMaxStudents(settings.defaultMaxStudentsPerDay);
      }
    } catch (err) {
      logProblem('Error loading scheduling settings:', err);
    }
  };

  const loadWeek = async (stillCurrent: () => boolean) => {
    try {
      setLoading(true);
      setFailed(false);
      const rows = await schedulingApi.getInstructorAvailability(instructorId);
      if (!stillCurrent()) return;

      const week = blankWeek();
      for (const row of rows) {
        const idx = week.findIndex((d) => d.dayOfWeek === row.dayOfWeek);
        if (idx === -1) continue;
        week[idx] = {
          dayOfWeek: row.dayOfWeek,
          isActive: row.isActive,
          startTime: row.startTime.substring(0, 5),
          endTime: row.endTime.substring(0, 5),
          maxStudents: row.maxStudents,
        };
      }

      setDays(week);
      setSavedDays(week);
    } catch (err) {
      if (!stillCurrent()) return;
      setFailed(true);
      logProblem('Error loading availability:', err);
    } finally {
      if (stillCurrent()) setLoading(false);
    }
  };

  const updateDay = (dayOfWeek: number, patch: Partial<DayRow>) => {
    setDays((prev) =>
      prev.map((row) => (row.dayOfWeek === dayOfWeek ? { ...row, ...patch } : row))
    );
  };

  const toggleDay = (dayOfWeek: number, isActive: boolean) => {
    updateDay(dayOfWeek, { isActive });
  };

  const copyToAllCheckedDays = (sourceDayOfWeek: number) => {
    const source = days.find((d) => d.dayOfWeek === sourceDayOfWeek);
    if (!source) return;
    setDays((prev) =>
      prev.map((row) =>
        row.isActive && row.dayOfWeek !== sourceDayOfWeek
          ? { ...row, startTime: source.startTime, endTime: source.endTime, maxStudents: source.maxStudents }
          : row
      )
    );
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);

      for (const row of days) {
        if (row.isActive && row.startTime >= row.endTime) {
          const label = DAYS_OF_WEEK.find((d) => d.value === row.dayOfWeek)?.label;
          throw new Error(`${label}: start time must be before end time`);
        }
      }

      const payload: WeekDayAvailabilityInput[] = days.map((row) =>
        row.isActive
          ? {
              dayOfWeek: row.dayOfWeek,
              isActive: true,
              startTime: row.startTime,
              endTime: row.endTime,
              maxStudents: row.maxStudents,
            }
          : { dayOfWeek: row.dayOfWeek, isActive: false }
      );

      const saved = await schedulingApi.setWeekAvailability(instructorId, payload);
      // Another instructor is on the screen now: leave theirs alone.
      if (!shown.current) return;

      const week = blankWeek();
      for (const row of saved) {
        const idx = week.findIndex((d) => d.dayOfWeek === row.dayOfWeek);
        if (idx === -1) continue;
        week[idx] = {
          dayOfWeek: row.dayOfWeek,
          isActive: row.isActive,
          startTime: row.startTime.substring(0, 5),
          endTime: row.endTime.substring(0, 5),
          maxStudents: row.maxStudents,
        };
      }
      // Preserve locally-known times for now-inactive days so an
      // uncheck-then-save-then-recheck within the same session still shows
      // the times the admin last had, even though the server no longer
      // returns an inactive row.
      for (let i = 0; i < week.length; i++) {
        if (!week[i].isActive) {
          week[i] = { ...week[i], startTime: days[i].startTime, endTime: days[i].endTime, maxStudents: days[i].maxStudents };
        }
      }

      setDays(week);
      setSavedDays(week);
      onUpdate?.();
    } catch (err) {
      const apiError = err as { response?: { data?: { error?: string } }; message?: string };
      setError(apiError.response?.data?.error || apiError.message || 'Failed to save availability');
      logProblem('Error saving weekly availability:', err);
    } finally {
      setSaving(false);
    }
  };

  const isDirty = !weeksEqual(days, savedDays);
  const workingDays = days.filter((d) => d.isActive);
  const totalHours = workingDays.reduce(
    (sum, d) => sum + Math.max(0, timeToMinutes(d.endTime) - timeToMinutes(d.startTime)) / 60,
    0
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="text-tx-muted">Loading availability...</div>
      </div>
    );
  }

  if (failed) return <LoadError what="The weekly hours" onRetry={() => void loadWeek(() => true)} />;

  return (
    <div className="space-y-4">
      {error && (
        <div className="bg-status-danger-bg border border-status-danger-border rounded-lg p-4">
          <p className="text-status-danger-text">{error}</p>
        </div>
      )}

      <div className="flex justify-between items-center flex-wrap gap-2">
        <h3 className="text-lg font-semibold text-tx-primary">Weekly Availability</h3>
        <p className="text-sm text-tx-secondary" data-testid="week-summary">
          {workingDays.length} {workingDays.length === 1 ? 'day' : 'days'} · {formatHours(totalHours)} hrs
        </p>
      </div>

      <div className="bg-surface rounded-lg shadow divide-y divide-edge">
        {days.map((row) => {
          const dayLabel = DAYS_OF_WEEK.find((d) => d.value === row.dayOfWeek)?.label ?? '';
          return (
            <div key={row.dayOfWeek} className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <label className="flex items-center gap-3 sm:w-40 flex-shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={row.isActive}
                  onChange={(e) => toggleDay(row.dayOfWeek, e.target.checked)}
                  aria-label={`${dayLabel} works this day`}
                  className="h-4 w-4 rounded border-edge-strong text-primary focus:ring-primary"
                />
                <span className="font-medium text-tx-primary">{dayLabel}</span>
              </label>

              {row.isActive ? (
                <div className="flex flex-1 flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label className="w-10 shrink-0 sm:w-auto text-[15px] font-semibold text-tx-primary" htmlFor={`start-${row.dayOfWeek}`}>Start</label>
                    <input
                      id={`start-${row.dayOfWeek}`}
                      type="time"
                      value={row.startTime}
                      onChange={(e) => updateDay(row.dayOfWeek, { startTime: e.target.value })}
                      autoComplete="nope"
                      className={`${WINDOW_FIELD} !w-auto`}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="w-10 shrink-0 sm:w-auto text-[15px] font-semibold text-tx-primary" htmlFor={`end-${row.dayOfWeek}`}>End</label>
                    <input
                      id={`end-${row.dayOfWeek}`}
                      type="time"
                      value={row.endTime}
                      onChange={(e) => updateDay(row.dayOfWeek, { endTime: e.target.value })}
                      autoComplete="nope"
                      className={`${WINDOW_FIELD} !w-auto`}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="shrink-0 text-[15px] font-semibold text-tx-primary" htmlFor={`max-${row.dayOfWeek}`}>Max students</label>
                    <select
                      id={`max-${row.dayOfWeek}`}
                      value={row.maxStudents ?? ''}
                      onChange={(e) =>
                        updateDay(row.dayOfWeek, {
                          maxStudents: e.target.value === '' ? null : parseInt(e.target.value, 10),
                        })
                      }
                      className={`${WINDOW_FIELD} !w-auto`}
                    >
                      <option value="">Default ({defaultMaxStudents})</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>
                  <Button
                    variant="ghost" size="sm"
                    onClick={() => copyToAllCheckedDays(row.dayOfWeek)}
                    disabled={workingDays.length < 2}
                    title="Copy this day's times and cap to every other checked day"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy to all checked days
                  </Button>
                </div>
              ) : (
                <span className="text-tx-muted text-sm italic">Not working</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button type="button" onClick={handleSave} disabled={!isDirty} loading={saving}>
          {saving ? 'Saving...' : 'Save Week'}
        </Button>
      </div>
    </div>
  );
};
