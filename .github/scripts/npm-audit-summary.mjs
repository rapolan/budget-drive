// Summarises `npm audit --json` output for the weekly Dependency Audit workflow
// (.github/workflows/dependency-audit.yml, docs/OPERATIONS.md §11).
//
// Usage: node npm-audit-summary.mjs <package name> <audit.json> <npm audit exit status>
//
// Exits 1 if any high or critical advisory is listed, or if npm audit itself
// failed (no report, or a non-zero exit with nothing high to explain it).
// Prints a short summary and, on GitHub Actions, adds it to the job summary.
import { appendFileSync, readFileSync } from 'node:fs';

const [pkg = 'package', file, statusArg = '0'] = process.argv.slice(2);
const npmStatus = Number(statusArg);
const BLOCKING = new Set(['high', 'critical']);

function finish(lines, failed) {
  const text = lines.join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
  process.exit(failed ? 1 : 0);
}

let report;
try {
  report = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
} catch (error) {
  finish([`### ${pkg}: npm audit failed`, '', `No readable report (${error.message}).`], true);
}

if (report.error) {
  const { code = 'unknown', summary = '' } = report.error;
  finish([`### ${pkg}: npm audit failed`, '', `${code}: ${summary}`.trim()], true);
}

const counts = report.metadata?.vulnerabilities ?? {};
const blocking = Object.values(report.vulnerabilities ?? {}).filter((v) => BLOCKING.has(v.severity));

function fixText(fix) {
  if (fix === true) return 'fix within the current range (`npm update`)';
  if (fix && typeof fix === 'object') return `fix: ${fix.name}@${fix.version}${fix.isSemVerMajor ? ' (major)' : ''}`;
  return 'no fix available';
}

const lines = blocking.map((v) => {
  const advisories = v.via.filter((x) => typeof x === 'object' && BLOCKING.has(x.severity));
  const what = advisories.length
    ? advisories.map((a) => `${a.title} (${a.url})`).join('; ')
    : `through ${v.via.map((x) => (typeof x === 'string' ? x : x.name)).join(', ')}`;
  return `- **${v.name}** ${v.range} [${v.severity}]${v.isDirect ? ' (direct)' : ''}: ${what}. ${fixText(v.fixAvailable)}`;
});

const header = `### ${pkg}: production dependencies, high or critical: ${blocking.length}`;
const totals = `All production findings: critical ${counts.critical ?? 0}, high ${counts.high ?? 0}, moderate ${counts.moderate ?? 0}, low ${counts.low ?? 0}.`;

if (blocking.length > 0) finish([header, '', ...lines, '', totals], true);
if (npmStatus !== 0) finish([`### ${pkg}: npm audit failed`, '', `npm audit exited ${npmStatus} with no high or critical finding to explain it.`, totals], true);
finish([header, '', 'None.', totals], false);
