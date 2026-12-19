#!/usr/bin/env node
/**
 * Checks a running frontend server against the rules in frontend/Caddyfile
 * (docs/ARCHITECTURE.md §79). Node built-ins only, no dependencies.
 *
 *   node scripts/check-static-server.mjs <base-url> [--api-origin <origin>] [--staging]
 *
 *   node scripts/check-static-server.mjs http://localhost:4173 --api-origin http://localhost:4100
 *   node scripts/check-static-server.mjs https://budget-drive-production.up.railway.app
 *
 * --api-origin defaults to the production backend. It must appear in the
 * Content-Security-Policy-Report-Only connect-src.
 *
 * --staging: the server runs with BDP_NOINDEX=true (docs/OPERATIONS.md
 * section 12), so X-Robots-Tag: noindex, nofollow and a disallow-all robots.txt are
 * REQUIRED. Without it (production) both must be ABSENT.
 *
 * Read-only: it only sends GET and HEAD requests, so it is safe to run
 * against production. Exits 1 if any check fails.
 */
import http from 'node:http';
import https from 'node:https';

const PROD_API_ORIGIN = 'https://budget-drive-backend-production.up.railway.app';
const IMMUTABLE = 'public, max-age=31536000, immutable';

const argv = process.argv.slice(2);
const base = argv.find((a) => !a.startsWith('--'));
const apiIdx = argv.indexOf('--api-origin');
const apiOrigin = apiIdx >= 0 ? argv[apiIdx + 1] : PROD_API_ORIGIN;
const staging = argv.includes('--staging');
if (!base) {
  console.error('Usage: node scripts/check-static-server.mjs <base-url> [--api-origin <origin>] [--staging]');
  process.exit(2);
}
const baseUrl = new URL(base);

/** One request with the path sent exactly as given (no normalising of ../ or %2e). */
function request(method, rawPath, headers = {}) {
  const lib = baseUrl.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        method,
        host: baseUrl.hostname,
        port: baseUrl.port || (baseUrl.protocol === 'https:' ? 443 : 80),
        path: rawPath,
        headers: { 'Accept-Encoding': 'identity', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error(`timeout: ${method} ${rawPath}`)));
    req.end();
  });
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
}
const lower = (v) => String(v ?? '').toLowerCase();

const SECURITY_HEADERS = {
  'x-content-type-options': (v) => lower(v) === 'nosniff',
  'referrer-policy': (v) => lower(v) === 'strict-origin-when-cross-origin',
  'x-frame-options': (v) => lower(v) === 'deny',
  'permissions-policy': (v) => lower(v).includes('camera=()') && lower(v).includes('geolocation=()'),
  'strict-transport-security': (v) => /max-age=\d{7,}/.test(lower(v)),
  'cross-origin-opener-policy': (v) => lower(v) === 'same-origin',
};

function checkSecurityHeaders(label, res) {
  for (const [name, test] of Object.entries(SECURITY_HEADERS)) {
    check(`${label}: ${name}`, test(res.headers[name]), `got ${JSON.stringify(res.headers[name] ?? null)}`);
  }
  const csp = res.headers['content-security-policy-report-only'];
  const connect = /connect-src ([^;]*)/.exec(csp ?? '')?.[1] ?? '';
  check(`${label}: CSP is report-only (not enforced yet)`, csp && !res.headers['content-security-policy'], `got ${JSON.stringify(csp ?? null)}`);
  check(`${label}: CSP connect-src allows 'self' and ${apiOrigin}`, connect.split(/\s+/).includes("'self'") && connect.split(/\s+/).includes(apiOrigin), `connect-src: ${JSON.stringify(connect)}`);
  // Caddy's own "Server: Caddy" is removed. Railway's edge adds its own
  // ("railway-hikari") in front of it, which the Caddyfile can't control.
  check(`${label}: no Caddy Server header`, !/caddy/i.test(res.headers.server ?? ''), `got ${JSON.stringify(res.headers.server ?? null)}`);
}

