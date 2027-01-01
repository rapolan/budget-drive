import React from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import type { LinkedGuardian } from '@/types';
import { guardianName, primaryFirst, relation } from '@/utils/people';

interface GuardianListProps {
  /** undefined until they are here. */
  guardians: LinkedGuardian[] | undefined;
  failed: boolean;
  onRetry: () => void;
  /** Whose change was just saved. */
  doneId?: string;
  onEdit: (guardian: LinkedGuardian) => void;
  onAdd: () => void;
}

/** "Saved", beside what was saved by itself. The words are read aloud by the panel. */
export const SavedMark: React.FC = () => (
  <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-status-success-text"><Check className="h-4 w-4" aria-hidden="true" />Saved</span>
);

export const GuardianList: React.FC<GuardianListProps> = ({ guardians, failed, onRetry, doneId, onEdit, onAdd }) => (
  <section aria-label="Parents and guardians">
    <h3 className="text-lg font-semibold leading-6 text-tx-primary">Parents and guardians</h3>
    <p className="mb-2 text-sm text-tx-secondary">Changes to them are saved at once, without the Save button.</p>
    {guardians ? (
      <ul className="space-y-2">
        {primaryFirst(guardians).map((g) => (
          <li key={g.id} className="flex items-center gap-2 rounded-2xl border border-edge-strong py-1.5 pl-3.5 pr-1">
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold text-tx-primary [overflow-wrap:anywhere]">{guardianName(g)}</p>
              <p className="break-words text-sm text-tx-secondary [overflow-wrap:anywhere]">
                {[relation(g.relationship), g.phone || g.email || 'no phone number', g.isPrimary && guardians.length > 1 && 'called first'].filter(Boolean).join(', ')}
              </p>
            </div>
            {doneId === g.id && <SavedMark />}
            <Button variant="ghost" data-guardian={g.id} aria-label={`Edit ${guardianName(g)}`} onClick={() => onEdit(g)} className="min-w-[44px] shrink-0 !px-2.5 !text-[15px] !font-semibold !text-primary">Edit</Button>
          </li>
        ))}
        {guardians.length === 0 && <li className="text-[15px] text-tx-secondary">None yet</li>}
      </ul>
    ) : failed ? (
      <LoadError what="The guardians" onRetry={onRetry} inCard />
    ) : (
      <div role="status" aria-label="Loading the guardians"><Skeleton width="100%" height={58} className="!rounded-xl" /></div>
    )}
    <Button variant="ghost" data-guardian="add" onClick={onAdd} className="-ml-3 mt-1 !px-3 !text-[15px] !font-semibold !text-primary">Add a parent or guardian</Button>
  </section>
);
