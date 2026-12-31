#!/usr/bin/env node
/**
 * MedAtlas 2.1 Single Repeatable Release Gate Runner
 *
 * Runs Vitest (JSON reporter), production build (tsc -b && vite build + postbuild),
 * oxlint, and strict privacy scan on the current candidate commit, writing raw artifacts
 * into a fresh directory outside apps/web/dist, generates report.json purely from those
 * raw results, and executes scripts/verify-release-gate.mjs.
 *
 * Usage:
 *   node scripts/run-release-gate.mjs [--out-dir <dir>]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const webRoot = resolve(repoRoot, 'apps/web');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out-dir');
const sha = execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
const runId = `run-${sha.slice(0, 7)}-${Date.now()}`;
const outDir = resolve(outIdx !== -1 && args[outIdx + 1] ? args[outIdx + 1] : `/tmp/medatlas-gate-${runId}`);

mkdirSync(outDir, { recursive: true });
console.log(`[gate-runner] SHA=${sha}`);
console.log(`[gate-runner] Evidence dir=${outDir}`);

// Windows npm/npx launchers are .cmd files. Keep paths as arguments, without a shell.
function runPackageTool(tool, args, options) {
  if (process.platform !== 'win32') return spawnSync(tool, args, options);
  const cli = resolve(dirname(process.execPath), 'node_modules/npm/bin', tool + '-cli.js');
  return spawnSync(process.execPath, [cli, ...args], { ...options, shell: false });
}

// 1. Metadata
writeFileSync(
  resolve(outDir, 'evidence-meta.json'),
  JSON.stringify({ runId, candidateSha: sha, startedAt: new Date().toISOString() }, null, 2)
);

// 2. Vitest (JSON output)
const vitestOut = resolve(outDir, 'vitest-results.json');
const vitestRes = runPackageTool(
  'npx',
  ['vitest', 'run', ...(process.platform === 'win32' ? ['--maxWorkers=2'] : []), '--reporter=json', `--outputFile=${vitestOut}`],
  { cwd: webRoot, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
);
console.log(`[gate-runner] vitest exit=${vitestRes.status}`);

// 3. Production build
const buildRes = runPackageTool('npm', ['run', 'build'], { cwd: webRoot, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
writeFileSync(
  resolve(outDir, 'build.json'),
  JSON.stringify({
    candidateSha: sha,
    command: 'npm run build',
    exitCode: buildRes.status ?? 1,
    checkedAt: new Date().toISOString(),
  }, null, 2)
);
console.log(`[gate-runner] build exit=${buildRes.status}`);

// 4. Lint (oxlint)
const lintRes = runPackageTool('npx', ['oxlint', 'src'], { cwd: webRoot, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
writeFileSync(
  resolve(outDir, 'lint.json'),
  JSON.stringify({
    candidateSha: sha,
    command: 'npx oxlint src',
    exitCode: lintRes.status ?? 1,
    checkedAt: new Date().toISOString(),
  }, null, 2)
);
console.log(`[gate-runner] lint exit=${lintRes.status}`);

// 5. Strict privacy scan across HEAD commit diff (pure Node.js, zero external binary dependency)
const secretRe = new RegExp(
  [
    'client' + '_secret',
    'access' + '_token',
    'refresh' + '_token',
    'AIza[0-9A-Za-z_-]{35}',
    'ya29\\.',
    'sk-[A-Za-z0-9]{20,}',
    'ghp_[A-Za-z0-9]{30,}',
    '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY',
  ].join('|'),
  'i'
);
let privExit = 1;
let privHits = 0;
try {
  const diffText = execSync('git show --format= HEAD', { cwd: repoRoot, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  for (const line of diffText.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++') && secretRe.test(line)) {
      privHits += 1;
    }
  }
  privExit = privHits === 0 ? 0 : 1;
} catch {
  privExit = 2;
}
writeFileSync(
  resolve(outDir, 'privacy.json'),
  JSON.stringify({
    candidateSha: sha,
    command: 'node strict-secret-scan (git show HEAD added lines)',
    exitCode: privExit,
    hits: privHits,
    checkedAt: new Date().toISOString(),
  }, null, 2)
);
console.log(`[gate-runner] privacy exit=${privExit} hits=${privHits}`);

// 6. Build report.json strictly from raw outputs (zero hardcoded pass!)
const { requiredCases: bindings } = JSON.parse(
  readFileSync(resolve(__dirname, 'release-gate-bindings.json'), 'utf8')
);
let vitestRaw = null;
try {
  vitestRaw = JSON.parse(readFileSync(vitestOut, 'utf8'));
} catch {
  vitestRaw = null;
}

const cases = {};
for (const [id, b] of Object.entries(bindings)) {
  if (b.source === 'vitest') {
    let found = null;
    if (vitestRaw && Array.isArray(vitestRaw.testResults)) {
      for (const tf of vitestRaw.testResults) {
        if (b.match.endsWith('.test.ts')) {
          if ((tf.name ?? '').includes(b.match)) {
            found = {
              status: tf.status === 'passed' ? 'pass' : 'fail',
              rawFile: b.file,
              evidence: `${b.file}#${b.match} [file status=${tf.status}, tests=${tf.assertionResults?.length ?? 0}, sha=${sha.slice(0, 7)}]`,
            };
            break;
          }
        } else {
          for (const a of tf.assertionResults ?? []) {
            const title = `${a.fullName ?? ''} ${a.title ?? ''}`;
            if (title.includes(b.match)) {
              found = {
                status: a.status === 'passed' ? 'pass' : 'fail',
                rawFile: b.file,
                evidence: `${b.file}#${a.fullName ?? a.title} [status=${a.status}, sha=${sha.slice(0, 7)}]`,
              };
              break;
            }
          }
          if (found) break;
        }
      }
    }
    cases[id] = found ?? {
      status: 'fail',
      rawFile: b.file,
      evidence: `${b.file}#MISSING(${b.match})`,
    };
  } else {
    const raw = JSON.parse(readFileSync(resolve(outDir, b.file), 'utf8'));
    cases[id] = {
      status: raw.exitCode === 0 ? 'pass' : 'fail',
      rawFile: b.file,
      evidence: `${b.file}#${raw.command} [exitCode=${raw.exitCode}, sha=${sha.slice(0, 7)}]`,
    };
  }
}

const reportPath = resolve(outDir, 'report.json');
writeFileSync(reportPath, JSON.stringify({ runId, candidateSha: sha, cases }, null, 2));

// 7. Run hardened verifier
const verifyRes = spawnSync(
  'node',
  [resolve(__dirname, 'verify-release-gate.mjs'), '--report', reportPath, '--sha', sha, '--evidence-dir', outDir, '--check-git-head'],
  { cwd: repoRoot, stdio: 'inherit' }
);
process.exit(verifyRes.status ?? 1);
