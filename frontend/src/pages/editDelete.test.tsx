// The "…" of an instructor and a vehicle, in the table and on the cards (docs/ARCHITECTURE.md §134).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installSchool, removeSchool, school, setWidth } from '@/test/studentsPage';
import { InstructorsPage } from './Instructors';
import { VehiclesPage } from './Vehicles';
import { instructorsApi, vehiclesApi } from '@/api';

const auth = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-1', role: auth.role } }) }));
vi.mock('@/contexts/TenantContext', async () => (await import('@/test/studentsPage')).tenantContext);

const PAGES = {
  Instructors: { Page: InstructorsPage, name: 'Pat Teacher', of: 'Pat Teacher', edits: 'Pat Teacher', asks: 'Are you sure you want to delete this instructor?' },
  Vehicles: { Page: VehiclesPage, name: '2022 Toyota Corolla, TEST123', of: '2022 Toyota Corolla, TEST123', edits: 'Edit Vehicle', asks: 'Are you sure you want to delete this vehicle?' },
} as const;
const open = async (name: keyof typeof PAGES, view: 'table' | 'cards') => {
  sessionStorage.setItem(`${name.toLowerCase()}-view-mode`, JSON.stringify(view));
  const { Page, of } = PAGES[name];
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Page /></MemoryRouter></QueryClientProvider>);
  await press(screen.getByRole('button', { name: view === 'table' ? 'Table view' : 'Card view' }));
  return screen.findByRole('button', { name: `Actions for ${of}` });
};
const press = async (button: HTMLElement) => { await act(async () => void fireEvent.click(button)); };

beforeEach(() => {
  auth.role = 'owner';
  setWidth(true);
  installSchool();
  Object.assign(school.answers, {
    'GET /vehicles': [{ id: 'v-1', make: 'Toyota', model: 'Corolla', year: 2022, licensePlate: 'TEST123', status: 'active', ownershipType: 'school_owned' }],
    'GET /instructors': [{ id: 'i-1', fullName: 'Pat Teacher', email: 'pat@example.com', phone: '555-0100', employmentType: 'w2_employee', hireDate: '2020-01-01', status: 'active', hourlyRate: 30 }],
  });
});
afterEach(() => { cleanup(); removeSchool(); vi.restoreAllMocks(); sessionStorage.clear(); });

describe.each(['Instructors', 'Vehicles'] as const)('%s', (name) => {
  const { edits, of, asks } = PAGES[name];
  const api = name === 'Instructors' ? instructorsApi : vehiclesApi;

  it.each(['table', 'cards'] as const)('%s: Delete asks with the name; "Cancel" deletes nothing, "Delete" deletes this one', async (view) => {
    const remove = vi.spyOn(api, 'delete').mockResolvedValue({ success: true } as never);
    await press(await open(name, view));
    await press(screen.getByRole('button', { name: 'Delete' }));
    const ask = () => screen.getByRole('dialog', { name: `Delete ${of}?` });
    expect(ask()).toHaveTextContent(asks);
    await press(within(ask()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    await press(screen.getByRole('button', { name: `Actions for ${of}` }));
    await press(screen.getByRole('button', { name: 'Delete' }));
    await press(within(ask()).getByRole('button', { name: 'Delete' }));
    expect(remove.mock.calls).toEqual([[name === 'Instructors' ? 'i-1' : 'v-1']]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each(['table', 'cards'] as const)('%s: Edit opens the form, and the menu itself opens nothing else', async (view) => {
    await press(await open(name, view));
    expect(screen.queryByRole('dialog', { name: edits })).toBeNull();
    await press(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('heading', { level: 2, name: edits })).toBeInTheDocument();
  });
});

it('staff edit an instructor and never see Delete, as before', async () => {
  auth.role = 'staff';
  await press(await open('Instructors', 'table'));
  expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
});
