import React, { useState } from 'react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { DotsMenu, MenuRows, type Choose, type MenuRow } from '@/components/common/DotsMenu';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import type { CardView } from '@/utils/studentCards';
import { ContactPart } from './ContactPart';

export type { MenuRow };

/** What needs doing: a program that can be marked complete, or an unpaid fee. */
export interface MenuTask {
  key: string;
  tone: 'done' | 'owed';
  title: string;
  of: string;
  /** The last one is the likely one. `name`: when the label alone doesn't say which. */
  buttons: { label: string; name?: string; run: () => void }[];
}

/** Everything in the menu of one student, for the person who looks (useStudentForms.menuFor). */
export interface StudentMenuContent {
  student: OverviewStudent;
  view: CardView;
  today: string;
  tasks: MenuTask[];
  actions: MenuRow[];
  leaving: MenuRow[];
  onEditContact?: () => void;
}

const TASK_LOOK = {
  done: ['from-status-success-border/70 to-status-success-bg bg-status-success-bg', 'text-status-success-text', '!bg-status-success-strong !text-on-status-success-strong hover:brightness-90'],
  owed: ['from-status-warning-border/60 to-status-warning-bg bg-status-warning-bg', 'text-status-warning-text', ''],
} as const;

const Task: React.FC<{ task: MenuTask; choose: Choose }> = ({ task: { tone, title, of, buttons }, choose }) => {
  const [card, words, main] = TASK_LOOK[tone];
  return (
    <div role="group" aria-label={`${title}, ${of}`} className={`flex min-h-[69px] flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[22px] border border-edge-glass/70 bg-gradient-to-r py-2.5 pl-4 pr-3 shadow-sm dark:border-edge-glass/10 ${card}`}>
      <div className="min-w-0 flex-1 basis-24">
        <p className="break-words text-base font-semibold leading-5 text-tx-primary">{title}</p>
        <p className={`break-words text-sm leading-[1.125rem] ${words}`}>{of}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {buttons.map(({ label, name, run }, i) => {
          const last = i === buttons.length - 1;
          return (
            <Button key={label} variant={last ? 'primary' : 'secondary'} aria-label={name} onClick={choose(run)} className={`!min-h-[46px] !px-4 !font-semibold sm:!text-[0.9375rem] ${last ? main : '!border-status-warning-bar !text-tx-primary'}`}>
              {label}
            </Button>
          );
        })}
      </div>
    </div>
  );
};

interface StudentMenuProps {
  menu: StudentMenuContent;
  /** On a laptop the name is on top: on a card and in the list, where many students are near. */
  named?: boolean;
  triggerClassName: string;
}

/**
 * The "…" of a student (docs/ARCHITECTURE.md §126), the same on their page, in
 * Side by side, on the cards and in the list. It saves nothing: everything in it
 * opens a panel that exists, or calls, texts or emails.
 */
export const StudentMenu: React.FC<StudentMenuProps> = ({ menu: { student, view, today, tasks, actions, leaving, onEditContact }, named, triggerClassName }) => {
  /** As it was when the menu opened: nothing comes in under the finger. */
  const [deletable, setDeletable] = useState(false);

  const header = (wide: boolean) => wide ? (
    named && <p className="break-words px-2.5 pb-0.5 pt-1.5 text-base font-semibold leading-5 text-tx-primary [overflow-wrap:anywhere]">{view.name}</p>
  ) : (
    // With large text the name goes under the circle, and has the width to itself.
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-[14px] gap-y-1">
      <span aria-hidden="true" className="shrink-0"><ProgressRing ring={view.ring} size="small" className="!h-[48px] !w-[48px] [&_circle:first-child]:stroke-edge-strong/50" /></span>
      <div className="min-w-0 flex-1 basis-[8.5rem]">
        <p className="break-words text-xl font-semibold leading-6 tracking-[-0.01em] text-tx-primary [overflow-wrap:anywhere]">{view.name}</p>
        <p className="break-words text-sm leading-[1.125rem] text-tx-secondary">{view.ring.spoken}</p>
      </div>
    </div>
  );

  return (
    <DotsMenu label={`More actions for ${view.name}`} triggerClassName={triggerClassName} onOpen={() => setDeletable(student.canDelete === true)} header={header}>
      {(choose, wide) => (
        <>
          {tasks.map((task) => <Task key={task.key} task={task} choose={choose} />)}
          <ContactPart student={student} today={today} wide={wide} onEditContact={onEditContact && choose(onEditContact)} />
          <MenuRows rows={actions} choose={choose} />
          <MenuRows rows={leaving.filter((row) => row.key !== 'delete' || deletable).map((row) => ({ ...row, danger: row.key === 'delete' }))} choose={choose} quiet />
        </>
      )}
    </DotsMenu>
  );
};
