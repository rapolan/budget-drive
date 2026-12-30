import React from 'react';
import { ActionMenu } from '@/components/common';
import { callItems } from '@/components/instructors/today/menuItems';
import { ROW_PILL, SOFT_LINK } from '@/components/instructors/today/softLink';
import type { InstructorStudent } from '@/types';
import { callsFor } from '@/utils/instructorDay';
import { contactOf } from '@/utils/instructorStudents';
import { digits } from '@/utils/people';

/** Call one number. `name` is said to a screen reader after what the button says. */
export const CallLink: React.FC<{ phone: string; name: string; children?: React.ReactNode }> = ({ phone, name, children = 'Call' }) => (
  <a className={`${SOFT_LINK} ${ROW_PILL}`} href={`tel:${digits(phone)}`} aria-label={`${children} ${name}`}>
    {children}
  </a>
);

/** The Call of a student in the list, by Today's rule: an adult directly, under 18 the student or the guardian, no number no button. */
export const CallStudent: React.FC<{ student: InstructorStudent }> = ({ student }) => {
  const contact = contactOf(student);
  const calls = callsFor(contact);
  if (calls.length === 0) return null;
  if (calls.length === 1) {
    const [{ key, name, phone }] = calls;
    // Whose number it is has to be on the button when it isn't the student's.
    return key === 'student' ? <CallLink phone={phone} name={student.fullName} /> : <CallLink phone={phone} name={name}>Call guardian</CallLink>;
  }
  return (
    <ActionMenu label={`Call, ${calls.map((call) => call.name).join(' or ')}`} variant="soft" className={ROW_PILL} items={callItems(contact)}>
      Call
    </ActionMenu>
  );
};
