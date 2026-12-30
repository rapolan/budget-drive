import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { startTabSession } from '@/api/tabSession';
import { installIndexCss } from '@/test/cssTokens';
import {
  ANA, BEN, PEOPLE, device, haveSession, installFakes, lookKey, openApp, pressThemeButton,
  removeFakes, saveLook, savedLook, server, shown, signIn, signOut, signedIn, tokenFor,
} from '@/test/lookApp';

// "My look" (docs/ARCHITECTURE.md section 100) in the running app: each person
// picks light/dark and a color for themselves, in this browser only.

const BLUE = '#3B82F6';
const EMERALD = '#059669'; // the fake school's color
const VIOLET = '#7C3AED';
const YELLOW = '#FACC15';

let uninstall: () => void;
beforeEach(() => {
  localStorage.clear();
  uninstall = installIndexCss();
  installFakes();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  removeFakes();
  uninstall();
});

const radio = (name: string | RegExp) => screen.getByRole('radio', { name });
const pick = (name: string | RegExp) => userEvent.setup().click(radio(name));
const settingsLoads = () => server.requests.filter((r) => r === 'GET /tenant/settings').length;
/** The window gets focus, and the settings it asks for arrive. */
async function focusRefresh() {
  const before = settingsLoads();
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(settingsLoads()).toBeGreaterThan(before));
  await act(async () => new Promise((r) => setTimeout(r, 20)));
}

describe('two people on one browser', () => {
  it('each gets their own mode and color back after signing out and in, without a reload', async () => {
    saveLook(ANA, { mode: 'dark', color: VIOLET });
    saveLook(BEN, { mode: 'light', color: YELLOW });
    openApp();
    await signIn(ANA);
    await waitFor(() => expect(shown()).toEqual({ theme: 'dark', color: VIOLET }));
    await signOut();
    await signIn(BEN);
    await waitFor(() => expect(shown()).toEqual({ theme: 'light', color: YELLOW }));
    await signOut();
    await signIn(ANA);
    await waitFor(() => expect(shown()).toEqual({ theme: 'dark', color: VIOLET }));
  });

  it("the account menu's light/dark choice belongs to the person who pressed it", async () => {
    openApp();
    await signIn(ANA);
    await pressThemeButton();
    expect(shown().theme).toBe('dark');
    await signOut();
    await signIn(BEN);
    expect(shown().theme).toBe('light');
  });

  it('going straight from one person to another, with no sign-out between, carries nothing over', async () => {
    saveLook(ANA, { mode: 'dark', color: VIOLET });
    haveSession(ANA);
    openApp();
    await signedIn(ANA);
    await waitFor(() => expect(shown()).toEqual({ theme: 'dark', color: VIOLET }));
    // Signing up while signed in does this: the next sign-in check is someone else's.
    server.schoolColor = YELLOW;
    startTabSession(tokenFor(BEN), 'school-1');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save changes' }));
    await signedIn(BEN);
    await waitFor(() => expect(shown()).toEqual({ theme: 'light', color: YELLOW }));
  });

  it("the last person's late settings answer does not color the sign-in page", async () => {
    openApp();
    await signIn(ANA);
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    let release = () => {};
    server.holdSettings = new Promise((r) => (release = r));
    act(() => void window.dispatchEvent(new Event('focus')));
    await signOut();
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(shown().color).toBe(BLUE);
  });
});

describe('nothing saved', () => {
  it.each([[true, 'dark'], [false, 'light']])('device dark: %s - gets the device mode and the school color', async (dark, theme) => {
    device.dark = dark;
    haveSession(BEN);
    openApp();
    await signedIn(BEN);
    await waitFor(() => expect(shown()).toEqual({ theme, color: EMERALD }));
    expect(localStorage.getItem(lookKey(BEN))).toBeNull(); // a default is never written as a choice
    expect(localStorage.getItem('theme')).toBeNull();
  });
});

describe('the school color and a personal color', () => {
  it('a settings refresh (focus and every 5 minutes) does not overwrite a personal color', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    saveLook(BEN, { mode: 'light', color: VIOLET });
    haveSession(BEN);
    openApp();
    await signedIn(BEN);
    await focusRefresh();
    expect(shown().color).toBe(VIOLET);
    const before = settingsLoads();
    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000);
    });
    await waitFor(() => expect(settingsLoads()).toBeGreaterThan(before));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(shown().color).toBe(VIOLET);
  });

  it('a new school color reaches people on School color, not people with their own', async () => {
    haveSession(BEN);
    openApp();
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    server.schoolColor = YELLOW;
    await focusRefresh();
    expect(shown().color).toBe(YELLOW);

    await pick('Violet');
    server.schoolColor = '#DC2626';
    await focusRefresh();
    expect(shown().color).toBe(VIOLET);

    await pick(/^School color/);
    expect(shown().color).toBe('#DC2626');
  });

  it('School color follows the school even when a preset is the same color; the preset does not', async () => {
    haveSession(BEN);
    openApp();
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    expect(radio(/^School color/)).toBeChecked();
    expect(radio('Emerald')).not.toBeChecked();
    await pick('Emerald');
    expect(radio('Emerald')).toBeChecked();
    expect(radio(/^School color/)).not.toBeChecked();
    server.schoolColor = YELLOW;
    await focusRefresh();
    expect(shown().color).toBe(EMERALD);
  });
});

