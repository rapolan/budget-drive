import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import App from './App';

// feat/staging-env: the TEST banner sits outside the routes, so it is on
// every page - including the login page, before anyone signs in.

const BANNER_TEXT = 'TEST ENVIRONMENT — practice data only';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  localStorage.clear();
  document.documentElement.style.removeProperty('--env-banner-h');
});

describe('App - TEST banner on the login page', () => {
  it('staging build: the login page shows the banner', async () => {
    vi.stubEnv('VITE_APP_ENV', 'staging');
    localStorage.clear();
    window.history.pushState({}, '', '/login');
    render(<App />);
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByText(BANNER_TEXT)).toBeInTheDocument();
  });

  it('production build: the login page has no banner', async () => {
    vi.stubEnv('VITE_APP_ENV', '');
    localStorage.clear();
    window.history.pushState({}, '', '/login');
    render(<App />);
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByText(BANNER_TEXT)).toBeNull();
  });
});
