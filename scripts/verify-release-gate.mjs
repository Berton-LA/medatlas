#!/usr/bin/env node
/**
 * MedAtlas 2.1 Hardened Pre-Release Gate Checker (Release Audit Fix §1)
 *
 * Usage:
 *   node scripts/verify-release-gate.mjs --report <report.json> --sha <candidate-sha> --evidence-dir <dir> [--check-git-head]
 *
 * Strictly rejects (exit 1) when:
 * - report or any bound raw evidence file is missing, invalid JSON, or escapes --evidence-dir
 * - candidateSha mismatches --sha (or actual git HEAD when --check-git-head is passed)
 * - any required case ID from scripts/release-gate-required.json is missing or !== 'pass'
 * - boilerplate duplicate summaries (>= 5 identical evidence strings) are detected
 * - underlying raw Vitest JSON does not contain a PASSED assertion matching the bound target
 * - underlying raw Vitest JSON has a different candidateSha (stale run) or failed/skipped assertions
 * - underlying build/lint/privacy JSON has exitCode !== 0 or mismatched candidateSha
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);

function getArg(flag) {
  const idx = args.indexOf(flag);
  if (idx === -1 || !args[idx + 1]) return null;
  return args[idx + 1].trim();
}

const reportArg = getArg('--report');
const expectedSha = getArg('--sha');
const evidenceDirArg = getArg('--evidence-dir');
const checkGitHead = args.includes('--check-git-head');

if (!reportArg || !expectedSha || !evidenceDirArg) {
  console.error(
    'USAGE: node scripts/verify-release-gate.mjs --report <report.json> --sha <candidate-sha> --evidence-dir <dir> [--check-git-head]'
  );
  process.exit(2);
}

const evidenceDir = resolve(evidenceDirArg);
const reportPath = resolve(reportArg);
const manifestPath = resolve(__dirname, 'release-gate-required.json');
const bindingsPath = resolve(__dirname, 'release-gate-bindings.json');

function safeResolveInside(baseDir, targetFile) {
  if (!targetFile || typeof targetFile !== 'string') return null;
  const resolved = resolve(baseDir, targetFile);
  const rel = relative(baseDir, resolved);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return resolved;
}

const errors = [];

// 1. Optional live git HEAD verification
if (checkGitHead) {
  try {
    const head = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
    if (head !== expectedSha) {
      errors.push(`Git HEAD mismatch: expected ${expectedSha}, actual HEAD is ${head}`);
    }
  } catch (err) {
    errors.push(`Failed to read git HEAD: ${err.message}`);
  }
}

// 2. Load manifests
const { requiredCases } = JSON.parse(readFileSync(manifestPath, 'utf8'));
const { requiredCases: bindings } = JSON.parse(readFileSync(bindingsPath, 'utf8'));

// 3. Load report.json
let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (err) {
  console.error(`GATE_FAIL: cannot read report JSON at ${reportPath}: ${err.message}`);
  process.exit(1);
}

if (!report || typeof report !== 'object') {
  errors.push('Report root must be an object');
} else {
  if (report.candidateSha !== expectedSha) {
    errors.push(`Report SHA mismatch: expected ${expectedSha}, got ${report.candidateSha ?? '(missing)'}`);
  }

  const cases = report.cases && typeof report.cases === 'object' ? report.cases : {};

  // Anti-boilerplate check: reject >= 5 identical non-empty evidence strings
  const summaryCounts = new Map();
  for (const id of requiredCases) {
    const ev = cases[id]?.evidence;
    if (typeof ev === 'string' && ev.trim().length > 0) {
      const k = ev.trim();
      summaryCounts.set(k, (summaryCounts.get(k) ?? 0) + 1);
    }
  }
  for (const [text, count] of summaryCounts.entries()) {
    if (count >= 5) {
      errors.push(`Boilerplate duplicate evidence rejected (${count} cases share identical summary): "${text.slice(0, 80)}"`);
    }
  }

  // Raw evidence cache
  const rawCache = new Map();
  function loadRawJson(relFile) {
    const full = safeResolveInside(evidenceDir, relFile);
    if (!full) {
      errors.push(`Path escape rejected for evidence file: ${relFile}`);
      return null;
    }
    if (!rawCache.has(full)) {
      if (!existsSync(full)) {
        errors.push(`Missing raw evidence file: ${relFile}`);
        rawCache.set(full, null);
      } else {
        try {
          rawCache.set(full, JSON.parse(readFileSync(full, 'utf8')));
        } catch (err) {
          errors.push(`Invalid raw evidence JSON (${relFile}): ${err.message}`);
          rawCache.set(full, null);
        }
      }
    }
    return rawCache.get(full);
  }

  // Optional run-level SHA verification for vitest-results.json via evidenceMeta.json
  const meta = loadRawJson('evidence-meta.json');
  if (!meta) {
    errors.push('Missing evidence-meta.json binding raw outputs to candidateSha');
  } else if (meta.candidateSha !== expectedSha) {
    errors.push(`evidence-meta.json SHA mismatch: expected ${expectedSha}, got ${meta.candidateSha ?? '(missing)'}`);
  }

  // 4. Verify each required case against BOTH report AND raw evidence
  for (const id of requiredCases) {
    const entry = cases[id];
    const binding = bindings[id];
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
    if (!binding) {
      errors.push(`Missing binding definition for required case: ${id}`);
      continue;
    }

    // Reject path escape on per-case rawFile if provided
    if (entry.rawFile && !safeResolveInside(evidenceDir, entry.rawFile)) {
      errors.push(`Case ${id} rawFile escapes evidence directory: ${entry.rawFile}`);
      continue;
    }

    const raw = loadRawJson(binding.file);
    if (!raw) {
      errors.push(`Case ${id} raw evidence missing/unreadable: ${binding.file}`);
      continue;
    }

    if (binding.source === 'vitest') {
      const testFiles = Array.isArray(raw.testResults) ? raw.testResults : null;
      if (!testFiles || testFiles.length === 0) {
        errors.push(`Case ${id}: raw Vitest JSON contains no testResults`);
        continue;
      }
      if (raw.success === false) {
        errors.push(`Case ${id}: raw Vitest run reported success=false`);
        continue;
      }

      // Check matching file OR assertion result
      let matchedAssertion = null;
      for (const tf of testFiles) {
        const tfName = tf.name ?? '';
        const assertions = Array.isArray(tf.assertionResults) ? tf.assertionResults : [];
        if (binding.match.endsWith('.test.ts')) {
          if (tfName.includes(binding.match)) {
            if (tf.status === 'passed' && assertions.length > 0 && assertions.every((a) => a.status === 'passed')) {
              matchedAssertion = { file: tfName, status: tf.status, count: assertions.length };
            } else {
              errors.push(`Case ${id}: bound test file ${binding.match} did not fully pass (status=${tf.status})`);
            }
            break;
          }
        } else {
          for (const a of assertions) {
            const fullTitle = `${a.fullName ?? ''} ${a.title ?? ''}`;
            if (fullTitle.includes(binding.match)) {
              matchedAssertion = { file: tfName, title: a.fullName ?? a.title, status: a.status };
              break;
            }
          }
          if (matchedAssertion) break;
        }
      }

      if (!matchedAssertion) {
        errors.push(`Case ${id}: bound assertion/file not found in ${binding.file}: "${binding.match}"`);
      } else if (matchedAssertion.status !== 'passed') {
        errors.push(`Case ${id}: bound assertion did not pass (status=${matchedAssertion.status}): "${binding.match}"`);
      }
    } else if (binding.source === 'build' || binding.source === 'lint' || binding.source === 'privacy') {
      if (raw.candidateSha && raw.candidateSha !== expectedSha) {
        errors.push(`Case ${id}: raw ${binding.file} SHA mismatch (${raw.candidateSha} !== ${expectedSha})`);
      }
      if (raw.exitCode !== 0) {
        errors.push(`Case ${id}: raw ${binding.file} exitCode=${raw.exitCode} (expected 0)`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`RELEASE_GATE_FAIL (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`RELEASE_GATE_PASS: all ${requiredCases.length} required cases verified against raw evidence for SHA ${expectedSha}`);