async function main() {
  // 1. The app shell.
  const root = await request('GET', '/');
  check('GET / is 200 text/html', root.status === 200 && lower(root.headers['content-type']).startsWith('text/html'), `${root.status} ${root.headers['content-type']}`);
  check('GET / is the app shell', root.body.includes('<div id="root">'));
  check('GET / Cache-Control: no-cache', lower(root.headers['cache-control']) === 'no-cache', `got ${JSON.stringify(root.headers['cache-control'] ?? null)}`);
  checkSecurityHeaders('GET /', root);

  const head = await request('HEAD', '/');
  check('HEAD / is 200', head.status === 200, String(head.status));

  // 2. SPA fallback: deep links get the same shell, uncached.
  for (const p of ['/settings', '/payments/3f2a9c1e-0000-4000-8000-000000000001/receipt', '/students?tab=all', '/index.html']) {
    const r = await request('GET', p);
    check(`GET ${p} -> app shell, 200, no-cache`, r.status === 200 && r.body === root.body && lower(r.headers['cache-control']) === 'no-cache', `${r.status} cache=${r.headers['cache-control']}`);
  }

  // 3. Hashed assets: long cache, right type.
  const js = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(root.body)?.[1];
  const css = /<link[^>]+href="(\/assets\/[^"]+\.css)"/.exec(root.body)?.[1];
  check('index.html references a hashed /assets/*.js', js, String(js));
  check('index.html references a hashed /assets/*.css', css, String(css));
  for (const [asset, type] of [[js, 'javascript'], [css, 'text/css']]) {
    if (!asset) continue;
    const r = await request('GET', asset);
    check(`GET ${asset} is 200 ${type}`, r.status === 200 && lower(r.headers['content-type']).includes(type), `${r.status} ${r.headers['content-type']}`);
    check(`GET ${asset} Cache-Control: ${IMMUTABLE}`, lower(r.headers['cache-control']) === IMMUTABLE, `got ${JSON.stringify(r.headers['cache-control'] ?? null)}`);
    check(`GET ${asset} has nosniff`, lower(r.headers['x-content-type-options']) === 'nosniff');
    const gz = await request('GET', asset, { 'Accept-Encoding': 'gzip' });
    check(`GET ${asset} is compressed when asked`, lower(gz.headers['content-encoding']) === 'gzip', `content-encoding=${gz.headers['content-encoding']}`);
  }

  // 4. A missing asset is a real 404, never the app shell with a year-long cache.
  const missing = await request('GET', '/assets/does-not-exist-0000.js');
  check('GET /assets/<missing>.js is 404', missing.status === 404, String(missing.status));
  check('GET /assets/<missing>.js is not the app shell', !missing.body.includes('<div id="root">'));
  check('GET /assets/<missing>.js is not cached immutable', !lower(missing.headers['cache-control']).includes('immutable'), `got ${JSON.stringify(missing.headers['cache-control'] ?? null)}`);

  // 5. Nothing outside dist/ is reachable.
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/assets/../../package.json', '/assets/..%2f..%2fCaddyfile', '/.env', '/.git/config']) {
    const r = await request('GET', p);
    const leaked = r.body.includes('"dependencies"') || r.body.includes('VITE_API_URL=') || r.body.includes('[core]') || r.body.includes('file_server');
    check(`GET ${p} does not leak a file outside dist/`, !leaked, `${r.status} ${r.headers['content-type']}`);
  }

  // 6. Railway health route.
  const health = await request('GET', '/health');
  check('GET /health is 200', health.status === 200, String(health.status));

  // 7. Search engines: kept out of staging only (BDP_NOINDEX).
  const robots = await request('GET', '/robots.txt');
  const robotsTag = (r) => lower(r.headers['x-robots-tag']);
  if (staging) {
    check('staging: GET / has X-Robots-Tag: noindex, nofollow', robotsTag(root) === 'noindex, nofollow', `got ${JSON.stringify(root.headers['x-robots-tag'] ?? null)}`);
    check('staging: a hashed asset has X-Robots-Tag too', js ? robotsTag(await request('GET', js)) === 'noindex, nofollow' : false);
    check(
      'staging: GET /robots.txt is 200 text/plain and disallows everything',
      robots.status === 200 && lower(robots.headers['content-type']).startsWith('text/plain') && /User-agent: \*\s*\nDisallow: \/\s*$/.test(robots.body),
      `${robots.status} ${robots.headers['content-type']} ${JSON.stringify(robots.body.slice(0, 60))}`
    );
  } else {
    check('production: no X-Robots-Tag header', !root.headers['x-robots-tag'], `got ${JSON.stringify(root.headers['x-robots-tag'] ?? null)}`);
    check('production: GET /robots.txt is unchanged (the app shell, no disallow)', robots.status === 200 && robots.body === root.body, `${robots.status}`);
  }
}

main()
  .catch((err) => {
    check('server reachable', false, err.message);
  })
  .finally(() => {
    const failed = results.filter((r) => !r.ok);
    for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : `  (${r.detail})`}`);
    console.log(`\n${results.length - failed.length} passed, ${failed.length} failed  [${baseUrl.origin}]`);
    process.exit(failed.length ? 1 : 0);
  });
