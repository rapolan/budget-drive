import React, { useState } from 'react';
import { PageHeader } from '@/components/common';
import { useQuery } from '@tanstack/react-query';
import { instructorsApi } from '@/api';
import {
  WeeklyAvailabilityGrid,
  TimeOffManager,
  CalendarSync,
} from '@/components/scheduling';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { Tabs, type TabItem } from '@/components/common/Tabs';
import { tabPanel } from '@/components/common/tabPanel';
import { LoadError } from '@/components/home/ListCard';

type Tab = 'availability' | 'timeoff' | 'calendar';

export const SchedulingPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('availability');
  const [selectedInstructorId, setSelectedInstructorId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  // Fetch instructors for the dropdown
  const { data: instructorsResponse, isError, refetch } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
  });

  const instructors = instructorsResponse?.data;

  const handleRefresh = () => {
    setRefreshKey((prev) => prev + 1);
  };

  const tabs: TabItem<Tab>[] = [
    { value: 'availability', label: 'Availability' },
    { value: 'timeoff', label: 'Time Off' },
    { value: 'calendar', label: 'Calendar Sync' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <PageHeader title="Scheduling Configuration" subtitle="Manage instructor availability, time off, and calendar sync" />

      {/* Instructor Selector */}
      <div className="page-card p-4">
        <label className={WINDOW_LABEL}>
          Select Instructor
        </label>
        <select
          value={selectedInstructorId}
          onChange={(e) => setSelectedInstructorId(e.target.value)}
          className={`${WINDOW_FIELD} md:w-96`}
        >
          <option value="">-- Select an Instructor --</option>
          {instructors?.map((instructor) => (
            <option key={instructor.id} value={instructor.id}>
              {instructor.fullName} ({instructor.email})
            </option>
          ))}
        </select>
        {isError && !instructorsResponse && <LoadError what="The instructors" inCard onRetry={() => void refetch()} />}
        <p className="text-sm text-tx-muted mt-1">
          Choose an instructor to manage their availability, time off, and calendar settings
        </p>
      </div>

      {/* Tabs */}
      <div className="page-card">
        <div className="border-b border-edge px-6 py-4 max-sm:px-4">
          <Tabs name="scheduling" items={tabs} activeValue={activeTab} onChange={setActiveTab} aria-label="Scheduling" />
        </div>

        <div {...tabPanel('scheduling', activeTab)} className="p-6 max-sm:px-4">
          {/* Availability Tab */}
          {activeTab === 'availability' && (
            <div className="space-y-6">
              {selectedInstructorId ? (
                <WeeklyAvailabilityGrid
                  key={`editor-${refreshKey}`}
                  instructorId={selectedInstructorId}
                  onUpdate={handleRefresh}
                />
              ) : (
                <div className="text-center py-12 text-tx-muted">
                  Please select an instructor above to manage availability
                </div>
              )}
            </div>
          )}

          {/* Time Off Tab */}
          {activeTab === 'timeoff' && (
            <div>
              {selectedInstructorId ? (
                <TimeOffManager
                  key={`timeoff-${selectedInstructorId}-${refreshKey}`}
                  instructorId={selectedInstructorId}
                  allowApproval={true}
                  onUpdate={handleRefresh}
                />
              ) : (
                <div>
                  <div className="mb-4 text-tx-secondary">
                    Showing all time off requests (Admin View)
                  </div>
                  <TimeOffManager
                    key={`timeoff-all-${refreshKey}`}
                    showAllInstructors={true}
                    allowApproval={true}
                    onUpdate={handleRefresh}
                  />
                </div>
              )}
            </div>
          )}

          {/* Calendar Sync Tab */}
          {activeTab === 'calendar' && (
            <div>
              {selectedInstructorId ? (
                <CalendarSync
                  key={`calendar-${refreshKey}`}
                  instructorId={selectedInstructorId}
                />
              ) : (
                <div className="text-center py-12 text-tx-muted">
                  Please select an instructor above to manage calendar sync
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
