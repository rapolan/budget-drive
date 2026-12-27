import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ShortHours } from '@/utils/drivingHours';

/** Above "Complete" when the required driving hours aren't reached (docs/ARCHITECTURE.md §122). It warns and refuses nothing. */
export const ShortHoursWarning: React.FC<{ short: ShortHours }> = ({ short }) => (
  <div data-testid="short-hours" className="flex items-start gap-2.5 rounded-xl border border-status-warning-border bg-status-warning-bg p-3 text-[15px] leading-5 text-status-warning-text">
    <AlertTriangle className="mt-px h-[18px] w-[18px] shrink-0" aria-hidden="true" />
    <div className="min-w-0 space-y-1 break-words">
      {short.words.map((words, i) => <p key={words} className={i === 0 ? 'font-semibold' : ''}>{words}</p>)}
    </div>
  </div>
);
