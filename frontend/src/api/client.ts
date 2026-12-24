import axios, { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { API_CONFIG } from '@/config/api';
import { markSessionEnded } from './sessionEnd';
import { checkTabSession, currentTurn, endTabSession, isSignedOutTab, readsSignal } from './tabSession';

declare module 'axios' {
  interface InternalAxiosRequestConfig {
    /** The tab's turn (tabSession.ts) when this was sent; only on signed-in requests. */
    turn?: number;
    /** Already repeated once with the same person's newer token. */
    repeated?: boolean;
  }
}

/** These are for whoever is typing, never for the person signed in here: no token goes with them. */
const WITHOUT_SESSION = ['/auth/login', '/auth/invite-info', '/signup', '/signup/validate-code'];
/** Works with or without a session. */
const SESSION_OPTIONAL = '/auth/accept-invite';

/**
 * The answer to a request that belongs to a person who is no longer on this
 * screen: none at all. An error would let their page's code go on, with an
 * alert or a next request, in front of the next person.
 */
const noAnswer = () => new Promise<never>(() => undefined);

const isForLastPerson = (config?: InternalAxiosRequestConfig) =>
  config?.turn !== undefined && (config.turn !== currentTurn() || !checkTabSession());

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
        const url = config.url ?? '';
        if (WITHOUT_SESSION.includes(url)) return config;
        if (url === SESSION_OPTIONAL && isSignedOutTab()) return config;
        // The last look before sending: the session every tab shares must
        // still be that of the person on this screen (ARCHITECTURE section 101).
        if (!checkTabSession()) return noAnswer();

        config.turn = currentTurn();
        // Reads stop when the tab changes hands. A save already sent is left
        // to finish as its own person: cutting it off would not undo it.
        if (config.method?.toLowerCase() === 'get') config.signal ??= readsSignal();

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
      (response) => (isForLastPerson(response.config) ? noAnswer() : response),
      (error) => {
        if (isForLastPerson(error.config)) return noAnswer();
        if (error.response?.status === 401) {
          const url: string = error.config?.url ?? '';
          const message: string = error.response?.data?.error ?? '';

          // The one 401 that is NOT about the session: a wrong CURRENT
          // password on change-password. The user stays signed in.
          if (url.endsWith('/auth/change-password') && /current password is incorrect/i.test(message)) {
            return Promise.reject(error);
          }

          // No token went with it (a wrong password at sign-in, for example):
          // nothing about a session, so nothing to clear.
          const used = String(error.config?.headers?.Authorization ?? '').replace('Bearer ', '');
          if (!used) return Promise.reject(error);

          // Refused with a token that is no longer the stored one: the same
          // person (isForLastPerson ruled out anyone else) signed in again or
          // changed their password in another tab. The server did nothing, so
          // ask once more with the new token instead of signing them out.
          const stored = localStorage.getItem(API_CONFIG.STORAGE_KEYS.AUTH_TOKEN);
          if (stored !== null && stored !== used) {
            if (error.config.repeated || url.endsWith('/auth/logout')) return Promise.reject(error);
            error.config.repeated = true;
            return this.client.request(error.config);
          }

          // The session ended (expired, or cancelled by a logout elsewhere, a
          // password change, deactivation...). Sign this tab out now and tell
          // the login page. Not for logout (signing out anyway).
          endTabSession(used);
          if (!url.endsWith('/auth/logout')) markSessionEnded();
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
