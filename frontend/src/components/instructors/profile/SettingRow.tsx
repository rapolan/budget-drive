import React from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { LINE_COLOR, type LineTone } from './lineColor';

interface SettingRowProps {
  title: string;
  line?: string;
  tone?: LineTone;
  /** What there is to do, in place of the arrow. */
  act?: string;
  onClick: () => void;
}

/** One setting on the instructor's Profile: the whole row opens its window. */
export const SettingRow = React.forwardRef<HTMLButtonElement, SettingRowProps>(({ title, line, tone = 'plain', act, onClick }, ref) => (
  <li>
    <Button
      ref={ref}
      variant="ghost"
      aria-haspopup="dialog"
      aria-label={[title, line, act].filter(Boolean).join(', ')}
      onClick={onClick}
      className="min-h-[64px] w-full flex-wrap !justify-between gap-x-3 gap-y-1.5 !rounded-[21px] !py-2.5 !pl-[18px] !pr-3 text-left focus-visible:!ring-inset focus-visible:!ring-offset-0"
    >
      <span className="min-w-0 flex-1 basis-36">
        <span className="block break-words text-base font-semibold leading-[1.375rem] text-tx-primary">{title}</span>
        {line && <span className={`block break-words text-[0.9375rem] font-normal leading-5 ${LINE_COLOR[tone]}`}>{line}</span>}
      </span>
      {act ? (
        <span className="ml-auto inline-flex min-h-[44px] items-center rounded-full bg-accent-soft px-4 text-[0.9375rem] font-semibold text-primary">{act}</span>
      ) : (
        <ChevronRight className="h-5 w-5 shrink-0 text-tx-muted" aria-hidden="true" />
      )}
    </Button>
  </li>
));
SettingRow.displayName = 'SettingRow';
