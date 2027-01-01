import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorModal } from './InstructorModal';
import { instructorsApi } from '@/api';
import type { Instructor } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    instructorsApi: {
      ...actual.instructorsApi,
      create: vi.fn(),
      update: vi.fn(),
    },
  };
});

vi.mock('@/api/users', () => ({
  usersApi: { invite: vi.fn() },
}));

// The signed-in role - some actions are owner/admin only (§72). Owner
// unless a test says otherwise.
const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenantNow: {
      timezone: 'America/Los_Angeles',
      today: '2026-03-01',
      tomorrow: '2026-03-02',
      currentTime: '12:00',
      weekStart: '2026-02-22',
      weekEnd: '2026-02-28',
      monthBoundaries: { start: '2026-03-01', end: '2026-03-31' },
    },
  }),
}));

afterEach(cleanup);

function renderModal() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InstructorModal instructor={null} onClose={() => {}} />
    </QueryClientProvider>
  );
}

function renderModalEditing(instructor: Instructor) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <InstructorModal instructor={instructor} onClose={() => {}} />
    </QueryClientProvider>
  );
}

describe('InstructorModal create failure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a visible error message when instructor creation fails, instead of failing silently', async () => {
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      message: 'Request failed with status code 500',
      response: { data: { error: 'Internal server error' } },
    });

    renderModal();

    fireEvent.change(screen.getByPlaceholderText('First'), {
      target: { value: 'Test' },
    });
    fireEvent.change(screen.getByPlaceholderText('Last'), {
      target: { value: 'Instructor' },
    });
    fireEvent.change(screen.getByPlaceholderText('instructor@email.com'), {
      target: { name: 'email', value: 'test.instructor@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('(555) 123-4567'), {
      target: { name: 'phone', value: '555-0100' },
    });

    fireEvent.click(screen.getByRole('button', { name: /create instructor/i }));

    await waitFor(() => {
      expect(screen.getByText('Internal server error')).toBeInTheDocument();
    });
  });
});

describe('InstructorModal form fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['typed', 'pasted'])('a phone number %s with its 1 shows, and is saved, without it', async (how) => {
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: { id: 'instructor-1' } });
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByPlaceholderText('First'), 'Jane');
    await user.type(screen.getByPlaceholderText('Last'), 'Doe');
    await user.type(screen.getByPlaceholderText('instructor@email.com'), 'jane.doe@example.com');
    const phone = screen.getByPlaceholderText('(555) 123-4567');
    await user.click(phone);
    if (how === 'typed') await user.keyboard('1 619 555 0100');
    else await user.paste('+1 619 555 0100');
    expect(phone).toHaveValue('(619) 555-0100');
    await user.click(screen.getByRole('button', { name: /create instructor/i }));
    await waitFor(() => expect(instructorsApi.create).toHaveBeenCalledWith(expect.objectContaining({ phone: '(619) 555-0100' })));
  });

  it('joins first/middle/last name into fullName on submit', async () => {
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 'instructor-1' },
    });

    renderModal();

    fireEvent.change(screen.getByPlaceholderText('First'), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByPlaceholderText('Middle'), { target: { value: 'Q' } });
    fireEvent.change(screen.getByPlaceholderText('Last'), { target: { value: 'Doe' } });
    fireEvent.change(screen.getByPlaceholderText('instructor@email.com'), {
      target: { name: 'email', value: 'jane.doe@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('(555) 123-4567'), {
      target: { value: '5550100' },
    });

    fireEvent.click(screen.getByRole('button', { name: /create instructor/i }));

    await waitFor(() => {
      expect(instructorsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ fullName: 'Jane Q Doe' })
      );
    });
  });

  it('formats the phone input as (XXX) XXX-XXXX while typing', () => {
    renderModal();

    const phoneInput = screen.getByPlaceholderText('(555) 123-4567') as HTMLInputElement;
    fireEvent.change(phoneInput, { target: { value: '5551234567' } });

    expect(phoneInput.value).toBe('(555) 123-4567');
  });

  it('hourly rate shows blank (not "0") when unset, and typing over it never produces a leading zero', () => {
    renderModal();

    const rateInput = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    expect(rateInput.value).toBe('');

    fireEvent.change(rateInput, { target: { value: '5' } });
    expect(rateInput.value).toBe('5');
    expect(rateInput.value).not.toBe('05');

    fireEvent.change(rateInput, { target: { value: '' } });
    expect(rateInput.value).toBe('');
  });

  // Regression: Postgres numeric columns (instructors.hourly_rate) come back
  // through the API as strings ("25.00", not 25) - `|| 0` only falls back on
  // falsy values, it doesn't coerce a non-empty string, so editing an
  // existing instructor used to show the raw string in the number input.
  it('coerces a string-typed hourlyRate to a number when editing an existing instructor', () => {
    renderModalEditing({
      id: 'instructor-1',
      tenantId: 'tenant-1',
      fullName: 'Jane Doe',
      email: 'jane.doe@example.com',
      phone: '5550100',
      employmentType: 'w2_employee',
      hireDate: new Date('2026-01-01'),
      status: 'active',
      hourlyRate: '25.00' as unknown as number,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    } as Instructor);

    const rateInput = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    expect(rateInput.value).toBe('25');
  });
});

