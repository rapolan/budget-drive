import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/api/client';
import { TenantProvider } from '@/contexts/TenantContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AppRoutes } from './App';

// docs/ARCHITECTURE.md §23: while BSV is off on the server, nothing on any
// page says or suggests it is running, whatever the school's own (old)
// "Power User Mode" setting says. The real pages, routes, menus and tenant
// context; only the network and the sign-in are stand-ins.
// "Sat" alone is Saturday.
const FORBIDDEN = /blockchain|on-chain|\bBSV\b|satoshi|\bsats\b|\d[ -]sat\b|MNEE|Protocol \(BDP\)/i;

const auth = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    login: vi.fn(), logout: vi.fn(), isAuthenticated: true, isLoading: false, error: null,
    user: { id: 'u-1', role: auth.role, email: 'someone@example.com', fullName: 'Some One', instructorId: 'i-1' },
  }),
}));

const server = { bsvEnabled: false as boolean | undefined };
const TENANT_NOW = {
  timezone: 'America/Los_Angeles', today: '2026-12-30', tomorrow: '2026-12-31', currentTime: '09:00', weekStart: '2026-12-27', weekEnd: '2027-01-02',
  monthBoundaries: { start: '2026-12-01', end: '2026-12-31' },
};
const instructor = { id: 'i-1', fullName: 'Ira Teacher', email: 'ira@example.com', phone: '555-0100', status: 'active', hireDate: '2024-01-01', employmentType: 'w2_employee' };
const earnings = { totalLessons: 3, grossEarnings: 210, totalFees: 0, netEarnings: 210, currency: 'USD' };
const archived = { studentId: 's-1', studentName: 'Avery Archived', programTypes: ['driver_training'], archivedAt: '2026-11-02T18:00:00Z', archiveHash: 'abc', archiveLedgerTxid: null };

function answer(url: string): unknown {
  const path = url.replace(/^.*\/api\/v1/, '').split('?')[0];
  switch (path) {
    case '/tenant/current': return { id: 't-1', tenantType: 'school', businessName: 'Riverside' };
    case '/tenant/settings': return {
      businessName: 'Riverside', timezone: 'America/Los_Angeles', onboardingCompletedAt: '2026-01-01', primaryColor: '#3B82F6', tenantNow: TENANT_NOW, bsvEnabled: server.bsvEnabled,
      // The school switched everything on, the old BSV switches too.
      enableBlockchain: true, enableBlockchainPayments: true, enableCertificates: true, enableDriverEducation: true,
      cancellationFeeAmount: 50, cancellationFeeWindowHours: 24, defaultLessonCost: 70, defaultHoursRequired: 6,
    };
    case '/instructors': return [instructor];
    case '/instructors/me': return instructor;
    case '/instructors/i-1/earnings': return earnings;
    case '/students/archive': return [archived];
    case '/approvals/summary': return { waiting: 0, myPending: 0 };
    case '/payments/period-summary': return { start: null, end: null, collected: { amount: 0, count: 0 }, refunded: { amount: 0, count: 0 }, net: 0, outstanding: 0, paidNotYetScheduled: 0, collectedByMethod: [] };
    default: return [];
  }
}
const STATS = { totalSent: 4, totalFailed: 0, totalPending: 0, totalFeesSats: 4, totalFeesUsd: 0.000002 };

const Where = () => <output data-testid="where">{useLocation().pathname}</output>;

