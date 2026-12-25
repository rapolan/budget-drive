import React from 'react';
import { ActionMenu } from '@/components/common';
import { AuditColumn } from '@/components/common/AuditColumn';
import { StudentProgressBar } from '@/components/students/StudentProgressBar';
import { programWords, otherFlags } from '@/utils/studentCards';
import { getStudentContactDisplay } from '@/utils/studentContact';
import { ATTENTION, StepButton, type ListActions, type ShownStudent } from './StudentCard';

const COLUMNS: [string, string][] = [
  ['Student', 'w-[19%]'],
  ['Contact', 'w-[20%]'],
  ['Program', 'w-[14%]'],
  ['Status', 'w-[17%]'],
  ['Progress', 'w-[13%]'],
  ['Next step', 'w-[104px]'],
  ['History', 'w-[13%] max-xl:hidden'],
];

/** List: one row per student, from 1024px up. */
export const StudentTable: React.FC<{ students: ShownStudent[] } & ListActions> = ({ students, onOpen, onStep }) => (
  // Room under the last row: its tint keeps clear of the round corners, and the
  // history's tooltip isn't cut off.
  <div className="page-card pb-4">
    <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
      <thead>
        <tr>
          {COLUMNS.map(([name, width]) => (
            <th key={name} scope="col" className={`${width} border-b border-edge-strong px-3 py-2.5 text-left text-[13px] font-medium text-tx-secondary first:pl-4`}>
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="[&_td]:border-b [&_td]:border-edge [&_td]:px-3 [&_td]:py-2 [&_td:first-child]:pl-4">
        {students.map((shown) => {
          const { student, view, menu } = shown;
          const contact = getStudentContactDisplay(student);
          const guardian = contact.isGuardianFallback && <span className="text-tx-secondary"> (Guardian)</span>;
          const urgent = view.tone === 'attention';
          return (
            <tr
              key={student.id}
              onClick={onOpen && (() => onOpen(student))}
              className={`${onOpen ? 'cursor-pointer hover:brightness-[0.98]' : ''} ${urgent ? ATTENTION : 'bg-surface'}`}
            >
              <td>
                <div className="flex items-center gap-1">
                  {onOpen ? (
                    <button
                      type="button"
                      data-student={student.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(student);
                      }}
                      className="min-h-[44px] min-w-0 flex-1 break-words rounded-lg text-left text-[15px] font-semibold text-tx-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {view.name}
                    </button>
                  ) : (
                    <p data-student={student.id} tabIndex={-1} className="min-w-0 flex-1 break-words text-[15px] font-semibold text-tx-primary focus:outline-none">{view.name}</p>
                  )}
                  <ActionMenu label={`More actions for ${view.name}`} items={menu} triggerClassName="h-11 w-11" />
                </div>
              </td>
              <td className="break-words">
                <p className="text-tx-primary">{contact.email ? <>{contact.email}{guardian}</> : <span className="text-tx-secondary">No email</span>}</p>
                {contact.phone && <p className="text-tx-secondary">{contact.phone}{!contact.email && guardian}</p>}
              </td>
              <td className="break-words text-tx-primary">
                {programWords(student) ?? <span className="text-tx-secondary">None yet</span>}
                {student.deEnrollment?.cohortName && <span className="block text-tx-secondary">{student.deEnrollment.cohortName}</span>}
              </td>
              <td className="break-words">
                <p data-testid="line" className={view.bold === 'line' ? 'font-semibold text-status-warning-text' : 'text-tx-primary'}>{view.line}</p>
                {view.money && <p data-testid="money" className={view.bold === 'money' ? 'font-semibold text-status-warning-text' : 'text-tx-secondary'}>{view.money}</p>}
                {otherFlags(student, view).map((flag) => <p key={flag} className="text-tx-secondary">{flag}</p>)}
              </td>
              <td>{student.progress ? <StudentProgressBar progress={student.progress} /> : <span className="text-tx-primary">{view.ring.spoken}</span>}</td>
              <td><StepButton {...shown} onStep={onStep} /></td>
              <td className="max-xl:hidden [&>div>span]:whitespace-normal">
                <AuditColumn createdByName={student.createdByName} updatedByName={student.updatedByName} createdAt={student.createdAt} updatedAt={student.updatedAt} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </div>
);
