#!/usr/bin/env node
/**
 * npm run local-env - one command for a complete LOCAL test copy of the app
 * (chore/local-test-env, docs/TESTING.md section 2.94).
 *
 *   npm run local-env              fresh database, full fake data, both servers
 *   npm run local-env -- --keep    reuse the existing database and its data
 *   npm run local-env -- --clean   drop the local test database and exit
 *   npm run local-env -- --stop    stop servers left running by an earlier run
 *
 * What it does:
 *  1. Refuses unless the database is on this computer, NODE_ENV is not
 *     production, and the database name starts with bdp_local_ (seedGuard.js).
 *  2. Fresh run: drops and recreates bdp_local_test, runs every migration,
 *     the standard seed (npm run seed), then the full fake-data set
 *     (dist/scripts/seedLocalTestData.js). --keep: reuses it (migrations
 *     still run - they are safe to repeat - and nothing is re-seeded).
 *  3. Builds the backend and starts it on port 4100, and the frontend (Vite
 *     dev server) on port 5273, reachable from phones on the same Wi-Fi.
 *  4. Prints the URLs, every login, and the team-invite and school-signup links.
 *  Ctrl+C stops both servers. The database is left in place for --keep.
 *
 * Your .env files are never edited. For its own run only, it overrides:
 *  - DB_NAME (the local test database), PORT, ALLOWED_ORIGINS, FRONTEND_URL;
 *  - JWT_EXPIRE=12h (the app default) and NODE_ENV=development;
 *  - EMAIL/SMS OFF: every SMTP_ and TWILIO_ setting blanked, and SMTP_HOST
 *    pointed at this computer's closed port 9, so not one message can leave
 *    the machine even by mistake (a blank host would fall back to Gmail).
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const BACKEND_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.resolve(BACKEND_DIR, '..', 'frontend');
// quiet: dotenv 17+ otherwise prints "injected env (N) from .env" (§94).
require(path.join(BACKEND_DIR, 'node_modules', 'dotenv')).config({ path: path.join(BACKEND_DIR, '.env'), quiet: true });
const { assertLocalSeedTarget, LOCAL_DB_PREFIX } = require(path.join(BACKEND_DIR, 'database', 'seedGuard'));

const DB_NAME = `${LOCAL_DB_PREFIX}test`;
const BACKEND_PORT = 4100;
const FRONTEND_PORT = 5273;
const SUMMARY_FILE = path.join(os.tmpdir(), 'bdp-local-env', `${DB_NAME}.json`);
const PID_FILE = path.join(os.tmpdir(), 'bdp-local-env', 'servers.json');

const args = new Set(process.argv.slice(2));
const KEEP = args.has('--keep');
const CLEAN = args.has('--clean');
const STOP = args.has('--stop');

/** Ends servers left running by an earlier launcher that was killed outright. */
function stopLeftoverServers() {
  if (!fs.existsSync(PID_FILE)) {
    console.log('No local-env servers are recorded as running.');
    return;
  }
  const pids = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
  for (const [name, pid] of Object.entries(pids)) {
    try {
      process.kill(pid);
      console.log(`Stopped the ${name} (process ${pid}).`);
    } catch {
      console.log(`The ${name} (process ${pid}) was not running.`);
    }
  }
  fs.rmSync(PID_FILE);
}

/** This computer's Wi-Fi/LAN IPv4 address (private ranges only), or null. */
function lanAddress() {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
    }
  }
  return null;
}

const HOST = lanAddress() || 'localhost';
const FRONTEND_URL = `http://${HOST}:${FRONTEND_PORT}`;
const API_URL = `http://${HOST}:${BACKEND_PORT}/api/v1`;

// Environment for every child process: the developer's .env (loaded above)
// plus these run-only overrides.
const OFF = '';
const childEnv = {
  ...process.env,
  DB_NAME,
  NODE_ENV: 'development',
  PORT: String(BACKEND_PORT),
  JWT_EXPIRE: '12h',
  ALLOWED_ORIGINS: [FRONTEND_URL, `http://localhost:${FRONTEND_PORT}`, `http://127.0.0.1:${FRONTEND_PORT}`].join(','),
  FRONTEND_URL,
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '9',
  SMTP_USER: OFF,
  SMTP_PASS: OFF,
  SMTP_PASSWORD: OFF,
  SMTP_FROM: OFF,
  SMTP_FROM_EMAIL: OFF,
  EMAIL_USER: OFF,
  EMAIL_PASSWORD: OFF,
  TWILIO_ACCOUNT_SID: OFF,
  TWILIO_AUTH_TOKEN: OFF,
  TWILIO_PHONE_NUMBER: OFF,
};

