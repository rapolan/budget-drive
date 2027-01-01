import React, { useState, useEffect } from 'react';
import { schedulingApi } from '@/api';
import { InstructorTimeOff } from '@/types';
import { TIME_OFF_REASONS, getTimeOffReasonLabel } from '@/utils/timeOffReasons';
import { parseLocalDate } from '@/utils/timeFormat';
import { Ask } from '@/components/common/Ask';
import { Button } from '@/components/common/Button';
import { useSendOnce } from '@/hooks/useSendOnce';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { StatusLabel } from '@/components/common/StatusLabel';
import { FilterSelect } from '@/components/common/FilterSelect';

/**
 * A time-off start/end date is a DATE column - a calendar day with no time
 * or zone. The API sends it as "2099-09-01T00:00:00.000Z" (pg turns the
 * column into a JS Date at UTC midnight - the server runs TZ=UTC, ARCHITECTURE
 * section 7). `new Date(thatString)` is midnight UTC, which every US browser
 * renders as the PREVIOUS evening, so "Sep 1" showed as "Aug 31". Keep only
 * the calendar-day part as a YYYY-MM-DD string and never convert it as an
 * instant (fix/time-off-date-display, section 60).
 */
const toDateOnlyString = (value: Date | string): string =>
  typeof value === 'string' ? value.split('T')[0] : value.toISOString().slice(0, 10);

interface TimeOffManagerProps {
  instructorId?: string; // If provided, show only this instructor's time off
  showAllInstructors?: boolean; // If true, show all instructors (admin view)
  allowApproval?: boolean; // If true, show approve/reject buttons
  onUpdate?: () => void;
}

