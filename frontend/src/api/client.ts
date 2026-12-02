import axios, { AxiosInstance } from 'axios';
import { API_CONFIG } from '@/config/api';
import { markSessionEnded } from './sessionEnd';

class ApiClient {
  private client: AxiosInstance;

  constructor() {
    this.client = axios.create({
      baseURL: API_CONFIG.BASE_URL,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Request interceptor to add auth token
    this.client.interceptors.request.use(
      (config) => {
        const token = localStorage.getItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN);
        if (token) {
          config.headers.Authorization = `Bearer ${token}`;
        }

        const tenantId = localStorage.getItem(API_CONFIG.STORAGE_KEYS.TENANT_ID);
        if (tenantId) {
          config.headers['X-Tenant-ID'] = tenantId;
        }

        return config;
      },
      (error) => {
        return Promise.reject(error);
      }
    );

    // Response interceptor to handle errors
    this.client.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response?.status === 401) {
          const url: string = error.config?.url ?? '';
          const message: string = error.response?.data?.error ?? '';

          // The one 401 that is NOT about the session: a wrong CURRENT
          // password on change-password. The user stays signed in.
          if (url.endsWith('/auth/change-password') && /current password is incorrect/i.test(message)) {
            return Promise.reject(error);
          }

          // Clear stored credentials.
          localStorage.removeItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN);
          localStorage.removeItem(API_CONFIG.STORAGE_KEYS.TENANT_ID);

          // A request that carried a token was refused: the session ended
          // (expired, or cancelled by a logout elsewhere, a password change,
          // deactivation...). Sign this tab out now and tell the login page.
          // Not for the login request itself (wrong password) or logout
          // (signing out anyway).
          const carriedToken = Boolean(error.config?.headers?.Authorization);
          if (carriedToken && !url.endsWith('/auth/login') && !url.endsWith('/auth/logout')) {
            markSessionEnded();
          }
        }
        return Promise.reject(error);
      }
    );
  }

  getInstance(): AxiosInstance {
    return this.client;
  }
}

export const apiClient = new ApiClient().getInstance();
