import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyCertificatesPage } from './MyCertificates';
import { certificateStockApi } from '@/api';
import { STATE_LABELS, type MyCertificates } from '@/api/certificateStock';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return { ...actual, certificateStockApi: { ...actual.certificateStockApi, mine: vi.fn() } };
});
const tenantNow = { today: '2026-12-30', currentTime: '10:00', timezone: 'America/Los_Angeles' };
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => ({ tenantNow }) }));

const mine = vi.mocked(certificateStockApi.mine);
type Held = MyCertificates['holding'][number];
type Recorded = MyCertificates['recorded'][number];
const held = (more: Partial<Held> = {}): Held => ({ serialNumber: 'A4471204', heldSince: '2026-12-18', daysHeld: 12, heldTooLong: false, pendingApproval: false, ...more });
const recorded = (more: Partial<Recorded> = {}): Recorded => ({ serialNumber: 'A4471198', state: 'issued', stateLabel: 'Issued', stateOn: '2026-12-12', studentName: 'Jordan Vance', note: null, ...more });

function open(holding: Held[], handedIn: Recorded[] = []) {
  mine.mockResolvedValue({ holding, recorded: handedIn, heldTooLongDays: 45 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><InstructorMyCertificatesPage /></QueryClientProvider>);
}
/** What is seen, without what only a screen reader gets; and what a screen reader gets. */
const seen = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('.sr-only').forEach((e) => e.remove());
  return copy.textContent;
};
const heard = (el: Element) => {
  const copy = el.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((e) => e.remove());
  return copy.textContent;
};
const forms = async (title: string) => within(await screen.findByRole('region', { name: title })).getAllByRole('listitem');

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('Certificates (instructor, §74)', () => {
  it('the forms they hold, with the number and since when', async () => {
    open([held(), held({ serialNumber: 'A4471205', heldSince: '2025-12-31' })]);
    expect(await screen.findByRole('heading', { name: 'Forms you hold 2', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Certificates', level: 1 })).toBeInTheDocument();
    expect((await forms('Forms you hold')).map(seen)).toEqual(['A4471204Since Dec 18', 'A4471205Since Dec 31, 2025']);
  });

  it('held too long is what the server says, comes first, and asks for the worksheet', async () => {
    open([held({ daysHeld: 400 }), held({ serialNumber: 'A4471203', heldSince: '2026-11-14', daysHeld: 46, heldTooLong: true })]);
    const [first, second] = await forms('Forms you hold');
    expect(seen(first)).toBe('A4471203Held for 46 days. Please hand in your worksheet.Since Nov 14');
    expect(first.className).toContain('warning');
    expect(seen(second)).toBe('A4471204Since Dec 18');
    expect(second.className).not.toContain('warning');
  });

  it('waiting for approval is said, and then nobody is asked for a worksheet that is already in', async () => {
    open([held({ pendingApproval: true }), held({ serialNumber: 'A1', daysHeld: 50, heldTooLong: true, pendingApproval: true })]);
    const [tooLong, other] = await forms('Forms you hold');
    expect(seen(tooLong)).toContain('Held for 50 days. Waiting for approval.');
    expect(seen(tooLong)).not.toContain('Please');
    expect(seen(other)).toBe('A4471204Since Dec 18. Waiting for approval');
  });

  it.each([
    [recorded(), 'Jordan VanceIssued, A4471198Dec 12'],
    [recorded({ state: 'voided', stateLabel: 'Voided', studentName: null, note: 'Wrote wrong date', stateOn: '2026-12-03' }), 'A4471198VoidedWrote wrong dateDec 3'],
    [recorded({ state: 'lost_stolen', stateLabel: 'Lost or stolen', studentName: null, note: 'Left in the car', stateOn: '2025-12-03' }), 'A4471198Lost or stolenLeft in the carDec 3, 2025'],
    [recorded({ stateOn: null, studentName: null }), 'A4471198Issued'],
  ])('handed in %#', async (form, said) => {
    open([held()], [form]);
    expect(await screen.findByRole('heading', { name: 'Handed in 1', level: 2 })).toBeInTheDocument();
    expect(seen((await forms('Handed in'))[0])).toBe(said);
    expect(said).toContain(STATE_LABELS[form.state]);
  });

  it('serial numbers are read out digit by digit', async () => {
    open([held()], [recorded()]);
    expect(heard((await forms('Forms you hold'))[0])).toBe('A 4 4 7 1 2 0 4Since Dec 18');
    expect(heard((await forms('Handed in'))[0])).toBe('Jordan VanceIssued, A 4 4 7 1 1 9 8Dec 12');
  });

  it('no forms: one small card, and what was handed in stays', async () => {
    open([]);
    expect(await screen.findByRole('heading', { name: 'You hold no forms' })).toBeInTheDocument();
    expect(screen.getByText('The office hands out the DL 400D forms.')).toBeInTheDocument();
    expect(screen.queryByText(/Handed in/)).toBeNull();
    cleanup();
    open([], [recorded()]);
    expect(await forms('Handed in')).toHaveLength(1);
    expect(screen.getByText('You hold no forms')).toBeInTheDocument();
  });

  it('is read-only: nothing to press, no "Scan", no date of birth or permit', async () => {
    open([held({ heldTooLong: true })], [recorded()]);
    await forms('Handed in');
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(document.body.textContent).not.toMatch(/scan|coming soon|date of birth|permit/i);
    expect(mine).toHaveBeenCalledTimes(1);
  });

  it('loading, and a failure with "Try again"', async () => {
    open([held()]);
    expect(screen.getByRole('status', { name: 'Loading your certificates' })).toBeInTheDocument();
    cleanup();
    open([held()]);
    mine.mockReset().mockRejectedValueOnce(new Error('500')).mockResolvedValue({ holding: [held()], recorded: [], heldTooLongDays: 45 });
    cleanup();
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><InstructorMyCertificatesPage /></QueryClientProvider>);
    expect(await screen.findByRole('alert')).toHaveTextContent("Your certificates didn't load.");
    expect(screen.queryByText('You hold no forms')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await forms('Forms you hold')).toHaveLength(1);
  });
});
