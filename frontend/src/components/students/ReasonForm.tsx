import React, { useState } from 'react';
import { Button } from '@/components/common';
import { useFormPart } from '@/hooks/useFormDialog';
import { noteRequired } from '@/utils/closeOutReasons';

const fieldClass =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-primary';

/**
 * A reason dropdown + note ("Other" needs a note), used for the write-off
 * and the reversal - on the student record and from Who owes you.
 */
export const ReasonForm: React.FC<{
  idPrefix: string;
  reasons: readonly { value: string; label: string }[];
  label: string;
  confirmLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reasonCode: string, note: string | null) => void;
  /** It is all of a small dialog, which closes with it. */
  inDialog?: boolean;
}> = ({ idPrefix, reasons, label, confirmLabel, pending, onCancel, onConfirm, inDialog }) => {
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  useFormPart({ dirty: reasonCode !== '' || note.trim() !== '', saving: pending, onClose: inDialog ? onCancel : undefined });
  const valid = reasonCode !== '' && (!noteRequired(reasonCode) || note.trim().length > 0);
  return (
    <div className="space-y-2 rounded-lg border border-edge p-3">
      <label htmlFor={`${idPrefix}-reason`} className="block text-xs font-medium text-tx-secondary">
        {label} (required)
      </label>
      <select id={`${idPrefix}-reason`} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} className={fieldClass}>
        <option value="">Choose a reason...</option>
        {reasons.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      <label htmlFor={`${idPrefix}-note`} className="block text-xs font-medium text-tx-secondary">
        {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
      </label>
      <textarea id={`${idPrefix}-note`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
      <div className="flex gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          loading={pending}
          disabled={!valid || pending}
          onClick={() => onConfirm(reasonCode, note.trim() || null)}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
};
