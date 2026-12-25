import React from 'react';
import type { OverviewStudent, StudentNextStep } from '@/api/students';
import { ActionMenu, type ActionMenuItem } from '@/components/common';
import { Button } from '@/components/common/Button';
import { STEP_WORD, type CardView, type Tone } from '@/utils/studentCards';
import { ProgressRing } from './ProgressRing';

/** A student with everything their card, or row, shows and does. */
export interface ShownStudent {
  student: OverviewStudent;
  view: CardView;
  menu: ActionMenuItem[];
}

export interface ListActions {
  /** undefined: this person can't open the record. */
  onOpen?: (student: OverviewStudent) => void;
  onStep: (student: OverviewStudent, step: StudentNextStep) => void;
}

// Amber (attention) and green (finish) are fixed; blue is the accent.
const STEP_COLOR: Record<Tone, string> = {
  attention: '!bg-status-warning-border/50 !text-status-warning-text dark:!bg-status-warning-bg',
  done: '!bg-status-success-border/50 !text-status-success-text dark:!bg-status-success-bg',
  accent: '',
  plain: '',
};
const ATTENTION = 'bg-status-warning-bg dark:bg-[color-mix(in_srgb,var(--status-warning-bg)_50%,var(--bg-surface))]';
const BOLD = 'font-semibold text-status-warning-text';

/** One, or Finish and Book. The key is the step: another step is another button, so the focus never stays on one that now does something else. */
export const StepButtons: React.FC<ShownStudent & Pick<ListActions, 'onStep'> & { className?: string }> = ({ student, view, onStep, className = '' }) =>
  view.steps.length > 0 && (
    <div className={`flex gap-2 ${className}`}>
      {view.steps.map(({ step, tone }) => (
        <Button
          key={step}
          variant="soft"
          aria-label={`${STEP_WORD[step]} ${view.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onStep(student, step);
          }}
          className={`!px-[18px] !text-[15px] !font-semibold hover:brightness-95 ${STEP_COLOR[tone]}`}
        >
          {STEP_WORD[step]}
        </Button>
      ))}
    </div>
  );

const lineClass = (view: CardView) => (view.bold === 'line' ? BOLD : 'text-tx-secondary');
const moneyClass = (view: CardView) => (view.bold === 'money' ? BOLD : 'text-tx-secondary');

/** The name opens the student; stretched over the card, so does everything on it that is no button. */
const Name: React.FC<ShownStudent & Pick<ListActions, 'onOpen'> & { ring?: string }> = ({ student, view, onOpen, ring = 'after:rounded-[21px]' }) =>
  onOpen ? (
    <button
      type="button"
      data-student={student.id}
      onClick={() => onOpen(student)}
      className={`block max-w-full break-words text-left text-base font-semibold leading-5 text-tx-primary after:absolute after:inset-0 after:content-[''] focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary ${ring}`}
    >
      {view.name}
    </button>
  ) : (
    <p data-student={student.id} tabIndex={-1} className="break-words text-base font-semibold leading-5 text-tx-primary focus:outline-none">{view.name}</p>
  );

/**
 * Below 1024px one row; from there up the money and the button stand under the
 * name. Two buttons stand under it on a phone too, and under the money when
 * both don't fit beside it.
 */
export const StudentCard: React.FC<ShownStudent & ListActions> = (props) => {
  const { view, menu, onOpen } = props;
  const two = view.steps.length > 1;
  const big = view.steps.length > 0 || view.tone !== 'plain';
  return (
    <li
      className={`page-card relative grid min-w-0 content-center items-center gap-x-3 px-3.5 py-3 lg:grid-cols-[44px_minmax(0,1fr)_auto] lg:px-4 lg:py-3.5 ${
        two ? 'grid-cols-[44px_minmax(0,1fr)_auto]' : 'grid-cols-[44px_minmax(0,1fr)_auto_auto]'
      } ${big ? 'lg:content-between' : ''} ${onOpen ? 'hover:shadow-md' : ''} ${view.tone === 'attention' ? `!border-status-warning-border ${ATTENTION}` : ''}`}
    >
      <div className={`col-start-1 row-start-1 self-center ${two ? '' : 'row-span-2'} ${big ? 'lg:[grid-row:1]' : ''}`}>
        <ProgressRing ring={view.ring} />
      </div>
      <div className={`col-start-2 row-start-1 min-w-0 lg:[grid-column:2/4] ${view.money || two ? '' : 'max-lg:row-span-2'}`}>
        <div className="lg:pr-8">
          <Name {...props} />
        </div>
        {/* On a laptop it runs on below the "…", so "2 lessons done, none booked" is one line. */}
        <p data-testid="line" className={`break-words text-sm leading-[19px] ${big ? 'lg:-mr-2' : 'lg:pr-8'} ${lineClass(view)}`}>{view.line}</p>
      </div>
      <div className={two ? 'col-span-full row-start-2 mt-1.5 flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5' : 'contents'}>
        {view.money && (
          <p
            data-testid="money"
            className={`min-w-0 break-words text-sm leading-[18px] ${
              two ? 'mr-auto' : `col-start-2 row-start-2 ${big ? 'lg:mt-1.5 lg:[grid-column:1/3]' : 'lg:[grid-column:2/4]'}`
            } ${moneyClass(view)}`}
          >
            {view.money}
          </p>
        )}
        <StepButtons {...props} className={`relative z-[1] lg:-mr-1 ${two ? '' : 'col-start-3 row-span-2 row-start-1 max-lg:-ml-1 lg:row-span-1 lg:row-start-2 lg:mt-1.5'}`} />
      </div>
      {/* 44px wide without taking the name's room: its empty sides lie in the gap and in the card's edge. */}
      <div className={`relative z-[1] row-start-1 -ml-3 -mr-3.5 lg:absolute lg:right-1 lg:top-0 lg:col-auto lg:row-auto lg:m-0 ${two ? 'col-start-3 -mt-1 self-start' : 'col-start-4 row-span-2'}`}>
        <ActionMenu label={`More actions for ${view.name}`} items={menu} triggerClassName="h-11 w-11" />
      </div>
    </li>
  );
};

/** A phone's row in the one card of who is on track. */
export const StudentRow: React.FC<ShownStudent & ListActions> = (props) => {
  const { view, menu } = props;
  return (
    <li className="relative flex min-h-[58px] items-center gap-2 py-2 pl-4">
      <div className="min-w-0 flex-1">
        <Name {...props} ring="after:rounded-xl after:-outline-offset-2" />
        <p data-testid="line" className={`break-words text-sm leading-[19px] ${lineClass(view)}`}>{view.line}</p>
      </div>
      {view.money && <p data-testid="money" className={`max-w-[40%] text-right text-sm ${moneyClass(view)}`}>{view.money}</p>}
      <div className="relative z-[1] -ml-2">
        <ActionMenu label={`More actions for ${view.name}`} items={menu} triggerClassName="h-11 w-11" />
      </div>
    </li>
  );
};
