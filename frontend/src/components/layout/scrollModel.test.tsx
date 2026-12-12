import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppLayout } from './AppLayout';
import { InstructorLayout } from './InstructorLayout';
import { ModalShell } from '@/components/common/ModalShell';

// fix/mobile-scroll (docs/ARCHITECTURE.md section 63): the app shell must
// fill exactly the visible screen (fixed inset-0), never h-screen (100vh is
// taller than the visible screen on phones, so the page behind the shell
// also scrolled - two stacked scrollers made swipes "stick"). <main> is the
// one scroll area and keeps its overscroll to itself.
//
// Header, Sidebar and the profile banner are stubbed: this test is only
// about the shell's own classes, not their contexts.
vi.mock('./Header', () => ({ Header: () => <header>header</header> }));
vi.mock('./Sidebar', () => ({ Sidebar: () => <aside>sidebar</aside> }));
vi.mock('./ProfileNameBanner', () => ({ ProfileNameBanner: () => null }));
// InstructorLayout reads the school's settings (§74: the My Certificates link).
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ settings: { enableCertificates: true } }) }));

afterEach(() => cleanup());

const layouts = [
  { name: 'AppLayout', ui: <AppLayout><p>page</p></AppLayout> },
  { name: 'InstructorLayout', ui: <MemoryRouter><InstructorLayout><p>page</p></InstructorLayout></MemoryRouter> },
];

for (const { name, ui } of layouts) {
  describe(`${name} scroll model (fix/mobile-scroll)`, () => {
    it('the outer shell is fixed to the visible screen, not h-screen', () => {
      const { container } = render(ui);
      const shell = container.firstElementChild as HTMLElement;
      expect(shell.className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed', 'inset-0', 'overflow-hidden']));
      expect(container.innerHTML).not.toMatch(/h-screen|100vh/);
    });

    it('<main> is the scroll area and contains its overscroll', () => {
      const { container } = render(ui);
      const main = container.querySelector('main') as HTMLElement;
      expect(main).toBeTruthy();
      expect(main.className.split(/\s+/)).toEqual(expect.arrayContaining(['overflow-y-auto', 'overscroll-contain']));
      expect(main.textContent).toContain('page');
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
