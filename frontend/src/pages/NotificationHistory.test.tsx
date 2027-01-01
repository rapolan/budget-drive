import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as notifications from '../api/notifications';
import NotificationHistory from './NotificationHistory';
import { NotificationSettingsPage } from './NotificationSettings';

vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ settings: {} }) }));

beforeEach(() => {
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.spyOn(notifications, 'getNotificationHistory').mockResolvedValue({ success: true, data: [] } as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const show = (page: React.ReactElement) =>
  render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider></MemoryRouter>);

describe('Process Queue', () => {
  it.each([
    [true, 'Notification queue processed successfully!'],
    [false, 'Failed to process notification queue'],
  ])('worked: %s. The app says so itself', async (worked, words) => {
    const run = vi.spyOn(notifications, 'processNotificationQueue');
    if (worked) run.mockResolvedValue({ success: true } as never);
    else run.mockRejectedValue(new Error('no'));
    show(<NotificationHistory />);
    fireEvent.click(await screen.findByRole('button', { name: 'Process Queue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(run).toHaveBeenCalledTimes(1);
    expect(window.alert).not.toHaveBeenCalled();
  });
});

describe('Notification Settings', () => {
  it('has no button for a test email: it never sent one', () => {
    show(<NotificationSettingsPage />);
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /test email/i })).toBeNull();
  });
});
