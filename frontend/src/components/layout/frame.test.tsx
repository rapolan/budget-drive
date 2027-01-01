import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './AppLayout';
import { InstructorLayout } from './InstructorLayout';
import linksBefore from './linksBefore.json';
import { PageBar, PageCorner } from './pageBar';

// The app frame (docs/ARCHITECTURE.md section 103): one glass rail from 1024px,
// one glass bar below that, the same pages for everyone as the old sidebar.

const state = vi.hoisted(() => ({
  role: 'owner',
  tenantType: 'school',
  settings: {} as Record<string, unknown> | null,
  tenant: null as Record<string, unknown> | null,
  approvals: { waiting: 0, myPending: 0 },
  wide: true,
  theme: 'light',
}));
const logout = vi.hoisted(() => vi.fn());
const toggleTheme = vi.hoisted(() => vi.fn());
const summary = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-1', fullName: 'Sam Owner', email: 'sam@example.com', role: state.role }, logout }),
}));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: state.theme, toggleTheme }) }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: state.settings, tenant: state.tenant, tenantType: state.tenantType }),
}));
vi.mock('@/api', () => ({ approvalsApi: { summary } }));
// With the real form's own dialog, which gives the focus back.
vi.mock('@/components/scheduling/SmartBookingForm', async () => {
  const { FocusTrap } = await import('@/components/home/FocusTrap');
  return {
    SmartBookingForm: ({ onCancel, onBookingComplete, fallbackRef }: { onCancel: () => void; onBookingComplete: (id: string) => void; fallbackRef: React.RefObject<HTMLElement> }) => (
      <FocusTrap label="Book a lesson" fallbackRef={fallbackRef}>
        booking form
        <button onClick={onCancel}>Cancel booking</button>
        <button onClick={() => onBookingComplete('l-1')}>Finish booking</button>
      </FocusTrap>
    ),
  };
});

const realMatchMedia = window.matchMedia;
beforeEach(() => {
  Object.assign(state, {
    role: 'owner', tenantType: 'school', wide: true, theme: 'light', tenant: null, approvals: { waiting: 0, myPending: 0 },
    settings: { businessName: 'Riverside Driving School', enableCertificates: true, enableDriverEducation: true, enableBlockchainPayments: true, bsvEnabled: true },
  });
  summary.mockImplementation(async () => state.approvals);
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 1024px') && state.wide,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.matchMedia = realMatchMedia;
});

