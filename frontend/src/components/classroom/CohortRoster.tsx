import React from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, AlertTriangle, UserMinus, CheckCircle2 } from 'lucide-react';
import { classroomApi } from '@/api';
import type { DeCohort, CohortGapEntry } from '@/api/classroom';
import { Button, LoadingSpinner } from '@/components/common';
import { formatShortDate } from '@/utils/timeFormat';
import { MakeUpStudentPicker } from './MakeUpStudentPicker';
import { AddStudentPanel } from './AddStudentPanel';
import { StudentModal } from '@/components/students/StudentModal';
import { StatusLabel } from '@/components/common/StatusLabel';
import { LoadError } from '@/components/home/ListCard';

// Which "add a student to this cohort" surface is active - never more than
// one at a time, and never nested inside another: StudentModal is a window
// of its own, opened in place of AddStudentPanel's.
type AddStudentMode = 'closed' | 'panel' | 'new-student';

interface CohortRosterProps {
  cohort: DeCohort;
  onCohortUpdated: () => void;
}

/**
 * A cohort's roster, students down the side and its 4 curriculum-day
 * sessions across the top. Each cell is a real per-(student, session)
 * de_attendance record, not a per-cohort flag - a checked cell here can
 * represent a make-up guest from a different home cohort, tagged as such.
 * "Missing N days" is cohort-agnostic (from the same batched roster
 * response), so a make-up attended elsewhere already counts here.
 */
