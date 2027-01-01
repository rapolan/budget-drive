import React from 'react';
import { Link } from 'react-router-dom';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { SettledFees } from '@/components/fees/StudentFeeHistory';
import type { Certificate, Enrollment, Payment } from '@/types';
import { getCloseOutReasonLabel } from '@/utils/closeOutReasons';
import { FEE_NAMES, feeKindLabel, feeOwner, owedTo } from '@/utils/feeFlagLabels';
import { hoursWords } from '@/utils/drivingHours';
import { formatHours } from '@/utils/formatHours';
import { proofOf } from '@/utils/hoursElsewhere';
import { getPaymentMethodLabel } from '@/utils/paymentMethods';
import { digits, guardianName, primaryFirst, relation } from '@/utils/people';
import { completedWords, dayWords, dollars, studentName } from '@/utils/studentCards';
import { EXTRA_LESSONS } from '@/utils/studentStatus';
import { homeAddress, ownPickupAddress } from '@/utils/studentPickupAddress';
import { toDateOnlyString } from '@/utils/timeFormat';
import { needsTurning18Alert } from '@/utils/turning18';
import { EmailWords, Fact, Heading, LINK_LOOK, LINK_ROOM, PartView, Quiet, WordLink } from './PartView';
import type { StudentParts } from './useStudentParts';
import { agoWords } from './words';

interface PartProps {
  student: OverviewStudent;
  parts: StudentParts;
  today: string;
}
const day = (date: Date | string, today: string) => dayWords(toDateOnlyString(date), today);
/** "May 5, 2010", always with its year. */
const fullDay = (date: Date | string) => dayWords(toDateOnlyString(date), '');

// ---- Payments ------------------------------------------------------------------

const LATEST = 3;
const BECAME: Record<string, string> = { voided: 'voided', refunded: 'refunded', partly_refunded: 'partly refunded' };
const FOR: Record<string, string> = { package_payment: 'package', registration_fee: 'registration fee', exam_fee: 'exam fee' };
const paymentWords = (p: Payment): string =>
  [getPaymentMethodLabel(p.paymentMethod), p.feeKind ? FEE_NAMES[p.feeKind].toLowerCase() : FOR[p.paymentType], p.status !== 'confirmed' ? p.status : p.displayStatus && BECAME[p.displayStatus]].filter(Boolean).join(', ');

const MoneyRow: React.FC<{ on: string; amount: number; what: string; bold?: boolean }> = ({ on, amount, what, bold }) => (
  <li className={`flex items-baseline gap-3 py-3 text-[15px] leading-5 ${bold ? 'font-semibold text-status-warning-text' : 'text-tx-primary'}`}>
    <span className={`w-[76px] shrink-0 lg:w-[100px] ${bold ? '' : 'text-tx-secondary'}`}>{on}</span>
    <span className="min-w-0 flex-1 break-words">{what}</span>
    <span className="font-semibold tabular-nums">{dollars(amount)}</span>
  </li>
);

export const PaymentsPart: React.FC<PartProps & { onRefund?: () => void; onWriteOff?: () => void; asRequest: boolean }> = ({ student, parts, today, onRefund, onWriteOff, asRequest }) => {
  const unpaid = parts.fees.data?.filter((f) => f.status === 'outstanding') ?? [];
  return (
    <>
      {/* The student already says there is a fee; which one is still to come, or didn't. */}
      {student.hasOutstandingFee && !parts.fees.data && <PartView part={parts.fees} what="The fees" lines={1}>{() => null}</PartView>}
      <PartView part={parts.payments} what="The payments" lines={3}>
        {(payments) =>
          payments.length + unpaid.length === 0 ? (
            <Quiet>No payments yet</Quiet>
          ) : (
            <ul className="divide-y divide-edge">
              {unpaid.map((f) => {
                const kind = feeKindLabel(f.reason);
                return <MoneyRow key={f.id} bold on={day(f.lessonDate, today)} amount={f.amount} what={`${kind[0].toUpperCase()}${kind.slice(1)} fee, ${feeOwner(f) ? owedTo([feeOwner(f)]) : 'not paid'}`} />;
              })}
              {payments.slice(0, LATEST).map((p) => <MoneyRow key={p.id} on={day(p.date, today)} amount={Number(p.amount)} what={paymentWords(p)} />)}
            </ul>
          )
        }
      </PartView>
      {(onRefund || onWriteOff) && (
        <div className="flex flex-wrap gap-2 pb-1 pt-2">
          {onRefund && <Button variant="secondary" className="!text-tx-primary" onClick={onRefund}>{asRequest ? 'Request credit refund' : 'Refund credit'}</Button>}
          {onWriteOff && <Button variant="secondary" className="!text-tx-primary" onClick={onWriteOff}>{asRequest ? 'Request write-off' : 'Write off'}</Button>}
        </div>
      )}
    </>
  );
};

