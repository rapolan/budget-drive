import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ConfirmStep } from '../ConfirmStep';
import type { SlotWithProximity } from '../GroupedAvailabilityView';

// docs/ARCHITECTURE.md §93: the booking note (lessons.notes) is shown on the
// instructor's calendar, so its box says so.

afterEach(cleanup);

function renderStep() {
  return render(
    <ConfirmStep
      selectedStudent={undefined}
      selectedSlot={
        {
          instructorName: 'Maria Lopez',
          proximityScore: 0,
          date: '2026-12-28',
          startTimeLocal: '10:00',
          endTimeLocal: '12:00',
        } as unknown as SlotWithProximity
      }
      lessonType="behind_wheel"
      duration={120}
      pickupAddress="12 Oak St"
      lessonNumber={null}
      setLessonNumber={vi.fn()}
      cost={75}
      setCost={vi.fn()}
      notes=""
      setNotes={vi.fn()}
      loading={false}
      formatShortDate={(d) => d}
      formatTime={(t) => t}
      getProximityBadge={() => ({ label: '', class: '' })}
      onBack={vi.fn()}
      onConfirm={vi.fn()}
      showPaymentNeededBanner={false}
    />
  );
}

describe('ConfirmStep: note for the instructor', () => {
  it('the note box is labelled "Note for the instructor" with the calendar hint', () => {
    renderStep();
    const box = screen.getByLabelText(/Note for the instructor/i);
    expect(box.tagName).toBe('TEXTAREA');
    expect(
      screen.getByText("Shown on the instructor's calendar. Don't include payments or private details.")
    ).toBeInTheDocument();
    expect(box).toHaveAccessibleDescription(
      "Shown on the instructor's calendar. Don't include payments or private details."
    );
  });
});
