import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { classroomApi } from '@/api';
import type { DeCohort, RosterAddCandidate } from '@/api/classroom';
import { LoadingSpinner } from '@/components/common';
import { useDebounce } from '@/hooks/useDebounce';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD } from '@/components/common/windowLook';
import { useSendOnce } from '@/hooks/useSendOnce';

interface AddStudentPanelProps {
  cohort: DeCohort;
  onClose: () => void;
  onAdded: () => void;
  // Switching to the "New student" tab hands off to the caller instead of
  // rendering StudentModal in here: it is a window of its own, so the caller
  // (which owns this panel's mount point) closes this one and opens
  // StudentModal in its place, not over it.
  onSwitchToNewStudent: () => void;
}

/**
 * The Classroom roster's "Add student" entry point - lets an admin enroll a
 * student into this cohort without leaving the page. Two tabs:
 * "Existing student" (rendered here) searches the tenant's students and
 * joins them via the same race-safe classroomService.joinCohort every
 * other entry point uses. "New student" hands off to the caller via
 * onSwitchToNewStudent - the actual create-student modal is a sibling of
 * this panel, never nested inside it (see onSwitchToNewStudent above).
 */
export const AddStudentPanel: React.FC<AddStudentPanelProps> = ({ cohort, onClose, onAdded, onSwitchToNewStudent }) => {
  const remainingSpots = cohort.capacity - cohort.enrolledCount;
  const isFull = remainingSpots <= 0;

  const queryClient = useQueryClient();
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebounce(search, 300);
  // Not autoFocus: the window has to see first what had the focus, to give it back.
  const searchRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => searchRef.current?.focus(), []);

  const { data, isLoading } = useQuery({
    queryKey: ['classroom', 'roster-candidates', cohort.id, debouncedSearch],
    queryFn: () => classroomApi.searchRosterAddCandidates(cohort.id, debouncedSearch),
  });
  const candidates = data?.data || [];

  const sendOnce = useSendOnce();
  const addMutation = useMutation({
    mutationFn: (enrollmentId: string) => classroomApi.joinCohort(cohort.id, enrollmentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['classroom', 'roster-candidates', cohort.id] });
      onAdded();
    },
  });
  const saving = addMutation.isPending;

  return (
    <GlassWindow
      title={`Add student to ${cohort.name}`}
      closeLabel="Close modal"
      width="lg"
      onClose={onClose}
      saving={saving}
      footer={<Button variant="secondary" disabled={saving} onClick={onClose}>Close</Button>}
    >
      <WindowCard>
        <p className={`mb-3 text-sm ${isFull ? 'text-status-danger-text' : 'text-tx-secondary'}`}>
          {isFull
            ? `This class is at capacity (${cohort.enrolledCount}/${cohort.capacity}).`
            : `${remainingSpots} spot${remainingSpots === 1 ? '' : 's'} remaining (${cohort.enrolledCount}/${cohort.capacity}).`}
        </p>

        <div className="flex gap-1 border-b border-edge mb-4">
          <button
            type="button"
            className="min-h-11 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors border-primary text-primary"
          >
            Existing student
          </button>
          <button
            type="button"
            onClick={onSwitchToNewStudent}
            disabled={isFull || saving}
            className="min-h-11 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors border-transparent text-tx-secondary hover:text-tx-primary disabled:opacity-50 disabled:cursor-not-allowed"
          >
            New student
          </button>
        </div>

        <input
          ref={searchRef}
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search students by name or email..."
          className={`${WINDOW_FIELD} mb-3`}
        />

        {isLoading && (
          <div className="flex justify-center py-6">
            <LoadingSpinner />
          </div>
        )}

        {!isLoading && candidates.length === 0 && (
          <p className="text-sm text-tx-secondary italic py-2">
            {search ? 'No matching students.' : 'Type to search the tenant’s students.'}
          </p>
        )}

        {!isLoading && candidates.length > 0 && (
          <ul className="space-y-2">
            {candidates.map((candidate) => (
              <CandidateRow
                key={candidate.studentId}
                candidate={candidate}
                disabled={isFull}
                isPending={saving}
                onAdd={() => {
                  const { enrollmentId } = candidate;
                  if (enrollmentId) sendOnce(() => addMutation.mutateAsync(enrollmentId));
                }}
              />
            ))}
          </ul>
        )}
      </WindowCard>
      {addMutation.isError && (
        <WindowProblem>
          {(addMutation.error as Error & { response?: { data?: { error?: string } } })?.response?.data?.error
            || 'Could not add this student.'}
        </WindowProblem>
      )}
    </GlassWindow>
  );
};

const CandidateRow: React.FC<{
  candidate: RosterAddCandidate;
  disabled: boolean;
  isPending: boolean;
  onAdd: () => void;
}> = ({ candidate, disabled, isPending, onAdd }) => {
  const ageLabel = candidate.age === null ? 'age unknown' : `${candidate.age}, ${candidate.isMinor ? 'minor' : 'adult'}`;

  let statusNode: React.ReactNode;
  let addable = false;
  switch (candidate.status) {
    case 'this_cohort':
      statusNode = <span className="text-xs text-tx-secondary">Enrolled</span>;
      break;
    case 'other_cohort':
      statusNode = (
        <span className="text-xs text-status-danger-text">
          Already enrolled in {candidate.otherCohortName}
        </span>
      );
      break;
    case 'joinable':
      addable = true;
      statusNode = <span className="text-xs text-status-success-text">No home cohort yet</span>;
      break;
    case 'none':
    default:
      statusNode = <span className="text-xs text-tx-secondary">No driver education enrollment yet</span>;
      break;
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge bg-surface px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm text-tx-primary break-words [overflow-wrap:anywhere]">{candidate.studentName}</p>
        <p className="text-xs text-tx-secondary">{ageLabel}</p>
        <div className="mt-0.5">{statusNode}</div>
      </div>
      <Button
        type="button"
        onClick={onAdd}
        disabled={!addable || disabled || isPending}
        className="flex-shrink-0"
      >
        <UserPlus className="h-3.5 w-3.5" />
        Add to class
      </Button>
    </li>
  );
};

