import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageHeader } from './PageHeader';

// The one page title (docs/ARCHITECTURE.md section 103).
describe('PageHeader', () => {
  it('shows the title as the one main heading, with the text, back link and buttons it is given', () => {
    render(<PageHeader back={<a href="/">Back</a>} title="Lessons" subtitle="Manage lessons" actions={<button>Add</button>} />);
    const title = screen.getByRole('heading', { level: 1, name: 'Lessons' });
    // 36px on a phone, 34px from 1024px, weight 600.
    expect(title.className.split(/\s+/)).toEqual(
      expect.arrayContaining(['text-4xl', 'lg:text-[34px]', 'font-semibold', 'tracking-[-0.035em]', '!leading-[1.05]'])
    );
    for (const text of ['Manage lessons', 'Back', 'Add']) expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('leaves out what it is not given', () => {
    const { container } = render(<PageHeader title="Archive" actions={false} />);
    expect(container.querySelectorAll('p, button, a')).toHaveLength(0);
    expect(container.firstElementChild!.children).toHaveLength(1);
  });

  it('is the only place a page inside the frame writes its main title', () => {
    const pages = path.resolve(process.cwd(), 'src/pages');
    // Not inside the frame: sign-in and set-up, the legal pages, and paper.
    // Student: a person's name with their ring, no page title (§111).
    const outside = ['Login', 'Signup', 'AcceptInvite', 'Onboarding', 'Privacy', 'Terms', 'Dl803Print', 'Student'];
    const own = (fs.readdirSync(pages, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.tsx') && !f.includes('.test.') && !outside.includes(path.basename(f, '.tsx')))
      .filter((f) => fs.readFileSync(path.join(pages, f), 'utf8').includes('<h1'));
    expect(own).toEqual([]);
  });
});