describe('Match my device', () => {
  it('follows the device live; Light and Dark ignore it', async () => {
    haveSession(BEN);
    openApp();
    await signedIn(BEN);
    await device.set(true);
    expect(shown().theme).toBe('dark');
    expect(screen.getByText('Your device is using dark right now.')).toBeInTheDocument();
    await device.set(false);
    expect(shown().theme).toBe('light');
    expect(screen.getByText('Your device is using light right now.')).toBeInTheDocument();

    await pick('Light');
    await device.set(true);
    expect(shown().theme).toBe('light');
    await pick('Dark');
    await device.set(false);
    expect(shown().theme).toBe('dark');
    await pick('Match my device');
    expect(shown().theme).toBe('light');
  });
});

describe('reload', () => {
  it('uses the last person\'s look while the sign-in check is still running', async () => {
    saveLook(ANA, { mode: 'dark', color: VIOLET });
    openApp();
    await signIn(ANA);
    cleanup();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    let release = () => {};
    server.holdMe = new Promise((r) => (release = r));
    openApp();
    expect(shown()).toEqual({ theme: 'dark', color: VIOLET }); // at once: nothing awaited
    release();
    await signedIn(ANA);
    expect(shown()).toEqual({ theme: 'dark', color: VIOLET });
    // Only the id is kept for this.
    expect(localStorage.getItem('my_look_last_person')).toBe(ANA.id);
  });

  it('without a session token it opens on the defaults', async () => {
    saveLook(ANA, { mode: 'dark', color: VIOLET });
    localStorage.setItem('my_look_last_person', ANA.id);
    openApp();
    expect(shown()).toEqual({ theme: 'light', color: BLUE });
    await screen.findByRole('button', { name: 'Sign In' });
    expect(shown()).toEqual({ theme: 'light', color: BLUE });
  });
});

describe('Settings > Branding', () => {
  it.each([
    ['their own color', { mode: 'light', color: VIOLET }, VIOLET, 'Your own screen keeps the color you picked in My look.'],
    ['School color', { mode: 'light', color: null }, YELLOW, 'Colors updated live.'],
  ])('an owner on %s saves a new school color', async (_, look, color, text) => {
    saveLook(ANA, look);
    haveSession(ANA);
    openApp('/settings');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Branding' }));
    expect(
      screen.getByText('The starting color for everyone at your school. Each person can pick their own in My look.')
    ).toBeInTheDocument();
    fireEvent.change(await screen.findByTitle('Brand color hex value'), { target: { value: YELLOW } });
    await user.click(screen.getByRole('button', { name: 'Save Branding' }));
    expect(await screen.findByText((t) => t.includes('Branding saved!') && t.includes(text))).toBeInTheDocument();
    expect(shown().color).toBe(color);
    expect(server.schoolColor).toBe(YELLOW);
  });
});

describe('signing out', () => {
  it('returns the screen to the defaults and keeps the saved look', async () => {
    openApp();
    await signIn(ANA);
    await pick('Dark');
    await pick('Violet');
    await signOut();
    expect(shown()).toEqual({ theme: 'light', color: BLUE });
    expect(savedLook(ANA)).toEqual({ mode: 'dark', color: VIOLET });
  });
});

describe('what is stored', () => {
  it.each([
    ['not json', '{oops', 'light', EMERALD],
    ['not an object', '"dark"', 'light', EMERALD],
    ['null', 'null', 'light', EMERALD],
    ['unknown mode, good color', { mode: 'sepia', color: VIOLET }, 'light', VIOLET],
    ['good mode, half a hex', { mode: 'dark', color: '#7C3' }, 'dark', EMERALD],
    ['good mode, color is a number', { mode: 'dark', color: 7 }, 'dark', EMERALD],
  ])('%s falls back field by field', async (_, stored, theme, color) => {
    saveLook(BEN, stored);
    haveSession(BEN);
    openApp();
    await signedIn(BEN);
    await waitFor(() => expect(shown()).toEqual({ theme, color }));
  });

  it("the old shared 'theme' key is removed and counts for nothing", async () => {
    localStorage.setItem('theme', 'dark');
    haveSession(BEN);
    openApp();
    await signedIn(BEN);
    expect(shown().theme).toBe('light');
    expect(localStorage.getItem('theme')).toBeNull();
  });

  it('when saving fails, the choice works until the page is closed and the page does not say it was saved', async () => {
    openApp();
    await signIn(BEN);
    const card = screen.getByRole('region', { name: 'My look' });
    expect(card).toHaveTextContent('Only you see this. Saved on this device.');
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.startsWith('my_look')) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
    await pick('Dark');
    await pick('Violet');
    expect(shown()).toEqual({ theme: 'dark', color: VIOLET });
    expect(within(card).getByRole('status')).toHaveTextContent(/could not be saved/i);
    expect(card).not.toHaveTextContent(/saved on this device/i);
    // Still there for this person, and only this person, without a reload.
    await signOut();
    await signIn(ANA);
    expect(shown().theme).toBe('light');
    await signOut();
    await signIn(BEN);
    expect(shown()).toEqual({ theme: 'dark', color: VIOLET });
  });

  it('another tab changing this person\'s look changes this one; another person\'s does not', async () => {
    haveSession(BEN);
    openApp();
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    const fromOtherTab = (key: string) => act(() => void window.dispatchEvent(new StorageEvent('storage', { key })));
    saveLook(ANA, { mode: 'dark', color: YELLOW });
    fromOtherTab(lookKey(ANA));
    expect(shown()).toEqual({ theme: 'light', color: EMERALD });
    saveLook(BEN, { mode: 'dark', color: VIOLET });
    fromOtherTab(lookKey(BEN));
    expect(shown()).toEqual({ theme: 'dark', color: VIOLET });
    expect(radio('Dark')).toBeChecked();
    expect(radio('Violet')).toBeChecked();
  });
});

