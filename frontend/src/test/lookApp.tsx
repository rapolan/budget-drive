import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect } from 'vitest';
import { AxiosError, type AxiosAdapter } from 'axios';
import App from '@/App';
import { apiClient } from '@/api/client';
import { tokenHex } from './cssTokens';

/**
 * The whole app over a fake server, for the "My look" and shared-browser
 * tests: real providers, routes, menus and sign-in page; only the network is
 * replaced.
 */
export type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';

const person = (id: string, name: string, role: Role) => ({ id, instructorId: role === 'instructor' ? `instructor-${id}` : null, email: `${name.toLowerCase()}@example.com`, fullName: `${name} Test`, role });
export const ANA = person('id-ana', 'Ana', 'owner');
export const BEN = person('id-ben', 'Ben', 'staff');
export const ELI = person('id-eli', 'Eli', 'instructor');
export const PEOPLE = [
  ANA,
  BEN,
  person('id-cat', 'Cat', 'admin'),
  person('id-dee', 'Dee', 'viewer'),
  ELI,
];
export type Person = (typeof PEOPLE)[number];

/**
 * A token shaped like the server's: readable, and not signed. `version` tells
 * two sign-ins of the same person apart.
 */
export function tokenFor(p: Person, school = 'school-1', version = 1): string {
  const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return [part({ alg: 'none' }), part({ userId: p.id, tenantId: school, tv: version }), 'unsigned'].join('.');
}

/** One request as the server saw it: whose token it carried, if any. */
export interface Call {
  method: string;
  url: string;
  body: string;
  who: string | null;
  school: string | null;
  token: string | null;
}
export interface Answer {
  status?: number;
  data?: unknown;
  /** Beside `data`: a list's pages and counts. */
  more?: object;
  error?: string;
  /** The answer is held back until this settles. */
  after?: Promise<unknown>;
}

export const server = {
  calls: [] as Call[],
  /** A test's own answer to a request; undefined leaves it to the defaults. */
  answer: (() => undefined) as (call: Call) => Answer | undefined,
  /** The school each person signs in to. */
  schoolOf: {} as Record<string, string>,
  schoolColor: '#059669' as unknown,
  requests: [] as string[],
  bodies: [] as string[],
  /** Holds back the answer to GET /auth/me until released. */
  holdMe: null as Promise<void> | null,
  holdSettings: null as Promise<void> | null,
};

const adapter: AxiosAdapter = async (config) => {
  const url = (config.url ?? '').split('?')[0];
  const method = (config.method ?? 'get').toUpperCase();
  const body = typeof config.data === 'string' ? config.data : '';
  server.requests.push(`${method} ${url}`);
  server.bodies.push(`${url} ${JSON.stringify(config.params ?? {})} ${body}`);
  const token = String(config.headers?.Authorization ?? '').replace('Bearer ', '') || null;
  const claims = token ? JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) : {};
  const call: Call = { method, url, body, who: claims.userId ?? null, school: claims.tenantId ?? null, token };
  server.calls.push(call);
  const reply = (data: unknown) => ({ data: { success: true, data }, status: 200, statusText: 'OK', headers: {}, config });

  const own = server.answer(call);
  if (own) {
    if (own.after) await own.after;
    const status = own.status ?? 200;
    if (status < 400) return { ...reply(own.data), data: { success: true, data: own.data, ...own.more }, status };
    const response = { data: { success: false, error: own.error ?? 'Refused' }, status, statusText: 'Error', headers: {}, config };
    throw new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', config, null, response);
  }

  if (url === '/auth/login') {
    const found = PEOPLE.find((p) => p.email === JSON.parse(body).email);
    const school = server.schoolOf[found!.id] ?? 'school-1';
    return reply({ token: tokenFor(found!, school), tenantId: school });
  }
  if (url === '/auth/me') {
    if (server.holdMe) await server.holdMe;
    return reply(PEOPLE.find((p) => p.id === call.who));
  }
  if (url === '/tenant/settings') {
    // Read when asked, like a real server: a held answer is an old answer.
    if (method === 'PUT') server.schoolColor = JSON.parse(body).primaryColor;
    const primaryColor = server.schoolColor;
    if (server.holdSettings) await server.holdSettings;
    return reply({ businessName: 'Test School', logoUrl: '', primaryColor, onboardingCompletedAt: '2026-01-01T00:00:00Z' });
  }
  return reply([]);
};

/** A laptop (the rail) whose light/dark setting the test controls; `wide: false` is a phone. */
export const device = {
  dark: false,
  wide: true,
  listeners: new Set<() => void>(),
  async set(dark: boolean) {
    device.dark = dark;
    await act(async () => device.listeners.forEach((l) => l()));
  },
};

const realMatchMedia = window.matchMedia;
const realAdapter = apiClient.defaults.adapter;

export function installFakes() {
  device.dark = false;
  device.wide = true;
  device.listeners.clear();
  Object.assign(server, {
    calls: [], answer: () => undefined, schoolOf: {},
    schoolColor: '#059669', requests: [], bodies: [], holdMe: null, holdSettings: null,
  });
  apiClient.defaults.adapter = adapter;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return (query.includes('prefers-color-scheme: dark') && device.dark) || (query.includes('min-width: 1024px') && device.wide);
    },
    media: query,
    addEventListener: (_: string, l: () => void) => query.includes('color-scheme') && device.listeners.add(l),
    removeEventListener: (_: string, l: () => void) => device.listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
}

export function removeFakes() {
  apiClient.defaults.adapter = realAdapter;
  window.matchMedia = realMatchMedia;
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
}

/** Opens the app at a path. Doing it again after cleanup() is a page reload. */
export function openApp(path = '/profile') {
  window.history.pushState({}, '', path);
  return render(<App />);
}

/** Puts a session in place, as if this person had signed in earlier. */
export function haveSession(p: Person, school = 'school-1', version = 1) {
  localStorage.setItem('tenant_id', school);
  localStorage.setItem('auth_token', tokenFor(p, school, version));
}

export async function signIn(p: Person) {
  const user = userEvent.setup();
  const email = await screen.findByLabelText(/email/i);
  await user.clear(email);
  await user.type(email, p.email);
  await user.type(document.querySelector<HTMLInputElement>('input[type="password"]')!, 'not-a-real-one');
  await user.click(screen.getByRole('button', { name: 'Sign In' }));
  await signedIn(p);
}

/** The avatar is there and is this person's. */
export const signedIn = (p: Person) =>
  waitFor(() => expect(avatarButton()).toHaveAttribute('title', p.fullName));
const avatarButton = () => screen.getByRole('button', { name: /^Account menu/ });

export async function signOut() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Account menu' }));
  await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
  await screen.findByRole('button', { name: 'Sign In' });
}

/** One tap on light/dark in the account menu, then the menu is closed again. */
export async function pressThemeButton() {
  const user = userEvent.setup();
  await user.click(avatarButton());
  await user.click(screen.getByRole('menuitem', { name: /switch to (light|dark) mode/i }));
  await user.keyboard('{Escape}');
}

/** What is on the screen now: the theme and the color behind the accent. */
export const shown = () => ({
  theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  color: tokenHex('--accent-raw-rgb').toUpperCase(),
});

export const lookKey = (p: Person) => `my_look:${p.id}`;
export const saveLook = (p: Person, look: unknown) =>
  localStorage.setItem(lookKey(p), typeof look === 'string' ? look : JSON.stringify(look));
export const savedLook = (p: Person) => JSON.parse(localStorage.getItem(lookKey(p)) ?? 'null');
