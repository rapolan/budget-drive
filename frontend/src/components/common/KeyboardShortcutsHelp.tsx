import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { FocusTrap } from '@/components/home/FocusTrap';
import { Button } from './Button';
import { ModalShell } from './ModalShell';

const SHORTCUTS = [
  { keys: ['1'], does: 'Day' },
  { keys: ['2'], does: 'Week' },
  { keys: ['3'], does: 'Month' },
  { keys: ['4'], does: 'List' },
  { keys: ['←', '→'], does: 'Earlier or later' },
  { keys: ['T'], does: 'Today' },
  { keys: ['N'], does: 'Book a lesson' },
  { keys: ['?'], does: 'Show this help' },
  { keys: ['Esc'], does: 'Close this help' },
];

interface KeyboardShortcutsHelpProps {
  isOpen: boolean;
  onClose: () => void;
}

export const KeyboardShortcutsHelp: React.FC<KeyboardShortcutsHelpProps> = ({
  isOpen,
  onClose,
}) => {
  const nowhere = useRef<HTMLElement>(null);
  if (!isOpen) return null;

  return (
    <ModalShell maxWidth="max-w-md">
      <FocusTrap label="Keyboard shortcuts" onEscape={onClose} fallbackRef={nowhere} className="p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="pt-2 text-lg font-semibold text-tx-primary">Keyboard shortcuts</h2>
          <Button variant="ghost" aria-label="Close" onClick={onClose} className="!px-3">
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
        <dl className="mt-3 space-y-3">
          {SHORTCUTS.map(({ keys, does }) => (
            <div key={does} className="flex items-center justify-between gap-4 text-sm">
              <dt className="order-2 flex gap-1.5">
                {keys.map((key) => (
                  <kbd key={key} className="rounded-md border border-edge-strong bg-surface2 px-2 py-1 text-xs font-semibold text-tx-secondary">{key}</kbd>
                ))}
              </dt>
              <dd className="text-tx-secondary">{does}</dd>
            </div>
          ))}
        </dl>
      </FocusTrap>
    </ModalShell>
  );
};
