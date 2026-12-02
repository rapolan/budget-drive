import { describe, it, expect, vi, beforeEach } from 'vitest';
import { authApi } from './auth';
import { apiClient } from './client';

vi.mock('./client', () => ({
  apiClient: { post: vi.fn(), patch: vi.fn(), get: vi.fn() },
}));

// POST /auth/change-password answers a wrong CURRENT password with a 401, and
// the shared response interceptor treats any 401 as an expired session and
// clears the stored token. Typing the old password wrong must not log the
// user out, so changePassword puts the session back for that one case.

function interceptorClearsSessionThenRejects(error: string) {
  vi.mocked(apiClient.post).mockImplementation(async () => {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('tenant_id');
    throw { response: { status: 401, data: { success: false, error } } };
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('auth_token', 'token-123');
  localStorage.setItem('tenant_id', 'tenant-1');
  vi.clearAllMocks();
});

describe('authApi.changePassword session handling', () => {
  it('keeps the user signed in after a wrong current password', async () => {
    interceptorClearsSessionThenRejects('Current password is incorrect');

    await expect(authApi.changePassword('wrong', 'new-password-1')).rejects.toBeDefined();

    expect(localStorage.getItem('auth_token')).toBe('token-123');
    expect(localStorage.getItem('tenant_id')).toBe('tenant-1');
  });

  it('does NOT restore the session for any other 401 (a genuinely expired token)', async () => {
    interceptorClearsSessionThenRejects('Invalid or expired authentication token');

    await expect(authApi.changePassword('old', 'new-password-1')).rejects.toBeDefined();

    expect(localStorage.getItem('auth_token')).toBeNull();
  });

  // fix/session-tokens: a password change cancels every token, this
  // device's included; the server returns a fresh one for this device.
  it('stores the fresh token from a successful change, so this device stays signed in', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { success: true, data: { token: 'fresh-token' } } });

    await authApi.changePassword('old-password-1', 'new-password-2');

    expect(localStorage.getItem('auth_token')).toBe('fresh-token');
    expect(localStorage.getItem('tenant_id')).toBe('tenant-1');
  });

  it('keeps the current token when the server returns none (an older backend)', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { success: true } });

    await authApi.changePassword('old-password-1', 'new-password-2');

    expect(localStorage.getItem('auth_token')).toBe('token-123');
  });

  it('posts the current and new password to the existing endpoint', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { success: true } });

    await authApi.changePassword('old-password-1', 'new-password-2');

    expect(apiClient.post).toHaveBeenCalledWith('/auth/change-password', {
      currentPassword: 'old-password-1',
      newPassword: 'new-password-2',
    });
  });
});

describe('authApi profile and invite calls', () => {
  it('updateProfile PATCHes /auth/me with only the name and phone given', async () => {
    vi.mocked(apiClient.patch).mockResolvedValue({ data: { success: true } });

    await authApi.updateProfile({ fullName: 'Sam Rivera', phone: null });

    expect(apiClient.patch).toHaveBeenCalledWith('/auth/me', { fullName: 'Sam Rivera', phone: null });
  });

  it('acceptInvite omits fullName entirely when none is given (old-style call)', async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { success: true } });

    await authApi.acceptInvite('tok', 'pw-123456');
    await authApi.acceptInvite('tok', 'pw-123456', 'Sam Rivera');

    expect(vi.mocked(apiClient.post).mock.calls[0][1]).toEqual({ token: 'tok', password: 'pw-123456' });
    expect(vi.mocked(apiClient.post).mock.calls[1][1]).toEqual({ token: 'tok', password: 'pw-123456', fullName: 'Sam Rivera' });
  });
});
