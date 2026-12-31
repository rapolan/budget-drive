import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { lessonsApi, studentsApi } from '@/api';
import { Button } from '@/components/common';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadError } from '@/components/home/ListCard';
import { OneStudent } from '@/components/instructors/students/OneStudent';
import { BackRound, StudentList } from '@/components/instructors/students/StudentList';
import { useAuth } from '@/contexts/AuthContext';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useMyFeeFlags, useMyFeeFlagsByStudent } from '@/hooks/useMyFeeFlagsByStudent';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import type { InstructorStudent } from '@/types';
import { lastWithYou, nextLessons, nextWords, NO_LESSON, taughtLessons } from '@/utils/instructorStudents';

const LIST = '/my/students';
const PAST_LIST = '/my/students/past';

/** In the history with a page that was opened from a list. */
interface From {
  /** From the past students. */
  past?: boolean;
  /** The place before this one is that list. */
  fromList?: boolean;
}

/**
 * An instructor's own students, by the lessons they teach (docs/ARCHITECTURE.md §28):
 * /my/students, /my/students/past with the others of the last 12 months, and /my/students/:id. From 1024px a list
 * has the student beside it. A student is found in what the lists have from the
 * server (§72) and never asked for by id: another instructor's can't be opened.
 */
export const InstructorMyStudentsPage: React.FC = () => {
  const { user } = useAuth();
  const { today, time } = useSchoolClock();
  const wide = useMediaQuery('(min-width: 1024px)');
  const navigate = useNavigate();
  const { id } = useParams();
  const from = (useLocation().state ?? {}) as From;
  const instructorId = user?.instructorId ?? '';

  const studentId = id && id !== 'past' ? id : null;
  const past = id === 'past' || Boolean(studentId && from.past);

  const active = useQuery({
    queryKey: ['instructor-students', instructorId, 'active'],
    queryFn: () => studentsApi.getMyStudentsAsInstructor(instructorId, { includeHistory: false }),
    enabled: Boolean(instructorId),
  });
  const now = active.data?.data;
  const isNow = (student: InstructorStudent) => Boolean(now?.some((s) => s.id === student.id));
  const history = useQuery({
    queryKey: ['instructor-students', instructorId, 'history'],
    queryFn: () => studentsApi.getMyStudentsAsInstructor(instructorId, { includeHistory: true }),
    // Also for an address of somebody who isn't among today's students.
    enabled: Boolean(instructorId) && (past || Boolean(studentId && now && !now.some((s) => s.id === studentId))),
  });
  // The same list as Today. Without it the page works, and says nothing about lessons.
  const lessons = useQuery({
    queryKey: ['instructor-lessons', instructorId],
    queryFn: () => lessonsApi.getByInstructor(instructorId),
    enabled: Boolean(instructorId),
  });
  const fees = useMyFeeFlags(instructorId);
  const feesByStudent = useMyFeeFlagsByStudent(instructorId);

  const nextOf = useMemo(() => {
    const own = lessons.data?.data;
    if (!own || !today) return () => null;
    const next = nextLessons(own, { today, time });
    return (student: InstructorStudent, long: boolean, none: boolean) => {
      const lesson = next.get(student.id);
      return lesson ? nextWords(lesson, { today, time }, long) : none ? NO_LESSON : null;
    };
  }, [lessons.data, today, time]);

  const list = past ? history : active;
  // An instructor without a record of their own has no students.
  const rows = instructorId ? list.data?.data : [];
  const chosen = studentId ?? (wide ? rows?.[0]?.id : undefined);
  const open = chosen ? (now?.find((s) => s.id === chosen) ?? history.data?.data?.find((s) => s.id === chosen)) : undefined;
  const failed = active.isError && !now ? active : history.isError && !history.data ? history : null;

  const toList = () => (from.fromList ? navigate(-1) : navigate(past ? PAST_LIST : LIST, { replace: true }));

  const student = (back?: React.ReactNode) => {
    if (open) {
      const isPast = !isNow(open);
      return (
        <OneStudent
          key={open.id}
          student={open}
          past={isPast}
          next={nextOf(open, true, !isPast) ?? (isPast && today ? lastWithYou(open, today) : null)}
          lessons={lessons.data?.data && taughtLessons(lessons.data.data, open.id)}
          onRetryLessons={lessons.isError ? () => void lessons.refetch() : undefined}
          fees={feesByStudent.get(open.id)}
          today={today ?? ''}
          back={back}
        />
      );
    }
    const said = failed ? (
      <LoadError what="This student" onRetry={() => void failed.refetch()} />
    ) : instructorId && (!now || !history.data || history.isFetching) ? (
      <div role="status" aria-label="Loading the student" className="space-y-3">
        <Skeleton width="100%" height={98} className="!rounded-[22px]" />
        <Skeleton width="100%" height={260} className="!rounded-[22px]" />
      </div>
    ) : (
      <div className="page-card flex flex-wrap items-center justify-between gap-3 px-[18px] py-5">
        <p role="alert" className="text-lg font-semibold text-tx-primary">This student isn&apos;t on your list</p>
        <Button variant="soft" className="!text-[0.9375rem] !font-semibold" onClick={() => navigate(LIST, { replace: true })}>Back to your students</Button>
      </div>
    );
    return back ? <div className="space-y-3">{back}{said}</div> : said;
  };

  if (studentId && !wide) return student(<BackRound label="Back" onClick={toList} />);

  const beside = wide && (studentId || (rows && rows.length > 0));
  return (
    <>
      {beside && open && <p role="status" className="sr-only">{open.fullName} is open</p>}
      <StudentList
        key={past ? 'past' : 'now'}
        past={past}
        students={rows}
        instead={
          list.isError ? (
            <LoadError what={past ? 'Your past students' : 'Your students'} onRetry={() => void list.refetch()} />
          ) : (
            <div role="status" aria-label="Loading your students" className="space-y-2.5">
              {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} width="100%" height={86} className="!rounded-[22px]" />)}
            </div>
          )
        }
        nextOf={(s) => (past ? today && lastWithYou(s, today) : nextOf(s, false, true))}
        fees={fees}
        today={today ?? ''}
        linkState={{ past, fromList: !studentId } satisfies From}
        onBack={() => (id === 'past' && from.fromList ? navigate(-1) : navigate(LIST))}
        openId={beside ? chosen : undefined}
        beside={beside ? student() : undefined}
      />
    </>
  );
};