// feat/roles-model (docs/ARCHITECTURE.md §72): pay, service areas and app
// access are owner/admin only - staff edit contact details.
describe('InstructorModal - staff', () => {
  afterEach(() => {
    authRole.role = 'owner';
  });

  it('staff see no Hourly Rate, Service Area or App Access; the owner sees all three', () => {
    const editing = {
      id: 'instructor-1', tenantId: 'tenant-1', fullName: 'Jane Doe', email: 'jane.doe@example.com', phone: '5550100',
      employmentType: 'w2_employee', hireDate: new Date('2026-01-01'), status: 'active',
      createdAt: new Date('2026-01-01'), updatedAt: new Date('2026-01-01'),
    } as Instructor;

    authRole.role = 'staff';
    renderModalEditing(editing);
    expect(screen.queryByText('Hourly Rate')).not.toBeInTheDocument();
    expect(screen.queryByText('Service Area')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /grant access/i })).not.toBeInTheDocument();
    cleanup();

    authRole.role = 'owner';
    renderModalEditing(editing);
    expect(screen.getByText('Hourly Rate')).toBeInTheDocument();
    expect(screen.getByText('Service Area')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /grant access/i })).toBeInTheDocument();
  });
});

describe('InstructorModal - Grant Access (App Access section)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function editingInstructor(overrides: Partial<Instructor> = {}): Instructor {
    return {
      id: 'instructor-1',
      tenantId: 'tenant-1',
      fullName: 'Jane Doe',
      email: 'jane.doe@example.com',
      phone: '5550100',
      employmentType: 'w2_employee',
      hireDate: new Date('2026-01-01'),
      status: 'active',
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
      ...overrides,
    } as Instructor;
  }

  // Regression: handleGrantAccess previously did `if (!instructor?.email)
  // return;` with no feedback of any kind - clicking the button on an
  // instructor with no email on file looked completely broken (no error,
  // no alert, nothing). This is a real, reachable state, not hypothetical -
  // PUT /instructors/:id had no email validation, so the email field on
  // this same edit form could be cleared and saved.
  it('shows a clear error instead of silently doing nothing when the instructor has no email', async () => {
    const { usersApi } = await import('@/api/users');
    renderModalEditing(editingInstructor({ email: '' }));

    fireEvent.click(screen.getByRole('button', { name: /grant access/i }));

    await waitFor(() => {
      expect(screen.getByText(/needs an email address before you can grant them access/i)).toBeInTheDocument();
    });
    expect(usersApi.invite).not.toHaveBeenCalled();
  });

  it('calls usersApi.invite with role instructor and the instructor id when email is present', async () => {
    const { usersApi } = await import('@/api/users');
    (usersApi.invite as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} });

    renderModalEditing(editingInstructor());

    fireEvent.click(screen.getByRole('button', { name: /grant access/i }));

    await waitFor(() => {
      expect(usersApi.invite).toHaveBeenCalledWith(
        {
          email: 'jane.doe@example.com',
          role: 'instructor',
          instructorId: 'instructor-1',
        },
        expect.anything()
      );
    });
  });

  it('says in the window that it worked, and a double press invites once', async () => {
    const { usersApi } = await import('@/api/users');
    (usersApi.invite as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderModalEditing(editingInstructor());
    const grant = screen.getByRole('button', { name: /grant access/i });
    fireEvent.click(grant);
    fireEvent.click(grant);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Instructor invited successfully to the app!'));
    expect(usersApi.invite).toHaveBeenCalledTimes(1);
  });

  // Regression: onError previously did `alert(err.message)` - for an axios
  // error, .message is a generic transport string ("Request failed with
  // status code 409"), never the backend's actual reason
  // (err.response.data.error). The alert DID fire (not a silent failure),
  // but it showed useless text instead of the real error - a real, distinct
  // bug from the missing-email case.
  it('surfaces the real backend error message on invite failure, not a generic axios message', async () => {
    const { usersApi } = await import('@/api/users');
    (usersApi.invite as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      message: 'Request failed with status code 409',
      response: { data: { error: 'This user is already a member of this tenant' } },
    });

    renderModalEditing(editingInstructor());

    fireEvent.click(screen.getByRole('button', { name: /grant access/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('This user is already a member of this tenant');
    });
  });

  it('falls back to a generic message if the backend error has no message at all', async () => {
    const { usersApi } = await import('@/api/users');
    (usersApi.invite as ReturnType<typeof vi.fn>).mockRejectedValueOnce({
      message: 'Network Error',
    });

    renderModalEditing(editingInstructor());

    fireEvent.click(screen.getByRole('button', { name: /grant access/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to invite instructor. Please try again.');
    });
  });
});

