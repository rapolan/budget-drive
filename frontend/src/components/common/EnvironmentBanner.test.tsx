import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { EnvironmentBanner } from './EnvironmentBanner';
import { withEnvTitle, isStagingBuild } from '@/config/appEnv';

// feat/staging-env: the staging build (VITE_APP_ENV=staging) shows a fixed
// TEST banner on every page and starts the tab title with "[TEST]".
// Production (VITE_APP_ENV unset) shows nothing and keeps its title.

const BANNER_TEXT = 'TEST ENVIRONMENT — practice data only';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.documentElement.style.removeProperty('--env-banner-h');
  document.title = 'Budget Driving School - Management System';
});

describe('EnvironmentBanner - staging build', () => {
  it('shows the banner, fixed at the top and announced', () => {
    vi.stubEnv('VITE_APP_ENV', 'staging');
    render(<EnvironmentBanner />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(BANNER_TEXT);
    expect(banner.className).toMatch(/\bfixed\b/);
    expect(banner.className).toMatch(/\btop-0\b/);
  });

  it('reserves its height for the layouts (--env-banner-h) and puts [TEST] first in the tab title', () => {
    vi.stubEnv('VITE_APP_ENV', 'staging');
    document.title = 'Budget Driving School - Management System';
    render(<EnvironmentBanner />);
    expect(document.documentElement.style.getPropertyValue('--env-banner-h')).not.toBe('');
    expect(document.title).toBe('[TEST] Budget Driving School - Management System');
  });

  it('withEnvTitle adds [TEST] once', () => {
    vi.stubEnv('VITE_APP_ENV', 'staging');
    expect(isStagingBuild()).toBe(true);
    expect(withEnvTitle('Practice Driving School - Management System')).toBe('[TEST] Practice Driving School - Management System');
    expect(withEnvTitle('[TEST] Practice')).toBe('[TEST] Practice');
  });
});

describe('EnvironmentBanner - production build', () => {
  it('renders nothing, reserves no space and leaves the title alone when VITE_APP_ENV is unset', () => {
    vi.stubEnv('VITE_APP_ENV', '');
    const { container } = render(<EnvironmentBanner />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText(BANNER_TEXT)).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--env-banner-h')).toBe('');
    expect(document.title).toBe('Budget Driving School - Management System');
  });

  it('renders nothing for VITE_APP_ENV=production or an unknown value', () => {
    for (const value of ['production', 'stagin']) {
      vi.stubEnv('VITE_APP_ENV', value);
      const { container } = render(<EnvironmentBanner />);
      expect(container).toBeEmptyDOMElement();
      expect(isStagingBuild()).toBe(false);
      expect(withEnvTitle('School - Management System')).toBe('School - Management System');
      cleanup();
    }
  });
});