export const TimeOffManager: React.FC<TimeOffManagerProps> = ({
  instructorId,
  showAllInstructors = false,
  allowApproval = false,
  onUpdate,
}) => {
  const [timeOffs, setTimeOffs] = useState<InstructorTimeOff[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** The request the question is about. */
  const [toDelete, setToDelete] = useState<InstructorTimeOff | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);
  const sendOnce = useSendOnce();
  const [error, setError] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'approved'>('all');

  const [formData, setFormData] = useState({
    startDate: '',
    endDate: '',
    startTime: '',
    endTime: '',
    reason: '',
    notes: '',
  });

  // Helper to determine status from isApproved
  const getStatus = (timeOff: InstructorTimeOff): 'pending' | 'approved' => {
    return timeOff.isApproved ? 'approved' : 'pending';
  };

  useEffect(() => {
    loadTimeOffs();
  }, [instructorId, showAllInstructors, filterStatus]);

  const loadTimeOffs = async () => {
    try {
      setLoading(true);
      setError(null);

      console.log('⏰ TimeOffManager: Loading time offs');
      console.log('   - Instructor ID:', instructorId);
      console.log('   - Show all instructors:', showAllInstructors);
      console.log('   - Filter status:', filterStatus);

      let data: InstructorTimeOff[];

      if (showAllInstructors) {
        console.log('⚠️ TimeOffManager: getAllTimeOff not implemented, returning empty array');
        // getAllTimeOff endpoint may not be implemented - use getInstructorTimeOff for now
        data = [];
      } else if (instructorId) {
        console.log('🔄 TimeOffManager: Fetching time off for instructor:', instructorId);
        data = await schedulingApi.getInstructorTimeOff(instructorId);
        console.log('📊 TimeOffManager: Received time off data:', data);
        console.log('📊 TimeOffManager: Data count:', data.length);

        if (filterStatus !== 'all') {
          data = data.filter((t) => getStatus(t) === filterStatus);
          console.log(`   - Filtered to ${filterStatus}:`, data.length, 'items');
        }
      } else {
        console.log('⚠️ TimeOffManager: No instructor ID provided');
        data = [];
      }

      console.log('✅ TimeOffManager: Setting', data.length, 'time off requests');
      // Newest first, comparing the YYYY-MM-DD strings themselves (they sort
      // correctly as text) - never Date objects.
      setTimeOffs(
        [...data].sort((a, b) => toDateOnlyString(b.startDate).localeCompare(toDateOnlyString(a.startDate)))
      );
    } catch (err: any) {
      console.error('❌ TimeOffManager: Error loading time offs:', err);
      setError(err.response?.data?.error || 'Failed to load time off requests');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!instructorId) {
      setError('Instructor ID is required');
      return;
    }

    // The dropdown starts with nothing selected; a reason must be chosen.
    // (The <select> is also `required`, so the browser blocks this too -
    // this check is the fallback that always runs.)
    if (!formData.reason) {
      setError('Please choose a reason for the time off.');
      return;
    }

    try {
      setSaving(true);
      setError(null);

      await schedulingApi.createTimeOff({
        instructorId,
        startDate: formData.startDate,
        endDate: formData.endDate,
        startTime: formData.startTime || undefined,
        endTime: formData.endTime || undefined,
        reason: formData.reason,
        notes: formData.notes || undefined,
      });

      await loadTimeOffs();
      setShowAddForm(false);
      setFormData({
        startDate: '',
        endDate: '',
        startTime: '',
        endTime: '',
        reason: '',
        notes: '',
      });
      onUpdate?.();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to create time off request');
      console.error('Error creating time off:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeleting(true);
    setDeleteProblem(null);
    try {
      setError(null);
      await schedulingApi.deleteTimeOff(id);
    } catch (err: any) {
      setDeleteProblem(err.response?.data?.error || 'Failed to delete time off');
      setDeleting(false);
      return;
    }
    setDeleting(false);
    setToDelete(null);
    await loadTimeOffs();
    onUpdate?.();
  };

  const handleUpdateStatus = async (id: string, isApproved: boolean) => {
    try {
      setError(null);
      await schedulingApi.updateTimeOff(id, { isApproved });
      await loadTimeOffs();
      onUpdate?.();
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to update time off status');
      console.error('Error updating time off:', err);
    }
  };

  // Same pattern the payments screens use: parseLocalDate builds a LOCAL
  // date from the year/month/day, so it shows exactly the day entered, in
  // every time zone.
  const formatDate = (date: Date | string): string => {
    return parseLocalDate(toDateOnlyString(date)).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const formatTime = (time: string | null): string => {
    if (!time) return '';
    // Remove seconds if present
    return time.substring(0, 5);
  };

  const getStatusLabel = (timeOff: InstructorTimeOff): string => {
    return timeOff.isApproved ? 'Approved' : 'Pending';
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="text-tx-muted">Loading time off requests...</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="bg-status-danger-bg border border-status-danger-border rounded-lg p-4">
          <p className="text-status-danger-text">{error}</p>
        </div>
      )}

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h3 className="text-lg font-semibold text-tx-primary">Time Off Requests</h3>

          {showAllInstructors && (
            <FilterSelect
              label="Status"
              value={filterStatus}
              onChange={setFilterStatus}
              options={[['all', 'All Status'], ['pending', 'Pending'], ['approved', 'Approved']]}
            />
          )}
        </div>

        {instructorId && (
          <Button
            onClick={() => setShowAddForm(!showAddForm)}
          >
            {showAddForm ? 'Cancel' : '+ Request Time Off'}
          </Button>
        )}
      </div>

      {showAddForm && (
        <form onSubmit={handleSubmit} className="bg-surface2 p-4 rounded-lg space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={WINDOW_LABEL}>
                Start Date *
              </label>
              <input
                type="date"
                value={formData.startDate}
                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                autoComplete="nope"
                className={WINDOW_FIELD}
                required
              />
            </div>

            <div>
              <label className={WINDOW_LABEL}>
                End Date *
              </label>
              <input
                type="date"
                value={formData.endDate}
                onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                autoComplete="nope"
                className={WINDOW_FIELD}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={WINDOW_LABEL}>
                Start Time (Optional for partial day)
              </label>
              <input
                type="time"
                value={formData.startTime}
                onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
                autoComplete="nope"
                className={WINDOW_FIELD}
              />
            </div>

            <div>
              <label className={WINDOW_LABEL}>
                End Time (Optional for partial day)
              </label>
              <input
                type="time"
                value={formData.endTime}
                onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
                autoComplete="nope"
                className={WINDOW_FIELD}
              />
            </div>
          </div>

          <div>
            <label htmlFor="time-off-reason" className={WINDOW_LABEL}>
              Reason *
            </label>
            {/* A fixed list, not free text: the database only accepts these
                exact codes (section 59). Starts with nothing selected. */}
            <select
              id="time-off-reason"
              value={formData.reason}
              onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
              className={WINDOW_FIELD}
              required
            >
              <option value="" disabled>
                Choose a reason
              </option>
              {TIME_OFF_REASONS.map((reason) => (
                <option key={reason.value} value={reason.value}>
                  {reason.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={WINDOW_LABEL}>
              Notes (Optional)
            </label>
            <textarea
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              rows={2}
              className={WINDOW_FIELD}
              placeholder="Additional details..."
            />
          </div>

          <Button
            type="submit"
            disabled={saving}
            className="max-md:w-full"
          >
            {saving ? 'Submitting...' : 'Submit Request'}
          </Button>
        </form>
      )}

      <div className="bg-surface rounded-lg shadow overflow-x-auto overscroll-x-contain">
        {timeOffs.length === 0 ? (
          <div className="text-center py-8 text-tx-muted">
            {filterStatus === 'all'
              ? 'No time off requests found.'
              : `No ${filterStatus} requests found.`}
          </div>
        ) : (
          <table className="min-w-full divide-y divide-edge">
            <thead className="bg-surface2">
              <tr>
                <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                  Start Date
                </th>
                <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                  End Date
                </th>
                <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                  Time
                </th>
                <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                  Reason
                </th>
                <th className="px-6 py-3 text-left text-sm font-medium text-tx-muted">
                  Status
                </th>
                <th className="px-6 py-3 text-right text-sm font-medium text-tx-muted">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="bg-surface divide-y divide-edge">
              {timeOffs.map((timeOff) => (
                <tr key={timeOff.id} className="hover:bg-surface2">
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-tx-primary">
                    {formatDate(timeOff.startDate)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-tx-primary">
                    {formatDate(timeOff.endDate)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-tx-muted">
                    {timeOff.startTime && timeOff.endTime
                      ? `${formatTime(timeOff.startTime)} - ${formatTime(timeOff.endTime)}`
                      : 'Full day'}
                  </td>
                  <td className="px-6 py-4 text-sm text-tx-muted max-w-xs truncate">
                    {getTimeOffReasonLabel(timeOff.reason)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <StatusLabel tone={timeOff.isApproved ? 'success' : 'warning'}>
                      {getStatusLabel(timeOff)}
                    </StatusLabel>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    <div className="flex justify-end gap-2">
                      {allowApproval && !timeOff.isApproved && (
                        <Button
                          onClick={() => handleUpdateStatus(timeOff.id, true)}
                          variant="secondary" size="sm"
                        >
                          Approve
                        </Button>
                      )}
                      {!timeOff.isApproved && (
                        <Button
                          onClick={() => {
                            setDeleteProblem(null);
                            setToDelete(timeOff);
                          }}
                          variant="ghost" size="sm" className="!text-status-danger-text"
                        >
                          Delete
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {toDelete && (
        <Ask
          question="Delete this time off request?"
          no="Keep"
          yes="Delete"
          loading={deleting}
          problem={deleteProblem}
          onNo={() => setToDelete(null)}
          onYes={() => sendOnce(() => handleDelete(toDelete.id))}
        >
          {getTimeOffReasonLabel(toDelete.reason)}, {formatDate(toDelete.startDate)} to {formatDate(toDelete.endDate)}
        </Ask>
      )}
    </div>
  );
};