// ---- Contact and address ---------------------------------------------------------

const Phone: React.FC<{ of: string; phone?: string | null }> = ({ of, phone }) =>
  phone ? <WordLink href={`tel:${digits(phone)}`} aria-label={`Call ${of}, ${phone}`}>{phone}</WordLink> : <span className="block py-3 text-tx-secondary">No phone number</span>;
const Email: React.FC<{ of: string; email?: string | null }> = ({ of, email }) =>
  email ? <WordLink href={`mailto:${email}`} aria-label={`Email ${of}, ${email}`}><EmailWords>{email}</EmailWords></WordLink> : null;
const Address: React.FC<{ address: string }> = ({ address }) => (
  <WordLink href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noopener noreferrer" aria-label={`Map of ${address}`}>{address}</WordLink>
);

/** `replace`: opened from a panel, whose place in the history goes with it. */
export const ContactPart: React.FC<Omit<PartProps, 'today'> & { replace: boolean }> = ({ student, parts, replace }) => {
  const name = studentName(student);
  const home = homeAddress(student);
  const pickup = ownPickupAddress(student);
  const emergency = [
    [student.emergencyContactFirstName, student.emergencyContactLastName, student.emergencyContactPhone],
    [student.emergencyContact2FirstName, student.emergencyContact2LastName, student.emergencyContact2Phone],
  ]
    .map(([first, last, phone]) => ({ who: [first, last].filter(Boolean).join(' '), phone }))
    .filter(({ who, phone }) => who || phone);
  return (
    <>
      <dl>
        <Fact links name="Student"><Phone of={name} phone={student.phone} /></Fact>
        <Fact links name="Email">{student.email ? <Email of={name} email={student.email} /> : <span className="block py-3 text-tx-secondary">No email</span>}</Fact>
      </dl>
      <PartView part={parts.guardians} what="The guardians" lines={1}>
        {(guardians) => (
          <dl>
            {primaryFirst(guardians).map((g) => (
              <Fact links key={g.id} name={relation(g.relationship)}>
                <p className="pt-3">{guardianName(g)}{g.isPrimary && guardians.length > 1 && <span className="text-tx-secondary">, called first</span>}</p>
                <p><Phone of={guardianName(g)} phone={g.phone} /></p>
                {g.email && <p><Email of={guardianName(g)} email={g.email} /></p>}
              </Fact>
            ))}
            {guardians.length === 0 && student.needsGuardian && <Fact links name="Guardian"><span className="block py-3 font-semibold text-status-warning-text">Missing</span></Fact>}
          </dl>
        )}
      </PartView>
      <dl>
        <Fact links name="Home">{home ? <Address address={home} /> : <span className="block py-3 text-tx-secondary">Not entered yet</span>}</Fact>
        {pickup && <Fact links name="Pickup"><Address address={pickup} /></Fact>}
        {emergency.map(({ who, phone }, i) => (
          <Fact links key={i} name="Emergency">
            {who && <p className="pt-3">{who}</p>}
            <p><Phone of={who || 'the emergency contact'} phone={phone} /></p>
          </Fact>
        ))}
        {emergency.length === 0 && <Fact links name="Emergency"><span className="block py-3 text-tx-secondary">Not entered yet</span></Fact>}
      </dl>
      {(parts.siblings.failed || Boolean(parts.siblings.data?.length)) && (
        <PartView part={parts.siblings} what="The brothers and sisters" lines={1}>
          {(siblings) => siblings.length > 0 && (
            <dl>
              <Fact links name="Family">
                <p className="pt-3 text-tx-secondary">Brothers and sisters here</p>
                {siblings.map((s) => (
                  <p key={s.id}>
                    <Link to={`/students/${s.id}`} replace={replace} className={`${LINK_LOOK} ${LINK_ROOM}`}>{s.fullName}</Link>
                  </p>
                ))}
              </Fact>
            </dl>
          )}
        </PartView>
      )}
    </>
  );
};

// ---- Permit and DMV ----------------------------------------------------------------

