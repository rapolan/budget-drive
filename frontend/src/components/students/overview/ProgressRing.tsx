import React from 'react';
import { Check } from 'lucide-react';
import type { Ring } from '@/utils/studentCards';

const RADIUS = 19.9;
const AROUND = 2 * Math.PI * RADIUS;

/** In rem, so the circle grows with larger text; on a phone never past a part of the screen. And the check mark in it. */
const SIZES = {
  small: ['h-12 w-12', 'h-[22px] w-[22px]'],
  card: ['h-[min(3.75rem,20vw)] w-[min(3.75rem,20vw)]', 'h-6 w-6'],
  medium: ['h-[min(3.75rem,20vw)] w-[min(3.75rem,20vw)]', 'h-6 w-6'],
  large: ['h-[min(4.125rem,22vw)] w-[min(4.125rem,22vw)]', 'h-7 w-7'],
};

/**
 * What of the 44 across a text of so many characters may take. The text is drawn
 * in the circle's own measure, so what fits at one size fits at every size.
 */
const fontSize = (length: number, alone: boolean) => (alone ? [13, 13, 13, 13, 12, 11, 8.4] : [12, 12, 12, 11.5, 11, 9.8, 7.7])[Math.min(length, 7) - 1];

/** The hours, lessons or class days as a ring with the count in it. Small in Side by side's list, where the row says what it counts; medium and large at the top of a student. */
export const ProgressRing: React.FC<{ ring: Ring; size?: keyof typeof SIZES; className?: string }> = ({ ring: { text, unit, spoken, filled, done, check }, size = 'card', className = '' }) => {
  const [circle, mark] = SIZES[size];
  const under = size === 'small' ? undefined : unit;
  return (
    <span role="img" aria-label={spoken} className={`relative flex shrink-0 items-center justify-center ${circle} ${className}`}>
      <svg viewBox="0 0 44 44" aria-hidden="true" className="absolute inset-0 h-full w-full" fill="none">
        <g strokeWidth="3.6" transform="rotate(-90 22 22)">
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
        </g>
        {!check && (
          <text x="22" y={under ? 23.4 : 22} dominantBaseline={under ? undefined : 'central'} textAnchor="middle" fontSize={fontSize(text.length, !under)} className="fill-tx-primary font-semibold tabular-nums">{text}</text>
        )}
        {!check && under && <text x="22" y="32" textAnchor="middle" fontSize="7.8" className="fill-tx-secondary">{under}</text>}
      </svg>
      {check && <Check aria-hidden="true" strokeWidth={3} className={`text-status-success-text ${mark}`} />}
    </span>
  );
};
