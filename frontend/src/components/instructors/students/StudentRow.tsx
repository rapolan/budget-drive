import React from 'react';
import { Link } from 'react-router-dom';
import { ProgressRing } from '@/components/students/overview/ProgressRing';
import type { InstructorStudent } from '@/types';
import { progressWords } from '@/utils/instructorStudents';
import { CallStudent } from './CallStudent';

interface StudentRowProps {
  student: InstructorStudent;
  past: boolean;
  /** The next lesson, or that there is none; of a past student the last one. null when that isn't known. */
  next: string | null;
  /** Open beside the list. */
  open: boolean;
  state: object;
  onOpen: () => void;
}

/** One student in the list. The whole card opens them; Call is a button of its own on it. */
export const StudentRow: React.FC<StudentRowProps> = ({ student, past, next, open, state, onOpen }) => {
  const { ring, line } = progressWords(student.progress, past);
  return (
    <li className={`page-card flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3 pl-3.5 pr-3 ${open ? 'shadow-[0_0_0_2px_var(--color-primary)]' : ''}`}>
      <ProgressRing ring={ring} />
      <div className="min-w-0 flex-1 basis-32">
        <h3 className="break-words text-base font-semibold leading-[1.375rem] text-tx-primary [overflow-wrap:anywhere]">
          <Link
            to={`/my/students/${student.id}`}
            state={state}
            data-student={student.id}
            aria-current={open || undefined}
            onClick={onOpen}
            className="after:absolute after:inset-0 after:rounded-[22px] after:content-[''] focus:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-primary"
          >
            {student.fullName}
          </Link>
        </h3>
        <p className="break-words text-sm leading-5 text-tx-secondary">{line}</p>
        {next && <p className="break-words text-sm leading-5 text-tx-secondary">{next}</p>}
      </div>
      <div className="relative z-[1] ml-auto empty:hidden"><CallStudent student={student} /></div>
    </li>
  );
};
