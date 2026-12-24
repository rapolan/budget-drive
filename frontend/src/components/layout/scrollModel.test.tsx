import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppLayout } from './AppLayout';
import { InstructorLayout } from './InstructorLayout';
import { ModalShell } from '@/components/common/ModalShell';

// fix/mobile-scroll (docs/ARCHITECTURE.md section 63): the app shell must
// fill exactly the visible screen (fixed inset-0), never h-screen (100vh is
// taller than the visible screen on phones, so the page behind the shell
// also scrolled - two stacked scrollers made swipes "stick"). <main> is the
// one scroll area and keeps its overscroll to itself.
//
// The rail, bar and profile banner are stubbed: this test is only
// about the shell's own classes, not their contexts.
vi.mock('./NavRail', () => ({ NavRail: () => <aside>rail</aside> }));
vi.mock('./BottomBar', () => ({ BottomBar: () => <aside>bar</aside> }));
vi.mock('./AccountSheet', () => ({ AccountButton: () => <button>avatar</button> }));
vi.mock('./ProfileNameBanner', () => ({ ProfileNameBanner: () => null }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: 'viewer' } }) }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: { enableCertificates: true }, tenant: null, tenantType: 'school' }),
}));

const realMatchMedia = window.matchMedia;
afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
});

const page = (Layout: typeof AppLayout) => (
  <QueryClientProvider client={new QueryClient()}>
    <Layout><p>page</p></Layout>
  </QueryClientProvider>
);
const layouts = [
  { name: 'AppLayout', wide: true, ui: page(AppLayout) },
  { name: 'AppLayout', wide: false, ui: page(AppLayout) },
  { name: 'InstructorLayout', wide: true, ui: page(InstructorLayout) },
  { name: 'InstructorLayout', wide: false, ui: page(InstructorLayout) },
];

for (const { name, wide, ui } of layouts) {
  describe(`${name} (${wide ? 'rail' : 'bar'}) scroll model (fix/mobile-scroll)`, () => {
    const show = () => {
      window.matchMedia = ((media: string) => ({
        matches: wide && media.includes('1024px'),
        media,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      return render(ui).container;
    };

    it('the outer shell is fixed to the visible screen, not h-screen', () => {
      const container = show();
      expect(screen.getByText(wide ? 'rail' : 'bar')).toBeInTheDocument();
      const shell = container.firstElementChild as HTMLElement;
      expect(shell.className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed', 'inset-0', 'overflow-hidden']));
      expect(container.innerHTML).not.toMatch(/h-screen|100vh/);
    });

    it('starts below the TEST bar', () => {
      expect((show().firstElementChild as HTMLElement).className).toContain('top-[var(--env-banner-h,0px)]');
    });

    it('<main> is the scroll area and contains its overscroll', () => {
      const container = show();
      const main = container.querySelector('main') as HTMLElement;
      expect(main).toBeTruthy();
      expect(main.className.split(/\s+/)).toEqual(expect.arrayContaining(['overflow-y-auto', 'overscroll-contain']));
      expect(main.textContent).toContain('page');
    });

    it('nothing else in the shell scrolls, and the background takes no clicks', () => {
      const container = show();
      const scrollers = [...container.querySelectorAll('*')].filter((el) => /overflow-(y-|x-)?(auto|scroll)/.test(el.className));
      expect(scrollers.map((el) => el.tagName)).toEqual(['MAIN']);
      const glow = container.querySelector('.page-glow') as HTMLElement;
      expect(glow.className.split(/\s+/)).toEqual(expect.arrayContaining(['pointer-events-none', 'print:hidden']));
      expect(container.querySelector('main')!.contains(glow)).toBe(false);
    });
  });
}

// Popup height: Tailwind sorts arbitrary-value utilities itself, so a bare
// "max-h-[90vh] max-h-[90dvh]" pair emits .max-h-[90vh] AFTER .max-h-[90dvh]
// and 90vh wins on every phone. The dvh value must sit behind the supports-
// variant, which Tailwind emits after base utilities: phones with dvh get
// 90dvh, older ones keep 90vh.
describe('ModalShell scroll card (fix/mobile-scroll)', () => {
  it('caps at 90vh with a supports-guarded 90dvh, scrolls, and contains its overscroll', () => {
    render(<ModalShell maxWidth="max-w-2xl"><p>popup</p></ModalShell>);
    const card = screen.getByText('popup').parentElement as HTMLElement;
    const classes = card.className.split(/\s+/);

    expect(classes).toEqual(expect.arrayContaining([
      'max-h-[90vh]',
      'supports-[height:100dvh]:max-h-[90dvh]',
      'overflow-y-auto',
      'overscroll-contain',
    ]));
    // A bare dvh class (no supports- variant) would never win - see above.
    expect(classes).not.toContain('max-h-[90dvh]');
  });
});
