import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager } from '@tanstack/react-query';
import { paymentsApi } from '@/api';
import { authApi } from '@/api/auth';
import { reloadPage } from '@/utils/reloadPage';
import {
  ANA, BEN, ELI, PEOPLE, device, haveSession, installFakes, openApp, removeFakes, server, signIn, signOut, signedIn, tokenFor,
  type Answer, type Call, type Person,
} from '@/test/lookApp';

// One browser, two people (docs/ARCHITECTURE.md section 101), in the running
// app over a fake server. "This tab" is the app on screen; another tab is what
// it does to localStorage, with or without the storage event.

vi.mock('@/utils/reloadPage', () => ({ reloadPage: vi.fn() }));

const MESSAGE = 'Someone else signed in on this browser';
const CONTINUE = 'Continue as the person now signed in';
const TODAY = '2026-08-17';
const NOW = {
  timezone: 'America/Los_Angeles', today: TODAY, tomorrow: '2026-08-18', currentTime: '12:00',
  weekStart: '2026-08-16', weekEnd: '2026-08-22', monthBoundaries: { start: '2026-08-01', end: '2026-08-31' },
};
const FAY: Person = { ...ELI, id: 'id-fay', email: 'fay@example.com', fullName: 'Fay Test', instructorId: 'instructor-id-fay' };

const student = (id: string, fullName: string) => ({
  id, fullName, email: `${id}@example.com`, status: 'active', zipCode: '90008', address: '555 Maple Ave, Los Angeles, CA 90008',
  dateOfBirth: '1990-01-01', createdAt: '2026-01-01T00:00:00Z', paymentSummary: { outstandingBalance: 100 }, enrollments: [],
});
const PRIVATE = 'Olive Private';
const OTHER_SCHOOL_STUDENT = 'Nora Newschool';

/** What each school holds, plus what the booking and certificate forms need. */
function schoolData(call: Call): Answer | undefined {
  const { url, method, school } = call;
  const one = school === 'school-1' ? student('s-1', PRIVATE) : student('s-2', OTHER_SCHOOL_STUDENT);
  if (method === 'GET' && url === '/students') return { data: [one] };
  // The Students page (§108); the forms still ask /students.
  if (url === '/students/overview')
    return {
      data: [{ ...one, lifecycleStatus: 'active', nextStep: null, attention: false, reason: null, nextLesson: null, group: 'track', scheduledLessons: 0, noShowAlert: null }],
      more: {
        pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
        counts: { lifecycle: { active: 1, dropped: 0, completed: 0, archived: 0 }, toBook: 0, toPay: 0, followUp: 0, groups: { next: 0, track: 1, quiet: 0 } },
      },
    };
  if (url === '/tenant/settings' && method === 'GET')
    return {
      data: {
        businessName: school === 'school-1' ? 'First School' : 'Second School', logoUrl: '', primaryColor: '#059669',
        onboardingCompletedAt: '2026-01-01T00:00:00Z', enableCertificates: true, tenantNow: NOW, defaultLessonCost: '150.00',
      },
    };
  if (url.endsWith('/date-presets'))
    return {
      data: {
        next2Weeks: { start: '2026-08-18', end: '2026-08-31' },
        thisMonth: { start: '2026-08-01', end: '2026-08-31' },
        nextMonth: { start: '2026-09-01', end: '2026-09-30' },
      },
    };
  if (url === '/availability/find-slots-ranked')
    return {
      data: [{
        date: '2026-08-20', startTime: '10:00', endTime: '12:00', startTimeLocal: '10:00', endTimeLocal: '12:00',
        instructorId: 'i-1', available: true, proximityScore: 100, instructorName: 'John Smith', instructorZip: '90008',
        comingFrom: 'home', outsideServiceArea: false,
      }],
    };
  if (url === '/certificates/worklist')
    return {
      data: [{
        enrollmentId: 'e-1', studentId: 's-1', studentName: PRIVATE, completedAt: '2026-08-01',
        suggestedInstructorId: 'i-1', suggestedInstructorName: 'John Smith',
      }],
    };
  if (url === '/certificates/counts') return { data: { issued: 0, void: 0 } };
  if (url === '/instructors/me')
    return { data: { id: `instructor-${call.who}`, fullName: call.who === ELI.id ? 'Eli Record' : 'Fay Record', email: 'x@example.com', phone: '5550001111' } };
  return undefined;
}