const PROGRAM = { driver_training: 'Behind the wheel', driver_education: 'Driver education' } as const;
/** What the card of a program is called; extra lessons by their own name (§135). */
const programName = (e: Enrollment) => (e.isExtra ? EXTRA_LESSONS : PROGRAM[e.programType]);
const certificateWords = (e: Enrollment, certificate: Certificate | undefined): string | null =>
  certificate
    ? `${certificate.serialNumber}, ${certificate.status === 'void' ? 'void' : `issued ${fullDay(certificate.issueDate)}`}`
    : e.completed && !e.isExtra && e.wasMinorAtCompletion
      ? 'Awaiting certificate'
      : null;

export const PermitPart: React.FC<PartProps & { onAdd?: () => void }> = ({ student, parts, today, onAdd }) => {
  const { dateOfBirth, learnerPermitNumber, learnerPermitIssueDate, learnerPermitExpiration, progress } = student;
  const expired = learnerPermitExpiration && toDateOnlyString(learnerPermitExpiration) < today;
  const hours = progress?.hoursRequired ? `${formatHours(progress.hoursCompleted)} of ${formatHours(progress.hoursRequired)} done` : null;
  return (
    <>
      <dl>
        <Fact name="Birth date">
          {dateOfBirth ? fullDay(dateOfBirth) : (
            <span className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-status-warning-text">Missing</span>
              {onAdd && <Button variant="soft" aria-label="Add the birth date" className="-my-3 !font-semibold" onClick={onAdd}>Add</Button>}
            </span>
          )}
        </Fact>
        <Fact name="Permit">{learnerPermitNumber || <span className="text-tx-secondary">Not entered yet</span>}</Fact>
        {learnerPermitIssueDate && <Fact name="Issued">{fullDay(learnerPermitIssueDate)}</Fact>}
        {learnerPermitExpiration && (
          <Fact name={expired ? 'Expired' : 'Expires'}><span className={expired ? 'font-semibold text-status-warning-text' : ''}>{fullDay(learnerPermitExpiration)}</span></Fact>
        )}
        {hours && <Fact name="Hours">{hours}</Fact>}
      </dl>
      {parts.enrollments.failed && !parts.enrollments.data ? (
        <PartView part={parts.enrollments} what="The certificates">{() => null}</PartView>
      ) : (
        <PartView part={parts.certificates} what="The certificates" lines={1}>
          {(certificates) => {
            const those = (parts.enrollments.data ?? []).flatMap((e) => {
              const words = certificateWords(e, certificates[e.id]);
              return words ? [{ id: e.id, program: PROGRAM[e.programType], words }] : [];
            });
            return those.length > 0 && (
              <dl>
                {those.map(({ id, program, words }) => (
                  <Fact key={id} name="Certificate"><p>{words}</p><p className="text-tx-secondary">{program}</p></Fact>
                ))}
              </dl>
            );
          }}
        </PartView>
      )}
    </>
  );
};

// ---- Programs -----------------------------------------------------------------------

function programState(e: Enrollment, today: string): { state: string; why: string | null } {
  if (e.completed || e.status === 'completed') return { state: e.completionDate ? `Completed ${day(e.completionDate, today)}` : 'Completed', why: e.completionReason };
  const state = { active: 'Active', inactive: 'Inactive', suspended: 'Suspended', withdrawn: 'Withdrawn' }[e.status];
  return { state, why: e.status === 'withdrawn' ? e.withdrawnReason : null };
}

