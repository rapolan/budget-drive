import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';

// dotenv 17+ prints "◇ injected env (N) from .env" on every config() call
// unless told to be quiet (dotenv 18 sends it to stderr). It names no
// variables, but nothing about our configuration belongs in the startup log,
// and on Railway (no .env file) it would print on every boot and every
// migration run. Every dotenv.config() call in the backend therefore passes
// `quiet: true` (chore/deps-bsv-dotenv, docs/OPERATIONS.md §11).

const BACKEND_DIR = path.resolve(__dirname, '../..');

function filesUnder(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full);
  }
  return out;
}

/**
 * The argument text of every dotenv config call:
 *  - `dotenv.config(...)` (an import named dotenv);
 *  - `require('dotenv').config(...)`;
 *  - dotenv loaded by path, e.g.
 *    `require(path.join(BACKEND_DIR, 'node_modules', 'dotenv')).config(...)`
 *    (tools/local-env.js), which the first two patterns missed.
 */
function dotenvConfigCalls(source: string): string[] {
  const calls: string[] = [];
  const re =
    /(?:\bdotenv|require\(\s*(?:[\w.]+\([^()]*?)?['"](?:[^'"]*[/\\])?dotenv['"]\s*\)(?:\s*\))?)\s*\.config\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < source.length && depth > 0) {
      if (source[i] === '(') depth++;
      else if (source[i] === ')') depth--;
      i++;
    }
    calls.push(source.slice(start, i - 1));
  }
  return calls;
}

describe('dotenv never prints at startup', () => {
  it('every dotenv.config() call in the backend passes quiet: true', () => {
    const files = [
      ...filesUnder(path.join(BACKEND_DIR, 'src'), ['.ts']),
      ...filesUnder(path.join(BACKEND_DIR, 'database'), ['.js']),
      ...filesUnder(path.join(BACKEND_DIR, 'tools'), ['.js']),
    ];
    const found: string[] = [];
    const notQuiet: string[] = [];
    for (const file of files) {
      if (file === __filename) continue;
      // Comments that merely mention dotenv.config() are not calls.
      const source = fs
        .readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
      for (const args of dotenvConfigCalls(source)) {
        const rel = path.relative(BACKEND_DIR, file);
        found.push(rel);
        if (!/\bquiet\s*:\s*true\b/.test(args)) notQuiet.push(`${rel}: config(${args})`);
      }
    }
    // The app's own two config modules must be among the calls checked.
    expect(found).toContain(path.join('src', 'config', 'env.ts'));
    expect(found).toContain(path.join('src', 'config', 'database.ts'));
    // Loaded by path (require(path.join(..., 'dotenv'))): must be found too.
    expect(found).toContain(path.join('tools', 'local-env.js'));
    expect(notQuiet).toEqual([]);
  });

  it('the call finder sees every way dotenv is loaded', () => {
    const samples = [
      `dotenv.config({ path: p })`,
      `require('dotenv').config()`,
      `require("dotenv").config({ quiet: true })`,
      `require(path.join(BACKEND_DIR, 'node_modules', 'dotenv')).config({ path: x })`,
      `require(path.resolve(__dirname, '../node_modules/dotenv')).config()`,
    ];
    for (const s of samples) expect(dotenvConfigCalls(s)).toHaveLength(1);
    // Not dotenv: other modules' config() calls are ignored.
    expect(dotenvConfigCalls(`require('winston').config()`)).toEqual([]);
    expect(dotenvConfigCalls(`require(path.join(dir, 'my-dotenv-wrapper')).config()`)).toEqual([]);
  });

  describe('loading the app config prints nothing', () => {
    const ORIGINAL_ENV = { ...process.env };
    let written: string[];
    let spies: Array<{ mockRestore: () => void }>;

    beforeEach(() => {
      vi.resetModules();
      process.env = { ...ORIGINAL_ENV };
      written = [];
      const capture = (...args: unknown[]) => {
        written.push(args.map(String).join(' '));
        return true;
      };
      spies = [
        vi.spyOn(console, 'log').mockImplementation(capture),
        vi.spyOn(console, 'info').mockImplementation(capture),
        vi.spyOn(console, 'warn').mockImplementation(capture),
        vi.spyOn(console, 'error').mockImplementation(capture),
        vi.spyOn(process.stdout, 'write').mockImplementation(capture as never),
        vi.spyOn(process.stderr, 'write').mockImplementation(capture as never),
      ];
    });

    afterEach(() => {
      for (const s of spies) s.mockRestore();
      process.env = { ...ORIGINAL_ENV };
      vi.resetModules();
    });

    it('config/env and config/database load without a dotenv line', async () => {
      await import('../config/env');
      const db = await import('../config/database');
      await db.default.end?.().catch(() => undefined);

      const dotenvLines = written.filter((l) => /injected env|injecting env|dotenv/i.test(l));
      expect(dotenvLines).toEqual([]);
    });

    it('a missing .env file (as on Railway) is silent and leaves process.env as it was', async () => {
      const dotenv = (await import('dotenv')).default;
      process.env.BDP_DOTENV_QUIET_PROBE = 'from-the-host';
      const result = dotenv.config({
        path: path.join(BACKEND_DIR, 'does-not-exist', '.env'),
        quiet: true,
      });

      expect(result.error).toBeDefined(); // ENOENT is returned, never thrown, as in dotenv 16
      expect(process.env.BDP_DOTENV_QUIET_PROBE).toBe('from-the-host');
      expect(written).toEqual([]);
    });
  });
});
