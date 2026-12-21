import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { vi, expect } from 'vitest';
import type { JwtPayload } from '../utils/jwt';

// Must run before any test module imports config/env.ts, since that module
// throws at import time if DB_PASSWORD/JWT_SECRET are missing. dotenv does
// not override already-set vars, so loading this first wins over any later
// `dotenv.config()` call inside application modules.
dotenv.config({ path: path.resolve(__dirname, '../../.env.test'), quiet: true });

// Session check in FAKE-database test files only (fix/session-tokens,
// docs/TESTING.md section 2.93).
//
// authenticate() now asks the database about every token
// (sessionService.loadActiveSession). A test file that replaces
// config/database with a mock (`vi.mock('../config/database', ...)`) has no
// users/memberships rows to answer that, and most such files queue their
// mock answers in call order (mockResolvedValueOnce) - an extra session
// query would consume the first queued answer and break tests that are not
// about sessions at all. In exactly those files the session check is
// replaced by one that trusts the token's own claims, which is how they
// behaved before this change.
//
// Every file that talks to a REAL database (the *RealDb.integration tests,
// including the session tests themselves) does not mock config/database, so
// it always runs the real check.
const testPath = expect.getState().testPath;
const testSource = testPath && fs.existsSync(testPath) ? fs.readFileSync(testPath, 'utf8') : '';
if (/vi\.mock\(\s*['"](?:\.\.\/)+config\/database['"]/.test(testSource)) {
  vi.doMock('../services/sessionService', () => ({
    loadActiveSession: async (claims: JwtPayload) => ({
      role: claims.role,
      instructorId: claims.instructorId ?? null,
    }),
    revokeAllSessions: async () => 1,
  }));
}