describe('InstructorModal driver education classroom teacher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hides the credential fields until "Qualified to teach" is checked, then submits them', async () => {
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: { id: 'instructor-1' },
    });

    renderModal();

    expect(screen.queryByLabelText(/credential number/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/qualified to teach driver education classes/i));

    expect(screen.getByLabelText(/credential number/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/credential number/i), { target: { value: 'DE-CRED-1' } });

    fireEvent.change(screen.getByPlaceholderText('First'), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByPlaceholderText('Last'), { target: { value: 'Doe' } });
    fireEvent.change(screen.getByPlaceholderText('instructor@email.com'), {
      target: { name: 'email', value: 'jane.doe@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('(555) 123-4567'), { target: { value: '5550100' } });

    fireEvent.click(screen.getByRole('button', { name: /create instructor/i }));

    await waitFor(() => {
      expect(instructorsApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ isDeTeacher: true, deCredentialNumber: 'DE-CRED-1' })
      );
    });
  });

  it('pre-fills isDeTeacher and the credential fields when editing an existing DE-flagged instructor', () => {
    renderModalEditing({
      id: 'instructor-1',
      tenantId: 'tenant-1',
      fullName: 'Ms. Rivera',
      email: 'rivera@example.com',
      phone: '5550100',
      employmentType: 'w2_employee',
      hireDate: new Date('2026-01-01'),
      status: 'active',
      isDeTeacher: true,
      deCredentialNumber: 'DE-CRED-9',
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01'),
    } as Instructor);

    const checkbox = screen.getByLabelText(/qualified to teach driver education classes/i) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect((screen.getByLabelText(/credential number/i) as HTMLInputElement).value).toBe('DE-CRED-9');
  });
});

