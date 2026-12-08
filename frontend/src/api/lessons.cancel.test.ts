import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiClient } from './client';
import { lessonsApi } from './lessons';

vi.mock('./client', () => ({ apiClient: { post: vi.fn() } }));

/**
 * The exact body POST /lessons/:id/cancel receives (docs/ARCHITECTURE.md
 * §71): the office's cancel is unchanged - just { allowCorrection } - and
 * only the instructor's dialog adds cancelReason. The backend real-DB test
 * (cancelReasonRealDb.integration.test.ts) sends these same two shapes.
 */
describe('lessonsApi.cancel request body', () => {
  beforeEach(() => {
    vi.mocked(apiClient.post).mockReset();
    vi.mocked(apiClient.post).mockResolvedValue({ data: { success: true } });
  });

  it('office cancel (no reason): exactly { allowCorrection }', async () => {
    await lessonsApi.cancel('l1');
    await lessonsApi.cancel('l2', true);
    expect(vi.mocked(apiClient.post).mock.calls).toEqual([
      ['/lessons/l1/cancel', { allowCorrection: false }],
      ['/lessons/l2/cancel', { allowCorrection: true }],
    ]);
  });

  it('instructor cancel: { allowCorrection, cancelReason }', async () => {
    await lessonsApi.cancel('l1', false, 'student_requested');
    await lessonsApi.cancel('l2', true, 'instructor_or_school');
    expect(vi.mocked(apiClient.post).mock.calls).toEqual([
      ['/lessons/l1/cancel', { allowCorrection: false, cancelReason: 'student_requested' }],
      ['/lessons/l2/cancel', { allowCorrection: true, cancelReason: 'instructor_or_school' }],
    ]);
  });
});
