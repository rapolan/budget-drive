import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Mail, Phone, Users } from 'lucide-react';
import { guardiansApi } from '@/api';
import type { Guardian } from '@/types';
import { EmptyState, LoadingSpinner } from '@/components/common';
import { Button } from '@/components/common/Button';
import { SearchField } from '@/components/common/SearchField';
import { LoadError } from '@/components/home/ListCard';

interface GuardiansListProps {
  onSelect: (guardian: Guardian) => void;
}

export const GuardiansList: React.FC<GuardiansListProps> = ({ onSelect }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['guardians', currentPage],
    queryFn: () => guardiansApi.getAll(currentPage, 50),
  });

  const filteredGuardians = (data?.data ?? []).filter((guardian) => {
    const name = `${guardian.firstName ?? ''} ${guardian.lastName ?? ''}`.trim().toLowerCase();
    const term = searchTerm.toLowerCase();
    return (
      name.includes(term) ||
      (guardian.email?.toLowerCase().includes(term) ?? false) ||
      (guardian.phone?.includes(searchTerm) ?? false)
    );
  });

  const getDisplayName = (guardian: Guardian): string => {
    const name = `${guardian.firstName ?? ''} ${guardian.lastName ?? ''}`.trim();
    return name || 'Unnamed guardian';
  };

  const getInitials = (guardian: Guardian): string => {
    const first = guardian.firstName?.[0] ?? '';
    const last = guardian.lastName?.[0] ?? '';
    return (first + last).toUpperCase() || '?';
  };

  return (
    <div className="space-y-6">
      {/* Search */}
      <SearchField value={searchTerm} onChange={setSearchTerm} placeholder="Search guardians by name, email, or phone..." clearName="Clear search" />

      {/* List */}
      <div className="page-card overflow-x-auto overscroll-x-contain">
        <table className="min-w-full divide-y divide-white/20">
          <thead className="bg-surface/8">
            <tr>
              <th className="px-6 py-4 text-left text-sm font-semibold text-tx-secondary">
                Guardian
              </th>
              <th className="px-6 py-4 text-left text-sm font-semibold text-tx-secondary hidden md:table-cell">
                Contact
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/20 bg-transparent">
            {isLoading ? (
              <tr>
                <td colSpan={2} className="py-12">
                  <LoadingSpinner />
                </td>
              </tr>
            ) : isError && !data ? (
              <tr>
                <td colSpan={2} className="py-2">
                  <LoadError what="The guardians" inCard onRetry={() => void refetch()} />
                </td>
              </tr>
            ) : filteredGuardians.length === 0 ? (
              <tr>
                <td colSpan={2} className="py-2">
                  <EmptyState
                    icon={<Users className="h-12 w-12" />}
                    title="No guardians found"
                    description={
                      searchTerm
                        ? `No guardians match your search for "${searchTerm}"`
                        : 'Guardians linked to students will appear here'
                    }
                  />
                </td>
              </tr>
            ) : (
              filteredGuardians.map((guardian) => (
                <tr
                  key={guardian.id}
                  className="hover:bg-surface2 cursor-pointer"
                  onClick={() => onSelect(guardian)}
                >
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-accent-soft flex items-center justify-center text-primary font-semibold text-sm flex-shrink-0">
                        {getInitials(guardian)}
                      </div>
                      <div className="min-w-0">
                        <div className="font-medium text-tx-primary truncate">{getDisplayName(guardian)}</div>
                        <div className="text-sm text-tx-muted md:hidden truncate">
                          {guardian.email || guardian.phone || '—'}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 hidden md:table-cell">
                    {guardian.email && (
                      <div className="flex items-center gap-2 text-sm text-tx-primary">
                        <Mail className="h-3.5 w-3.5 text-tx-muted flex-shrink-0" />
                        {guardian.email}
                      </div>
                    )}
                    {guardian.phone && (
                      <div className="flex items-center gap-2 text-sm text-tx-muted">
                        <Phone className="h-3.5 w-3.5 text-tx-muted flex-shrink-0" />
                        {guardian.phone}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {data?.pagination && data.pagination.totalPages > 1 && (
        <div className="page-card flex items-center justify-between px-4 py-3">
          <div className="text-sm text-tx-secondary">
            Page {data.pagination.page} of {data.pagination.totalPages}
          </div>
          <div className="flex space-x-2">
            <Button
              variant="secondary"
              onClick={() => setCurrentPage(currentPage - 1)}
              disabled={currentPage === 1}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              onClick={() => setCurrentPage(currentPage + 1)}
              disabled={currentPage === data.pagination.totalPages}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