async function open(path: string) {
  localStorage.setItem('auth_token', 'x');
  render(
    <ThemeProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <TenantProvider><AppRoutes /></TenantProvider>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
  await waitFor(() => expect(document.title).toContain('Riverside'));
  await new Promise((done) => setTimeout(done, 60));
}
const everything = () => `${document.title}\n${document.body.innerHTML}`;
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  server.bsvEnabled = false;
  apiClient.defaults.adapter = async (config) => ({
    data: { success: true, data: answer(config.url ?? ''), stats: STATS }, status: 200, statusText: 'OK', headers: {}, config,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const OFFICE = [
  '/', '/students', '/students/s-1', '/instructors', '/vehicles', '/lessons', '/approvals', '/review-queue', '/scheduling', '/instructor-earnings', '/payments', '/treasury',
  '/certificates', '/certificate-stock', '/archive', '/classroom', '/notifications', '/notification-history', '/settings', '/profile', '/onboarding',
];
const MINE = ['/my/today', '/my/students', '/my/students/past', '/my/students/not-mine', '/my/certificates', '/my/profile', '/profile', '/treasury'];
const OPEN = ['/login', '/signup', '/terms', '/privacy', '/accept-invite'];
const PAGES = [
  ...['owner', 'admin', 'staff', 'viewer'].flatMap((role) => OFFICE.map((path) => [role, path])),
  ...MINE.map((path) => ['instructor', path]),
  ...OPEN.map((path) => ['owner', path]),
];

describe('every page, for each role, while BSV is off and the school had switched it on', () => {
  it.each(PAGES)('%s %s', async (role, path) => {
    auth.role = role;
    await open(path);
    expect(document.body.textContent!.length).toBeGreaterThan(20);
    expect(everything()).not.toMatch(FORBIDDEN);
  });
});

describe('the parts that are about BSV', () => {
  it.each(['owner', 'admin'])('the Treasury page can\'t be opened by its address (%s), and isn\'t in the menus', async (role) => {
    auth.role = role;
    await open('/treasury');
    await waitFor(() => expect(where()).toBe('/'));
    expect(everything()).not.toMatch(/treasury/i);
  });

  it('an older server that says nothing about BSV counts as off', async () => {
    server.bsvEnabled = undefined;
    auth.role = 'owner';
    await open('/treasury');
    await waitFor(() => expect(where()).toBe('/'));
  });

  it('Settings, Features has no BSV part and no switch for it; the other features stay', async () => {
    auth.role = 'owner';
    await open('/settings');
    fireEvent.click(screen.getByRole('tab', { name: 'Features' }));
    expect(await screen.findByRole('heading', { name: /Calendar Sync/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /power mode/i })).toBeNull();
    expect(everything()).not.toMatch(FORBIDDEN);
    expect(everything()).not.toMatch(/power (user )?mode/i);
  });

  it('Revenue from lessons: every amount is the same, and no word about fees', async () => {
    auth.role = 'owner';
    await open('/instructor-earnings');
    await screen.findByRole('option', { name: 'Ira Teacher' });
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'i-1' } });
    expect((await screen.findByText('Gross Earnings')).nextElementSibling).toHaveTextContent('$210.00');
    expect(screen.getByText('Net Earnings').nextElementSibling).toHaveTextContent('$210.00');
    expect(screen.getByText('Total Lessons').nextElementSibling).toHaveTextContent('3');
    expect(screen.queryByText(/(BDP|app) fees|0\.00000000/i)).toBeNull();
    expect(everything()).not.toMatch(FORBIDDEN);
  });

  it('Notification History: the counts stay, the fee is gone, and nothing says emails go out by themselves', async () => {
    auth.role = 'owner';
    await open('/notification-history');
    expect(await screen.findByText('Total Sent')).toBeInTheDocument();
    expect(everything()).not.toMatch(/(BDP|app) fee|every 5 minutes/i);
    expect(everything()).not.toMatch(FORBIDDEN);
  });

  it('the Archive says what is kept, not that it will be anchored', async () => {
    auth.role = 'owner';
    await open('/archive');
    fireEvent.click(screen.getByRole('tab', { name: /sealed/i }));
    expect(await screen.findByText('Avery Archived')).toBeInTheDocument();
    expect(screen.getByText('Hash recorded')).toBeInTheDocument();
    expect(everything()).not.toMatch(/anchored/i);
  });

  it('they come back when the server says BSV is on', async () => {
    server.bsvEnabled = true;
    auth.role = 'owner';
    await open('/treasury');
    expect(where()).toBe('/treasury');
  });
});

// A window that only opens after a click is not in the pages above: no source
// file may hold these words outside a comment, except the switched-off parts
// (each behind isBsvOn) and the labels of old payments.
const ALLOWED = [
  'api/treasury.ts', 'components/layout/nav.ts', 'components/payments/PaymentHistoryModal.tsx', 'components/payments/PaymentModal.tsx',
  'components/payments/PaymentPeriodSummaryPanel.tsx', 'components/payments/PaymentReceiptDocument.tsx', 'pages/Archive.tsx', 'pages/Settings.tsx',
  'pages/InstructorEarnings.tsx', 'pages/NotificationHistory.tsx', 'pages/Treasury.tsx', 'types/index.ts', 'utils/bsv.ts', 'utils/paymentMethods.ts',
];
it('no other source file holds these words outside a comment', () => {
  const root = resolve(__dirname);
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
    });
  const found = files(root).filter((file) =>
    FORBIDDEN.test(readFileSync(file, 'utf8').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/\/\*[\s\S]*?\*\//g, '').replace(/@\/utils\/bsv/g, ''))
  );
  expect(found.map((file) => relative(root, file)).filter((file) => !ALLOWED.includes(file))).toEqual([]);
});