const Path = () => <p data-testid="path">{useLocation().pathname}</p>;
function open(path = '/') {
  const Layout = state.role === 'instructor' ? InstructorLayout : AppLayout;
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Layout>
          <Path />
          <button>On the page</button>
        </Layout>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
const user = () => userEvent.setup();
const avatar = () => screen.getByRole('button', { name: /^Account menu/ });
const more = () => screen.getByRole('button', { name: 'More' });
const nav = () => screen.getByRole('navigation', { name: 'Main' });
const names = (el: HTMLElement) =>
  within(el).getAllByRole('link').map((a) => a.textContent!.replace(/ (waiting for approval|of your requests waiting)/, ''));
const hrefs = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href')!);

describe('every page a person could reach from the old menus', () => {
  // linksBefore.json was recorded from the sidebar, header, instructor tabs and
  // account menu of the code before this frame. /notifications is the bell: it
  // showed for everyone, but only the office roles can open that page.
  const deadBell = (role: string) => role === 'instructor' || role === 'viewer';

  it.each(Object.entries(linksBefore))('%s', async (who, before) => {
    const [role, tenantType, flags] = who.split(' ');
    state.role = role;
    state.tenantType = tenantType;
    state.settings = {
      enableCertificates: flags.includes('certificates'),
      enableDriverEducation: flags.includes('classroom'),
      enableBlockchainPayments: flags.includes('treasury'),
      bsvEnabled: true,
    };
    // An instructor's two profiles are one since feat/instructor-profile (section 28).
    const oneProfile = (href: string) => (role === 'instructor' ? href.replace(/^\/profile/, '/my/profile') : href);
    // "Revenue from lessons" is By instructor on the Payments page since §136.
    const expected = [...new Set(before.filter((href) => !(deadBell(role) && href === '/notifications') && href !== '/instructor-earnings').map(oneProfile))].sort();
    const u = user();

    // Laptop: rail, then More, then the account menu.
    open();
    const found = new Set(hrefs());
    if (screen.queryByRole('button', { name: 'More' })) {
      await u.click(more());
      hrefs().forEach((h) => found.add(h));
    }
    await u.click(avatar());
    hrefs().forEach((h) => found.add(h));
    expect([...found].sort()).toEqual(expected);
    cleanup();

    // Phone: bar, then the sheet.
    state.wide = false;
    open();
    await u.click(avatar());
    expect([...new Set(hrefs())].sort()).toEqual(expected);
  });
});

describe('the rail (1024px and up)', () => {
  it('a school office sees Home, Lessons, Students, Payments, Certificates, Approvals and More, in that order', () => {
    open();
    expect(names(nav())).toEqual(['Home', 'Lessons', 'Students', 'Payments', 'Certificates', 'Approvals']);
    expect(within(nav()).getAllByRole('button').map((b) => b.textContent)).toEqual(['More']);
    expect(screen.queryByText('Dashboard')).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull(); // the old top header
  });

  it('an independent instructor keeps "My Schedule" and "My Students"', () => {
    state.tenantType = 'independent';
    open();
    expect(names(nav())).toEqual(['Home', 'My Schedule', 'My Students', 'Payments', 'Approvals']);
  });

  it('without settings yet, no page behind a switch shows', () => {
    state.settings = null;
    open();
    expect(names(nav())).not.toContain('Certificates');
  });

  it('a viewer sees Home and Certificate stock, and no More', () => {
    state.role = 'viewer';
    open();
    expect(names(nav())).toEqual(['Home', 'Certificate stock']);
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('marks the page that is open', () => {
    open('/students');
    expect(within(nav()).getByRole('link', { name: 'Students' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav()).getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current');
  });

  it.each([
    ['owner', { waiting: 3, myPending: 0 }, 'Approvals (3)', '3 waiting for approval'],
    ['staff', { waiting: 0, myPending: 2 }, 'Approvals (2)', '2 of your requests waiting'],
  ])('%s sees the Approvals count', async (role, approvals, label, title) => {
    state.role = role;
    state.approvals = approvals;
    open();
    const link = await within(nav()).findByTitle(title);
    expect(link).toHaveTextContent(label);
  });

  it.each(['viewer', 'instructor'])('%s: no Approvals, and the count is never asked for', (role) => {
    state.role = role;
    open();
    expect(screen.queryByText(/Approvals/)).toBeNull();
    expect(summary).not.toHaveBeenCalled();
  });
});

describe('More', () => {
  it("shows the other pages under the old group names, with the school's name and kind", async () => {
    open();
    expect(more()).toHaveAttribute('aria-expanded', 'false');
    await user().click(more());
    expect(more()).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('navigation', { name: 'More pages' });
    expect(names(panel)).toEqual([
      'Instructors', 'Vehicles', 'Scheduling', 'Classroom', 'Archive',
      'Treasury', 'Notifications', 'Notification History', 'Settings',
    ]);
    for (const group of ['Operations', 'Financial', 'Communication', 'System']) expect(within(panel).getByText(group)).toBeInTheDocument();
    expect(within(panel).getByText('Riverside Driving School')).toBeInTheDocument();
    expect(within(panel).getByText('Driving School')).toBeInTheDocument();
    expect(screen.queryByText(/add new account/i)).toBeNull();
    expect(within(panel).queryByText(/log out|sign out/i)).toBeNull();
    // Keyboard users land in the panel.
    expect(within(panel).getByRole('link', { name: 'Instructors' })).toHaveFocus();
  });

  it('Escape closes it and focus goes back to More', async () => {
    open();
    await user().click(more());
    await user().keyboard('{Escape}');
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
    expect(more()).toHaveFocus();
  });

  it('a click outside closes it: focus goes back to More, or stays on the control that was clicked', async () => {
    open();
    await user().click(more());
    await user().click(screen.getByTestId('path'));
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
    await waitFor(() => expect(more()).toHaveFocus());

    await user().click(more());
    await user().click(screen.getByRole('button', { name: 'On the page' }));
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(screen.getByRole('button', { name: 'On the page' })).toHaveFocus();
  });

  it('choosing a page opens it, closes the panel, returns focus and shows More as selected', async () => {
    open();
    expect(more()).not.toHaveAttribute('aria-current');
    await user().click(more());
    await user().click(screen.getByRole('link', { name: 'Vehicles' }));
    expect(screen.getByTestId('path')).toHaveTextContent('/vehicles');
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
    expect(more()).toHaveFocus();
    expect(more()).toHaveAttribute('aria-current', 'true');
  });

  it('works by keyboard alone, and tabbing out closes it', async () => {
    open();
    const u = user();
    more().focus();
    await u.keyboard('{Enter}');
    expect(screen.getByRole('link', { name: 'Instructors' })).toHaveFocus();
    await u.tab({ shift: true });
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
  });

  it.each([
    [{ businessName: undefined }, { businessName: 'Fallback Name Co' }, 'school', 'Fallback Name Co'],
    [{ businessName: undefined }, null, 'school', 'Driving School'],
    [{ businessName: undefined }, null, 'independent', 'My Business'],
    [{ businessName: 'Jane Drives' }, { businessName: 'Old' }, 'independent', 'Jane Drives'],
  ])("the school's name: settings %o, tenant %o, %s", async (settings, tenant, tenantType, name) => {
    localStorage.setItem('tenant_name', 'Stale Cached Name');
    Object.assign(state, { settings, tenant, tenantType });
    open();
    await user().click(more());
    const panel = screen.getByRole('navigation', { name: 'More pages' });
    expect(within(panel).getAllByText(name).length).toBeGreaterThan(0);
    expect(within(panel).getAllByText(tenantType === 'school' ? 'Driving School' : 'Independent Instructor').length).toBeGreaterThan(0);
    expect(screen.queryByText('Stale Cached Name')).toBeNull();
    localStorage.clear();
  });

  it("shows the school's logo when there is one", async () => {
    state.settings = { businessName: 'Riverside', logoUrl: '/logo.png' };
    open();
    await user().click(more());
    expect(screen.getByRole('navigation', { name: 'More pages' }).querySelector('img')).toHaveAttribute('src', '/logo.png');
  });
});

describe('the bar and the sheet (below 1024px)', () => {
  beforeEach(() => {
    state.wide = false;
  });

  it('the office has Home, Lessons, Students, Payments and Book; no rail, header or drawer', () => {
    open();
    expect(names(nav())).toEqual(['Home', 'Lessons', 'Students', 'Payments']);
    expect(screen.getByRole('button', { name: 'Book' })).toBeInTheDocument();
    for (const gone of ['More', 'Open menu', 'Close menu']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
    expect(screen.queryByRole('banner')).toBeNull();
  });

  it.each([
    ['owner', true], ['admin', true], ['staff', true], ['viewer', false], ['instructor', false],
  ])('Book for %s: %s', (role, shows) => {
    state.role = role;
    open();
    expect(screen.queryAllByRole('button', { name: 'Book' })).toHaveLength(shows ? 1 : 0);
  });

  it('Book opens the booking form over the page, and closing it comes back to Book', async () => {
    open('/payments');
    // Finishing a real one goes to the page's heading instead (startOfPage.test.tsx).
    for (const end of ['Cancel booking', 'Finish booking']) {
      await user().click(screen.getByRole('button', { name: 'Book' }));
      expect(screen.getByText('booking form')).toBeInTheDocument();
      expect(screen.getByTestId('path')).toHaveTextContent('/payments');
      await user().click(screen.getByRole('button', { name: end }));
      expect(screen.queryByText('booking form')).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Book' })).toHaveFocus());
    }
  });

  it('the sheet has the name, My profile, My look, every page not in the bar, and Log out', async () => {
    open();
    await user().click(avatar());
    const sheet = screen.getByRole('dialog', { name: 'Account and more pages' });
    expect(within(sheet).getByText('Sam Owner')).toBeInTheDocument();
    expect(within(sheet).getByText('Riverside Driving School')).toBeInTheDocument();
    expect(names(sheet)).toEqual([
      'My profile', 'My look',
      'Instructors', 'Vehicles', 'Scheduling', 'Certificates', 'Classroom', 'Archive',
      'Approvals', 'Treasury', 'Notifications', 'Notification History', 'Settings',
    ]);
    await user().click(within(sheet).getByRole('button', { name: 'Switch to dark mode' }));
    expect(toggleTheme).toHaveBeenCalledTimes(1);
    await user().click(within(sheet).getByRole('button', { name: 'Log out' }));
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('closes with Escape, the close button, the backdrop and a chosen page; focus goes back to the avatar', async () => {
    open();
    const u = user();
    const sheet = () => screen.queryByRole('dialog');
    const ways = [
      () => u.keyboard('{Escape}'),
      () => u.click(screen.getByRole('button', { name: 'Close' })),
      () => u.click(screen.getByTestId('menu-veil')),
      () => u.click(screen.getByRole('link', { name: 'Vehicles' })),
    ];
    for (const way of ways) {
      await u.click(avatar());
      expect(sheet()).toBeInTheDocument();
      await way();
      expect(sheet()).toBeNull();
      expect(avatar()).toHaveFocus();
    }
    expect(screen.getByTestId('path')).toHaveTextContent('/vehicles');
  });

  it('keeps the Tab key inside while open', async () => {
    open();
    await user().click(avatar());
    const sheet = screen.getByRole('dialog');
    for (let i = 0; i < 25; i++) {
      await user().tab();
      expect(sheet).toContainElement(document.activeElement as HTMLElement);
    }
    await user().tab({ shift: true });
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
  });

  it('something waiting: a dot on the avatar, said aloud, and the count on Approvals', async () => {
    state.approvals = { waiting: 2, myPending: 0 };
    open();
    expect(await screen.findByRole('button', { name: 'Account menu, 2 waiting for approval' })).toBeInTheDocument();
    expect(screen.getByTestId('waiting-dot')).toBeInTheDocument();
    await user().click(avatar());
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: /^Approvals/ })).toHaveTextContent('Approvals (2)');
  });

  it('nothing waiting: no dot', async () => {
    open();
    await waitFor(() => expect(summary).toHaveBeenCalled());
    expect(screen.queryByTestId('waiting-dot')).toBeNull();
  });

  it('the bar goes away while the on-screen keyboard is open, and comes back', () => {
    const vv = Object.assign(new EventTarget(), { height: window.innerHeight, scale: 1 });
    vi.stubGlobal('visualViewport', vv);
    open();
    const box = document.createElement('input');
    document.body.append(box);
    const resizeTo = (height: number) => act(() => {
      vv.height = height;
      vv.dispatchEvent(new Event('resize'));
    });
    act(() => box.focus());
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeInTheDocument(); // a box alone (hardware keyboard)
    resizeTo(window.innerHeight - 300);
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    resizeTo(window.innerHeight);
    expect(nav()).toBeInTheDocument();
    box.remove();
    vi.unstubAllGlobals();
  });
});

describe('instructors', () => {
  it.each([[true, 'rail'], [false, 'bar']])('get Today, Students, Certificates and Profile (wide: %s, %s); no Book, More or bell', (wide) => {
    state.role = 'instructor';
    state.wide = wide;
    open('/my/today');
    expect(names(nav())).toEqual(['Today', 'Students', 'Certificates', 'Profile']);
    expect(within(nav()).getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['Book', 'More']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Notifications' })).toBeNull();
  });

  it('no Certificates when the school has certificates off', () => {
    state.role = 'instructor';
    state.settings = { enableCertificates: false };
    open('/my/today');
    expect(names(nav())).toEqual(['Today', 'Students', 'Profile']);
  });
});

describe('the account menu on the rail', () => {
  const menu = () => screen.queryByRole('menu', { name: 'Account' });

  it('has the name, My profile, My look, light/dark and Log out, and stays open for light/dark', async () => {
    open();
    await user().click(avatar());
    expect(within(menu()!).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'My profile', 'My look', 'Switch to dark mode', 'Log out',
    ]);
    await user().click(within(menu()!).getByRole('menuitem', { name: 'Switch to dark mode' }));
    expect(toggleTheme).toHaveBeenCalledTimes(1);
    expect(menu()).toBeInTheDocument();
  });

  it('arrow keys move through it; Escape returns focus to the avatar', async () => {
    open();
    const u = user();
    await u.click(avatar());
    expect(screen.getByRole('menuitem', { name: 'My profile' })).toHaveFocus();
    await u.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Log out' })).toHaveFocus();
    await u.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'My look' })).toHaveFocus();
    await u.keyboard('{Escape}');
    expect(menu()).toBeNull();
    expect(avatar()).toHaveFocus();
  });

  it('More and the account menu are never open together', async () => {
    open();
    await user().click(more());
    await user().click(avatar());
    expect(menu()).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'More pages' })).toBeNull();
    fireEvent.mouseDown(more());
    await user().click(more());
    expect(menu()).toBeNull();
    expect(screen.getByRole('navigation', { name: 'More pages' })).toBeInTheDocument();
  });
});