function step(msg) {
  console.log(`\n▶ ${msg}`);
}

function fail(msg) {
  console.error(`\n❌ ${msg}\n`);
  process.exit(1);
}

/** Runs a command to completion in the foreground; exits on failure. */
function run(label, command, commandArgs, cwd = BACKEND_DIR, { capture = false } = {}) {
  step(label);
  const result = spawnSync(command, commandArgs, {
    cwd,
    env: childEnv,
    // capture: keep the step's chatter (service warnings logged while the
    // fake data is created) off the screen unless the step fails.
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32' && command === 'npm',
  });
  if (result.status !== 0) {
    if (capture) console.error(`${result.stdout || ''}\n${result.stderr || ''}`.split(/\r?\n/).slice(-40).join('\n'));
    fail(`${label} failed (exit code ${result.status}).`);
  }
  return result.stdout || '';
}

async function adminQuery(sql) {
  const { Client } = require(path.join(BACKEND_DIR, 'node_modules', 'pg'));
  const client = new Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    database: 'postgres',
  });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

async function databaseExists() {
  const r = await adminQuery(`SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'`);
  return r.rows.length > 0;
}

function portFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '0.0.0.0');
  });
}

function waitForUrl(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => (Date.now() > deadline ? resolve(false) : setTimeout(attempt, 500)));
      req.setTimeout(2000, () => req.destroy());
    };
    attempt();
  });
}

function printSummary(summary) {
  const line = '='.repeat(72);
  console.log(`\n${line}`);
  console.log(' LOCAL TEST ENVIRONMENT IS RUNNING (fake data only, email/SMS OFF)');
  console.log(line);
  console.log(` Open on this PC or a phone on the same Wi-Fi:  ${FRONTEND_URL}`);
  console.log(` Backend API:                                   ${API_URL}`);
  console.log(` Database:                                      ${DB_NAME} on ${process.env.DB_HOST || 'localhost'}`);
  if (!summary) {
    console.log('\n (No saved login list for this database - run without --keep for a fresh one.)');
  } else {
    console.log('\n Logins:');
    for (const l of summary.logins) {
      console.log(`   ${l.role.padEnd(18)} ${l.email.padEnd(30)} ${l.password.padEnd(20)} ${l.school}${l.note ? `  (${l.note})` : ''}`);
    }
    console.log(`\n Team invite link (new.hire@example.com, staff):\n   ${FRONTEND_URL}${summary.inviteLinkPath}`);
    console.log(`\n New-school signup link (one use):\n   ${FRONTEND_URL}${summary.signupLinkPath}`);
  }
  console.log('\n Coverage checklist: docs/TESTING.md section 2.94');
  if (HOST === 'localhost') console.log(' (No Wi-Fi address found - phones cannot reach this copy; use this PC.)');
  else console.log(' If a phone cannot load it, allow "Node.js" on Private networks when Windows asks.');
  console.log(' Press Ctrl+C to stop both servers. Reuse this data next time with: npm run local-env -- --keep');
  console.log(`${line}\n`);
}

