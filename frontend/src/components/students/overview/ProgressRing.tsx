import React from 'react';
import { Check } from 'lucide-react';
import type { Ring } from '@/utils/studentCards';

const RADIUS = 19.5;
const AROUND = 2 * Math.PI * RADIUS;

/** The lessons, or class days, as a ring with the count in it. `large` at the top of the student's own page. */
export const ProgressRing: React.FC<{ ring: Ring; large?: boolean }> = ({ ring: { text, spoken, filled, done, check }, large }) => (
  <span role="img" aria-label={spoken} className={`relative flex shrink-0 items-center justify-center ${large ? 'h-[58px] w-[58px]' : 'h-11 w-11'}`}>
    <svg viewBox="0 0 44 44" aria-hidden="true" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="5">
      <circle cx="22" cy="22" r={RADIUS} className="stroke-surface3" />
      {filled > 0 && (
        <circle
          cx="22"
          cy="22"
          r={RADIUS}
          strokeLinecap="round"
          strokeDasharray={`${Math.min(1, filled) * AROUND} ${AROUND}`}
          className={done ? 'stroke-status-success-text' : 'stroke-primary'}
        />
      )}
    </svg>
    {check ? <Check aria-hidden="true" strokeWidth={3} className={`text-status-success-text ${large ? 'h-6 w-6' : 'h-5 w-5'}`} /> : <span className={`font-semibold tabular-nums text-tx-primary ${large ? (text.length > 3 ? 'text-[13px]' : 'text-base') : text.length > 3 ? 'text-[10.5px]' : 'text-[13px]'}`}>{text}</span>}
  </span>
);
