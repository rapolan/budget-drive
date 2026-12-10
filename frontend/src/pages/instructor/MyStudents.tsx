import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Phone, ChevronDown, ChevronUp, MapPin, BadgeCheck, NotebookPen, Users } from 'lucide-react';
import { studentsApi } from '@/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { Tabs } from '@/components/common/Tabs';
import { StudentProgressBar } from '@/components/students/StudentProgressBar';
import { InstructorStudentFees, OwesYouLines } from '@/components/instructors/InstructorStudentFees';
import { OwedToYou } from '@/components/instructors/OwedToYou';
import { useMyFeeFlags, useMyFeeFlagsByStudent } from '@/hooks/useMyFeeFlagsByStudent';
import { formatPhoneNumber } from '@/utils/phoneFormat';
import { formatMonthDay } from '@/utils/feeFlagLabels';
import { formatTenantDateLabel } from '@/utils/timeFormat';
import type { InstructorStudent } from '@/types';

type StudentsTab = 'active' | 'history';

const pickupLine = (address: InstructorStudent['pickupAddress']) =>
  address ? [address.line1, address.line2, address.city, address.state, address.zipCode].filter(Boolean).join(', ') : null;

const permitLine = (student: InstructorStudent): string => {
  const until = student.permitExpiration ? formatTenantDateLabel(student.permitExpiration) : null;
  switch (student.permitStatus) {
    case 'valid':
      return `Permit valid until ${until}`;
    case 'expiring':
      return `Permit expires ${until}`;
    case 'expired':
      return `Permit expired ${until}`;
    default:
      return 'No permit on file';
  }
};

// This instructor's own assigned students only - never the whole school's
// list. Active (default) vs History (every enrollment status this
// instructor has ever been assigned, not just active). The server sends the
// instructor's whitelisted view (§72): name, phone, pickup address, permit
// status, minor, guardian name and phone, progress and the last lesson's
// after-lesson note - no email, date of birth, home address (unless it is
// the pickup), permit number, office note or money. Their own fees owed to
// them come from their own fee list.
export const InstructorMyStudentsPage: React.FC = () => {
  const { user } = useAuth();
  const { tenantNow } = useTenant();
  const instructorId = user?.instructorId ?? '';
  const [tab, setTab] = useState<StudentsTab>('active');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['instructor-students', instructorId, tab],
    queryFn: () => studentsApi.getMyStudentsAsInstructor(instructorId, { includeHistory: tab === 'history' }),
    enabled: Boolean(instructorId),
  });
  const myFees = useMyFeeFlags(instructorId);
  const feesByStudent = useMyFeeFlagsByStudent(instructorId);

  const students = data?.data ?? [];

  return (
    <div>
      <h1 className="text-xl font-semibold text-tx-primary mb-1">My Students</h1>
      <p className="text-sm text-tx-muted mb-4">Students assigned to you</p>

      <OwedToYou flags={myFees} today={tenantNow?.today ?? ''} />

      <div className="mb-4">
        <Tabs<StudentsTab>
          items={[
            { value: 'active', label: 'Active' },
            { value: 'history', label: 'History' },
          ]}
          activeValue={tab}
          onChange={setTab}
          aria-label="My Students view"
        />
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="animate-spin rounded-full h-10 w-10 border-4 border-primary border-t-transparent" />
        </div>
      ) : students.length === 0 ? (
        <div className="text-center py-12 text-tx-muted">
          {tab === 'active' ? 'No active students assigned to you yet.' : 'No student history yet.'}
        </div>
      ) : (
        <div className="space-y-2">
          {students.map((student) => {
            const isExpanded = expandedId === student.id;
            const fees = feesByStudent.get(student.id);
            const pickup = pickupLine(student.pickupAddress);
            return (
              <div key={student.id} className="bg-surface border border-edge rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : student.id)}
                  aria-expanded={isExpanded}
                  className="w-full flex items-center justify-between p-3 text-left hover:bg-surface2 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-tx-primary truncate">
                      {student.fullName}
                      {student.isMinor && (
                        <span className="ml-2 rounded-full bg-status-info-bg px-2 py-0.5 text-[11px] font-medium text-status-info-text align-middle">
                          Minor
                        </span>
                      )}
                    </p>
                    <OwesYouLines flags={fees} />
                    <div className="mt-1">
                      <StudentProgressBar progress={student.progress ?? undefined} />
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronUp className="h-5 w-5 text-tx-muted flex-shrink-0 ml-3" />
                  ) : (
                    <ChevronDown className="h-5 w-5 text-tx-muted flex-shrink-0 ml-3" />
                  )}
                </button>

                {isExpanded && (
                  <div className="px-3 pb-3 border-t border-edge pt-3 space-y-2 text-sm">
                    {student.phone && (
                      <a href={`tel:${student.phone}`} className="flex items-center gap-2 text-tx-secondary hover:text-primary">
                        <Phone className="h-4 w-4 text-tx-muted" />
                        {formatPhoneNumber(student.phone)}
                      </a>
                    )}
                    {pickup && (
                      <div className="flex items-start gap-2 text-tx-secondary">
                        <MapPin className="h-4 w-4 text-tx-muted mt-0.5" />
                        <span>Pickup: {pickup}</span>
                      </div>
                    )}
                    <div
                      className={`flex items-center gap-2 ${
                        student.permitStatus === 'expired'
                          ? 'text-status-danger-text'
                          : student.permitStatus === 'expiring'
                            ? 'text-status-warning-text'
                            : 'text-tx-secondary'
                      }`}
                    >
                      <BadgeCheck className="h-4 w-4 text-tx-muted" />
                      {permitLine(student)}
                    </div>
                    {student.primaryGuardian && (
                      <div className="flex items-center gap-2 text-tx-secondary">
                        <Users className="h-4 w-4 text-tx-muted" />
                        Guardian: {student.primaryGuardian.firstName} {student.primaryGuardian.lastName}
                        {student.primaryGuardian.phone && (
                          <a href={`tel:${student.primaryGuardian.phone}`} className="hover:text-primary">
                            {` - ${formatPhoneNumber(student.primaryGuardian.phone)}`}
                          </a>
                        )}
                      </div>
                    )}
                    {student.lastLessonNote && (
                      <div className="flex items-start gap-2 text-tx-secondary">
                        <NotebookPen className="h-4 w-4 text-tx-muted mt-0.5" />
                        <span>
                          <span className="font-medium">Last lesson ({formatMonthDay(student.lastLessonNote.date)}):</span>{' '}
                          {student.lastLessonNote.note}
                        </span>
                      </div>
                    )}
                    {student.activeEnrollment && (
                      <p className="text-xs text-tx-muted capitalize">
                        {student.activeEnrollment.programType.replace('_', ' ')} - {student.activeEnrollment.status}
                      </p>
                    )}
                    <InstructorStudentFees flags={fees} today={tenantNow?.today ?? ''} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
