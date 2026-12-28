#!/usr/bin/env node
/**
 * MedAtlas 2.1 Pre-Release Gate Checker (Section 00.5 / 11 / 12)
 *
 * Usage:
 *   node scripts/verify-release-gate.mjs --report <path-to-report.json> --sha <candidate-sha>
 *
 * Rejects (exit 1) when:
 * - report file is missing or invalid JSON
 * - report.candidateSha does not match --sha
 * - any required case ID from scripts/release-gate-required.json is missing
 * - any required case has status !== 'pass' (e.g. fail, skip, pending, blocked, manual)
 * - any required case lacks a non-empty `evidence` string
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const reportIdx = args.indexOf('--report');
const shaIdx = args.indexOf('--sha');

if (reportIdx === -1 || !args[reportIdx + 1] || shaIdx === -1 || !args[shaIdx + 1]) {
  console.error('USAGE: node scripts/verify-release-gate.mjs --report <report.json> --sha <candidate-sha>');
  process.exit(2);
}

const reportPath = resolve(args[reportIdx + 1]);
const expectedSha = args[shaIdx + 1].trim();
const manifestPath = resolve(__dirname, 'release-gate-required.json');

const { requiredCases } = JSON.parse(readFileSync(manifestPath, 'utf8'));
let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (err) {
  console.error(`GATE_FAIL: cannot read report JSON at ${reportPath}: ${err.message}`);
  process.exit(1);
}

const errors = [];
if (!report || typeof report !== 'object') {
  errors.push('Report root must be an object');
} else {
  if (report.candidateSha !== expectedSha) {
    errors.push(`SHA mismatch: expected ${expectedSha}, got ${report.candidateSha ?? '(missing)'}`);
  }
  const cases = report.cases && typeof report.cases === 'object' ? report.cases : {};
  for (const id of requiredCases) {
    const entry = cases[id];
    if (!entry) {
      errors.push(`Missing required case: ${id}`);
      continue;
    }
    if (entry.status !== 'pass') {
      errors.push(`Case ${id} not passed (status=${entry.status ?? 'undefined'})`);
    }
    if (typeof entry.evidence !== 'string' || entry.evidence.trim().length === 0) {
      errors.push(`Case ${id} missing evidence reference`);
    }
  }
}

if (errors.length > 0) {
  console.error(`RELEASE_GATE_BLOCKED (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`RELEASE_GATE_PASS: all ${requiredCases.length} required cases verified for SHA ${expectedSha}`);
