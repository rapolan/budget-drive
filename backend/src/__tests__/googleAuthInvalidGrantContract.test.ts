/**
 * Contract test for the real google-auth-library (and the gaxios underneath it).
 *
 * googleCalendarService.getAuthenticatedClient decides "the instructor must
 * reconnect" by checking that the error from OAuth2Client.getAccessToken()
 * has 'invalid_grant' in its message. googleCalendarService.test.ts mocks
 * that error, so it can't notice if a library update changes the message.
 * This file uses the real OAuth2Client against a local token endpoint that
 * answers exactly as Google does, so a dependency update that changes the
 * error text fails here, not silently in production.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OAuth2Client } from 'google-auth-library';

let server: http.Server;
let tokenUrl: string;
let nextResponse: { status: number; body: unknown } = { status: 200, body: {} };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(nextResponse.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(nextResponse.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  tokenUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/token`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// An expired access token forces getAccessToken() to call the token endpoint.
function clientWithExpiredToken(): OAuth2Client {
  const client = new OAuth2Client({
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    redirectUri: 'http://localhost/callback',
    endpoints: { oauth2TokenUrl: tokenUrl },
  });
  client.setCredentials({
    access_token: 'expired-access-token',
    refresh_token: 'revoked-refresh-token',
    expiry_date: Date.now() - 60_000,
  });
  return client;
}

async function refreshError(): Promise<Error> {
  try {
    await clientWithExpiredToken().getAccessToken();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected getAccessToken() to reject');
}

describe('google-auth-library: refresh-token errors seen by googleCalendarService', () => {
  it("a revoked refresh token (Google's 400 invalid_grant) rejects with 'invalid_grant' in the message", async () => {
    nextResponse = {
      status: 400,
      body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
    };
    const error = await refreshError();
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('invalid_grant');
  });

  it("a transient server error does not mention 'invalid_grant' (not a reconnect condition)", async () => {
    nextResponse = { status: 503, body: { error: 'backend_error' } };
    const error = await refreshError();
    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain('invalid_grant');
  });

  it('a successful refresh returns the new access token', async () => {
    nextResponse = {
      status: 200,
      body: { access_token: 'new-access-token', expires_in: 3599, token_type: 'Bearer' },
    };
    const result = await clientWithExpiredToken().getAccessToken();
    expect(result.token).toBe('new-access-token');
  });
});
