import { apiClient } from './client';
import { API_CONFIG } from '@/config/api';
import { renewTabSession } from './tabSession';
import type { ApiResponse, UserRole } from '@/types';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  user: {
    id: string;
    email: string;
    fullName: string | null;
    role: string;
  };
  token: string;
  tenantId: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  fullName: string | null;
  phone: string | null;
  profilePhotoUrl: string | null;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  role: UserRole;
  membershipStatus: string;
  instructorId: string | null;
}

export const authApi = {
  login: async (data: LoginRequest): Promise<ApiResponse<LoginResponse>> => {
    const response = await apiClient.post<ApiResponse<LoginResponse>>('/auth/login', data);
    return response.data;
  },

  logout: async (): Promise<ApiResponse<void>> => {
    const response = await apiClient.post<ApiResponse<void>>('/auth/logout');
    return response.data;
  },

  getCurrentUser: async (): Promise<ApiResponse<CurrentUser>> => {
    const response = await apiClient.get<ApiResponse<CurrentUser>>('/auth/me');
    return response.data;
  },

  changePassword: async (currentPassword: string, newPassword: string): Promise<ApiResponse<{ token?: string }>> => {
    // Capture the session first: this endpoint answers a wrong CURRENT
    // password with a 401, which the shared response interceptor treats as
    // an expired session and clears the stored token for - silently logging
    // the user out over a typo. That specific 401 is restored below.
    const savedToken = localStorage.getItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN);
    const savedTenantId = localStorage.getItem(API_CONFIG.STORAGE_KEYS.TENANT_ID);

    try {
      const response = await apiClient.post<ApiResponse<{ token?: string }>>('/auth/change-password', {
        currentPassword,
        newPassword,
      });
      // A password change signs out every device, this one included - the
      // server returns a fresh token so THIS device stays signed in
      // (fix/session-tokens). An older server sends none: keep the old one.
      const freshToken = response.data?.data?.token;
      if (freshToken) renewTabSession(freshToken);
      return response.data;
    } catch (err) {
      const failure = err as { response?: { status?: number; data?: { error?: string } } };
      if (failure.response?.status === 401 && /current password is incorrect/i.test(failure.response.data?.error ?? '')) {
        // Only into an empty place: never over someone who signed in meanwhile.
        if (savedToken && localStorage.getItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN) === null) {
          localStorage.setItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN, savedToken);
          if (savedTenantId) localStorage.setItem(API_CONFIG.STORAGE_KEYS.TENANT_ID, savedTenantId);
        }
      }
      throw err;
    }
  },

  /** Updates the signed-in user's OWN name/phone (PATCH /auth/me). */
  updateProfile: async (data: { fullName: string; phone?: string | null }): Promise<ApiResponse<CurrentUser>> => {
    const response = await apiClient.patch<ApiResponse<CurrentUser>>('/auth/me', data);
    return response.data;
  },

  /** Public: what an invite token is for, so the accept-invite page can pick the right form. */
  getInviteInfo: async (
    token: string
  ): Promise<ApiResponse<{ email: string; fullName: string | null; existingAccount: boolean }>> => {
    const response = await apiClient.get<ApiResponse<{ email: string; fullName: string | null; existingAccount: boolean }>>(
      '/auth/invite-info',
      { params: { token } }
    );
    return response.data;
  },

  // Brand-new invitee: pass the password (and name). Existing account: no
  // password is needed or used - the signed-in session (sent automatically
  // by apiClient) proves who is accepting. fullName is optional on the wire
  // so an older cached page that only sends a password still works.
  acceptInvite: async (token: string, password?: string, fullName?: string): Promise<ApiResponse<void>> => {
    const response = await apiClient.post<ApiResponse<void>>('/auth/accept-invite', {
      token,
      ...(password ? { password } : {}),
      ...(fullName ? { fullName } : {}),
    });
    return response.data;
  },
};