/** Another tab signs someone in. `event: false`: this tab isn't told. */
async function signsInElsewhere(p: Person, { school = 'school-1', version = 1, event = true } = {}) {
  haveSession(p, school, version);
  if (event) await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'auth_token' })));
}
const stored = () => localStorage.getItem('auth_token');
const settle = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
const writes = () => server.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`);
const sentAs = (p: Person) => server.calls.filter((c) => c.who === p.id).map((c) => `${c.method} ${c.url}`);

function gate() {
  let open!: () => void;
  const after = new Promise<void>((r) => (open = r));
  return { after, open };
}

/** Everything a person could read on the page, at every change of it. */
function watchScreen() {
  const seen: string[] = [document.body.innerHTML + document.title];
  const observer = new MutationObserver(() => seen.push(document.body.innerHTML + document.title));
  observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  return { everShowed: (text: string) => seen.some((s) => s.includes(text)), stop: () => observer.disconnect() };
}

async function expectOnlyTheMessage() {
  const box = await screen.findByRole('alertdialog', { name: MESSAGE });
  const buttons = screen.getAllByRole('button', { hidden: true });
  expect(buttons).toHaveLength(1);
  expect(buttons[0]).toHaveAccessibleName(CONTINUE);
  expect(buttons[0]).toHaveFocus();
  expect(box).toHaveAttribute('aria-modal', 'true');
  // Nothing of the page is left, seen or unseen, and no one is named.
  for (const role of ['link', 'textbox', 'heading', 'navigation'] as const)
    expect(screen.queryAllByRole(role, { hidden: true }).filter((el) => el.textContent !== MESSAGE)).toEqual([]);
  for (const text of [PRIVATE, 'First School', ...PEOPLE.flatMap((p) => [p.fullName, p.email])])
    expect(document.documentElement.textContent).not.toContain(text);
}

beforeEach(() => {
  localStorage.clear();
  installFakes();
  server.answer = schoolData;
  vi.mocked(reloadPage).mockClear();
  if (!PEOPLE.includes(FAY)) PEOPLE.push(FAY);
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  removeFakes();
  vi.restoreAllMocks();
});

const click = (el: HTMLElement) => userEvent.setup().click(el);

const forms = {
  payment: {
    path: '/',
    request: 'POST /payments',
    async fill() {
      await click(await screen.findByRole('button', { name: 'Take a payment' }));
      await screen.findByRole('option', { name: new RegExp(PRIVATE) });
      const picker = screen.getByRole('option', { name: new RegExp(PRIVATE) }).closest('select')!;
      fireEvent.change(picker, { target: { value: 's-1' } });
      const form = picker.closest('form')!;
      const amount = form.querySelector<HTMLInputElement>('input.text-5xl')!;
      fireEvent.change(amount, { target: { value: '80' } });
      await click(within(within(form).getByRole('group', { name: 'Payment method' })).getByRole('button', { name: /cash/i }));
      return form.querySelector<HTMLElement>('button[type="submit"]') ?? screen.getByRole('button', { name: /^record/i });
    },
  },
  booking: {
    path: '/',
    request: 'POST /lessons',
    async fill() {
      await click((await screen.findAllByRole('button', { name: 'Book a lesson' }))[0]);
      const search = await screen.findByPlaceholderText(/search/i);
      await click(search);
      await userEvent.setup().type(search, 'Olive');
      await click((await screen.findAllByText(PRIVATE)).slice(-1)[0]);
      const find = await screen.findByRole('button', { name: /find available instructors/i });
      await waitFor(() => expect(find).toBeEnabled());
      await click(find);
      await click(await screen.findByText('John Smith'));
      await click(await screen.findByText(/10:00 AM - 12:00 PM/i));
      return screen.findByRole('button', { name: /confirm booking/i });
    },
  },
  certificate: {
    path: '/certificates',
    request: 'POST /enrollments/e-1/certificate',
    async fill() {
      await click((await screen.findAllByRole('button', { name: /record certificate/i }))[0]);
      fireEvent.change(screen.getByLabelText(/serial number/i), { target: { value: 'CS7218767' } });
      return screen.getByRole('button', { name: /^record$/i });
    },
  },
};
type FormName = keyof typeof forms;

describe('someone else signs in from another tab', () => {
  // The tests below prove a request is NOT sent; this proves the forms do send it.
  it.each(Object.keys(forms) as FormName[])('with nobody else, the %s is sent as the person on screen', async (name) => {
    haveSession(ANA);
    openApp(forms[name].path);
    await click(await forms[name].fill());
    await waitFor(() => expect(sentAs(ANA)).toContain(forms[name].request));
  });

  describe.each([true, false])('told by a storage event: %s', (event) => {
    it.each(Object.keys(forms) as FormName[])('the %s is never sent, and the message covers the page', async (name) => {
      haveSession(ANA);
      openApp(forms[name].path);
      const submit = await forms[name].fill();
      server.calls.length = 0;

      await signsInElsewhere(BEN, { event });
      if (event) expect(submit).not.toBeInTheDocument();
      else await click(submit);
      await settle();

      expect(writes()).toEqual([]);
      expect(sentAs(BEN)).toEqual([]);
      await expectOnlyTheMessage();
    });
  });

  it.each([
    ['More', true, 'More'],
    ['the account menu', true, 'Account menu'],
    ['the phone sheet', false, 'Account menu'],
    ['the booking form from the bar', false, 'Book'],
  ])('with %s open, the message still replaces the whole page', async (_what, wide, button) => {
    device.wide = wide;
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    await click(screen.getByRole('button', { name: button }));
    await signsInElsewhere(BEN);
    await expectOnlyTheMessage();
    expect(screen.queryAllByRole('menu')).toEqual([]);
    expect(screen.queryAllByRole('dialog')).toEqual([]);
  });

  it('Continue reloads the page as the person now signed in, on their own first page', async () => {
    haveSession(ANA);
    openApp('/students');
    await screen.findAllByText(PRIVATE);
    await signsInElsewhere(BEN);
    await click(await screen.findByRole('button', { name: CONTINUE }));

    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/');
    expect(window.history.state).toBeNull();
    cleanup();
    openApp(window.location.pathname);
    await signedIn(BEN);
    expect(stored()).toBe(tokenFor(BEN));
    expect(screen.queryByTitle(ANA.fullName)).not.toBeInTheDocument();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });

  it.each(['focus', 'pageshow', 'visibilitychange'])('is noticed on %s alone', async (type) => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    await signsInElsewhere(BEN, { event: false });
    await act(async () => void (type === 'visibilitychange' ? document : window).dispatchEvent(new Event(type)));
    await expectOnlyTheMessage();
    expect(sentAs(BEN)).toEqual([]);
  });

  it('is noticed when an answer comes back, so the answer is not used', async () => {
    const hold = gate();
    haveSession(ANA);
    server.answer = (c) => (c.url === '/students/overview' ? { ...schoolData(c), after: hold.after } : schoolData(c));
    openApp('/students');
    await signedIn(ANA);
    await waitFor(() => expect(sentAs(ANA)).toContain('GET /students/overview'));
    await signsInElsewhere(BEN, { event: false });
    const screenLog = watchScreen();
    await act(async () => hold.open());
    await expectOnlyTheMessage();
    screenLog.stop();
    expect(screenLog.everShowed(PRIVATE)).toBe(false);
  });

  it('the message stays if the first person comes back in the other tab', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    await signsInElsewhere(BEN);
    await signsInElsewhere(ANA, { version: 2 });
    await expectOnlyTheMessage();
  });

  it('the same person at a different school counts as a change', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    server.calls.length = 0;
    await signsInElsewhere(ANA, { school: 'school-2' });
    await expectOnlyTheMessage();
    expect(server.calls).toEqual([]);
  });

  it('signing out from the old tab neither signs out nor forgets the new person', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    await click(screen.getByRole('button', { name: 'Account menu' }));
    await signsInElsewhere(BEN, { event: false });
    // The sign-out request is held back, so the app finishes signing out at its
    // 5-second limit. That has to happen here: left running, it ends the session
    // of whichever test is on screen by then.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Log out' }));
      await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
    } finally {
      vi.useRealTimers();
    }
    await expectOnlyTheMessage();
    expect(writes()).toEqual([]);
    expect(stored()).toBe(tokenFor(BEN));
    expect(localStorage.getItem('tenant_id')).toBe('school-1');
  });
});

describe('the same person in another tab interrupts nothing', () => {
  it.each(['signing in again', 'changing their password'])('%s: work in progress is kept and sent with the new token', async () => {
    haveSession(ANA);
    openApp('/');
    const submit = await forms.payment.fill();
    await signsInElsewhere(ANA, { version: 2 });
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(submit).toBeInTheDocument();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    await click(submit);
    await waitFor(() => expect(sentAs(ANA)).toContain('POST /payments'));
    expect(server.calls.find((c) => c.url === '/payments' && c.method === 'POST')!.token).toBe(tokenFor(ANA, 'school-1', 2));
  });

  it('a request refused because its token was just replaced is sent once more with the new one', async () => {
    const hold = gate();
    haveSession(ANA);
    server.answer = (c) =>
      c.url !== '/students/overview' ? schoolData(c)
      : c.token === tokenFor(ANA) ? { status: 401, error: 'Session expired', after: hold.after }
      : schoolData(c);
    openApp('/students');
    await waitFor(() => expect(sentAs(ANA)).toContain('GET /students/overview'));
    await signsInElsewhere(ANA, { version: 2 });
    await act(async () => hold.open());
    expect((await screen.findAllByText(PRIVATE)).length).toBeGreaterThan(0);
    expect(stored()).toBe(tokenFor(ANA, 'school-1', 2));
  });

  it('refused again with the new token, it is not repeated for ever', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    let n = 1;
    server.answer = (c) => {
      if (c.url !== '/payments' || c.method !== 'POST') return schoolData(c);
      haveSession(ANA, 'school-1', ++n);
      return { status: 401, error: 'Session expired' };
    };
    await expect(paymentsApi.create({} as never)).rejects.toBeDefined();
    expect(sentAs(ANA).filter((r) => r === 'POST /payments')).toHaveLength(2);
    expect(stored()).toBe(tokenFor(ANA, 'school-1', n));
  });
});

describe('a session removed or refused', () => {
  it('removed in another tab: this tab signs out with the usual notice', async () => {
    haveSession(ANA);
    openApp('/students');
    await screen.findAllByText(PRIVATE);
    localStorage.clear();
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: null })));
    expect(await screen.findByText('Your session ended. Please sign in again.')).toBeInTheDocument();
    expect(screen.queryByText(PRIVATE)).not.toBeInTheDocument();
  });

  it('removed with no event: the next request is not sent, and the tab signs out', async () => {
    haveSession(ANA);
    openApp('/');
    const submit = await forms.payment.fill();
    server.calls.length = 0;
    localStorage.clear();
    await click(submit);
    expect(await screen.findByText('Your session ended. Please sign in again.')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it("the last person's late 401 does not remove the new person's session", async () => {
    const hold = gate();
    haveSession(ANA);
    server.answer = (c) => (c.url === '/students/overview' ? { status: 401, error: 'Session expired', after: hold.after } : schoolData(c));
    openApp('/students');
    await waitFor(() => expect(sentAs(ANA)).toContain('GET /students/overview'));
    await signsInElsewhere(BEN, { event: false });
    await act(async () => hold.open());
    await settle();
    expect(stored()).toBe(tokenFor(BEN));
    expect(localStorage.getItem('tenant_id')).toBe('school-1');
    await expectOnlyTheMessage();
  });

  it('a wrong password on the sign-in page does not sign out the person in another tab', async () => {
    openApp('/login');
    await screen.findByRole('button', { name: 'Sign In' });
    await signsInElsewhere(BEN);
    server.answer = (c) => (c.url === '/auth/login' ? { status: 401, error: 'Invalid email or password' } : schoolData(c));
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: ANA.email } });
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: 'wrong' } });
    await click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(stored()).toBe(tokenFor(BEN));
    expect(server.calls.find((c) => c.url === '/auth/login')!.token).toBeNull();
  });

  it.each([
    ['a wrong current password', { status: 401, error: 'Current password is incorrect' }],
    ['a changed password', { data: { token: tokenFor(ANA, 'school-1', 2) } }],
  ])("change-password answered with %s does not put the old person's session over the new one", async (_, answer) => {
    const hold = gate();
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    server.answer = (c) => (c.url === '/auth/change-password' ? { ...answer, after: hold.after } : schoolData(c));
    void authApi.changePassword('old-one', 'new-one').catch(() => undefined);
    await waitFor(() => expect(sentAs(ANA)).toContain('POST /auth/change-password'));
    await signsInElsewhere(BEN, { event: false });
    await act(async () => hold.open());
    await settle();
    expect(stored()).toBe(tokenFor(BEN));
  });
});

describe('sign-out, then someone else signs in on the same tab with no reload', () => {
  const answers = {
    'while it is loading': (): Answer => ({ data: [], after: new Promise(() => undefined) }),
    'when it is refused': (): Answer => ({ status: 403, error: 'Not allowed' }),
    'when it is answered': () => undefined,
  };
  type When = keyof typeof answers;
  const cases = Object.keys(answers) as When[];
  /** The next person's own requests, all but the sign-in check. */
  const answerNext = (p: Person, when: When) => {
    server.answer = (c) => (c.who === p.id && c.url !== '/auth/me' ? answers[when]() ?? schoolData(c) : schoolData(c));
  };

  it.each(cases)("owner then instructor: no owner data at any moment, %s", async (when) => {
    openApp('/students');
    await signIn(ANA);
    await screen.findAllByText(PRIVATE);
    await signOut();
    const log = watchScreen();
    answerNext(ELI, when);
    await signIn(ELI);
    await settle(1300); // past React Query's one retry
    log.stop();
    for (const text of [PRIVATE, ANA.fullName, ANA.email]) expect(log.everShowed(text)).toBe(false);
    if (when !== 'when it is answered') expect(log.everShowed('First School')).toBe(false);
  });

  it.each(cases)("owner then another school's staff on the same page, %s", async (when) => {
    server.schoolOf[BEN.id] = 'school-2';
    openApp('/students');
    await signIn(ANA);
    await screen.findAllByText(PRIVATE);
    await signOut();
    const log = watchScreen();
    answerNext(BEN, when);
    await signIn(BEN);
    await click((await screen.findAllByRole('link', { name: 'Students' }))[0]);
    await settle(1300);
    log.stop();
    for (const text of [PRIVATE, ANA.fullName, 'First School']) expect(log.everShowed(text)).toBe(false);
    if (when === 'when it is answered') expect(log.everShowed(OTHER_SCHOOL_STUDENT)).toBe(true);
  });

  it.each(cases)("instructor then instructor: the last one's own record is gone, %s", async (when) => {
    openApp('/my/profile');
    await signIn(ELI);
    await click((await screen.findAllByRole('link', { name: /profile/i }))[0]);
    await waitFor(() => expect(sentAs(ELI)).toContain('GET /instructors/me'));
    await screen.findAllByText(/Eli Record/);
    await signOut();
    const log = watchScreen();
    answerNext(FAY, when);
    await signIn(FAY);
    await click((await screen.findAllByRole('link', { name: /profile/i }))[0]);
    await settle(1300);
    log.stop();
    expect(log.everShowed('Eli Record')).toBe(false);
  });

  it('the same after an ended session', async () => {
    haveSession(ANA);
    openApp('/students');
    await screen.findAllByText(PRIVATE);
    server.answer = (c) => (c.who === ANA.id ? { status: 401, error: 'Session expired' } : schoolData(c));
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await screen.findByText('Your session ended. Please sign in again.');
    server.schoolOf[BEN.id] = 'school-2';
    answerNext(BEN, 'when it is refused');
    const log = watchScreen();
    await signIn(BEN);
    await click((await screen.findAllByRole('link', { name: 'Students' }))[0]);
    await settle(1300);
    log.stop();
    expect(log.everShowed(PRIVATE)).toBe(false);
  });

  it("an answer that arrives late for the last person is not the next person's", async () => {
    const hold = gate();
    server.schoolOf[BEN.id] = 'school-2';
    server.answer = (c) =>
      c.url !== '/students/overview' ? schoolData(c)
      : c.who === ANA.id ? { ...schoolData(c), after: hold.after }
      : { status: 403 };
    openApp('/students');
    await signIn(ANA);
    await waitFor(() => expect(sentAs(ANA)).toContain('GET /students/overview'));
    await signOut();
    const log = watchScreen();
    await signIn(BEN);
    await click((await screen.findAllByRole('link', { name: 'Students' }))[0]);
    await waitFor(() => expect(sentAs(BEN)).toContain('GET /students/overview'));
    await act(async () => hold.open());
    await settle();
    log.stop();
    expect(log.everShowed(PRIVATE)).toBe(false);
  });

  it("what follows the last person's late answer is not sent as the next person", async () => {
    const hold = gate();
    openApp('/profile');
    await signIn(ANA);
    server.answer = (c) => (c.url === '/payments' && c.method === 'POST' ? { data: { id: 'p-1' }, after: hold.after } : schoolData(c));
    const next = vi.fn();
    void paymentsApi.create({} as never).then(next, next);
    await waitFor(() => expect(sentAs(ANA)).toContain('POST /payments'));
    await signOut();
    await signIn(BEN);
    await act(async () => hold.open());
    await settle();
    expect(next).not.toHaveBeenCalled();
  });

  it('a save made while offline is not sent later as the next person', async () => {
    haveSession(ANA);
    openApp('/');
    const submit = await forms.payment.fill();
    onlineManager.setOnline(false);
    await click(submit);
    server.answer = (c) => (c.who === ANA.id ? { status: 401, error: 'Session expired' } : schoolData(c));
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await screen.findByRole('button', { name: 'Sign In' });
    server.answer = schoolData;
    await signIn(BEN);
    await act(async () => onlineManager.setOnline(true));
    await settle();
    expect(writes()).not.toContain('POST /payments');
  });

  it("the next person starts on their own first page, and the last person still returns to theirs", async () => {
    const endSession = async () => {
      server.answer = (c) => (c.url === '/tenant/settings' ? { status: 401, error: 'Session expired' } : schoolData(c));
      await act(async () => void window.dispatchEvent(new Event('focus')));
      await screen.findByRole('button', { name: 'Sign In' });
      server.answer = schoolData;
    };
    haveSession(ANA);
    openApp('/students');
    await screen.findAllByText(PRIVATE);
    await endSession();
    await signIn(ANA);
    expect(window.location.pathname).toBe('/students');
    await endSession();
    await signIn(BEN);
    expect(window.location.pathname).toBe('/');
  });

  it("this tab's saved filters go with the last person; the same person keeps them", async () => {
    openApp('/profile');
    await signIn(ANA);
    sessionStorage.setItem('lessons-calendar-instructor-filter', 'i-1');
    await signOut();
    await signIn(ANA);
    expect(sessionStorage.getItem('lessons-calendar-instructor-filter')).toBe('i-1');
    await signOut();
    await signIn(BEN);
    expect(sessionStorage.getItem('lessons-calendar-instructor-filter')).toBeNull();
  });

  it('and they go when the person changed while the page was closed or reloading', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    sessionStorage.setItem('lessons-calendar-instructor-filter', 'i-1');
    cleanup();
    haveSession(BEN);
    openApp('/profile');
    await signedIn(BEN);
    expect(sessionStorage.getItem('lessons-calendar-instructor-filter')).toBeNull();
  });

  it("the browser tab's title drops the last school's name", async () => {
    openApp('/profile');
    await signIn(ANA);
    await waitFor(() => expect(document.title).toContain('First School'));
    await signOut();
    expect(document.title).not.toContain('First School');
  });
});

describe('ways in and out still work', () => {
  it('sign-in: loads the person and sends their token', async () => {
    openApp('/profile');
    await signIn(BEN);
    expect(window.location.pathname).toBe('/profile');
    expect(sentAs(BEN)).toContain('GET /auth/me');
  });

  it.each([false, true])('sign-up (while someone is signed in: %s) opens the new school as its owner', async (already) => {
    const CAT = PEOPLE.find((p) => p.id === 'id-cat')!;
    if (already) haveSession(BEN);
    server.answer = (c) =>
      c.url === '/signup/validate-code' ? { data: { valid: true } }
      : c.url === '/signup' ? { data: { token: tokenFor(CAT, 'school-9'), tenantId: 'school-9' } }
      : schoolData(c);
    if (already) {
      openApp('/profile');
      await signedIn(BEN);
      window.history.pushState({}, '', `/signup#code=${already}`);
      await act(async () => void window.dispatchEvent(new PopStateEvent('popstate')));
    } else openApp(`/signup#code=${already}`);
    await waitFor(() => expect(writes()).toContain('POST /signup/validate-code'));
    await settle();
    const fields = document.querySelectorAll<HTMLInputElement>('form input:not([type="checkbox"])');
    ['New School', 'Cat Test', 'cat@example.com', 'long-enough', 'long-enough'].forEach((value, i) =>
      fireEvent.change(fields[i], { target: { value } }));
    await click(document.querySelector<HTMLElement>('input[type="checkbox"]')!);
    await click(document.querySelector<HTMLElement>('button[type="submit"]')!);
    await waitFor(() => expect(sentAs(CAT)).toContain('GET /auth/me'));
    await signedIn(CAT);
    expect(stored()).toBe(tokenFor(CAT, 'school-9'));
    expect(server.calls.find((c) => c.url === '/signup')!.token).toBeNull();
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });

  it('a new person accepts an invite with nobody signed in', async () => {
    server.answer = (c) =>
      c.url === '/auth/invite-info' ? { data: { email: 'new@example.com', fullName: 'New One', existingAccount: false } } : schoolData(c);
    openApp('/accept-invite?token=abc');
    await screen.findByDisplayValue('New One');
    document.querySelectorAll('input[type="password"]').forEach((el) => fireEvent.change(el, { target: { value: 'long-enough' } }));
    await click(document.querySelector<HTMLElement>('button[type="submit"]')!);
    await waitFor(() => expect(writes()).toContain('POST /auth/accept-invite'));
  });

  it('an existing account signs in and joins with their own token', async () => {
    server.answer = (c) =>
      c.url === '/auth/invite-info' ? { data: { email: BEN.email, fullName: null, existingAccount: true } } : schoolData(c);
    openApp('/accept-invite?token=abc');
    await click(await screen.findByRole('button', { name: 'Sign in to join' }));
    fireEvent.change(await screen.findByLabelText(/email/i), { target: { value: BEN.email } });
    fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: 'x' } });
    await click(screen.getByRole('button', { name: 'Sign In' }));
    await click(await screen.findByRole('button', { name: /join/i }));
    await waitFor(() => expect(sentAs(BEN)).toContain('POST /auth/accept-invite'));
    expect(window.location.search).toBe('?token=abc');
  });

  it('an invite is not accepted as the person who signed in elsewhere', async () => {
    haveSession(ANA);
    server.answer = (c) =>
      c.url === '/auth/invite-info' ? { data: { email: ANA.email, fullName: null, existingAccount: true } } : schoolData(c);
    openApp('/accept-invite?token=abc');
    const join = await screen.findByRole('button', { name: /join/i });
    await signsInElsewhere(BEN, { event: false });
    await click(join);
    await expectOnlyTheMessage();
    expect(writes()).toEqual([]);
  });

  it('after a password reset signs someone out, they sign in again and stay in', async () => {
    haveSession(BEN);
    server.answer = (c) => (c.token === tokenFor(BEN) && c.url !== '/auth/login' ? { status: 401, error: 'Session expired' } : schoolData(c));
    openApp('/profile');
    await screen.findByText('Your session ended. Please sign in again.');
    expect(stored()).toBeNull();
    server.answer = schoolData;
    await signIn(BEN);
    expect(window.location.pathname).toBe('/profile');
  });

  it('changing your own password keeps this tab signed in with the new token', async () => {
    haveSession(ANA);
    openApp('/profile');
    await signedIn(ANA);
    const fresh = tokenFor(ANA, 'school-1', 2);
    server.answer = (c) => (c.url === '/auth/change-password' ? { data: { token: fresh } } : schoolData(c));
    await act(async () => void (await authApi.changePassword('old-one', 'new-one')));
    expect(stored()).toBe(fresh);
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await settle();
    expect(server.calls.slice(-1)[0].token).toBe(fresh);
    await signedIn(ANA);
  });

  it('a browser that blocks storage still opens the public pages', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    openApp('/terms');
    expect((await screen.findAllByText(/terms of service/i)).length).toBeGreaterThan(0);
  });

  it('coming back from Google Calendar keeps the instructor signed in and shows the result', async () => {
    haveSession(ELI);
    openApp('/my/profile');
    await signedIn(ELI);
    cleanup(); // the browser leaves for Google, then comes back
    openApp('/my/profile?googleCalendar=denied');
    expect(await screen.findByText(/Google sign-in was cancelled/)).toBeInTheDocument();
    expect(sentAs(ELI)).toContain(`GET /google-calendar/status/${ELI.instructorId}`);
  });
});
