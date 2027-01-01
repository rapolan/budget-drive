// Something typed in a tab of Settings is not lost without a question (docs/ARCHITECTURE.md §116).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schedulingApi, tenantsApi } from '@/api';
import { FollowHistory } from '@/test/FollowHistory';
import { SettingsPage } from './Settings';

const school = vi.hoisted(() => ({ settings: { businessName: 'Test School', defaultLessonCost: '150.00', timezone: 'America/New_York', primaryColor: '#3B82F6' } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', role: 'owner' } }) }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ settings: school.settings, tenant: null, loading: false, error: null, refreshSettings: async () => undefined, updateTheme: () => undefined }),
}));
vi.mock('./TeamSettings', () => ({ TeamSettings: () => <p>The team</p> }));
vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, tenantsApi: { ...actual.tenantsApi, updateSettings: vi.fn() }, schedulingApi: { ...actual.schedulingApi, getSchedulingSettings: vi.fn(), updateSchedulingSettings: vi.fn() } };
});

let back = () => {};
const Outside = () => {
  const navigate = useNavigate();
  back = () => navigate(-1);
  return <Link to="/students">Students</Link>;
};
const open = (path = '/settings') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/before', path]} initialIndex={1}>
      <FollowHistory />
      <Outside />
      <Routes><Route path="/settings" element={<SettingsPage />} /><Route path="/students" element={<p>The students</p>} /><Route path="*" element={<p>Before</p>} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>
);
const tab = (name: string) => screen.getByRole('tab', { name });
const press = async (button: HTMLElement) => { await act(async () => void fireEvent.click(button)); };
const question = () => screen.queryByRole('dialog', { name: 'Leave without saving?' });
const answer = async (name: string) => press(within(question()!).getByRole('button', { name }));
const reloadIsStopped = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

const TABS: [string, RegExp][] = [['General', /^school name/i], ['Scheduling', /buffer time between lessons/i], ['Branding', /logo url/i]];
const typeIn = async (name: string, label: RegExp) => {
  await press(tab(name));
  const box = await screen.findByLabelText<HTMLInputElement>(label);
  await waitFor(() => expect(box.value).not.toBe('120'));
  const was = box.value;
  await act(async () => void fireEvent.change(box, { target: { value: name === 'Scheduling' ? '40' : 'https://typed.example' } }));
  return { box, was };
};

beforeEach(() => {
  vi.mocked(schedulingApi.getSchedulingSettings).mockResolvedValue({ defaultLessonDuration: 90, bufferTimeBetweenLessons: 30, defaultMaxStudentsPerDay: 3 } as never);
  vi.mocked(schedulingApi.updateSchedulingSettings).mockResolvedValue({} as never);
  vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe.each(TABS)('%s', (name, label) => {
  it('another tab: asks first, "Keep editing" keeps what was typed, "Leave" goes', async () => {
    open();
    const { box } = await typeIn(name, label);
    const typed = box.value;
    await press(tab('Team'));
    expect(question()).toHaveTextContent('What you changed is not saved yet.');
    await answer('Keep editing');
    expect(screen.getByLabelText(label)).toHaveValue(box.type === 'number' ? Number(typed) : typed);
    await press(tab('Team'));
    await answer('Leave');
    expect(screen.getByText('The team')).toBeInTheDocument();
    expect(reloadIsStopped()).toBe(false);
  });

  it('nothing typed, or typed back again: no question', async () => {
    open();
    const { box, was } = await typeIn(name, label);
    expect(reloadIsStopped()).toBe(true);
    fireEvent.change(box, { target: { value: was } });
    expect(reloadIsStopped()).toBe(false);
    await press(tab('Team'));
    expect(question()).toBeNull();
    expect(screen.getByText('The team')).toBeInTheDocument();
  });
});

describe('leaving the page', () => {
  it('a link of the app asks first, and then goes where it goes', async () => {
    open();
    await typeIn('General', /^school name/i);
    await press(screen.getByRole('link', { name: 'Students' }));
    await answer('Keep editing');
    expect(screen.getByLabelText(/^school name/i)).toHaveValue('https://typed.example');
    await press(screen.getByRole('link', { name: 'Students' }));
    await answer('Leave');
    expect(await screen.findByText('The students')).toBeInTheDocument();
    await act(async () => back());
    expect(await screen.findByRole('tab', { name: 'General' })).toBeInTheDocument();
    await act(async () => back());
    expect(await screen.findByText('Before')).toBeInTheDocument();
  });

  it('Back asks first, and then goes to the page before it', async () => {
    open();
    await typeIn('General', /^school name/i);
    await act(async () => back());
    await waitFor(() => expect(question()).toBeInTheDocument());
    await answer('Keep editing');
    expect(screen.getByLabelText(/^school name/i)).toHaveValue('https://typed.example');
    await act(async () => back());
    await answer('Leave');
    expect(await screen.findByText('Before')).toBeInTheDocument();
  });

  it('saved: no question any more', async () => {
    open();
    await typeIn('Scheduling', /buffer time between lessons/i);
    vi.mocked(schedulingApi.getSchedulingSettings).mockResolvedValue({ defaultLessonDuration: 90, bufferTimeBetweenLessons: 40, defaultMaxStudentsPerDay: 3 } as never);
    await press(screen.getByRole('button', { name: 'Save Scheduling Settings' }));
    expect(schedulingApi.updateSchedulingSettings).toHaveBeenCalledWith({ defaultLessonDuration: 90, bufferTimeBetweenLessons: 40, defaultMaxStudentsPerDay: 3 });
    await press(tab('Team'));
    expect(question()).toBeNull();
    expect(screen.getByText('The team')).toBeInTheDocument();
  });
});

describe('the tabs', () => {
  it.each(['/settings', '/settings?tab=notifications', '/settings#notifications'])('%s: no Notifications, and the normal first tab', async (path) => {
    open(path);
    expect(screen.queryByRole('tab', { name: 'Notifications' })).toBeNull();
    expect(tab('Scheduling')).toHaveAttribute('aria-selected', 'true');
  });

  it('no stars, emojis or raw names of the database', async () => {
    open();
    for (const name of ['General', 'Scheduling', 'Features', 'Branding']) {
      await press(tab(name));
      await screen.findByRole('tabpanel');
      await waitFor(() => expect(screen.queryByRole('status', { name: /loading/i })).toBeNull());
      expect(document.body.textContent, name).not.toMatch(/\p{Extended_Pictographic}|[✓✗⭐]|driver_education/u);
    }
  });
});

describe('a quick choice saves the same number as before', () => {
  it.each([['8h', 'defaultHoursRequired', 8], ['90m', 'standardLessonLengthMinutes', 90], ['$200', 'defaultLessonCost', 200], ['3', 'maxLessonsPerStudentPerDay', 3],
    ['$75', 'cancellationFeeAmount', 75], ['48h', 'cancellationFeeWindowHours', 48], ['Auto', 'lessonCompletionMode', 'auto'], ['School', 'cancellationFeePayee', 'school']])('%s', async (name, field, value) => {
    open();
    await press(tab('General'));
    const all = screen.getAllByRole('button', { name });
    await press(all[all.length - 1]);
    await press(screen.getByRole('button', { name: 'Save General Settings' }));
    expect(tenantsApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ [field]: value }));
  });
});
