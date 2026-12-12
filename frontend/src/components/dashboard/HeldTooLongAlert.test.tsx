import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HeldTooLongAlert } from './HeldTooLongAlert';
import { certificateStockApi } from '@/api';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    certificateStockApi: {
      ...actual.certificateStockApi,
      heldTooLong: vi.fn(async () => ({ count: 2, days: 45, instructors: [{ instructorId: 'm', instructorName: 'Maria Lopez', count: 2 }] })),
    },
  };
});

const auth = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role } }) }));
const tenant = vi.hoisted(() => ({ settings: { enableCertificates: true } }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => tenant }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  tenant.settings.enableCertificates = true;
});

function renderAlert(role: string) {
  auth.role = role;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <HeldTooLongAlert />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

describe('Dashboard: forms held over 45 days (§74)', () => {
  it.each([
    ['owner', '/certificates?section=stock'],
    ['staff', '/certificates?section=stock'],
    ['viewer', '/certificate-stock'],
  ])('%s sees the flag and a link to the stock', async (role, href) => {
    renderAlert(role);
    expect(await screen.findByText(/2 certificate forms have been with an instructor for more than 45 days: Maria Lopez \(2\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View stock/ })).toHaveAttribute('href', href);
  });

  it('an instructor never sees it and makes no call', () => {
    renderAlert('instructor');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(certificateStockApi.heldTooLong).not.toHaveBeenCalled();
  });

  it('a school with certificates off makes no call', () => {
    tenant.settings.enableCertificates = false;
    renderAlert('owner');
    expect(certificateStockApi.heldTooLong).not.toHaveBeenCalled();
  });
});