// fix/number-input-display (docs/TESTING.md section 2.120): the hourly rate
// box shows exactly what was typed, and that number is what gets saved.
describe('InstructorModal - hourly rate box shows what is typed, saves exactly that', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['99', 99],
    ['12.5', 12.5],
    ['12.50', 12.5],
    ['0.50', 0.5],
  ])('clear, type %j: the box shows it and the instructor is saved with %s', async (typed, sent) => {
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: { id: 'instructor-1' } });
    const user = userEvent.setup();
    renderModal();

    fireEvent.change(screen.getByPlaceholderText('First'), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByPlaceholderText('Last'), { target: { value: 'Doe' } });
    fireEvent.change(screen.getByPlaceholderText('instructor@email.com'), {
      target: { name: 'email', value: 'jane.doe@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('(555) 123-4567'), { target: { value: '5550100' } });

    const box = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, typed);
    expect(box.value).toBe(typed);

    await user.click(screen.getByRole('button', { name: /create instructor/i }));
    await waitFor(() =>
      expect(instructorsApi.create).toHaveBeenCalledWith(expect.objectContaining({ hourlyRate: sent }))
    );
  });
});

// fix/112-followups (docs/ARCHITECTURE.md section 87): an empty hourly rate
// means "not set" (stored NULL, the list shows N/A) - it is never sent as $0.
describe('InstructorModal - an empty hourly rate is "not set", never $0', () => {
  const existing = {
    id: 'instructor-1',
    tenantId: 'tenant-1',
    fullName: 'Jane Doe',
    email: 'jane.doe@example.com',
    phone: '5550100',
    employmentType: 'w2_employee',
    hireDate: new Date('2026-01-01'),
    status: 'active',
    hourlyRate: '25.00' as unknown as number,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
  } as Instructor;

  beforeEach(() => {
    vi.clearAllMocks();
    (instructorsApi.update as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'instructor-1' } });
    (instructorsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { id: 'instructor-2' } });
  });

  it('says next to the box that empty means not set', () => {
    renderModalEditing(existing);
    expect(screen.getByText(/leave empty if no rate is set/i)).toBeInTheDocument();
  });

  it('editing: clearing a $25.00 rate saves "not set" (null), not 0', async () => {
    const user = userEvent.setup();
    renderModalEditing(existing);

    const box = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    await user.clear(box);
    await user.click(screen.getByRole('button', { name: /update instructor/i }));

    await waitFor(() => expect(instructorsApi.update).toHaveBeenCalled());
    const sent = (instructorsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(sent.hourlyRate).toBeNull();
  });

  it('editing: typing 0 also saves "not set" (null), never $0', async () => {
    const user = userEvent.setup();
    renderModalEditing(existing);

    const box = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '0');
    await user.click(screen.getByRole('button', { name: /update instructor/i }));

    await waitFor(() => expect(instructorsApi.update).toHaveBeenCalled());
    expect((instructorsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1].hourlyRate).toBeNull();
  });

  it('editing: a real rate is still sent exactly as typed', async () => {
    const user = userEvent.setup();
    renderModalEditing(existing);

    const box = screen.getByPlaceholderText('35.00') as HTMLInputElement;
    await user.clear(box);
    await user.type(box, '42.50');
    await user.click(screen.getByRole('button', { name: /update instructor/i }));

    await waitFor(() => expect(instructorsApi.update).toHaveBeenCalled());
    expect((instructorsApi.update as ReturnType<typeof vi.fn>).mock.calls[0][1].hourlyRate).toBe(42.5);
  });

  it('creating with the box left empty sends "not set" (null)', async () => {
    renderModal();
    fireEvent.change(screen.getByPlaceholderText('First'), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByPlaceholderText('Last'), { target: { value: 'Doe' } });
    fireEvent.change(screen.getByPlaceholderText('instructor@email.com'), {
      target: { name: 'email', value: 'jane.doe@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('(555) 123-4567'), { target: { value: '5550100' } });
    fireEvent.click(screen.getByRole('button', { name: /create instructor/i }));

    await waitFor(() => expect(instructorsApi.create).toHaveBeenCalled());
    expect((instructorsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0].hourlyRate).toBeNull();
  });
});

describe('InstructorModal - hire date of a new instructor', () => {
  it("starts as the school's day, also when the browser or UTC is already a day further", () => {
    renderModal();
    expect(document.querySelector<HTMLInputElement>('input[name="hireDate"]')!.value).toBe('2026-03-01');
  });
});
