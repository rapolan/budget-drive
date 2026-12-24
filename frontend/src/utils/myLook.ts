import { DEFAULT_SCHOOL_COLOR, isHexColor, type ColorMode } from './accentColor';
import { applyAccent } from './applyAccent';

/**
 * "My look" (docs/ARCHITECTURE.md section 100): each signed-in person's own
 * light/dark choice and color, kept in this browser and never sent anywhere.
 *
 * The ONE place that decides the theme and the final color, and the only
 * caller of applyAccent(). Others just report what they know:
 *  - AuthContext: who is signed in   (setLookPerson)
 *  - TenantContext: the school color (setSchoolColor)
 *  - the card and the switch in the menus: a choice (changeMyLook)
 *
 * A plain module rather than React state because ThemeProvider sits outside
 * the auth and tenant providers, and so a change reaches the page at once.
 */
export type LookMode = ColorMode | 'device';

export interface Look {
  mode: LookMode;
  /** #RRGGBB, or null for "School color". */
  color: string | null;
}

export interface MyLook {
  personId: string | null;
  look: Look;
  /** false: this browser refused to save the choice; it lasts until the page is closed. */
  saved: boolean;
  /** What the device is set to now. */
  device: ColorMode;
  /** The school's color, or the default while it isn't known. */
  schoolColor: string;
  /** What is on the screen. */
  theme: ColorMode;
  color: string;
}

const DEFAULT_LOOK: Look = { mode: 'device', color: null };

// public/look-start.js reads these same keys before the app loads.
const lookKey = (personId: string) => `my_look:${personId}`;
const LAST_PERSON_KEY = 'my_look_last_person';
const OLD_SHARED_KEY = 'theme';

/** localStorage can be blocked (reading throws) or full (writing throws). */
function tryStorage<T>(action: (storage: Storage) => T, otherwise: T): T {
  try {
    return action(window.localStorage);
  } catch {
    return otherwise;
  }
}

/** Anything could be in storage, so each field is checked on its own. */
export function parseLook(stored: string | null): Look {
  let value: unknown = null;
  try {
    value = JSON.parse(stored ?? 'null');
  } catch {
    // not JSON: the defaults
  }
  const { mode, color } = (value ?? {}) as { mode?: unknown; color?: unknown };
  return {
    mode: mode === 'light' || mode === 'dark' || mode === 'device' ? mode : DEFAULT_LOOK.mode,
    color: isHexColor(color) ? color : DEFAULT_LOOK.color,
  };
}

const darkDevice = () => window.matchMedia('(prefers-color-scheme: dark)');
const deviceMode = (): ColorMode => (darkDevice().matches ? 'dark' : 'light');

/** Choices this browser refused to save, by person. */
const unsaved = new Map<string, Look>();
const listeners = new Set<() => void>();

type Known = Pick<MyLook, 'personId' | 'look' | 'saved' | 'device' | 'schoolColor'>;
const decide = (known: Known): MyLook => ({
  ...known,
  theme: known.look.mode === 'device' ? known.device : known.look.mode,
  color: known.look.color ?? known.schoolColor,
});

let state: MyLook = decide({
  personId: null,
  look: DEFAULT_LOOK,
  saved: true,
  device: 'light',
  schoolColor: DEFAULT_SCHOOL_COLOR,
});

function update(change: Partial<Known>): void {
  state = decide({ ...state, ...change });
  document.documentElement.classList.toggle('dark', state.theme === 'dark');
  applyAccent(state.color, state.schoolColor);
  listeners.forEach((listener) => listener());
}

const lookOf = (personId: string | null): Pick<Known, 'personId' | 'look' | 'saved'> => {
  const kept = personId === null ? undefined : unsaved.get(personId);
  const look = personId === null ? DEFAULT_LOOK : kept ?? parseLook(tryStorage((s) => s.getItem(lookKey(personId)), null));
  return { personId, look, saved: !kept };
};

const hasSession = () => tryStorage((s) => s.getItem('auth_token'), null) !== null;

/**
 * Page load. Until the sign-in check answers, the look is that of the person
 * last signed in here, if there is still a session token.
 */
export function startMyLook(): void {
  // One value for the whole browser, written even when nobody chose anything:
  // it can't be told from a real choice, so it is dropped, not converted.
  tryStorage((s) => s.removeItem(OLD_SHARED_KEY), undefined);
  unsaved.clear();
  const lastPerson = hasSession() ? tryStorage((s) => s.getItem(LAST_PERSON_KEY), null) : null;
  update({ ...lookOf(lastPerson), device: deviceMode(), schoolColor: DEFAULT_SCHOOL_COLOR });
}

/** Follows the device's setting and this person's other tabs. */
export function watchMyLook(): () => void {
  const device = darkDevice();
  const onDevice = () => update({ device: deviceMode() });
  const onStorage = (event: StorageEvent) => {
    const { personId } = state;
    // A null key means the whole storage was cleared.
    if (personId === null || (event.key !== null && event.key !== lookKey(personId))) return;
    unsaved.delete(personId);
    update(lookOf(personId));
  };
  onDevice();
  device.addEventListener('change', onDevice);
  window.addEventListener('storage', onStorage);
  return () => {
    device.removeEventListener('change', onDevice);
    window.removeEventListener('storage', onStorage);
  };
}

/** Who is signed in now; null when nobody is. */
export function setLookPerson(personId: string | null): void {
  if (personId !== null) tryStorage((s) => s.setItem(LAST_PERSON_KEY, personId), undefined);
  // A sign-in check that failed for another reason (no network) leaves the
  // token, and then the next reload may still be this person's.
  else if (!hasSession()) tryStorage((s) => s.removeItem(LAST_PERSON_KEY), undefined);

  // Another person may be from another school: theirs arrives with their settings.
  if (personId !== state.personId) update({ ...lookOf(personId), schoolColor: DEFAULT_SCHOOL_COLOR });
}

/** The school's color as its settings give it; anything unusable is the default. */
export function setSchoolColor(color: unknown): void {
  update({ schoolColor: isHexColor(color) ? color : DEFAULT_SCHOOL_COLOR });
}

/** The signed-in person's choice: on the screen and saved at once. */
export function changeMyLook(change: Partial<Look>): void {
  const { personId } = state;
  if (personId === null) return;
  const look = { ...state.look, ...change };
  const saved = tryStorage((s) => {
    s.setItem(lookKey(personId), JSON.stringify(look));
    return true;
  }, false);
  if (saved) unsaved.delete(personId);
  else unsaved.set(personId, look);
  update({ look, saved });
}

export const getMyLook = (): MyLook => state;

export function subscribeMyLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