async function main() {
  if (STOP) {
    stopLeftoverServers();
    return;
  }

  // 1. Safety first - before touching any database.
  assertLocalSeedTarget({ ...process.env, DB_NAME, NODE_ENV: process.env.NODE_ENV }, { requireLocalPrefix: true }, 'npm run local-env');

  if (CLEAN) {
    step(`Dropping ${DB_NAME}`);
    await adminQuery(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    try { fs.rmSync(SUMMARY_FILE); } catch { /* none saved */ }
    console.log(`✅ ${DB_NAME} dropped.`);
    return;
  }

  if (!fs.existsSync(path.join(FRONTEND_DIR, 'node_modules', 'vite'))) {
    fail('frontend/node_modules is missing. Run `npm ci` in the frontend folder first.');
  }
  for (const port of [BACKEND_PORT, FRONTEND_PORT]) {
    if (!(await portFree(port))) {
      fail(`Port ${port} is already in use. If an earlier local-env is still running, stop it with: npm run local-env -- --stop`);
    }
  }

  const exists = await databaseExists();
  const fresh = !KEEP || !exists;
  if (KEEP && !exists) console.log(`\n(--keep: ${DB_NAME} does not exist yet, creating a fresh one.)`);

  if (fresh) {
    step(`Creating a fresh ${DB_NAME}`);
    await adminQuery(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
    await adminQuery(`CREATE DATABASE ${DB_NAME}`);
  } else {
    step(`Reusing ${DB_NAME} (--keep)`);
  }

  run('Running migrations', 'node', ['database/run-all-migrations.js']);
  run('Building the backend', 'npm', ['run', 'build']);

  let summary = null;
  if (fresh) {
    run('Loading the standard seed (npm run seed)', 'node', ['database/run-seed.js']);
    const out = run('Loading the full fake test data', 'node', ['dist/scripts/seedLocalTestData.js'], BACKEND_DIR, { capture: true });
    const outLines = out.split(/\r?\n/);
    for (const l of outLines) if (l.startsWith('[local-data]') || l.startsWith('Full test data')) console.log(`  ${l}`);
    const marker = outLines.find((l) => l.startsWith('LOCAL_ENV_SUMMARY:'));
    if (!marker) fail('The test-data script did not report its summary.');
    summary = JSON.parse(marker.slice('LOCAL_ENV_SUMMARY:'.length));
    fs.mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
    fs.writeFileSync(SUMMARY_FILE, JSON.stringify(summary, null, 2));
  } else if (fs.existsSync(SUMMARY_FILE)) {
    summary = JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8'));
  }

  // 2. Servers.
  step(`Starting the backend on port ${BACKEND_PORT}`);
  const backend = spawn('node', ['dist/index.js'], { cwd: BACKEND_DIR, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  backend.stdout.on('data', (d) => process.stdout.write(String(d).split('\n').filter((l) => /Email: OFF|Server running|error/i.test(l)).map((l) => `  [backend] ${l}\n`).join('')));
  backend.stderr.on('data', (d) => process.stderr.write(`  [backend] ${d}`));

  step(`Starting the frontend on port ${FRONTEND_PORT}`);
  const frontend = spawn(
    'node',
    [path.join('node_modules', 'vite', 'bin', 'vite.js'), '--host', '--port', String(FRONTEND_PORT), '--strictPort'],
    { cwd: FRONTEND_DIR, env: { ...childEnv, VITE_API_URL: API_URL }, stdio: ['ignore', 'ignore', 'pipe'] }
  );
  frontend.stderr.on('data', (d) => process.stderr.write(`  [frontend] ${d}`));

  // Remember the two servers, so `--stop` can end them if this launcher is
  // ever killed without a chance to clean up.
  fs.mkdirSync(path.dirname(PID_FILE), { recursive: true });
  fs.writeFileSync(PID_FILE, JSON.stringify({ backend: backend.pid, frontend: frontend.pid }));

  const stopAll = () => {
    for (const child of [backend, frontend]) if (child.exitCode === null) child.kill();
    try { fs.rmSync(PID_FILE); } catch { /* already gone */ }
  };
  // Ctrl+C, a terminate request, or closing the terminal window.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      console.log('\nStopping both servers...');
      stopAll();
      setTimeout(() => process.exit(0), 500);
    });
  }
  process.on('exit', stopAll);
  for (const [name, child] of [['backend', backend], ['frontend', frontend]]) {
    child.on('exit', (code) => {
      if (code !== null && code !== 0) {
        console.error(`\n❌ The ${name} stopped (exit code ${code}). Stopping everything.`);
        stopAll();
        process.exit(1);
      }
    });
  }

  const [apiUp, webUp] = await Promise.all([
    waitForUrl(`http://localhost:${BACKEND_PORT}/health`, 60000),
    waitForUrl(`http://localhost:${FRONTEND_PORT}/`, 60000),
  ]);
  if (!apiUp || !webUp) {
    stopAll();
    fail(`${apiUp ? 'The frontend' : 'The backend'} did not start within 60 seconds.`);
  }
  printSummary(summary);
}

main().catch((err) => fail(err && err.message ? err.message : String(err)));