export const CohortRoster: React.FC<CohortRosterProps> = ({ cohort, onCohortUpdated }) => {
  const queryClient = useQueryClient();
  const [addingMakeUpForSession, setAddingMakeUpForSession] = React.useState<string | null>(null);
  const [addStudentMode, setAddStudentMode] = React.useState<AddStudentMode>('closed');
  const [removingEnrollmentId, setRemovingEnrollmentId] = React.useState<string | null>(null);
  const [showCloseSummary, setShowCloseSummary] = React.useState(false);

  // A completed class is a closed record (item 3, Classroom page's
  // "Completed" browse section) - browse/history only, no mutation of any
  // kind. Cancelled cohorts keep their existing behavior (still editable
  // today - out of scope for this read-only treatment, which is specific
  // to the closed-via-"Close class" completed state).
  const isReadOnly = cohort.status === 'completed';

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['classroom', 'cohort-roster', cohort.id],
    queryFn: () => classroomApi.getCohortRoster(cohort.id),
  });

  const roster = data?.data;
  const sessions = roster?.sessions ?? [];
  const students = roster?.students ?? [];

  const invalidateRoster = () => {
    queryClient.invalidateQueries({ queryKey: ['classroom', 'cohort-roster', cohort.id] });
    onCohortUpdated();
  };

  const attendanceMutation = useMutation({
    mutationFn: ({ sessionId, enrollmentId, present }: { sessionId: string; enrollmentId: string; present: boolean }) =>
      classroomApi.recordAttendance(sessionId, { enrollmentId, present }),
    onSuccess: invalidateRoster,
  });

  // Ends membership only - de_attendance has no FK to de_cohort_enrollments,
  // so days already attended are untouched and stay counted toward this
  // enrollment's 4/4 completion total even after removal. The enrollment
  // can join a different cohort afterward via the ordinary Add student flow.
  const removeMutation = useMutation({
    mutationFn: (enrollmentId: string) => classroomApi.removeCohortEnrollment(cohort.id, enrollmentId),
    onSuccess: () => {
      invalidateRoster();
      setRemovingEnrollmentId(null);
    },
  });

  // The preview (opening the confirm summary) reuses the same
  // getCohortAttendanceGaps primitive the cancellation flow's own
  // make-up list already relies on - one read, no separate query logic.
  const { data: gapsPreviewData, isLoading: gapsPreviewLoading } = useQuery({
    queryKey: ['classroom', 'cohort-gaps', cohort.id],
    queryFn: () => classroomApi.getCohortAttendanceGaps(cohort.id),
    enabled: showCloseSummary,
  });
  const gapsPreview: CohortGapEntry[] = gapsPreviewData?.data ?? [];
  const completedPreviewCount = cohort.enrolledCount - gapsPreview.length;

  // Closing never marks anyone complete - completion stays purely
  // attendance-derived (4/4 distinct curriculum days, computed live). This
  // only flips the cohort's own cosmetic status and reports who's done vs.
  // who still has gaps, for the admin to act on separately via make-up.
  const closeMutation = useMutation({
    mutationFn: () => classroomApi.closeCohort(cohort.id),
    onSuccess: () => {
      invalidateRoster();
      setShowCloseSummary(false);
    },
  });

  return (
    <div className="page-card">
      <div className="p-4 border-b border-edge flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-tx-primary">{cohort.name}</h2>
          <p className="text-sm text-tx-muted mt-1">{cohort.enrolledCount}/{cohort.capacity} enrolled</p>
        </div>
        <div className="flex items-center gap-2">
          {isReadOnly ? (
            <StatusLabel tone="success" className="capitalize">
              Completed
            </StatusLabel>
          ) : (
            <>
              {cohort.status !== 'cancelled' && (
                <Button variant="secondary" size="sm" onClick={() => setShowCloseSummary(true)}>
                  <CheckCircle2 className="h-4 w-4" />
                  Close class
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => {
                  // Narrows (doesn't eliminate - an inherent TOCTOU gap in any
                  // capacity-checked UI) the staleness window between "picker
                  // opened showing room" and "the join actually runs" that
                  // otherwise lets a concurrent admin's join go unnoticed here.
                  queryClient.invalidateQueries({ queryKey: ['classroom', 'cohorts'] });
                  setAddStudentMode('panel');
                }}
              >
                <UserPlus className="h-4 w-4" />
                Add student
              </Button>
            </>
          )}
        </div>
      </div>

      {!isReadOnly && showCloseSummary && (
        <div className="p-4 border-b border-edge bg-status-warning-bg border-status-warning-border space-y-3">
          {gapsPreviewLoading && (
            <div className="flex justify-center py-4">
              <LoadingSpinner />
            </div>
          )}
          {!gapsPreviewLoading && (
            <>
              <p className="text-sm font-medium text-status-warning-text">
                {completedPreviewCount} of {cohort.enrolledCount} completed all 4 days.
                {gapsPreview.length > 0
                  ? ` ${gapsPreview.length} ${gapsPreview.length === 1 ? 'has' : 'have'} gaps:`
                  : ' Everyone is done - no make-ups needed.'}
              </p>
              {gapsPreview.length > 0 && (
                <ul className="text-sm text-status-warning-text space-y-1">
                  {gapsPreview.map((entry) => (
                    <li key={entry.enrollmentId}>
                      {entry.studentName} - missing day{entry.missingCurriculumDays.length === 1 ? '' : 's'}{' '}
                      {entry.missingCurriculumDays.join(', ')}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-sm text-status-warning-text">
                Closing only marks the class done - it will not mark any student complete. Students with gaps stay
                available for make-up sessions at other classes as usual.
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={() => setShowCloseSummary(false)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={() => closeMutation.mutate()} disabled={closeMutation.isPending}>
                  {closeMutation.isPending ? 'Closing...' : 'Confirm close'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}

      {!isReadOnly && addStudentMode === 'panel' && (
        <AddStudentPanel
          cohort={cohort}
          onClose={() => setAddStudentMode('closed')}
          onAdded={invalidateRoster}
          onSwitchToNewStudent={() => setAddStudentMode('new-student')}
        />
      )}

      {!isReadOnly && addStudentMode === 'new-student' && (
        <StudentModal
          student={null}
          initialEnrollmentPreset={{ cohortId: cohort.id, cohortName: cohort.name }}
          onClose={() => {
            setAddStudentMode('closed');
            invalidateRoster();
          }}
        />
      )}

      {isError && !data && <LoadError what="The students of this class" onRetry={() => void refetch()} />}
      {isLoading && (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      )}

      {data && students.length === 0 && (
        <p className="text-sm text-tx-muted italic p-6">No students enrolled in this class yet.</p>
      )}

      {data && students.length > 0 && (
        // `relative` keeps the hidden word above the last column in this box: the page never scrolls sideways.
        <div className="relative overflow-x-auto overscroll-x-contain">
          <table className="w-full">
            <thead>
              <tr>
                <th className="py-3 pl-4 pr-2 text-left text-sm font-semibold text-tx-secondary">Student</th>
                {sessions.map((session) => (
                  <th key={session.id} className="px-1 py-3 text-center text-sm font-semibold text-tx-secondary">
                    <div>Day {session.curriculumDay}</div>
                    <div className="text-tx-muted font-normal normal-case">{formatShortDate(session.sessionDate)}</div>
                    {!isReadOnly && (
                      <Button
                        variant="ghost" size="sm" className="!gap-1 !px-1 whitespace-nowrap !text-primary"
                        onClick={() => setAddingMakeUpForSession(session.id)}
                      >
                        <UserPlus className="h-3 w-3" />
                        Add make-up
                      </Button>
                    )}
                    {!isReadOnly && addingMakeUpForSession === session.id && (
                      <MakeUpStudentPicker
                        sessionId={session.id}
                        existingEnrollmentIds={students.map((s) => s.enrollmentId)}
                        onClose={() => setAddingMakeUpForSession(null)}
                        onAdded={invalidateRoster}
                      />
                    )}
                  </th>
                ))}
                {!isReadOnly && (
                  <th className="py-3 pl-1 pr-2 text-right text-sm font-semibold text-tx-secondary">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {students.map((student) => {
                const missingDays = student.missingCurriculumDays.length;
                const isRemoving = removingEnrollmentId === student.enrollmentId;
                return (
                  <React.Fragment key={student.enrollmentId}>
                    <tr>
                      <td className="py-3 pl-4 pr-2 text-sm text-tx-primary">
                        <span className="inline-block min-w-[7rem]">{student.studentName}</span>
                        {missingDays > 0 && (
                          <span className="ml-2 inline-flex items-center gap-1 whitespace-nowrap text-sm text-status-warning-text">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            Missing {missingDays} day{missingDays === 1 ? '' : 's'}
                          </span>
                        )}
                      </td>
                      {sessions.map((session) => {
                        const entry = student.attendance[session.id];
                        const present = entry?.present ?? false;
                        const isHomeCohort = entry?.isHomeCohort ?? true;
                        return (
                          <td key={session.id} className="px-1 py-3 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="checkbox"
                                aria-label={`${student.studentName} present Day ${session.curriculumDay}`}
                                checked={present}
                                disabled={isReadOnly || attendanceMutation.isPending}
                                onChange={(e) =>
                                  attendanceMutation.mutate({
                                    sessionId: session.id,
                                    enrollmentId: student.enrollmentId,
                                    present: e.target.checked,
                                  })
                                }
                                className="h-4 w-4 rounded border-edge-strong text-primary focus:ring-primary"
                              />
                              {!isHomeCohort && (
                                <span className="text-sm text-tx-muted italic">(make-up)</span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      {!isReadOnly && (
                        <td className="py-3 pl-1 pr-2 text-right">
                          <Button
                            variant="ghost" size="sm"
                            onClick={() => setRemovingEnrollmentId(isRemoving ? null : student.enrollmentId)}
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            Remove
                          </Button>
                        </td>
                      )}
                    </tr>
                    {!isReadOnly && isRemoving && (
                      <tr>
                        <td colSpan={sessions.length + 2} className="px-4 py-3 bg-status-warning-bg border-y border-status-warning-border">
                          <p className="text-sm text-status-warning-text mb-2">
                            This ends {student.studentName}'s membership in {cohort.name}. Their attendance record
                            for days already attended is kept. They can be added to another cohort afterward.
                          </p>
                          <div className="flex gap-2">
                            <Button variant="secondary" size="sm" onClick={() => setRemovingEnrollmentId(null)}>
                              Cancel
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => removeMutation.mutate(student.enrollmentId)}
                              disabled={removeMutation.isPending}
                            >
                              {removeMutation.isPending ? 'Removing...' : 'Confirm remove'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
