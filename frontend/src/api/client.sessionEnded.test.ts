import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AxiosError, type InternalAxiosRequestConfig, type AxiosAdapter } from 'axios';
import { apiClient } from './client';
import { SESSION_ENDED_EVENT, hasSessionEndedNotice, clearSessionEndedNotice } from './sessionEnd';

// fix/session-tokens (docs/ARCHITECTURE.md section 64): the server now
// refuses a cancelled token immediately. The shared 401 handler must sign
// this tab out (event) and leave a one-time notice for the login page -
// except for the 401s that are not about the session.

const originalAdapter = apiClient.defaults.adapter;

function answer401(error: string): AxiosAdapter {
  return async (config: InternalAxiosRequestConfig) => {
    throw new AxiosError('Request failed with status code 401', 'ERR_BAD_REQUEST', config, null, {
      status: 401,
      statusText: 'Unauthorized',
      headers: {},
      config,
      data: { success: false, error },
    });
  };
}

let events: number;
const onEnded = () => { events += 1; };

beforeEach(() => {
  localStorage.clear();
  clearSessionEndedNotice();
  events = 0;
  window.addEventListener(SESSION_ENDED_EVENT, onEnded);
});

afterEach(() => {
  window.removeEventListener(SESSION_ENDED_EVENT, onEnded);
  apiClient.defaults.adapter = originalAdapter;
});

describe('API client 401 handling (fix/session-tokens)', () => {
  it('a refused token: credentials cleared, tab signed out, login notice set', async () => {
    localStorage.setItem('auth_token', 'cancelled-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    apiClient.defaults.adapter = answer401('Session expired, please sign in again');

    await expect(apiClient.get('/students')).rejects.toBeDefined();

    expect(localStorage.getItem('auth_token')).toBeNull();
    expect(localStorage.getItem('tenant_id')).toBeNull();
    expect(events).toBe(1);
    expect(hasSessionEndedNotice()).toBe(true);
  });

  it('a wrong CURRENT password on change-password is not a session end: nothing cleared, no sign-out', async () => {
    localStorage.setItem('auth_token', 'good-token');
    localStorage.setItem('tenant_id', 'tenant-1');
    apiClient.defaults.adapter = answer401('Current password is incorrect');

    await expect(apiClient.post('/auth/change-password', {})).rejects.toBeDefined();

    expect(localStorage.getItem('auth_token')).toBe('good-token');
    expect(localStorage.getItem('tenant_id')).toBe('tenant-1');
    expect(events).toBe(0);
    expect(hasSessionEndedNotice()).toBe(false);
  });

  it('a wrong password at sign-in, or a 401 from logout, shows no "session ended" notice', async () => {
    localStorage.setItem('auth_token', 'some-token');
    apiClient.defaults.adapter = answer401('Invalid email or password');
    await expect(apiClient.post('/auth/login', {})).rejects.toBeDefined();

    localStorage.setItem('auth_token', 'cancelled-token');
    apiClient.defaults.adapter = answer401('Session expired, please sign in again');
    await expect(apiClient.post('/auth/logout')).rejects.toBeDefined();

    expect(events).toBe(0);
    expect(hasSessionEndedNotice()).toBe(false);
  });

  it('a 401 for a request that carried no token is not a session end', async () => {
    apiClient.defaults.adapter = answer401('Authentication required. No token provided.');
    await expect(apiClient.get('/auth/me')).rejects.toBeDefined();
    expect(events).toBe(0);
    expect(hasSessionEndedNotice()).toBe(false);
  });

  it('a non-401 error changes nothing', async () => {
    localStorage.setItem('auth_token', 'good-token');
    apiClient.defaults.adapter = async (config) => {
      throw new AxiosError('fail', 'ERR_BAD_RESPONSE', config, null, {
        status: 500, statusText: 'x', headers: {}, config, data: {},
      });
    };
    await expect(apiClient.get('/students')).rejects.toBeDefined();
    expect(localStorage.getItem('auth_token')).toBe('good-token');
    expect(events).toBe(0);
  });
});


