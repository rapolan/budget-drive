import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AxiosAdapter } from 'axios';
import App from '@/App';
import { apiClient } from '@/api/client';
import { tokenHex } from './cssTokens';

/**
 * The whole app over a fake server, for the "My look" tests: real providers,
 * routes, header and sign-in page; only the network is replaced.
 */
export type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';

const person = (id: string, name: string, role: Role) => ({ id, email: `${name.toLowerCase()}@example.com`, fullName: `${name} Test`, role });
export const ANA = person('id-ana', 'Ana', 'owner');
export const BEN = person('id-ben', 'Ben', 'staff');
export const PEOPLE = [
  ANA,
  BEN,
  person('id-cat', 'Cat', 'admin'),
  person('id-dee', 'Dee', 'viewer'),
  person('id-eli', 'Eli', 'instructor'),
];
export type Person = (typeof PEOPLE)[number];

export const server = {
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
  const token = String(config.headers?.Authorization ?? '').replace('Bearer token-', '');
  const reply = (data: unknown) => ({ data: { success: true, data }, status: 200, statusText: 'OK', headers: {}, config });

  if (url === '/auth/login') {
    const found = PEOPLE.find((p) => p.email === JSON.parse(body).email);
    return reply({ token: `token-${found?.id}`, tenantId: 'school-1' });
  }
  if (url === '/auth/me') {
    if (server.holdMe) await server.holdMe;
    return reply(PEOPLE.find((p) => p.id === token));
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

/** A device whose light/dark setting the test controls. */
export const device = {
  dark: false,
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
  device.listeners.clear();
  Object.assign(server, { schoolColor: '#059669', requests: [], bodies: [], holdMe: null, holdSettings: null });
  apiClient.defaults.adapter = adapter;
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query.includes('prefers-color-scheme: dark') && device.dark;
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
export function haveSession(p: Person) {
  localStorage.setItem('auth_token', `token-${p.id}`);
  localStorage.setItem('tenant_id', 'school-1');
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

export const signedIn = (p: Person) => screen.findAllByText(p.fullName).then(() => undefined);

export async function signOut() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Account menu' }));
  await user.click(screen.getByRole('menuitem', { name: 'Log out' }));
  await screen.findByRole('button', { name: 'Sign In' });
}

export const pressThemeButton = () => userEvent.setup().click(screen.getByRole('button', { name: /switch to (light|dark) mode/i }));

/** What is on the screen now: the theme and the color behind the accent. */
export const shown = () => ({
  theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  color: tokenHex('--accent-raw-rgb').toUpperCase(),
});

export const lookKey = (p: Person) => `my_look:${p.id}`;
export const saveLook = (p: Person, look: unknown) =>
  localStorage.setItem(lookKey(p), typeof look === 'string' ? look : JSON.stringify(look));
export const savedLook = (p: Person) => JSON.parse(localStorage.getItem(lookKey(p)) ?? 'null');
