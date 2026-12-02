import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { authApi } from '@/api/auth';
import { markSessionEnded, hasSessionEndedNotice, clearSessionEndedNotice } from '@/api/sessionEnd';

vi.mock('@/api/auth', async () => {
  const actual = await vi.importActual<typeof import('@/api/auth')>('@/api/auth');
  return {
    ...actual,
    authApi: {
      ...actual.authApi,
      getCurrentUser: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
    },
  };
});

function rejectionWithStatus(status: number, message = 'error') {
  return Object.assign(new Error(message), { response: { status, data: { error: message } } });
}

afterEach(cleanup);

// Regression coverage: refreshUser's catch block previously treated ANY
// rejected getCurrentUser() call - a 401 (invalid token), a 429 (rate
// limit), or a network error - identically: clear auth_token/tenant_id and
// force user to null. A transient 429 has nothing to do with whether the
// token is still valid, and clearing credentials on it silently logged the
// user out from under an in-progress action. Only a real 401 should do that.
describe('AuthContext - refreshUser error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('clears the token and sets user to null on a 401 (real auth failure)', async () => {
    localStorage.setItem('auth_token', 'stale-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    (authApi.getCurrentUser as ReturnType<typeof vi.fn>).mockRejectedValue(rejectionWithStatus(401, 'Invalid token'));

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('tenant_id')).toBeNull();
  });

  it('leaves the token and does not force logout on a 429 (rate limit)', async () => {
    localStorage.setItem('auth_token', 'still-valid-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    (authApi.getCurrentUser as ReturnType<typeof vi.fn>).mockRejectedValue(
      rejectionWithStatus(429, 'Too many requests. Please try again later.')
    );

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Credentials are untouched - a rate-limit response is not proof the
    // token is invalid.
    expect(localStorage.getItem('auth_token')).toBe('still-valid-token');
    expect(localStorage.getItem('tenant_id')).toBe('tenant-1');
  });

  it('leaves the token and does not force logout on a generic network error (no response)', async () => {
    localStorage.setItem('auth_token', 'still-valid-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    (authApi.getCurrentUser as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('Network Error'));

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(localStorage.getItem('auth_token')).toBe('still-valid-token');
    expect(localStorage.getItem('tenant_id')).toBe('tenant-1');
  });

  it('sets user on a successful response', async () => {
    localStorage.setItem('auth_token', 'valid-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    (authApi.getCurrentUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: {
        id: 'user-1',
        email: 'admin@example.com',
        fullName: 'Admin User',
        phone: null,
        profilePhotoUrl: null,
        emailVerified: true,
        lastLoginAt: null,
        createdAt: new Date().toISOString(),
        role: 'admin',
        membershipStatus: 'active',
        instructorId: null,
      },
    });

    const { result } = renderHook(() => useAuth(), { wrapper: AuthProvider });

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.user?.email).toBe('admin@example.com');
    expect(result.current.isAuthenticated).toBe(true);
  });
});

// fix/session-tokens (docs/ARCHITECTURE.md section 64).
describe('AuthContext - logout and session end', () => {
  const signedInUser = {
    id: 'user-1',
    email: 'staff@example.com',
    fullName: 'Staff User',
    phone: null,
    profilePhotoUrl: null,
    emailVerified: true,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    role: 'staff',
    membershipStatus: 'active',
    instructorId: null,
  };

  async function renderSignedIn() {
    localStorage.setItem('auth_token', 'token-1');
    localStorage.setItem('tenant_id', 'tenant-1');
    (authApi.getCurrentUser as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: signedInUser });
    const hook = renderHook(() => useAuth(), { wrapper: AuthProvider });
    await waitFor(() => expect(hook.result.current.isAuthenticated).toBe(true));
    return hook;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearSessionEndedNotice();
  });

  it('logout calls POST /auth/logout while the token is still stored, then clears it', async () => {
    const { result } = await renderSignedIn();
    let tokenDuringCall: string | null = 'not-called';
    (authApi.logout as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      tokenDuringCall = localStorage.getItem('auth_token');
      return { success: true };
    });

    await act(() => result.current.logout());

    expect(authApi.logout).toHaveBeenCalledTimes(1);
    expect(tokenDuringCall).toBe('token-1'); // the request could carry the token
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('tenant_id')).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('logout still clears local storage and signs out when the API call fails', async () => {
    const { result } = await renderSignedIn();
    (authApi.logout as ReturnType<typeof vi.fn>).mockRejectedValue(rejectionWithStatus(500, 'Internal server error'));

    await act(() => result.current.logout());

    expect(authApi.logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('tenant_id')).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('a deliberate logout clears any leftover "session ended" notice', async () => {
    const { result } = await renderSignedIn();
    sessionStorage.setItem('session_ended_notice', '1');
    (authApi.logout as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true });

    await act(() => result.current.logout());

    expect(hasSessionEndedNotice()).toBe(false);
  });

  it('when the API client reports the session ended, the user is signed out at once', async () => {
    const { result } = await renderSignedIn();

    act(() => markSessionEnded());

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
  });
});