export const ProgramsPart: React.FC<PartProps & { onChoose?: () => void; onAdd?: () => void }> = ({ student, parts, today, onChoose, onAdd }) => (
  <>
    {needsTurning18Alert(student, today) && (
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl border border-status-warning-border bg-status-warning-bg px-3.5 py-2 text-status-warning-text">
        <p className="min-w-0 flex-1 basis-48 text-sm font-semibold">Turned 18 with hours still to book: keep them on hours, switch to lessons, or complete.</p>
        {onChoose && <Button variant="secondary" className="!text-tx-primary" onClick={onChoose}>Choose</Button>}
      </div>
    )}
    <PartView part={parts.enrollments} what="The programs" lines={2}>
      {(enrollments) =>
        enrollments.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Quiet>No program yet</Quiet>
            {onAdd && <Button variant="soft" aria-label="Add a program" className="!font-semibold" onClick={onAdd}>Add</Button>}
          </div>
        ) : (
          <ul className="divide-y divide-edge">
            {enrollments.map((e) => {
              const { state, why } = programState(e, today);
              const days = e.deDeliveryMode === 'classroom' ? e.classroomAttendance?.attendedCurriculumDays.length ?? 0 : null;
              const more = [
                e.programType === 'driver_education' && (e.deDeliveryMode === 'online' ? (student.deEnrollment?.id === e.id ? completedWords(student, 'de').title : 'Online class') : e.deDeliveryMode === 'classroom' && [student.deEnrollment?.id === e.id && student.deEnrollment.cohortName, `${days} of 4 class days`].filter(Boolean).join(', ')),
                e.enrollmentDate && `Since ${day(e.enrollmentDate, today)}`,
                why,
                e.externalDeCompleted && ['Driver education done elsewhere', e.externalDeProvider, e.externalDeCompletedDate && day(e.externalDeCompletedDate, today)].filter(Boolean).join(', '),
              ].filter((words): words is string => Boolean(words));
              return (
                <li key={e.id} className="py-2.5 text-sm leading-[19px] text-tx-secondary first:pt-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <Heading level={3} className="text-[15px] font-semibold leading-5 text-tx-primary">{programName(e)}</Heading>
                    <span className={state.startsWith('Completed') ? 'font-semibold text-status-success-text' : 'text-tx-primary'}>{state}</span>
                  </div>
                  {more.map((words) => <p key={words} className="break-words [overflow-wrap:anywhere]">{words}</p>)}
                </li>
              );
            })}
          </ul>
        )
      }
    </PartView>
  </>
);

// ---- Notes and History ----------------------------------------------------------------

export const NotesPart: React.FC<Pick<PartProps, 'student'>> = ({ student }) =>
  student.notes?.trim() ? <p className="whitespace-pre-line break-words py-1 text-[15px] leading-[21px] text-tx-primary [overflow-wrap:anywhere]">{student.notes}</p> : <Quiet>None</Quiet>;

export const HistoryPart: React.FC<PartProps & { timezone: string; canSeeMoney: boolean; canUndo: boolean }> = ({ student, parts, today, timezone, canSeeMoney, canUndo }) => {
  const by = (name?: string | null) => (name ? ` by ${name}` : '');
  const { closeOut } = student;
  const lines = [
    `Added ${agoWords(student.createdAt, today, timezone)}${by(student.createdByName)}`,
    `Last edited ${agoWords(student.updatedAt, today, timezone)}${by(student.updatedByName)}`,
    student.lastContactedAt && `Last contacted ${agoWords(student.lastContactedAt, today, timezone)}`,
    closeOut && `Dropped ${dayWords(closeOut.closedOnDate, today)}${by(closeOut.closedByName)}: ${getCloseOutReasonLabel(closeOut.reasonCode)}${closeOut.note ? `. ${closeOut.note}` : ''}`,
    student.archivedAt && `Archived ${agoWords(student.archivedAt, today, timezone)}`,
    student.archiveHeld && `Kept off the archive list${student.archiveHoldReason ? `: ${student.archiveHoldReason}` : ''}`,
  ].filter((line): line is string => Boolean(line));
  // Every entry there ever was, the removed ones too (§123).
  for (const entry of (parts.enrollments.data ?? []).flatMap((e) => e.otherSchoolHours ?? [])) {
    const what = `${hoursWords(entry.hours)} from ${entry.schoolName}`;
    const proof = `${proofOf(entry).word}, ${dayWords(entry.proofDate, today)}`;
    lines.push(`Added ${what} ${agoWords(entry.addedAt, today, timezone)}${by(entry.addedByName)}. ${proof}`);
    if (entry.removedAt) lines.push(`Removed ${what} ${agoWords(entry.removedAt, today, timezone)}${by(entry.removedByName)}. ${proof}`);
  }
  return (
    <>
      <ul>{lines.map((line, i) => <li key={i} className="break-words py-1 text-[15px] leading-5 text-tx-primary [overflow-wrap:anywhere]">{line}</li>)}</ul>
      {canSeeMoney && (
        <PartView part={parts.fees} what="The fees" lines={1}>
          {(fees) => {
            const settled = fees.filter((f) => f.status !== 'outstanding');
            return settled.length > 0 && (
              <div className="mt-2 border-t border-edge pt-3">
                <Heading level={3} className="pb-1.5 text-[15px] font-semibold text-tx-primary">Fees</Heading>
                <SettledFees history={settled} canUndo={canUndo} />
              </div>
            );
          }}
        </PartView>
      )}
    </>
  );
};
