#!/usr/bin/env node
/**
 * Smoke start (CI job "Backend Smoke Start", docs/OPERATIONS.md section 11,
 * docs/TESTING.md section 2.129).
 *
 * Starts the BUILT server (`node dist/index.js`) with the environment it is
 * given, waits for GET /health to answer 200, then stops it with SIGTERM and
 * waits for the graceful shutdown. Fails (exit 1) when:
 *   - /health has not answered 200 within SMOKE_TIMEOUT_SECONDS (default 60),
 *   - the server exits before /health answers, or does not exit after SIGTERM,
 *   - the server prints anything at all to stderr (start, health or shutdown),
 *   - its output contains the value of any secret it was given.
 * It always shows what the server printed when it fails.
 *
 * Run from backend/ after `npm run build`, with the server's environment set
 * (PORT, DB_*, JWT_SECRET, ...). Never point it at a real database.
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const backendDir = path.resolve(__dirname, '..');
const entry = path.join(backendDir, 'dist', 'index.js');
const port = Number(process.env.PORT || 3000);
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_SECONDS || 60) * 1000;
const settleMs = 2000; // after /health is 200, keep listening for late stderr
const shutdownMs = 15000; // the server forces its own exit after 10 s

// Values that must never appear in the server's output.
const SECRET_VARS = [
  'DB_PASSWORD',
  'JWT_SECRET',
  'GOOGLE_OAUTH_CLIENT_SECRET',
  'GOOGLE_OAUTH_STATE_SECRET',
  'GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY',
  'SMTP_PASS',
  'BSV_PROTOCOL_WALLET_WIF',
];
const secrets = SECRET_VARS.map((k) => process.env[k]).filter((v) => v && v.length >= 8);

const stdout = [];
const stderr = [];
let exited = null; // { code, signal }

function report(reason) {
  const out = stdout.join('');
  const err = stderr.join('');
  const redact = (s) => secrets.reduce((acc, v) => acc.split(v).join('[REDACTED]'), s);
  console.log(`\nSMOKE START FAILED: ${reason}\n`);
  console.log('---- server stderr ----');
  console.log(err ? redact(err) : '(nothing)');
  console.log('---- server stdout (last 60 lines) ----');
  console.log(out ? redact(out.split('\n').slice(-60).join('\n')) : '(nothing)');
}

function health() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 3000, agent: false }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, body: e.message }));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const started = Date.now();
  // SMOKE_CWD: start from another folder, e.g. an empty one so a developer's
  // own backend/.env is not read (CI has no .env, nor does Railway).
  const cwd = process.env.SMOKE_CWD || backendDir;
  const child = spawn(process.execPath, [entry], { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (c) => stdout.push(String(c)));
  child.stderr.on('data', (c) => stderr.push(String(c)));
  const exitPromise = new Promise((resolve) => {
    child.on('exit', (code, signal) => {
      exited = { code, signal };
      resolve(exited);
    });
  });

  let last = { status: 0, body: '' };
  while (Date.now() - started < timeoutMs) {
    if (exited) {
      report(`the server exited before /health answered (code ${exited.code}, signal ${exited.signal})`);
      return 1;
    }
    last = await health();
    if (last.status === 200) break;
    await sleep(500);
  }
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (last.status !== 200) {
    child.kill('SIGKILL');
    report(`/health did not answer 200 within ${timeoutMs / 1000}s (last: ${last.status} ${last.body.slice(0, 200)})`);
    return 1;
  }
  console.log(`/health answered 200 after ${seconds}s: ${last.body.slice(0, 200)}`);

  await sleep(settleMs);
  if (exited) {
    report(`the server exited right after /health answered (code ${exited.code})`);
    return 1;
  }

  child.kill('SIGTERM');
  const done = await Promise.race([exitPromise, sleep(shutdownMs).then(() => null)]);
  if (!done) {
    child.kill('SIGKILL');
    report(`the server did not exit within ${shutdownMs / 1000}s of SIGTERM`);
    return 1;
  }
  // On Windows a signal can't be caught, so the process ends without running
  // the graceful shutdown; on Linux (CI) it must exit 0 by itself.
  if (process.platform !== 'win32' && done.code !== 0) {
    report(`the server exited with code ${done.code} after SIGTERM (graceful shutdown failed)`);
    return 1;
  }

  const allOut = stdout.join('') + stderr.join('');
  if (secrets.some((v) => allOut.includes(v))) {
    report('the server printed the value of a secret it was given');
    return 1;
  }
  if (stderr.join('').length > 0) {
    report('the server printed to stderr');
    return 1;
  }

  console.log('---- server stdout ----');
  console.log(stdout.join('').trimEnd());
  console.log(`\nSmoke start passed: started, /health 200 in ${seconds}s, nothing on stderr, clean shutdown.`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    report(`smoke script error: ${e && e.message}`);
    process.exit(1);
  }
);
