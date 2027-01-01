import React from 'react';
import { Mail, Phone, Plus, Star } from 'lucide-react';
import type { GuardianRelationship } from '@/types';
import { RELATIONSHIPS } from '@/utils/people';
import { Button } from '@/components/common/Button';
import { FILTER_FIELD } from '@/components/common/pieceLook';

// Unified shape both edit mode (real LinkedGuardian rows from the API) and
// create mode (locally staged guardians with no id yet) can produce, so
// GuardianSubPanel itself never needs to know which mode it's in - the
// parent (StudentModal) owns whether actions hit the API or local state.
export interface DisplayGuardian {
  key: string; // real guardian id in edit mode; a client-generated id while staged
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  relationship: GuardianRelationship | null;
  isPrimary: boolean;
}

interface GuardianSubPanelProps {
  guardians: DisplayGuardian[];
  isMinor: boolean;
  isAddingGuardian: boolean;
  onAddClick: () => void;
  onUnlink: (key: string) => void;
  onChangeRelationship: (key: string, relationship: GuardianRelationship | null) => void;
  onSetPrimary: (key: string) => void;
  // Opens that guardian's own detail view - only provided in edit mode,
  // where a row's `key` is a real guardian id (create mode's staged rows
  // have no real record to view yet, so the name stays plain text there).
  onViewGuardian?: (guardianId: string) => void;
}

// The single "linked guardians" list + row actions, shared by StudentModal's
// edit mode (immediate API calls) and create mode (staged local state) -
// see StudentModal.tsx for which callbacks do which. This component only
// renders what it's given and wires explicit row actions to callbacks; it
// never ranks/matches/dedups guardians itself (Constraint B) and never adds
// or removes a link on anything but an explicit click (Constraint C).
export const GuardianSubPanel: React.FC<GuardianSubPanelProps> = ({
  guardians,
  isMinor,
  isAddingGuardian,
  onAddClick,
  onUnlink,
  onChangeRelationship,
  onSetPrimary,
  onViewGuardian,
}) => {
  const lastGuardianOfMinor = isMinor && guardians.length === 1;

  return (
    <div className="space-y-2">
      {guardians.map((g) => {
        const name = [g.firstName, g.lastName].filter(Boolean).join(' ') || 'Unnamed guardian';
        const unlinkDisabled = lastGuardianOfMinor;

        return (
          // Wraps instead of overflowing (fix/118-followups, section 92): on a
          // phone the name and contact details take the first line(s) and the
          // relationship picker + Unlink move under them; on a wide screen it
          // is still one row.
          <div
            key={g.key}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 bg-surface2 rounded-lg"
          >
            <div className="flex items-center gap-x-2 gap-y-0.5 min-w-0 flex-1 basis-56 flex-wrap">
              <Button
                variant="ghost" className="!w-11 shrink-0 !px-0 -mx-3.5 disabled:!opacity-100"
                onClick={() => onSetPrimary(g.key)}
                disabled={g.isPrimary}
                title={g.isPrimary ? 'Primary guardian' : 'Set as primary guardian'}
              >
                <Star
                  className={`h-4 w-4 ${g.isPrimary ? 'text-status-warning-text' : 'text-tx-secondary hover:text-status-warning-text'}`}
                  fill={g.isPrimary ? 'currentColor' : 'none'}
                />
              </Button>
              {onViewGuardian ? (
                <button
                  type="button"
                  onClick={() => onViewGuardian(g.key)}
                  className="min-h-[44px] font-medium text-tx-primary max-w-full break-words [overflow-wrap:anywhere] hover:text-primary hover:underline text-left"
                  title="View guardian details"
                >
                  {name}
                </button>
              ) : (
                <span className="font-medium text-tx-primary max-w-full break-words [overflow-wrap:anywhere]">{name}</span>
              )}
              {g.email && (
                <span className="text-sm text-tx-secondary flex items-center gap-1 min-w-0 max-w-full" title={g.email}>
                  <Mail className="h-3 w-3 flex-shrink-0" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">{g.email}</span>
                </span>
              )}
              {g.phone && (
                <span className="text-sm text-tx-secondary flex items-center gap-1 whitespace-nowrap">
                  <Phone className="h-3 w-3 flex-shrink-0" />
                  {g.phone}
                </span>
              )}
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 ml-auto">
            <select
              value={g.relationship ?? ''}
              onChange={(e) => onChangeRelationship(g.key, (e.target.value || null) as GuardianRelationship | null)}
              className={`${FILTER_FIELD} shrink-0`}
            >
              <option value="">Relationship...</option>
              {RELATIONSHIPS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>

            <Button
              variant="ghost" size="sm" className="shrink-0 enabled:!text-status-danger-text"
              onClick={() => onUnlink(g.key)}
              disabled={unlinkDisabled}
              title={
                unlinkDisabled
                  ? 'This minor must have at least one linked guardian - link another guardian before removing this one'
                  : 'Unlink guardian'
              }
            >
              Unlink
            </Button>
            </div>
          </div>
        );
      })}

      {guardians.length === 0 && (
        <p className="text-sm text-tx-secondary italic">No guardians linked yet.</p>
      )}

      {!isAddingGuardian && (
        <Button
          variant="ghost" className="-ml-4 !text-primary"
          onClick={onAddClick}
        >
          <Plus className="h-4 w-4" />
          Add guardian
        </Button>
      )}
    </div>
  );
};
