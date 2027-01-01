import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calendarFeedApi } from '@/api';
import { CalendarSync } from './CalendarSync';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The old link stops working at once, so this always asks (docs/ARCHITECTURE.md §133).
describe('CalendarSync - a new link', () => {
  const ask = async () => {
    vi.spyOn(calendarFeedApi, 'getStatus').mockResolvedValue({ hasCalendarFeed: true, feedUrl: 'https://example.com/feed.ics' } as never);
    const regenerate = vi.spyOn(calendarFeedApi, 'regenerate').mockResolvedValue({ success: true } as never);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CalendarSync instructorId="i-1" /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate URL' }));
    return { regenerate, question: screen.getByRole('dialog', { name: 'Regenerate the URL?' }) };
  };

  it("asks in the app's own window; no changes nothing", async () => {
    const { regenerate, question } = await ask();
    expect(question).toHaveClass('window-glass');
    expect(question).toHaveTextContent('The instructor will need to re-subscribe with the new URL.');
    fireEvent.click(within(question).getByRole('button', { name: 'Keep this one' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(regenerate).not.toHaveBeenCalled();
  });

  it('yes makes one, once on a double press', async () => {
    const { regenerate, question } = await ask();
    const yes = within(question).getByRole('button', { name: 'Regenerate URL' });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(regenerate.mock.calls).toEqual([['i-1']]);
    expect(screen.getByText(/URL has been regenerated/)).toBeInTheDocument();
  });

  it('a failure is said in the question', async () => {
    const { regenerate, question } = await ask();
    regenerate.mockRejectedValue({ response: { data: { error: 'Not now' } } });
    fireEvent.click(within(question).getByRole('button', { name: 'Regenerate URL' }));
    expect(await within(question).findByRole('alert')).toHaveTextContent('Not now');
  });
});
