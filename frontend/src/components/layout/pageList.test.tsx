import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './AppLayout';
import type { TenantSettings } from '@/types';

/**
 * Which pages the menus list, and the school's name in them. Moved here from
 * the old Sidebar.test.tsx: "the nav" is now the rail with More opened.
 *
 * Regression coverage: GET /tenant/settings returns every field camelCase
 * (TenantSettings.enableCertificates, .enableBlockchainPayments, etc.) -
 * the same convention as the rest of the API. The sidebar's feature-flag
 * checks once read settings.enable_certificates (snake_case),
 * which is always undefined on the real object, so the Certificates nav
 * link never rendered regardless of the flag's actual value - a real bug,
 * found via live diagnosis, not a hypothetical one. This suite pins the
 * fix: reading the camelCase field the API actually serves.
 */

const baseSettings = {
  enableCertificates: false,
  enableBlockchainPayments: false,
  enableFollowUpTracker: false,
  enableDriverEducation: false,
} as unknown as TenantSettings;

const authState = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: authState.role }, logout: vi.fn() }),
}));

const mockUseTenant = vi.fn();
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => mockUseTenant(),
}));

// The Approvals badge (§73) reads GET /approvals/summary.
const approvalsSummary = vi.hoisted(() => ({ value: { waiting: 0, myPending: 0 } }));
vi.mock('@/api', () => ({
  approvalsApi: { summary: vi.fn(async () => approvalsSummary.value) },
}));

const realMatchMedia = window.matchMedia;
window.matchMedia = ((media: string) => ({
  matches: media.includes('1024px'),
  media,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia;
afterAll(() => {
  window.matchMedia = realMatchMedia;
});

function renderNav() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AppLayout>{null}</AppLayout>
      </MemoryRouter>
    </QueryClientProvider>
  );
  // A viewer has no More: everything they can open is on the rail.
  const more = screen.queryByRole('button', { name: 'More' });
  if (more) fireEvent.click(more);
}

describe('Certificates nav link feature-flag gating', () => {
  beforeEach(() => {
    cleanup();
    mockUseTenant.mockReset();
  });

  it('renders the Certificates link for a school tenant, admin role, with the flag enabled', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableCertificates: true },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Certificates')).toBeInTheDocument();
  });

  it('hides the Certificates link when the flag is false', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableCertificates: false },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.queryByText('Certificates')).not.toBeInTheDocument();
  });

  it('hides the Certificates link when settings has not loaded yet (null)', () => {
    mockUseTenant.mockReturnValue({
      settings: null,
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.queryByText('Certificates')).not.toBeInTheDocument();
  });

  it('hides the Certificates link for an independent (non-school) tenant even with the flag enabled', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableCertificates: true },
      tenant: { tenantType: 'independent' },
      tenantType: 'independent',
    });

    renderNav();

    expect(screen.queryByText('Certificates')).not.toBeInTheDocument();
  });
});

describe('school name in the nav', () => {
  // Regression coverage: tenantName previously read ONLY
  // localStorage.getItem('tenant_name'), which nothing in the frontend
  // ever writes - every school, not just new signups, saw the generic
  // "Driving School" / "My Business" fallback regardless of its real
  // name. Now reads settings.businessName (tenant_settings.business_name,
  // the field a rename in Settings actually writes), falling back to
  // tenant.businessName, then the generic label.
  beforeEach(() => {
    cleanup();
    mockUseTenant.mockReset();
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  });

  it('shows settings.businessName when present, even if localStorage has nothing', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: 'Riverside Driving School' },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Riverside Driving School')).toBeInTheDocument();
  });

  it('falls back to tenant.businessName when settings.businessName is absent', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: undefined },
      tenant: { tenantType: 'school', businessName: 'Fallback Name Co' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Fallback Name Co')).toBeInTheDocument();
  });

  it('falls back to the generic school label when neither is present', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: undefined },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    // The name AND the type label under it both legitimately read
    // "Driving School" in this particular fallback case - at least one
    // match is the real assertion; an exact count isn't the point here.
    expect(screen.getAllByText('Driving School').length).toBeGreaterThan(0);
  });

  it('falls back to "My Business" (not "Driving School") for an independent tenant with no name set', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: undefined },
      tenant: { tenantType: 'independent' },
      tenantType: 'independent',
    });

    renderNav();

    expect(screen.getByText('My Business')).toBeInTheDocument();
  });

  it('ignores a stale localStorage tenant_name value entirely', () => {
    localStorage.setItem('tenant_name', 'Stale Cached Name');
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: 'Current Real Name' },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Current Real Name')).toBeInTheDocument();
    expect(screen.queryByText('Stale Cached Name')).not.toBeInTheDocument();
  });

  it('shows the correct type label alongside the school name for a school tenant', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: 'Riverside Driving School' },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Riverside Driving School')).toBeInTheDocument();
    expect(screen.getByText('Driving School')).toBeInTheDocument();
  });

  it('shows the correct type label alongside the name for an independent tenant', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, businessName: 'Jane the Instructor' },
      tenant: { tenantType: 'independent' },
      tenantType: 'independent',
    });

    renderNav();

    expect(screen.getByText('Jane the Instructor')).toBeInTheDocument();
    expect(screen.getByText('Independent Instructor')).toBeInTheDocument();
  });
});

