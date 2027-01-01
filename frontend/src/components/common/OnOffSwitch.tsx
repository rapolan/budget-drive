import React from 'react';

interface OnOffSwitchProps {
  /** What it turns on, for a screen reader. */
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/** Turns something on and off. The switch is small, the place to press is 44px. */
export const OnOffSwitch: React.FC<OnOffSwitchProps> = ({ label, on, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    onClick={() => onChange(!on)}
    className="-mr-1 inline-flex h-11 w-[52px] shrink-0 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
  >
    <span aria-hidden="true" className={`inline-flex h-6 w-11 items-center rounded-full transition-colors ${on ? 'bg-primary' : 'bg-edge-strong'}`}>
      <span className={`inline-block h-4 w-4 rounded-full bg-surface transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </span>
  </button>
);
