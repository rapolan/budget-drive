// Hours from another school on the student's own page (docs/ARCHITECTURE.md §123), over a fake server.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { btw, change, enrollment, finish, hours, installSchool, lesson, minor, openAt, removeSchool, row, school, sent, setWidth, writes, type Row } from '@/test/studentsPage';
import { StudentPage } from './Student';
import { StudentsPage } from './Students';

vi.mock('@/contexts/AuthContext', async () => (await import('@/test/studentsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);
vi.mock('@/components/students/StudentModal', () => ({ StudentModal: () => null }));

const user = () => userEvent.setup();
const press = (el: HTMLElement) => user().click(el);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
let navigate: ReturnType<typeof useNavigate>;
const phoneBack = () => act(async () => navigate(-1));
const PageWithBack = () => {
  navigate = useNavigate();
  return <StudentPage />;
};
const pages = { '/students': StudentsPage, '/students/:id': PageWithBack };

const entry = (over: object = {}) => ({
  id: 'e-1', schoolName: 'Golden State Driving School', minutes: 120, hours: 2, proofDate: '2026-11-14', proofKind: 'transcript',
  addedAt: '2026-12-24T17:00:00.000Z', addedByName: 'Rob Owner', removedAt: null, removedByName: null, ...over,
});
/** 6 hours, lessons of 2: `lessons` of them here, and `elsewhere` hours from before. */
const withHours = (lessons: number, elsewhere: number, booked = 0) => {
  const own = hours(lessons * 2 + elsewhere, 6, lessons, { booked });
  return { ...own, progress: { ...own.progress, hoursElsewhere: elsewhere }, scheduledDrivingLessons: booked / 2 };
};
const mia = (over: object = {}) => row('Mia Minor', { ...minor, ...withHours(1, 2), ...over });
const ID = 's-mia-minor';
const ADD = 'POST /enrollments/btw-1/other-school-hours';
const REMOVE = 'POST /enrollments/btw-1/other-school-hours/e-1/remove';
const TITLE = 'Hours from another school';

const open = async (student: Row = mia()) => {
  school.rows = [student];
  openAt(pages, `/students/${student.id}`, ['/elsewhere', '/students']);
  await screen.findByRole('heading', { level: 1, name: student.fullName });
  await waitFor(() => expect(document.querySelector('.animate-pulse')).toBeNull());
};
const lessonsPart = () => screen.getByRole('region', { name: 'Lessons' });
const rows = () => within(lessonsPart()).getAllByRole('listitem').map((li) => li.textContent);
const addLink = () => screen.queryByRole('button', { name: 'Add hours from another school' });
const form = () => within(screen.getByRole('dialog', { name: TITLE }));
const type = (label: string, value: string) => fireEvent.change(form().getByLabelText(label), { target: { value } });
const fill = async () => {
  type('School', '  Golden State Driving School ');
  type('Date on the proof', '2026-11-14');
  await press(form().getByRole('radio', { name: 'Transcript' }));
  await press(form().getByRole('checkbox', { name: 'I have seen the proof and a copy is in our files' }));
};
const line = () => form().getByRole('status').textContent;

beforeEach(() => {
  installSchool();
  school.enrollments[ID] = [enrollment({ otherSchoolHours: [entry()] })];
  school.lessons[ID] = [lesson('2026-12-19', 'completed')];
});
afterEach(() => {
  cleanup();
  removeSchool();
});

describe('in Lessons', () => {
  it('stand above our own lessons, whose numbers stay ours; the link is the last row', async () => {
    await open();
    expect(rows()).toEqual([
      '2 hours at another schoolGolden State Driving School, Nov 14Transcript on fileRemove',
      expect.stringMatching(/^Sat, Dec 19, 9:00 AM/),
      '2Lesson 22 more hours to bookBook',
      'Add hours from another school',
    ]);
    // The green check is for what we taught.
    expect(within(within(lessonsPart()).getAllByRole('listitem')[0]).queryByRole('img', { name: 'Completed' })).toBeNull();
    expect(screen.getByTestId('lessons')).toHaveTextContent('1 lesson done here, 1 to go');
  });

  it.each([
    ['1 lesson and 2 hours', withHours(1, 2), '1 lesson done here, 1 to go'],
    ['none here', withHours(0, 2), 'No lessons here yet, 2 to go'],
    ['two here, done', { ...finish(), ...withHours(2, 2) }, '2 lessons done here, all hours done'],
    ['all of it elsewhere', { ...finish(), ...withHours(0, 6) }, 'No lessons here yet, all hours done'],
    ['without them, as always', btw(1, 3), '1 lesson done, 2 to go'],
    ['none, and none here', btw(0, 3), 'No lessons yet, 3 to go'],
  ])('the words: %s', async (_what, over, words) => {
    await open(mia(over));
    expect(screen.getByTestId('lessons').textContent!.replace(/\u00a0/g, ' ')).toBe(words);
  });

  it('two schools, another year, another proof, and one that was removed', async () => {
    school.enrollments[ID] = [
      enrollment({
        otherSchoolHours: [
          entry({ hours: 1.75, proofDate: '2025-11-14', proofKind: 'letter' }),
          entry({ id: 'e-2', schoolName: 'Gone School', removedAt: '2026-12-20T17:00:00.000Z', removedByName: 'Rob Owner' }),
          entry({ id: 'e-3', schoolName: 'Bay Drive', hours: 1, proofKind: 'other' }),
        ],
      }),
    ];
    await open();
    expect(rows().slice(0, 2)).toEqual([
      '1.75 hours at another schoolGolden State Driving School, Nov 14, 2025Letter on fileRemove',
      '1 hour at another schoolBay Drive, Nov 14Other proof on fileRemove',
    ]);
    expect(lessonsPart()).not.toHaveTextContent('Gone School');
  });

  it('without any lesson the link is there, and in All lessons too', async () => {
    school.enrollments[ID] = [enrollment()];
    school.lessons[ID] = [];
    await open(mia(btw(0, 3)));
    expect(rows()).toEqual(['1Lesson 16 more hours to bookBook', 'Add hours from another school']);
    cleanup();
    school.lessons[ID] = [lesson('2026-12-19', 'completed')];
    await open();
    await press(button('All lessons'));
    expect(rows().slice(-1)).toEqual(['Add hours from another school']);
  });

  it('on a phone inside the part that opens', async () => {
    setWidth(false);
    await open();
    expect(addLink()).toBeNull();
    await press(button(/^Lessons/));
    expect(addLink()).toBeInTheDocument();
    expect(lessonsPart()).toHaveTextContent('2 hours at another school');
  });

  it.each<[string, object]>([
    ['not counted in hours', btw(1, 3, 'lessons')],
    ['archived', { lifecycleStatus: 'archived', archivedAt: '2026-12-01T00:00:00Z', group: null }],
    ['completed', { lifecycleStatus: 'completed', activeEnrollment: { ...btw(1, 3).activeEnrollment, status: 'completed', completed: true }, group: null }],
    ['suspended', { activeEnrollment: { ...btw(1, 3).activeEnrollment, status: 'suspended' } }],
  ])('%s: what is there stays in sight, and nothing can be added', async (_what, over) => {
    await open(mia(over));
    expect(lessonsPart()).toHaveTextContent('2 hours at another schoolGolden State Driving School, Nov 14');
    expect(addLink()).toBeNull();
  });

  it('after the program is completed, or archived, an entry has no Remove', async () => {
    for (const over of [{ activeEnrollment: { ...btw(1, 3).activeEnrollment, status: 'completed', completed: true } }, { lifecycleStatus: 'archived', archivedAt: '2026-12-01T00:00:00Z', group: null }]) {
      await open(mia(over));
      expect(within(lessonsPart()).queryByRole('button', { name: /^Remove/ })).toBeNull();
      cleanup();
    }
  });

  it('a viewer sees them and has no buttons', async () => {
    school.role = 'viewer';
    await open();
    expect(lessonsPart()).toHaveTextContent('2 hours at another school');
    expect(within(lessonsPart()).queryByRole('button', { name: /Remove|Add hours/ })).toBeNull();
  });

  it('when they do not load, that is said: the hours above count them', async () => {
    school.fail[`GET /students/${ID}/enrollments`] = 500;
    await open();
    expect(lessonsPart()).toHaveTextContent("The hours from another school didn't load");
    expect(lessonsPart()).toHaveTextContent('Sat, Dec 19');
  });
});

describe('the form', () => {
  const start = async (student?: Row) => {
    await open(student);
    await press(addLink()!);
    return screen.getByRole('dialog', { name: TITLE });
  };

  it('how it opens: 2 hours, nothing chosen, nothing ticked, and whose it is', async () => {
    const sheet = await start();
    expect(sheet).toHaveTextContent(`${TITLE}Mia Minor`);
    expect(form().getByLabelText('Driving hours')).toHaveValue('2');
    expect(form().getByLabelText('Driving hours')).toHaveAccessibleDescription("Count 2 hours a day at most. Watching another driver doesn't count.");
    expect(form().getAllByRole('radio').map((r) => (r as HTMLInputElement).checked)).toEqual([false, false, false]);
    expect(form().getByRole('checkbox')).not.toBeChecked();
    expect(line()).toBe('6 of 6 hours after this. All hours done.');
    expect(form().getByRole('button', { name: 'Add 2 hours' })).toBeInTheDocument();
    // Nothing typed yet: it closes at once.
    await press(form().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the stepper, and what it leads to', async () => {
    await start(mia({ ...btw(1, 3) }));
    expect(line()).toBe('4 of 6 hours after this. 2 more to do.');
    await press(form().getByRole('button', { name: 'Half an hour less' }));
    expect(line()).toBe('3.5 of 6 hours after this. 2.5 more to do.');
    expect(form().getByRole('button', { name: 'Add 1.5 hours' })).toBeInTheDocument();
    for (let i = 0; i < 4; i += 1) await press(form().getByRole('button', { name: 'Half an hour less' }));
    expect(form().getByLabelText('Driving hours')).toHaveValue('0.5');
    type('Driving hours', '1.75');
    expect(line()).toBe('3.75 of 6 hours after this. 2.25 more to do.');
    type('Driving hours', '5');
    expect(line()).toBe('7 of 6 hours after this. All hours done.');
    type('Driving hours', '');
    expect(line()).toBe('');
    expect(form().getByRole('button', { name: 'Add hours' })).toBeInTheDocument();
  });

  it('sends what was filled in, and afterwards the page has the new hours', async () => {
    school.enrollments[ID] = [enrollment()];
    await start(mia(btw(1, 3)));
    await fill();
    school.after[ADD] = () => {
      change('Mia Minor', withHours(1, 2));
      school.enrollments[ID] = [enrollment({ otherSchoolHours: [entry()] })];
    };
    await press(form().getByRole('button', { name: 'Add 2 hours' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(ADD)).toEqual([{ schoolName: 'Golden State Driving School', hours: 2, proofDate: '2026-11-14', proofKind: 'transcript', proofSeen: true }]);
    expect(screen.getByTestId('lessons')).toHaveTextContent('1 lesson done here, 1 to go');
    expect(rows()[0]).toMatch(/^2 hours at another school/);
    expect(screen.getByText('2 hours added')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'History' })).toHaveTextContent('Added 2 hours from Golden State Driving School today by Rob Owner. Transcript, Nov 14');
  });

  it('nothing filled in: every box says what it needs, the first has the focus, and nothing is sent', async () => {
    await start();
    type('Driving hours', '0');
    await press(form().getByRole('button', { name: 'Add hours' }));
    expect(form().getAllByRole('alert').map((a) => a.textContent)).toEqual([
      "Enter the school's name.", 'The driving hours must be more than 0.', 'Enter the date on the proof.', 'Choose the proof.', 'Tick this when you have seen the proof and a copy is in your files.',
    ]);
    expect(form().getByLabelText('School')).toHaveFocus();
    expect(writes()).toEqual([]);
  });

  it.each([
    ['School', '   ', "Enter the school's name."],
    ['Driving hours', '-1', 'The driving hours must be more than 0.'],
    ['Driving hours', '200.25', 'The driving hours can be at most 200.'],
    ['Driving hours', '1.8', 'Enter quarter hours, for example 1.75.'],
    ['Driving hours', 'two', 'Enter the driving hours as a number.'],
    // The school's own day: Dec 24, 2026.
    ['Date on the proof', '2026-12-25', "The date on the proof can't be in the future."],
  ])('%s "%s": %s', async (label, value, words) => {
    await start();
    await fill();
    type(label, value);
    await press(form().getByRole('button', { name: /^Add/ }));
    expect(form().getByRole('alert')).toHaveTextContent(words);
    expect(form().getByLabelText(label)).toHaveAccessibleDescription(expect.stringContaining(words));
    expect(writes()).toEqual([]);
  });

  it("today's date on the proof is fine", async () => {
    await start();
    await fill();
    type('Date on the proof', '2026-12-24');
    await press(form().getByRole('button', { name: 'Add 2 hours' }));
    await waitFor(() => expect(sent(ADD)).toHaveLength(1));
  });

  it.each([
    ['These hours are already here.', null],
    ["The date on the proof can't be in the future.", 'Date on the proof'],
  ])('refused by the server: "%s", and what was typed stays', async (error, label) => {
    await start();
    await fill();
    school.fail[ADD] = 409;
    school.failWith = { error };
    await press(form().getByRole('button', { name: 'Add 2 hours' }));
    expect(await form().findByRole('alert')).toHaveTextContent(error);
    if (label) expect(form().getByLabelText(label)).toHaveFocus();
    expect(form().getByLabelText('School')).toHaveValue('  Golden State Driving School ');
  });

  it('a double tap saves once, and it does not close while it saves', async () => {
    await start();
    await fill();
    let release!: () => void;
    const until = new Promise<void>((done) => (release = done));
    school.holdWhen = (call) => (call === ADD ? until : undefined);
    const save = form().getByRole('button', { name: 'Add 2 hours' });
    act(() => {
      save.click();
      save.click();
    });
    await phoneBack();
    fireEvent.keyDown(screen.getByRole('dialog', { name: TITLE }), { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(ADD)).toHaveLength(1);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['Escape', async () => fireEvent.keyDown(screen.getByRole('dialog', { name: TITLE }), { key: 'Escape' })],
    ["the phone's Back", phoneBack],
    ['the X', () => press(form().getByRole('button', { name: 'Close' }))],
    ['a click beside it', () => press(screen.getByTestId('sheet-backdrop'))],
  ])('%s asks before typed work is lost', async (_what, leave) => {
    await start();
    type('School', 'Golden');
    await leave();
    await press(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Keep editing' }));
    expect(form().getByLabelText('School')).toHaveValue('Golden');
    await leave();
    await press(button('Leave'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Mia Minor' })).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });
});

describe('removing', () => {
  const ask = async (student?: Row) => {
    await open(student);
    await press(button('Remove 2 hours, Golden State Driving School, Nov 14'));
  };
  const question = () => screen.getByRole('dialog', { name: 'Remove these 2 hours?' });

  it("asks first, with the student's own numbers; Keep changes nothing", async () => {
    await ask();
    expect(question()).toHaveTextContent('Mia then has 2 of 6 hours.');
    await press(button('Keep'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await press(button(/^Remove 2 hours/));
    await phoneBack();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('1 hour, and past the goal', async () => {
    school.enrollments[ID] = [enrollment({ otherSchoolHours: [entry({ hours: 1 })] })];
    await open(mia({ ...finish(), ...withHours(3, 2) }));
    await press(button(/^Remove 1 hour/));
    expect(screen.getByRole('dialog', { name: 'Remove this 1 hour?' })).toHaveTextContent('Mia then has 7 of 6 hours.');
  });

  it('a double tap removes once, and afterwards the page has the hours without them', async () => {
    await ask();
    school.after[REMOVE] = () => {
      change('Mia Minor', withHours(1, 0));
      school.enrollments[ID] = [enrollment({ otherSchoolHours: [entry({ removedAt: '2026-12-24T17:10:00.000Z', removedByName: 'Sam Staff' })] })];
    };
    const yes = button('Remove');
    act(() => {
      yes.click();
      yes.click();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes()).toEqual([REMOVE]);
    expect(screen.getByTestId('lessons')).toHaveTextContent('1 lesson done, 2 to go');
    expect(lessonsPart()).not.toHaveTextContent('another schoolGolden');
    const history = screen.getByRole('region', { name: 'History' });
    expect(history).toHaveTextContent('Added 2 hours from Golden State Driving School today by Rob Owner. Transcript, Nov 14');
    expect(history).toHaveTextContent('Removed 2 hours from Golden State Driving School today by Sam Staff. Transcript, Nov 14');
  });

  it('what goes wrong is said in the question', async () => {
    await ask();
    school.fail[REMOVE] = 409;
    school.failWith = { error: 'These hours were already removed.' };
    await press(button('Remove'));
    expect(await within(question()).findByRole('alert')).toHaveTextContent('These hours were already removed.');
  });

  it('of an adult who is not counted in hours: no numbers to say', async () => {
    await ask(mia(btw(1, 3, 'lessons')));
    expect(question()).not.toHaveTextContent('then has');
  });
});
