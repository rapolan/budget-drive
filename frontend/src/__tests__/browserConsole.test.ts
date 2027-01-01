import fs from 'node:fs';
import path from 'node:path';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logProblem } from '@/utils/logProblem';

/** Nothing of a person in the browser's console: anybody at that computer can read it (docs/ARCHITECTURE.md §134). */
const SRC = path.resolve(__dirname, '..');
const sources = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.startsWith('test/'))
  .map((name) => ({ name, source: fs.readFileSync(path.join(SRC, name), 'utf8') }));
const having = (what: RegExp) => sources.filter(({ source }) => what.test(source)).map(({ name }) => name).sort();

describe("the browser's console", () => {
  it('no console.log, or another way to write along', () => {
    expect(having(/\bconsole\s*\??\.\s*(log|info|debug|table|dir|trace|group)\b/)).toEqual([]);
  });

  it('an error goes through logProblem; only a page that broke writes its own', () => {
    expect(having(/\bconsole\s*\??\.\s*(error|warn)\b/)).toEqual(['components/common/ErrorBoundary.tsx', 'utils/logProblem.ts']);
  });
});

describe('logProblem', () => {
  const written = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  afterEach(() => written.mockClear());

  it('a refused request: the message and the status, not what was typed or answered', () => {
    const config = { headers: new AxiosHeaders({ Authorization: 'Bearer abc' }), data: JSON.stringify({ fullName: 'Mia Minor', phone: '(555) 010-0000' }), url: '/students' };
    const error = new AxiosError('Request failed with status code 400', 'ERR_BAD_REQUEST', config, {}, { status: 400, statusText: '', headers: {}, config, data: { error: 'Mia Minor is here already' } });
    logProblem('Create student error:', error);
    expect(written).toHaveBeenCalledTimes(1);
    const said = JSON.stringify(written.mock.calls[0]);
    expect(said).toContain('Create student error:');
    expect(said).toContain('Request failed with status code 400');
    expect(said).toContain('"status":400');
    expect(said).not.toMatch(/Mia|555|Bearer|students/);
  });

  it('another error: its name and message. Anything else: only what kind of thing it was', () => {
    logProblem('Copy failed:', new TypeError('not allowed'));
    logProblem('Copy failed:', { name: 'Mia Minor' });
    expect(written.mock.calls).toEqual([['Copy failed:', 'TypeError: not allowed'], ['Copy failed:', 'object']]);
  });
});