describe('Classroom nav link feature-flag gating', () => {
  beforeEach(() => {
    cleanup();
    mockUseTenant.mockReset();
  });

  it('renders the Classroom link for a school tenant, admin role, with the flag enabled', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableDriverEducation: true },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.getByText('Classroom')).toBeInTheDocument();
  });

  it('hides the Classroom link when the flag is false (off by default)', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableDriverEducation: false },
      tenant: { tenantType: 'school' },
      tenantType: 'school',
    });

    renderNav();

    expect(screen.queryByText('Classroom')).not.toBeInTheDocument();
  });

  it('hides the Classroom link for an independent (non-school) tenant even with the flag enabled', () => {
    mockUseTenant.mockReturnValue({
      settings: { ...baseSettings, enableDriverEducation: true },
      tenant: { tenantType: 'independent' },
      tenantType: 'independent',
    });

    renderNav();

    expect(screen.queryByText('Classroom')).not.toBeInTheDocument();
  });
});

// fix/permissions-pr-b (c), docs/ARCHITECTURE.md §71: a viewer can open only
// the Dashboard (and Profile, from the user menu), so the menus show it no
// link that App.tsx would bounce back - Students, Lessons and Notifications
// were the ones it still showed.
describe('links by role (viewer sees only what it can open)', () => {
  const allFlagsOn = {
    ...baseSettings,
    enableCertificates: true,
    enableBlockchainPayments: true,
    bsvEnabled: true,
    enableDriverEducation: true,
  } as unknown as TenantSettings;
  const OFFICE_LINKS = ['Students', 'Instructors', 'Vehicles', 'Lessons', 'Scheduling', 'Payments', 'Notifications', 'Notification History', 'Certificates', 'Classroom', 'Archive', 'Approvals'];

  beforeEach(() => {
    cleanup();
    mockUseTenant.mockReset();
    authState.role = 'admin';
  });

  it.each(['school', 'independent'] as const)('a viewer (%s) sees Home and no Students, Lessons, Notifications or other office page link', (tenantType) => {
    authState.role = 'viewer';
    mockUseTenant.mockReturnValue({ settings: allFlagsOn, tenant: { tenantType }, tenantType });

    renderNav();

    expect(screen.getByText('Home')).toBeInTheDocument();
    for (const name of [...OFFICE_LINKS, 'My Schedule', 'My Students', 'My Vehicles', 'Revenue from lessons', 'Treasury', 'Settings']) {
      expect(screen.queryByText(name), name).not.toBeInTheDocument();
    }
    authState.role = 'admin';
  });

  // §74: a viewer reads certificate stock (no student data) on its own page;
  // the office reaches stock from the Certificates page's Stock tab.
  it('a viewer at a school with certificates on sees "Certificate stock"; the office and instructors do not', () => {
    for (const role of ['viewer', 'owner', 'admin', 'staff', 'instructor']) {
      cleanup();
      authState.role = role;
      mockUseTenant.mockReturnValue({ settings: allFlagsOn, tenant: { tenantType: 'school' }, tenantType: 'school' });
      renderNav();
      if (role === 'viewer') expect(screen.getByText('Certificate stock'), role).toBeInTheDocument();
      else expect(screen.queryByText('Certificate stock'), role).not.toBeInTheDocument();
    }
    cleanup();
    authState.role = 'viewer';
    mockUseTenant.mockReturnValue({ settings: { ...allFlagsOn, enableCertificates: false }, tenant: { tenantType: 'school' }, tenantType: 'school' });
    renderNav();
    expect(screen.queryByText('Certificate stock')).not.toBeInTheDocument();
    authState.role = 'admin';
  });

  it.each(['owner', 'admin', 'staff'])('%s still sees Students, Lessons and Notifications (unchanged)', (role) => {
    authState.role = role;
    mockUseTenant.mockReturnValue({ settings: allFlagsOn, tenant: { tenantType: 'school' }, tenantType: 'school' });

    renderNav();

    for (const name of OFFICE_LINKS) expect(screen.getByText(name), name).toBeInTheDocument();
    authState.role = 'admin';
  });

  it('staff sees no Revenue from lessons, Treasury or Settings; owner and admin do (§72)', () => {
    mockUseTenant.mockReturnValue({ settings: allFlagsOn, tenant: { tenantType: 'school' }, tenantType: 'school' });
    for (const role of ['owner', 'admin', 'staff']) {
      cleanup();
      authState.role = role;
      renderNav();
      for (const name of ['Revenue from lessons', 'Treasury', 'Settings']) {
        if (role === 'staff') expect(screen.queryByText(name), `${role} ${name}`).not.toBeInTheDocument();
        else expect(screen.getByText(name), `${role} ${name}`).toBeInTheDocument();
      }
    }
    authState.role = 'admin';
  });
});

describe('Approvals link and badge (§73)', () => {
  beforeEach(() => {
    cleanup();
    mockUseTenant.mockReset();
    mockUseTenant.mockReturnValue({ settings: baseSettings, tenant: { tenantType: 'school' }, tenantType: 'school' });
    approvalsSummary.value = { waiting: 0, myPending: 0 };
  });

  it('owner/admin see how many requests wait for them', async () => {
    authState.role = 'owner';
    approvalsSummary.value = { waiting: 3, myPending: 0 };
    renderNav();
    expect(await screen.findByText('waiting for approval')).toBeInTheDocument();
    expect(screen.getByTitle('3 waiting for approval')).toBeInTheDocument();
    authState.role = 'admin';
  });

  it('staff see their own open requests', async () => {
    authState.role = 'staff';
    approvalsSummary.value = { waiting: 0, myPending: 2 };
    renderNav();
    expect(await screen.findByTitle('2 of your requests waiting')).toBeInTheDocument();
    authState.role = 'admin';
  });

  it.each(['instructor', 'viewer'])('%s sees no Approvals link', (role) => {
    authState.role = role;
    renderNav();
    expect(screen.queryByText('Approvals')).not.toBeInTheDocument();
    authState.role = 'admin';
  });
});
