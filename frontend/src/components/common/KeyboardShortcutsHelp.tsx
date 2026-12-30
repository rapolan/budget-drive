import React, { useRef } from 'react';
import { GlassWindow, WindowCard } from './GlassWindow';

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
    <GlassWindow title="Keyboard shortcuts" justShows onClose={onClose} fallbackRef={nowhere}>
      <WindowCard>
        <dl className="space-y-3">
          {SHORTCUTS.map(({ keys, does }) => (
            <div key={does} className="flex items-center justify-between gap-4">
              <dt className="order-2 flex gap-1.5">
                {keys.map((key) => (
                  <kbd key={key} className="rounded-md border border-edge-strong bg-surface2 px-2 py-1 text-xs font-semibold text-tx-secondary">{key}</kbd>
                ))}
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </WindowCard>
    </GlassWindow>
  );
};
