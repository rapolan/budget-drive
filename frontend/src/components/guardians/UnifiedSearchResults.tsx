import React from 'react';
import { Mail, Phone, Users, User } from 'lucide-react';
import type { PersonSearchResult } from '@/types';
import { EmptyState, LoadingSpinner } from '@/components/common';

interface UnifiedSearchResultsProps {
  results: PersonSearchResult[];
  isLoading: boolean;
  onSelectStudent: (id: string) => void;
  onSelectGuardian: (id: string) => void;
  /** Beside the open student (docs/ARCHITECTURE.md §115): who that is, and a narrow list. */
  beside?: { openId: string | undefined };
}

/**
 * Renders exactly what GET /search/people returns (Constraint B - no
 * client-side re-ranking or merging beyond the backend's own ORDER BY
 * name). A search can surface a guardian while browsing students, or a
 * student while browsing guardians - clicking a row opens the matching
 * detail view regardless of which tab is currently active.
 */
export const UnifiedSearchResults: React.FC<UnifiedSearchResultsProps> = ({
  results,
  isLoading,
  onSelectStudent,
  onSelectGuardian,
  beside,
}) => {
  if (isLoading) {
    return (
      <div className={beside ? 'py-12' : 'page-card py-12'}>
        <LoadingSpinner />
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div className={beside ? '' : 'page-card'}>
        <EmptyState
          icon={<Users className="h-12 w-12" />}
          title="No matches found"
          description="No students or guardians match your search."
        />
      </div>
    );
  }

  const isOpen = (result: PersonSearchResult) => result.type === 'student' && beside !== undefined && result.id === beside.openId;
  return (
    <div className={beside ? '' : 'page-card divide-y divide-white/20'}>
      {results.map((result) => (
        <button
          type="button"
          key={`${result.type}-${result.id}`}
          data-student={result.type === 'student' ? result.id : undefined}
          onClick={() => (result.type === 'student' ? onSelectStudent(result.id) : onSelectGuardian(result.id))}
          aria-current={isOpen(result) || undefined}
          className={`w-full flex items-center justify-between gap-3 transition-colors text-left ${
            beside ? 'min-h-[44px] rounded-2xl px-3 py-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary' : 'px-6 py-4'
          } ${isOpen(result) ? 'bg-accent-soft' : 'hover:bg-surface2'}`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center bg-accent-soft text-primary flex-shrink-0"
            >
              <User className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-tx-primary truncate">{result.name}</span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full flex-shrink-0 ${
                    result.type === 'student'
                      ? 'bg-status-info-bg text-status-info-text'
                      : 'bg-surface3 text-tx-secondary'
                  }`}
                >
                  {result.type === 'student' ? 'Student' : 'Guardian'}
                </span>
                {result.archivedAt && (
                  <span className="text-xs px-2 py-0.5 rounded-full flex-shrink-0 bg-status-warning-bg text-status-warning-text">
                    Archived
                  </span>
                )}
              </div>
              <div className={`flex items-center gap-3 text-xs mt-0.5 ${beside ? 'flex-wrap gap-y-0 text-tx-secondary [overflow-wrap:anywhere]' : 'text-tx-muted'}`}>
                {result.email && (
                  <span className="flex items-center gap-1">
                    <Mail className="h-3 w-3" />
                    {result.email}
                  </span>
                )}
                {result.phone && (
                  <span className="flex items-center gap-1">
                    <Phone className="h-3 w-3" />
                    {result.phone}
                  </span>
                )}
              </div>
            </div>
          </div>
        </button>
      ))}
    </div>
  );
};
