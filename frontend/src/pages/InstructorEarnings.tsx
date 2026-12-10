import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DollarSign, TrendingUp, Calendar, Award, AlertTriangle } from 'lucide-react';
import { instructorsApi, feeFlagsApi } from '@/api';

/**
 * Read-only list of fee flags sourced from this instructor's lessons -
 * "listed, not totalled" per Constraint A. No total line is ever rendered
 * here, and this component never feeds into the earnings stat tiles above.
 */
const OutstandingFeesForInstructor: React.FC<{ instructorId: string }> = ({ instructorId }) => {
  const { data } = useQuery({
    queryKey: ['fee-flags', 'instructor', instructorId],
    queryFn: () => feeFlagsApi.getForInstructor(instructorId),
  });
  const flags = (data?.data || []).filter(f => f.status === 'outstanding');

  if (flags.length === 0) return null;

  return (
    <div className="mt-6 rounded-lg bg-surface2 p-6">
      <h3 className="mb-3 font-semibold text-tx-primary flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-status-warning-text" />
        Outstanding fees owed by students
      </h3>
      <div className="space-y-2">
        {flags.map(flag => (
          <div key={flag.id} className="flex items-center justify-between text-sm bg-surface rounded-lg px-4 py-2.5">
            <span className="text-tx-primary font-medium">{flag.studentName}</span>
            <span className="text-tx-secondary">{flag.reason}</span>
            <span className="text-tx-primary font-semibold">${Number(flag.amount).toFixed(2)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const InstructorEarningsPage: React.FC = () => {
  const [selectedInstructorId, setSelectedInstructorId] = useState<string>('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Fetch all instructors for dropdown
  const { data: instructorsData } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
  });

  // Fetch earnings for selected instructor
  const { data: earningsData, isLoading: earningsLoading } = useQuery({
    queryKey: ['instructor-earnings', selectedInstructorId, startDate, endDate],
    queryFn: () => instructorsApi.getEarnings(selectedInstructorId!, startDate, endDate),
    enabled: !!selectedInstructorId,
  });

  const earnings = earningsData?.data;
  const instructors = instructorsData?.data || [];
  const selectedInstructor = instructors.find(i => i.id === selectedInstructorId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        {/* "Revenue from lessons", not "Earnings" (§72): these are lesson
            prices, not what the instructor is paid - a real pay
            calculation is a later PR. */}
        <h1 className="text-2xl font-bold text-tx-primary">Revenue from lessons</h1>
        <p className="mt-1 text-sm text-tx-muted">
          Lesson revenue per instructor and Budget Drive Protocol fees
        </p>
      </div>

      {/* Filters */}
      <div className="rounded-lg bg-surface p-6 shadow">
        <div className="grid gap-4 md:grid-cols-3">
          {/* Instructor Selection */}
          <div>
            <label className="mb-1 block text-sm font-medium text-tx-secondary">
              Select Instructor
            </label>
            <select
              value={selectedInstructorId}
              onChange={(e) => setSelectedInstructorId(e.target.value)}
              className="w-full rounded-md border border-edge-strong px-3 py-2 focus:border-primary focus:outline-none"
            >
              <option value="">-- Select Instructor --</option>
              {instructors.map((instructor) => (
                <option key={instructor.id} value={instructor.id}>
                  {instructor.fullName}
                </option>
              ))}
            </select>
          </div>

          {/* Start Date */}
          <div>
            <label className="mb-1 block text-sm font-medium text-tx-secondary">
              Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              autoComplete="nope"
              className="w-full rounded-md border border-edge-strong px-3 py-2 focus:border-primary focus:outline-none"
            />
          </div>

          {/* End Date */}
          <div>
            <label className="mb-1 block text-sm font-medium text-tx-secondary">
              End Date
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              autoComplete="nope"
              className="w-full rounded-md border border-edge-strong px-3 py-2 focus:border-primary focus:outline-none"
            />
          </div>
        </div>

        {/* Clear Filters Button */}
        {(startDate || endDate) && (
          <div className="mt-4">
            <button
              onClick={() => {
                setStartDate('');
                setEndDate('');
              }}
              className="px-3 py-1 text-sm text-primary hover:brightness-75 hover:bg-status-info-bg rounded transition-colors"
            >
              Clear date filters
            </button>
          </div>
        )}
      </div>

      {/* Earnings Stats */}
      {selectedInstructorId && (
        <div>
          {/* Instructor Info Header */}
          {selectedInstructor && (
            <div className="mb-4 rounded-lg bg-status-info-bg p-4">
              <div className="flex items-center">
                <Award className="mr-3 h-8 w-8 text-primary" />
                <div>
                  <h2 className="text-lg font-semibold text-tx-primary">
                    {selectedInstructor.fullName}
                  </h2>
                  <p className="text-sm text-tx-secondary">{selectedInstructor.email}</p>
                </div>
              </div>
            </div>
          )}

          {earningsLoading ? (
            <div className="rounded-lg bg-surface p-8 text-center shadow">
              <p className="text-tx-muted">Loading earnings...</p>
            </div>
          ) : earnings ? (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
              {/* Total Lessons */}
              <div className="rounded-lg bg-surface p-6 shadow">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-tx-secondary">Total Lessons</p>
                    <p className="mt-2 text-3xl font-bold text-tx-primary">
                      {earnings.totalLessons}
                    </p>
                  </div>
                  <Calendar className="h-12 w-12 text-primary" />
                </div>
              </div>

              {/* Gross Earnings */}
              <div className="rounded-lg bg-surface p-6 shadow">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-tx-secondary">Gross Earnings</p>
                    <p className="mt-2 text-3xl font-bold text-tx-primary">
                      ${earnings.grossEarnings.toFixed(2)}
                    </p>
                  </div>
                  <DollarSign className="h-12 w-12 text-status-success-text" />
                </div>
              </div>

              {/* BDP Fees */}
              <div className="rounded-lg bg-surface p-6 shadow">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-tx-secondary">BDP Fees</p>
                    <p className="mt-2 text-3xl font-bold text-status-warning-text">
                      ${earnings.totalFees.toFixed(8)}
                    </p>
                    <p className="mt-1 text-xs text-tx-muted">
                      Satoshi-level fees
                    </p>
                  </div>
                  <TrendingUp className="h-12 w-12 text-status-warning-text" />
                </div>
              </div>

              {/* Net Earnings */}
              <div className="rounded-lg bg-gradient-to-br from-primary to-blue-700 p-6 shadow">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-white/90">Net Earnings</p>
                    <p className="mt-2 text-3xl font-bold text-white">
                      ${earnings.netEarnings.toFixed(2)}
                    </p>
                    <p className="mt-1 text-xs text-white/80">
                      After BDP fees
                    </p>
                  </div>
                  <DollarSign className="h-12 w-12 text-white/90" />
                </div>
              </div>
            </div>
          ) : null}

          {/* Explanation */}
          {earnings && (
            <div className="mt-6 rounded-lg bg-surface2 p-6">
              <h3 className="mb-3 font-semibold text-tx-primary">
                Budget Drive Protocol (BDP) Fee Model
              </h3>
              <div className="space-y-2 text-sm text-tx-secondary">
                <p>
                  <strong>Gross Earnings:</strong> Total amount from all completed lessons
                </p>
                <p>
                  <strong>BDP Fees:</strong> Satoshi-level blockchain fees (5 sats per booking = ~$0.00000235 USD)
                </p>
                <p>
                  <strong>Net Earnings:</strong> Amount instructor receives after tiny BDP fees
                </p>
                <p className="mt-4 rounded border-l-4 border-primary bg-status-info-bg p-3">
                  <strong>Why satoshi-level fees?</strong> Unlike traditional platforms that charge
                  10-30% commission, Budget Drive Protocol uses cost-based fees aligned with Craig Wright's
                  Bitcoin philosophy. Instructors keep 99.999%+ of their earnings.
                </p>
              </div>
            </div>
          )}

          {/* Outstanding fees owed by students - read-only, never summed.
              Structurally outside the earnings stat tiles above (never
              rendered as a total) per Constraint A. */}
          {selectedInstructorId && <OutstandingFeesForInstructor instructorId={selectedInstructorId} />}
        </div>
      )}

      {/* No Instructor Selected */}
      {!selectedInstructorId && (
        <div className="rounded-lg bg-surface p-12 text-center shadow">
          <Award className="mx-auto h-16 w-16 text-tx-muted" />
          <h3 className="mt-4 text-lg font-medium text-tx-primary">
            Select an Instructor
          </h3>
          <p className="mt-2 text-sm text-tx-muted">
            Choose an instructor from the dropdown above to view their earnings breakdown
          </p>
        </div>
      )}
    </div>
  );
};