// A student's own page (§111): "Take payment" and "Book a lesson" where the
// usual bar floats, and "..." in the avatar's corner.
describe('a page with a bar of its own', () => {
  const show = () => {
    const page = (own: boolean) => (
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/students/s-1']}>
          <AppLayout>
            {own && <><PageCorner /><PageBar label="Payment and booking"><button>Take payment</button></PageBar></>}
          </AppLayout>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const view = render(page(true));
    return { gone: () => view.rerender(page(false)) };
  };

  it('on a phone it takes the place of the usual bar, outside what scrolls, and gives it back', () => {
    state.wide = false;
    const { gone } = show();
    const bar = screen.getByRole('group', { name: 'Payment and booking' });
    expect(within(bar).getByRole('button', { name: 'Take payment' })).toBeInTheDocument();
    // Same place, size and glass as the usual one, so the page keeps the same room under it.
    expect(bar).toHaveClass('frame-bar', 'glass');
    expect(screen.getByRole('main')).not.toContainElement(bar);
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Account menu/ })).toBeNull();
    gone();
    expect(screen.queryByRole('group', { name: 'Payment and booking' })).toBeNull();
    expect(nav()).toBeInTheDocument();
    expect(avatar()).toBeInTheDocument();
    // Still in Students.
    expect(within(nav()).getByRole('link', { current: 'page' })).toHaveTextContent('Students');
  });
});
