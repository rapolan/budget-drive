// The app has no official name yet: its five pages show none, and there is one place to fill it in.
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcceptInvitePage } from './AcceptInvite';
import { LoginPage } from './Login';
import { PrivacyPage } from './Privacy';
import { SignupPage } from './Signup';
import { TermsPage } from './Terms';

const app = vi.hoisted(() => ({ name: '' }));
vi.mock('@/config/appName', () => ({ get APP_NAME() { return app.name; } }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, isAuthenticated: false, isLoading: false, error: null, login: vi.fn(), logout: vi.fn(), signup: vi.fn() }),
}));

const PAGES = { Login: LoginPage, Signup: SignupPage, AcceptInvite: AcceptInvitePage, Privacy: PrivacyPage, Terms: TermsPage };
const open = (Page: React.ComponentType) =>
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Page /></MemoryRouter></QueryClientProvider>);

afterEach(() => {
  cleanup();
  app.name = '';
});

describe.each(Object.entries(PAGES))('%s', (_name, Page) => {
  it('shows no name, and no empty line where it was', () => {
    open(Page);
    expect(document.body.textContent).not.toMatch(/Budget Drive|BDP/);
    expect([...document.querySelectorAll('p')].filter((p) => !p.textContent?.trim())).toEqual([]);
  });

  it('shows the name once it has one', () => {
    app.name = 'Some Name';
    open(Page);
    expect(screen.getByText('Some Name')).toBeInTheDocument();
  });
});

describe('the one place', () => {
  const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
  it('is empty for now', async () => {
    const real = await vi.importActual<typeof import('@/config/appName')>('@/config/appName');
    expect(real.APP_NAME).toBe('');
  });
  it('the tab of the browser says "Driving school" before sign-in, for every school', () => {
    expect(read('index.html')).toContain('<title>Driving school</title>');
    expect(read('src/contexts/TenantContext.tsx')).toContain("const SIGNED_OUT_TITLE = 'Driving school';");
  });
});
