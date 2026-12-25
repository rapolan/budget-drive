import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { installSchool, lessonOn, removeSchool, renderLessons, school, THURSDAY } from '@/test/lessonsPage';
import { LessonsPage } from '@/pages/Lessons';
import { CancelLessonDialog } from './CancelLessonDialog';
import { CompleteLessonDialog } from './CompleteLessonDialog';

// What is read in front of the calendar must not show it through. The token
// bg-surface is solid in light and dark; bg-surface/95 is not.
vi.mock('@/contexts/AuthContext', async () => (await import('@/test/lessonsPage')).authContext);
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/lessonsPage')).tenantContext);

beforeEach(() => installSchool());
afterEach(() => {
  cleanup();
  removeSchool();
});

const SEE_THROUGH = /(^|[\s!])bg-surface\/\d/;
const grounds = (el: Element) => [el, ...el.querySelectorAll('*')].map((e) => e.getAttribute('class') ?? '').filter((c) => SEE_THROUGH.test(c));

describe('lesson panels are solid', () => {
  it.each([
    ['the sheet, from Week', 1366, 'week', 'dialog'],
    ['the sheet, on a phone', 390, 'day', 'dialog'],
    ['beside the day', 1366, 'day', 'region'],
  ])('%s', async (_name, width, view, role) => {
    installSchool({ width });
    sessionStorage.setItem('lessons-view-mode', view);
    school.lessons = [lessonOn(THURSDAY, 'Nora Hayes', '15:00', '17:00')];
    renderLessons(<LessonsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Nora Hayes/ }));
    const panel = await screen.findByRole(role, { name: 'Lesson details' });
    expect(grounds(panel)).toEqual([]);
    expect(panel.querySelector('.bg-surface, .page-card')).not.toBeNull();
  });

  it('the instructor\'s Cancel and Complete dialogs', () => {
    const shared = { studentName: 'Nora Hayes', when: 'today', pending: false, error: null, onClose: () => {}, onConfirm: () => {} };
    const { container } = render(
      <>
        <CancelLessonDialog {...shared} />
        <CompleteLessonDialog {...shared} />
      </>
    );
    expect(container.querySelectorAll('[data-modal]')).toHaveLength(2);
    expect(grounds(container)).toEqual([]);
  });
});
