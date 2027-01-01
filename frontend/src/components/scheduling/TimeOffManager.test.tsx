import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TimeOffManager } from './TimeOffManager';
import { schedulingApi } from '@/api';
import type { InstructorTimeOff } from '@/types';
import { TIME_OFF_REASONS, getTimeOffReasonLabel } from '@/utils/timeOffReasons';

// fix/time-off-reason-dropdown (docs/ARCHITECTURE.md section 59): the
// Reason field is a dropdown of the exact codes the database accepts
// (it was free text, so "Vacation" / "Sick leave" failed with a 500).

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    schedulingApi: {
      ...actual.schedulingApi,
      getInstructorTimeOff: vi.fn(),
      createTimeOff: vi.fn(),
      updateTimeOff: vi.fn(),
      deleteTimeOff: vi.fn(),
    },
  };
});

const INSTRUCTOR_ID = 'instructor-1';

function timeOffRow(overrides: Partial<InstructorTimeOff> = {}): InstructorTimeOff {
  return {
    id: 'time-off-1',
    tenantId: 'tenant-1',
    instructorId: INSTRUCTOR_ID,
    startDate: new Date('2099-07-01T12:00:00Z'),
    endDate: new Date('2099-07-03T12:00:00Z'),
    startTime: null,
    endTime: null,
    reason: 'vacation',
    notes: null,
    isApproved: true,
    approvedBy: null,
    approvedAt: null,
    createdAt: new Date('2099-06-01T12:00:00Z'),
    updatedAt: new Date('2099-06-01T12:00:00Z'),
    ...overrides,
  };
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([]);
  vi.mocked(schedulingApi.createTimeOff).mockResolvedValue(timeOffRow());
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function openForm() {
  const user = userEvent.setup();
  render(<TimeOffManager instructorId={INSTRUCTOR_ID} />);
  await user.click(await screen.findByRole('button', { name: '+ Request Time Off' }));
  const container = document.querySelector('form') as HTMLFormElement;
  // Dates are required; fill them so only the reason is under test.
  fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value: '2099-07-01' } });
  fireEvent.change(container.querySelectorAll('input[type="date"]')[1], { target: { value: '2099-07-03' } });
  return { user, form: container };
}

describe('TimeOffManager - Reason dropdown', () => {
  it('Reason is a labelled dropdown (not a text box) with nothing selected and the seven friendly choices', async () => {
    await openForm();

    const reason = screen.getByLabelText('Reason *') as HTMLSelectElement;
    expect(reason.tagName).toBe('SELECT');
    expect(reason.required).toBe(true);
    expect(reason.value).toBe('');
    expect(screen.queryByPlaceholderText(/Vacation, Sick leave/)).not.toBeInTheDocument();

    const options = within(reason).getAllByRole('option') as HTMLOptionElement[];
    expect(options.map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Choose a reason'],
      ['vacation', 'Vacation'],
      ['sick', 'Sick'],
      ['personal', 'Personal'],
      ['training', 'Training'],
      ['maintenance', 'Vehicle maintenance'],
      ['holiday', 'Holiday'],
      ['other', 'Other'],
    ]);
    expect(options[0].disabled).toBe(true); // the placeholder can't be picked back
  });

  it.each(TIME_OFF_REASONS.map((r) => [r.label, r.value]))(
    'choosing "%s" sends the lowercase database value "%s"',
    async (label, value) => {
      const { user } = await openForm();

      await user.selectOptions(screen.getByLabelText('Reason *'), label);
      await user.click(screen.getByRole('button', { name: 'Submit Request' }));

      await waitFor(() => expect(schedulingApi.createTimeOff).toHaveBeenCalledTimes(1));
      expect(schedulingApi.createTimeOff).toHaveBeenCalledWith(
        expect.objectContaining({ instructorId: INSTRUCTOR_ID, reason: value, startDate: '2099-07-01', endDate: '2099-07-03' })
      );
    }
  );

  it('cannot be saved without choosing a reason (browser validation)', async () => {
    const { user } = await openForm();

    await user.click(screen.getByRole('button', { name: 'Submit Request' }));

    expect((screen.getByLabelText('Reason *') as HTMLSelectElement).validity.valueMissing).toBe(true);
    expect(schedulingApi.createTimeOff).not.toHaveBeenCalled();
  });

  it('cannot be saved without choosing a reason even if the form is submitted directly (the component\'s own check)', async () => {
    const { form } = await openForm();

    fireEvent.submit(form); // bypasses the browser's `required` check

    expect(await screen.findByText('Please choose a reason for the time off.')).toBeInTheDocument();
    expect(schedulingApi.createTimeOff).not.toHaveBeenCalled();
  });

  it('shows the server\'s message if a save is still rejected', async () => {
    vi.mocked(schedulingApi.createTimeOff).mockRejectedValueOnce({
      response: { data: { error: 'Invalid reason. Choose one of: vacation, sick, personal, training, maintenance, holiday, other.' } },
    });
    const { user } = await openForm();

    await user.selectOptions(screen.getByLabelText('Reason *'), 'Holiday');
    await user.click(screen.getByRole('button', { name: 'Submit Request' }));

    expect(await screen.findByText(/Invalid reason\. Choose one of:/)).toBeInTheDocument();
  });
});

describe('TimeOffManager - existing time off shows the friendly label', () => {
  it.each(TIME_OFF_REASONS.map((r) => [r.value, r.label]))('a stored "%s" is shown as "%s"', async (value, label) => {
    vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([timeOffRow({ reason: value })]);
    render(<TimeOffManager instructorId={INSTRUCTOR_ID} />);

    const table = await screen.findByRole('table');
    expect(within(table).getByText(label)).toBeInTheDocument();
  });

  it('an unknown stored value is shown as-is, and a missing one as an em dash', () => {
    expect(getTimeOffReasonLabel('something_new')).toBe('something_new');
    expect(getTimeOffReasonLabel('')).toBe('—');
    expect(getTimeOffReasonLabel(null)).toBe('—');
  });
});

describe('TimeOffManager - deleting', () => {
  const ask = async () => {
    vi.mocked(schedulingApi.getInstructorTimeOff).mockResolvedValue([timeOffRow({ isApproved: false })]);
    render(<TimeOffManager instructorId={INSTRUCTOR_ID} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    return screen.getByRole('dialog', { name: 'Delete this time off request?' });
  };

  it("asks in the app's own window, and says which one it is about", async () => {
    const question = await ask();
    expect(question).toHaveClass('window-glass');
    expect(question).toHaveTextContent('Vacation, Jul 1, 2099 to Jul 3, 2099');
    expect(schedulingApi.deleteTimeOff).not.toHaveBeenCalled();
  });

  it('Keep deletes nothing', async () => {
    fireEvent.click(within(await ask()).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(schedulingApi.deleteTimeOff).not.toHaveBeenCalled();
  });

  it('Delete deletes it, once on a double press', async () => {
    vi.mocked(schedulingApi.deleteTimeOff).mockResolvedValue(undefined as never);
    const yes = within(await ask()).getByRole('button', { name: 'Delete' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(schedulingApi.deleteTimeOff).mock.calls).toEqual([['time-off-1']]);
  });

  it('a refusal is said in the question', async () => {
    vi.mocked(schedulingApi.deleteTimeOff).mockRejectedValue({ response: { data: { error: 'Already approved' } } });
    const question = await ask();
    fireEvent.click(within(question).getByRole('button', { name: 'Delete' }));
    expect(await within(question).findByRole('alert')).toHaveTextContent('Already approved');
  });
});
