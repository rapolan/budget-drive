import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, useTheme } from './ThemeContext';
import { TenantProvider, useTenant } from './TenantContext';
import { tenantsApi } from '@/api';
import { installIndexCss, tokenHex } from '@/test/cssTokens';
import { accentColor } from '@/utils/accentColor';

// docs/ARCHITECTURE.md section 99, through the real providers in the app's
// own order (ThemeProvider outside TenantProvider) and the real stylesheet:
// the accent is right after a theme switch, after a new school color, and
// when the stored color is unusable.

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, tenantsApi: { ...actual.tenantsApi, getCurrentTenant: vi.fn(), getSettings: vi.fn() } };
});

const schoolColor = (primaryColor: unknown) =>
  vi.mocked(tenantsApi.getSettings).mockResolvedValue({ success: true, data: { businessName: 'Test School', primaryColor } } as never);

const Controls = () => {
  const { toggleTheme } = useTheme();
  const { refreshSettings } = useTenant();
  return (
    <>
      <button onClick={toggleTheme}>theme</button>
      <button onClick={() => void refreshSettings()}>refresh</button>
    </>
  );
};
const start = () =>
  render(
    <ThemeProvider>
      <TenantProvider>
        <Controls />
      </TenantProvider>
    </ThemeProvider>
  );
const shown = () => ({ text: tokenHex('--color-primary-rgb'), soft: tokenHex('--accent-soft-rgb'), raw: tokenHex('--accent-raw-rgb') });
const press = (name: string) => act(async () => screen.getByText(name).click());

let uninstall: () => void;
beforeEach(() => {
  uninstall = installIndexCss();
  localStorage.setItem('auth_token', 'test-token');
  localStorage.setItem('my_look_last_person', 'user-1');
  localStorage.setItem('my_look:user-1', JSON.stringify({ mode: 'light', color: null }));
  vi.mocked(tenantsApi.getCurrentTenant).mockResolvedValue({ success: true, data: undefined } as never);
});
afterEach(() => {
  cleanup();
  uninstall();
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
});

describe('the accent in the running app', () => {
  it('is readable in the current theme, and follows a theme switch both ways', async () => {
    schoolColor('#1E40AF');
    start();
    await waitFor(() => expect(shown()).toEqual(accentColor('#1E40AF', 'light')));
    await press('theme');
    expect(shown()).toEqual(accentColor('#1E40AF', 'dark'));
    await press('theme');
    expect(shown()).toEqual(accentColor('#1E40AF', 'light'));
  });

  it('follows a new school color without a reload, in dark mode too', async () => {
    localStorage.setItem('my_look:user-1', JSON.stringify({ mode: 'dark', color: null }));
    schoolColor('#1E40AF');
    start();
    await waitFor(() => expect(shown()).toEqual(accentColor('#1E40AF', 'dark')));
    schoolColor('#FACC15');
    await press('refresh');
    await waitFor(() => expect(shown()).toEqual(accentColor('#FACC15', 'dark')));
  });

  it.each(['#3', 'red', null])('a stored %s shows the default blue instead of breaking', async (bad) => {
    schoolColor(bad);
    start();
    await waitFor(() => expect(tenantsApi.getSettings).toHaveBeenCalled());
    await waitFor(() => expect(document.title).toContain('Test School'));
    expect(shown()).toEqual(accentColor('#3B82F6', 'light'));
  });
});
