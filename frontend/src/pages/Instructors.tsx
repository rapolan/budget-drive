import React, { useState, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Edit, Trash2, UserCheck, Calendar, TrendingUp, X, Mail, Phone, DollarSign, FileWarning, Clock, Briefcase, LayoutGrid, LayoutList } from 'lucide-react';
import { instructorsApi, lessonsApi } from '@/api';
import type { Instructor } from '@/types';
import { InstructorModal } from '@/components/instructors/InstructorModal';
import { EmptyState, LoadingSpinner, FilterButton, BackButton } from '@/components/common';
import { useSwipeNavigation } from '@/hooks/useSwipeNavigation';
import { useSessionState } from '@/hooks/useSessionState';
import { useTenant } from '@/contexts/TenantContext';
import { useAuth } from '@/contexts/AuthContext';
import { computeLicenseStatus, type LicenseStatus } from '@/utils/licenseExpiry';
// Hire dates and lesson dates are DATE values: always toDateOnlyString +
// parseLocalDate, never new Date() on them (fix/date-decisions section 61,
// fix/date-display section 62).
import { parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import { formatHours } from '@/utils/formatHours';

type StatusFilter = 'all' | 'active' | 'on_leave' | 'terminated';
type ViewMode = 'table' | 'cards';
const isViewMode = (v: string): v is ViewMode => v === 'table' || v === 'cards';

export const InstructorsPage: React.FC = () => {
  // Enable swipe-to-go-back on mobile
  useSwipeNavigation();
  const { tenantNow } = useTenant();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [viewMode, setViewMode] = useSessionState<ViewMode>('instructors-view-mode', 'table', isViewMode);
  // Toggled by the "Licenses Expiring Soon" stat card - independent of
  // statusFilter, since a license issue can co-occur with any employment
  // status.
  const [licenseFilterActive, setLicenseFilterActive] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedInstructor, setSelectedInstructor] = useState<Instructor | null>(null);
  const queryClient = useQueryClient();
  const tableRef = useRef<HTMLDivElement>(null);

  // Scroll to table with smooth animation
  const scrollToTable = () => {
    if (tableRef.current) {
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      tableRef.current.scrollIntoView({ 
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start'
      });
    }
  };

  // Handle stat card click
  const handleStatCardClick = (filter: StatusFilter) => {
    setStatusFilter(filter);
    setLicenseFilterActive(false);
    setTimeout(scrollToTable, 100);
  };

  // The "Licenses Expiring Soon" card toggles its own filter dimension
  // rather than setting statusFilter - a license issue can occur on an
  // instructor with any employment status, so it composes with (not
  // replaces) the status filter, clearing status back to "all" so a filter
  // that was scoped to e.g. "on_leave" doesn't hide a needing-attention
  // active instructor.
  const handleLicenseCardClick = () => {
    setStatusFilter('all');
    setLicenseFilterActive(true);
    setTimeout(scrollToTable, 100);
  };

  const { data, isLoading } = useQuery({
    queryKey: ['instructors'],
    queryFn: () => instructorsApi.getAll(),
  });

  // Fetch lessons to calculate stats
  const { data: lessonsData } = useQuery({
    queryKey: ['lessons'],
    queryFn: () => lessonsApi.getAll(1, 1000),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => instructorsApi.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['instructors'] });
    },
  });

  const handleEdit = (instructor: Instructor) => {
    setSelectedInstructor(instructor);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (window.confirm('Are you sure you want to delete this instructor?')) {
      await deleteMutation.mutateAsync(id);
    }
  };

  const handleAddNew = () => {
    setSelectedInstructor(null);
    setIsModalOpen(true);
  };

  // Adding and deleting instructors, and their pay, are owner/admin only
  // (§72). Staff can still open and edit an instructor's contact details;
  // the server never sends staff the pay fields.
  const { user } = useAuth();
  const canManageInstructors = user?.role === 'owner' || user?.role === 'admin';

  // Calculate status counts
  const statusCounts = useMemo(() => {
    const counts = {
      all: data?.data?.length || 0,
      active: 0,
      on_leave: 0,
      terminated: 0,
    };

    data?.data?.forEach((instructor) => {
      if (instructor.status === 'active') counts.active++;
      else if (instructor.status === 'on_leave') counts.on_leave++;
      else if (instructor.status === 'terminated') counts.terminated++;
    });

    return counts;
  }, [data?.data]);

  // Calculate stats for dashboard cards
  const stats = useMemo(() => {
    // "This month" is the SCHOOL's month (tenantNow.monthBoundaries), and a
    // lesson's day is its YYYY-MM-DD calendar day - never the browser clock
    // or `new Date(lesson.date)`, which in every US zone moved a lesson on
    // the 1st into the previous month (fix/date-decisions, ARCHITECTURE
    // section 61). Until tenantNow loads, nothing is counted.
    const monthStart = tenantNow?.monthBoundaries.start;
    const monthEnd = tenantNow?.monthBoundaries.end;

    let totalLessonsThisMonth = 0;
    let totalHoursThisMonth = 0;
    const instructorLessonCounts: Record<string, number> = {};

    lessonsData?.data?.forEach((lesson) => {
      const lessonDay = toDateOnlyString(lesson.date);
      const inThisMonth = !!monthStart && !!monthEnd && lessonDay >= monthStart && lessonDay <= monthEnd;
      if (inThisMonth && lesson.status === 'completed') {
        totalLessonsThisMonth++;
        
        // Count by instructor
        instructorLessonCounts[lesson.instructorId] = (instructorLessonCounts[lesson.instructorId] || 0) + 1;
        
        // Calculate hours
        const [startH, startM] = lesson.startTime.split(':').map(Number);
        const [endH, endM] = lesson.endTime.split(':').map(Number);
        const hours = (endH - startH) + (endM - startM) / 60;
        totalHoursThisMonth += hours;
      }
    });

    // Find top performer
    let topInstructorId = '';
    let topLessonCount = 0;
    Object.entries(instructorLessonCounts).forEach(([id, count]) => {
      if (count > topLessonCount) {
        topInstructorId = id;
        topLessonCount = count;
      }
    });

    const topInstructor = data?.data?.find(i => i.id === topInstructorId);

    // Licenses needing attention among active instructors - expiring,
    // expired, or missing entirely. "Missing" counts here too: per this
    // page's own badge rule (see getLicenseStatusColor below), an
    // instructor with no expiration recorded is never silently treated as
    // compliant.
    const activeInstructorsList = data?.data?.filter(i => i.status === 'active') || [];
    const licensesNeedingAttention = tenantNow
      ? activeInstructorsList.filter((i) => {
          const expiration = i.instructorLicenseExpiration
            ? String(i.instructorLicenseExpiration).split('T')[0]
            : null;
          const status = computeLicenseStatus(expiration, tenantNow.today);
          return status === 'expiring' || status === 'expired' || status === 'missing';
        })
      : [];
    const licensesNeedingAttentionHasDanger = licensesNeedingAttention.some((i) => {
      const expiration = i.instructorLicenseExpiration
        ? String(i.instructorLicenseExpiration).split('T')[0]
        : null;
      const status = tenantNow ? computeLicenseStatus(expiration, tenantNow.today) : null;
      return status === 'expired' || status === 'missing';
    });

    return {
      totalLessonsThisMonth,
      totalHoursThisMonth: Math.round(totalHoursThisMonth * 10) / 10,
      topInstructor: topInstructor?.fullName || 'N/A',
      topLessonCount,
      licensesNeedingAttentionCount: licensesNeedingAttention.length,
      licensesNeedingAttentionHasDanger,
    };
  }, [data?.data, lessonsData?.data, tenantNow]);

  // instructor.instructorLicenseExpiration is a DATE-only value (no
  // wall-clock time) - compared as a plain YYYY-MM-DD string against
  // tenantNow.today, never a Date-object round-trip.
  const getInstructorLicenseStatus = (instructor: Instructor): LicenseStatus | null => {
    if (!tenantNow) return null;
    const expiration = instructor.instructorLicenseExpiration
      ? String(instructor.instructorLicenseExpiration).split('T')[0]
      : null;
    return computeLicenseStatus(expiration, tenantNow.today);
  };

  const filteredInstructors = data?.data?.filter((instructor) => {
    // Status filter
    if (statusFilter !== 'all' && instructor.status !== statusFilter) {
      return false;
    }

    // License filter - toggled by the "Licenses Expiring Soon" stat card.
    if (licenseFilterActive) {
      const licenseStatus = getInstructorLicenseStatus(instructor);
      if (licenseStatus !== 'expiring' && licenseStatus !== 'expired' && licenseStatus !== 'missing') {
        return false;
      }
    }

    // Search filter
    return (
      instructor.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      instructor.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      instructor.phone.includes(searchTerm)
    );
  });

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'bg-status-success-bg text-status-success-text';
      case 'on_leave':
        return 'bg-status-warning-bg text-status-warning-text';
      case 'terminated':
        return 'bg-status-danger-bg text-status-danger-text';
      default:
        return 'bg-surface2 text-tx-primary';
    }
  };

  const getEmploymentTypeLabel = (type: string) => {
    switch (type) {
      case 'w2_employee':
        return 'W2 Employee';
      case 'independent_contractor':
        return 'Independent Contractor';
      default:
        return type;
    }
  };

  const getEmploymentTypeColor = (type: string) => {
    switch (type) {
      case 'w2_employee':
        return 'bg-status-info-bg text-primary';
      case 'independent_contractor':
        return 'bg-purple-50 text-purple-700';
      default:
        return 'bg-surface2 text-tx-secondary';
    }
  };

  // "Missing" gets the SAME danger weight as "Expired" - never silently
  // treated as compliant just because there's no date to compare against.
  const getLicenseStatusColor = (status: LicenseStatus) => {
    switch (status) {
      case 'missing':
      case 'expired':
        return 'bg-status-danger-bg text-status-danger-text';
      case 'expiring':
        return 'bg-status-warning-bg text-status-warning-text';
      case 'valid':
        return 'bg-status-success-bg text-status-success-text';
    }
  };

  const getLicenseStatusLabel = (status: LicenseStatus) => {
    switch (status) {
      case 'missing':
        return 'License Missing';
      case 'expired':
        return 'License Expired';
      case 'expiring':
        return 'License Expiring';
      case 'valid':
        return 'License Valid';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-tx-primary mt-2">Instructors</h1>
          <p className="mt-1 text-sm text-tx-muted">
            Manage your driving school instructors
          </p>
        </div>
        <div className="flex items-center gap-3">
          {/* View Toggle */}
          <div className="flex items-center gap-1 rounded-lg border border-edge bg-surface p-1">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`p-2 rounded-md transition-colors ${viewMode === 'table' ? 'bg-primary/10 text-primary' : 'text-tx-muted hover:text-tx-secondary'}`}
              title="Table view"
            >
              <LayoutList className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`p-2 rounded-md transition-colors ${viewMode === 'cards' ? 'bg-primary/10 text-primary' : 'text-tx-muted hover:text-tx-secondary'}`}
              title="Card view"
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
          {canManageInstructors && (
            <button
              type="button"
              onClick={handleAddNew}
              className="flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-white hover:brightness-90 hover:bg-primary hover:scale-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 transition-all"
            >
              <Plus className="mr-2 h-5 w-5 flex-shrink-0" />
              Add Instructor
            </button>
          )}
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Active Instructors */}
        <div 
          className="bg-surface rounded-xl shadow-sm border border-edge p-4 hover:shadow-md transition-shadow cursor-pointer group"
          onClick={() => handleStatCardClick('active')}
        >
          <div className="flex items-center justify-between">
            <div className="p-2 bg-status-success-bg rounded-lg group-hover:brightness-95 transition-colors">
              <UserCheck className="h-5 w-5 text-status-success-text" />
            </div>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold text-tx-primary">{statusCounts.active}</p>
            <p className="text-sm text-tx-muted">Active Instructors</p>
          </div>
        </div>

        {/* Lessons This Month */}
        <div 
          className="bg-surface rounded-xl shadow-sm border border-edge p-4 hover:shadow-md transition-shadow cursor-pointer group"
          onClick={() => handleStatCardClick('active')}
        >
          <div className="flex items-center justify-between">
            <div className="p-2 bg-status-info-bg rounded-lg group-hover:brightness-95 transition-colors">
              <Calendar className="h-5 w-5 text-primary" />
            </div>
            <span className="text-xs font-medium text-primary bg-status-info-bg px-2 py-1 rounded-full">
              {formatHours(stats.totalHoursThisMonth)} hrs
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold text-tx-primary">{stats.totalLessonsThisMonth}</p>
            <p className="text-sm text-tx-muted">Lessons This Month</p>
          </div>
        </div>

        {/* Top Performer */}
        <div 
          className="bg-surface rounded-xl shadow-sm border border-edge p-4 hover:shadow-md transition-shadow cursor-pointer group"
          onClick={() => handleStatCardClick('active')}
        >
          <div className="flex items-center justify-between">
            <div className="p-2 bg-status-warning-bg rounded-lg group-hover:brightness-95 transition-colors">
              <TrendingUp className="h-5 w-5 text-status-warning-text" />
            </div>
            {stats.topLessonCount > 0 && (
              <span className="text-xs font-medium text-status-warning-text bg-status-warning-bg px-2 py-1 rounded-full">
                {stats.topLessonCount} lessons
              </span>
            )}
          </div>
          <div className="mt-3">
            <p className="text-lg font-bold text-tx-primary truncate">{stats.topInstructor}</p>
            <p className="text-sm text-tx-muted">Top Performer</p>
          </div>
        </div>

        {/* Licenses Expiring Soon - replaces the old Avg Hourly Rate card,
            which wasn't actionable. Danger tokens once any instructor is
            expired/missing, warning tokens when everything needing
            attention is still just approaching expiry. Clicking filters
            the list to those instructors (see handleLicenseCardClick). */}
        <div
          className="bg-surface rounded-xl shadow-sm border border-edge p-4 hover:shadow-md transition-shadow cursor-pointer group"
          onClick={handleLicenseCardClick}
        >
          <div className="flex items-center justify-between">
            <div className={`p-2 rounded-lg transition-colors ${
              stats.licensesNeedingAttentionHasDanger
                ? 'bg-status-danger-bg group-hover:brightness-95'
                : 'bg-status-warning-bg group-hover:brightness-95'
            }`}>
              <FileWarning className={`h-5 w-5 ${
                stats.licensesNeedingAttentionHasDanger ? 'text-status-danger-text' : 'text-status-warning-text'
              }`} />
            </div>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-bold text-tx-primary">{stats.licensesNeedingAttentionCount}</p>
            <p className="text-sm text-tx-muted">Licenses Expiring Soon</p>
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="flex items-center rounded-xl border border-edge bg-surface px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-primary focus-within:border-primary transition-all">
        <Search className="h-5 w-5 text-tx-muted flex-shrink-0" />
        <input
          type="text"
          placeholder="Search by name, email, or phone..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          autoComplete="nope"
          className="ml-3 flex-1 border-none bg-transparent outline-none text-tx-primary placeholder-gray-400"
        />
        {searchTerm && (
          <button
            type="button"
            onClick={() => setSearchTerm('')}
            className="p-1 text-tx-muted hover:text-tx-secondary rounded-full hover:bg-surface2 transition-colors"
            title="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Status Filter */}
      <div className="flex items-center gap-3 rounded-xl bg-surface p-4 shadow-sm border border-edge">
        <span className="text-sm font-medium text-tx-secondary">Status:</span>
        <div className="flex flex-wrap gap-2">
          <FilterButton
            label="All"
            isActive={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
            count={statusCounts.all}
            variant="default"
          />
          <FilterButton
            label="Active"
            isActive={statusFilter === 'active'}
            onClick={() => setStatusFilter('active')}
            count={statusCounts.active}
            variant="success"
          />
          <FilterButton
            label="On Leave"
            isActive={statusFilter === 'on_leave'}
            onClick={() => setStatusFilter('on_leave')}
            count={statusCounts.on_leave}
            variant="warning"
          />
          <FilterButton
            label="Terminated"
            isActive={statusFilter === 'terminated'}
            onClick={() => setStatusFilter('terminated')}
            count={statusCounts.terminated}
            variant="danger"
          />
        </div>
      </div>

      {/* Card View - Mobile Friendly */}
      {viewMode === 'cards' && (
        <div ref={tableRef} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {isLoading ? (
            <div className="col-span-full py-12">
              <LoadingSpinner />
            </div>
          ) : filteredInstructors?.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                icon={<UserCheck className="h-12 w-12" />}
                title="No instructors found"
                description={
                  searchTerm
                    ? `No instructors match your search for "${searchTerm}"`
                    : statusFilter !== 'all'
                    ? `No ${statusFilter.replace('_', ' ')} instructors`
                    : "Get started by adding your first instructor"
                }
                action={
                  canManageInstructors ? (
                    <button
                      type="button"
                      onClick={handleAddNew}
                      className="flex items-center rounded-md bg-primary px-4 py-2 text-white hover:brightness-90 hover:bg-primary transition-colors"
                    >
                      <Plus className="mr-2 h-4 w-4" />
                      Add Instructor
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            filteredInstructors?.map((instructor) => (
              <div
                key={instructor.id}
                onClick={() => handleEdit(instructor)}
                className={`bg-surface rounded-xl shadow-sm border-2 p-5 hover:shadow-md transition-all cursor-pointer ${
                  instructor.status === 'active' ? 'border-status-success-border hover:brightness-90' :
                  instructor.status === 'on_leave' ? 'border-status-warning-border' :
                  instructor.status === 'terminated' ? 'border-status-danger-border' :
                  'border-edge hover:brightness-110 hover:border-primary'
                }`}
              >
                {/* Header - Avatar & Name */}
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-full bg-gradient-to-br from-purple-500 to-purple-600 flex items-center justify-center text-white font-bold text-lg flex-shrink-0">
                      {instructor.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-tx-primary truncate">{instructor.fullName}</h3>
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${getStatusColor(instructor.status)}`}>
                        {instructor.status.replace('_', ' ')}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Employment & Rate */}
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium ${getEmploymentTypeColor(instructor.employmentType)}`}>
                    <Briefcase className="h-3 w-3" />
                    {getEmploymentTypeLabel(instructor.employmentType)}
                  </span>
                  {instructor.hourlyRate && (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-surface2 text-tx-secondary">
                      <DollarSign className="h-3 w-3" />
                      {Number(instructor.hourlyRate).toFixed(2)}/hr
                    </span>
                  )}
                  {(() => {
                    const licenseStatus = getInstructorLicenseStatus(instructor);
                    if (!licenseStatus || licenseStatus === 'valid') return null;
                    return (
                      <span className={`inline-flex items-center px-2 py-1 rounded-md text-xs font-medium ${getLicenseStatusColor(licenseStatus)}`}>
                        {getLicenseStatusLabel(licenseStatus)}
                      </span>
                    );
                  })()}
                </div>

                {/* Contact Info */}
                <div className="space-y-2 mb-4 text-sm">
                  <a href={`mailto:${instructor.email}`} className="flex items-center gap-2 text-tx-secondary hover:text-primary truncate">
                    <Mail className="h-4 w-4 flex-shrink-0" />
                    <span className="truncate">{instructor.email}</span>
                  </a>
                  <a href={`tel:${instructor.phone}`} className="flex items-center gap-2 text-tx-secondary hover:text-primary">
                    <Phone className="h-4 w-4 flex-shrink-0" />
                    {instructor.phone}
                  </a>
                  {/* hire_date is NOT NULL, but a missing value must never
                      crash the page - show nothing rather than throw. */}
                  {instructor.hireDate && (
                    <div className="flex items-center gap-2 text-tx-muted">
                      <Clock className="h-4 w-4 flex-shrink-0" />
                      Hired {parseLocalDate(toDateOnlyString(instructor.hireDate)).toLocaleDateString()}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-3 border-t border-edge">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEdit(instructor);
                    }}
                    className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-primary text-white text-sm font-medium rounded-lg hover:brightness-90 hover:bg-primary transition-colors"
                  >
                    <Edit className="h-4 w-4" />
                    Edit
                  </button>
                  {canManageInstructors && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(instructor.id);
                      }}
                      className="p-2 text-tx-secondary hover:text-status-danger-text hover:bg-status-danger-bg rounded-lg transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Table */}
      {viewMode === 'table' && (
      <div ref={tableRef} className="rounded-xl bg-surface shadow-sm border border-edge overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-edge">
            <thead className="bg-surface2">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                  Instructor
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                  Contact
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                  Employment
                </th>
                {canManageInstructors && (
                  <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                    Hourly Rate
                  </th>
                )}
                <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                  Status
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-tx-muted">
                  License
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium uppercase tracking-wider text-tx-muted">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-edge bg-surface">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="py-12">
                    <LoadingSpinner />
                  </td>
                </tr>
              ) : filteredInstructors?.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-2">
                    <EmptyState
                      icon={<UserCheck className="h-12 w-12" />}
                      title="No instructors found"
                      description={
                        searchTerm
                          ? `No instructors match your search for "${searchTerm}"`
                          : statusFilter !== 'all'
                          ? `No ${statusFilter.replace('_', ' ')} instructors`
                          : "Get started by adding your first instructor"
                      }
                      action={
                        canManageInstructors ? (
                          <button
                            type="button"
                            onClick={handleAddNew}
                            className="flex items-center rounded-md bg-primary px-4 py-2 text-white hover:brightness-90 hover:bg-primary transition-colors"
                          >
                            <Plus className="mr-2 h-4 w-4" />
                            Add Instructor
                          </button>
                        ) : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                filteredInstructors?.map((instructor) => (
                  <tr key={instructor.id} className="hover:bg-surface2 transition-colors cursor-pointer" onClick={() => handleEdit(instructor)}>
                    <td className="whitespace-nowrap px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-gradient-to-br from-purple-500 to-purple-600 flex items-center justify-center text-white text-sm font-medium">
                          {instructor.fullName.split(' ').map(n => n[0]).join('').slice(0, 2)}
                        </div>
                        <div>
                          <div className="font-medium text-tx-primary">{instructor.fullName}</div>
                          {/* hire_date is NOT NULL, but a missing value must
                              never crash the page - show nothing rather than throw. */}
                          {instructor.hireDate && (
                            <div className="text-xs text-tx-muted flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Hired {parseLocalDate(toDateOnlyString(instructor.hireDate)).toLocaleDateString()}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm text-tx-primary">
                          <Mail className="h-4 w-4 text-tx-muted" />
                          {instructor.email}
                        </div>
                        <div className="flex items-center gap-2 text-sm text-tx-muted">
                          <Phone className="h-4 w-4 text-tx-muted" />
                          {instructor.phone}
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-6 py-4">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium ${getEmploymentTypeColor(instructor.employmentType)}`}>
                        <Briefcase className="h-3 w-3" />
                        {getEmploymentTypeLabel(instructor.employmentType)}
                      </span>
                    </td>
                    {canManageInstructors && (
                      <td className="whitespace-nowrap px-6 py-4">
                        <div className="flex items-center gap-1">
                          <DollarSign className="h-4 w-4 text-tx-muted" />
                          <span className="text-sm font-medium text-tx-primary">
                            {instructor.hourlyRate ? `${Number(instructor.hourlyRate).toFixed(2)}/hr` : 'N/A'}
                          </span>
                        </div>
                      </td>
                    )}
                    <td className="whitespace-nowrap px-6 py-4">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${getStatusColor(
                          instructor.status
                        )}`}
                      >
                        {instructor.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-6 py-4">
                      {(() => {
                        const licenseStatus = getInstructorLicenseStatus(instructor);
                        if (!licenseStatus) return null;
                        if (licenseStatus === 'valid') {
                          return <span className="text-xs text-tx-muted">Valid</span>;
                        }
                        return (
                          <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${getLicenseStatusColor(licenseStatus)}`}>
                            {getLicenseStatusLabel(licenseStatus)}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="whitespace-nowrap px-6 py-4 text-right text-sm font-medium">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleEdit(instructor);
                          }}
                          className="p-2 text-primary hover:brightness-75 hover:bg-status-info-bg rounded-lg transition-all hover:scale-110"
                          title="Edit instructor"
                        >
                          <Edit className="h-4 w-4" />
                        </button>
                        {canManageInstructors && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(instructor.id);
                            }}
                            className="p-2 text-status-danger-text hover:brightness-75 hover:bg-status-danger-bg rounded-lg transition-all hover:scale-110"
                            title="Delete instructor"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Modal */}
      {isModalOpen && (
        <InstructorModal
          instructor={selectedInstructor}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedInstructor(null);
          }}
        />
      )}
    </div>
  );
};