describe('the My look card', () => {
  it('is in a window of the instructor\'s own profile, with a menu link to it', async () => {
    const instructor = PEOPLE.find((p) => p.role === 'instructor')!;
    haveSession(instructor);
    openApp('/profile');
    await signedIn(instructor);
    expect(window.location.pathname).toBe('/my/profile');
    const user = userEvent.setup();
    // Twice: the second click works too.
    for (let i = 0; i < 2; i++) {
      await user.click(screen.getByRole('button', { name: 'Account menu' }));
      await user.click(screen.getByRole('menuitem', { name: 'My look' }));
      const at = await screen.findByRole('dialog', { name: 'Look' });
      expect(within(at).getAllByRole('radio')).toHaveLength(11);
      expect(at).toContainElement(document.activeElement as HTMLElement);
      await user.click(within(at).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(window.location.hash).toBe('');
    }
  });

  it.each(PEOPLE.filter((p) => p.role !== 'instructor').map((p) => [p.role, p] as const))('is there for the %s, with a menu link to it', async (_, p) => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    haveSession(p);
    openApp();
    await signedIn(p);
    const card = screen.getByRole('region', { name: 'My look' });
    expect(within(card).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toHaveLength(11);
    // Below "Your details", above the password form.
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Your details', 'My look', 'Change password']);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(screen.getByRole('menuitem', { name: 'My look' }));
    await waitFor(() => expect(scrolled.mock.contexts).toContain(card));
    expect(within(card).getByRole('heading', { name: 'My look' })).toHaveFocus();
  });

  it('the account menu and the card stay in step', async () => {
    haveSession(ANA);
    openApp();
    await signedIn(ANA);
    expect(radio('Match my device')).toBeChecked();
    await pressThemeButton();
    expect(radio('Dark')).toBeChecked();
    await pressThemeButton();
    expect(radio('Light')).toBeChecked();
    await pick('Dark');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByRole('menuitem', { name: 'Switch to light mode' })).toBeInTheDocument();
    expect(savedLook(ANA)).toEqual({ mode: 'dark', color: null });
  });

  it('works by keyboard, confirms politely, and makes no network request', async () => {
    haveSession(BEN);
    openApp();
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    const before = server.requests.length;
    const user = userEvent.setup();
    radio('Match my device').focus();
    await user.keyboard('{ArrowUp}');
    expect(radio('Dark')).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('Saved: Dark.');
    await user.tab();
    expect(radio(/^School color/)).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(shown()).toEqual({ theme: 'dark', color: BLUE });
    expect(screen.getByRole('status')).toHaveTextContent('Saved: Ocean Blue.');
    await pick('Another color');
    fireEvent.change(screen.getByLabelText('Pick another color'), { target: { value: '#facc15' } });
    await pressThemeButton();
    expect(screen.getByRole('status')).toBeEmptyDOMElement(); // "Saved: ..." would be about the last choice
    expect(shown()).toEqual({ theme: 'light', color: YELLOW });
    expect(radio('Another color')).toBeChecked();
    expect(server.requests).toHaveLength(before);
    expect(savedLook(BEN)).toEqual({ mode: 'light', color: '#facc15' });
    // Nor does it ride along on a later request.
    await focusRefresh();
    expect(server.bodies.join('\n')).not.toMatch(/facc15|my_look/i);
  });

  it('"Another color" starts from the color showing now and stays selected', async () => {
    haveSession(BEN);
    openApp();
    await waitFor(() => expect(shown().color).toBe(EMERALD));
    await pick('Another color');
    expect(radio('Another color')).toBeChecked();
    expect(shown().color).toBe(EMERALD);
    expect(screen.getByLabelText('Pick another color')).toHaveValue('#059669');
  });
});
