import React from 'react';
import { Check } from 'lucide-react';
import type { Ring } from '@/utils/studentCards';

const RADIUS = 19.5;
const AROUND = 2 * Math.PI * RADIUS;

/** The circle, the words in it, longer words, and the check mark. */
const SIZES = {
  small: ['h-[38px] w-[38px]', 'text-[13px]', 'text-[10px]', 'h-[18px] w-[18px]'],
  card: ['h-11 w-11', 'text-[13px]', 'text-[10.5px]', 'h-5 w-5'],
  medium: ['h-[52px] w-[52px]', 'text-[15px]', 'text-xs', 'h-6 w-6'],
  large: ['h-[58px] w-[58px]', 'text-base', 'text-[13px]', 'h-6 w-6'],
};

/** The lessons, or class days, as a ring with the count in it. Small in Side by side's list; medium and large at the top of a student. */
export const ProgressRing: React.FC<{ ring: Ring; size?: keyof typeof SIZES; className?: string }> = ({ ring: { text, spoken, filled, done, check }, size = 'card', className = '' }) => {
  const [circle, words, longWords, mark] = SIZES[size];
  return (
    <span role="img" aria-label={spoken} className={`relative flex shrink-0 items-center justify-center ${circle} ${className}`}>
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
      {check ? <Check aria-hidden="true" strokeWidth={3} className={`text-status-success-text ${mark}`} /> : <span className={`font-semibold tabular-nums text-tx-primary ${text.length > 3 ? longWords : words}`}>{text}</span>}
    </span>
  );
};
