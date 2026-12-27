/**
 * Light path — decide whether a change is small and safe enough to skip the heavyweight specialists.
 *
 * A one-line fix does not need an architect or a spec reviewer; the quality reviewer and every project check still run. "Light" requires ALL of:
 * few files, few changed lines, and no path that touches data shape, access control, money, secrets, dependencies or delivery. Anything unknown
 * is not light. Read-only: the CLI only runs `git diff --numstat` and `git ls-files`.
 *
 * CLI (from the repository root):
 *   node light-path.js --files a.js,b.js        → { light, reasons[], files, changedLines }
 *
 * API:
 *   classify({ files, changedLines })           → { light, reasons[] }   (pure)
 *   countChangedLines(repoRoot, files)          → number | null (null when git cannot tell)
 */
const path = require('path');
const { spawnSync } = require('child_process');
const { readText } = require('./fs-utils');
const gitOps = require('./git-ops');

const MAX_FILES = 3;
const MAX_LINES = 60;
const RISK_RE   = /(?:migrat|schema|auth|permission|rbac|security|payment|billing|invoice|secret|credential|\.env|package(?:-lock)?\.json|yarn\.lock|pnpm-lock|\.github\/|azure-pipelines|dockerfile|docker-compose|\.sql$|\.csproj$|\.tf$|requirements[^/]*\.txt|pyproject\.toml|go\.(?:mod|sum)|pom\.xml|build\.gradle|cargo\.(?:toml|lock)|gemfile|composer\.(?:json|lock)|\.gitlab-ci|jenkinsfile|\.circleci|login|session|jwt|oauth|crypto|roles?[./_-]|acl|token|password|cors|appsettings|\.npmrc|\.pypirc|keystore|\.pem$)/i;

function classify({ files, changedLines }) {
  const reasons = [];
  if (files.length === 0)          reasons.push('no changed files given');
  if (files.length > MAX_FILES)    reasons.push(`${files.length} files changed (light is at most ${MAX_FILES})`);
  if (changedLines === null)       reasons.push('the number of changed lines could not be determined');
  else if (changedLines > MAX_LINES) reasons.push(`${changedLines} lines changed (light is at most ${MAX_LINES})`);
  const risky = files.filter(f => RISK_RE.test(f.replace(/\\/g, '/')));
  if (risky.length > 0)            reasons.push(`touches data, access, money, dependency or delivery files: ${risky.join(', ')}`);
  return { light: reasons.length === 0, reasons };
}

function git(repoRoot, args) {
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  return res.status === 0 ? res.stdout : null;
}

function countChangedLines(repoRoot, files) {
  if (files.length === 0) return 0;
  const known = git(repoRoot, ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...files]);
  const base    = gitOps.workBase(repoRoot);
  const deleted = git(repoRoot, ['diff', '--name-only', base, '--', ...files]);
  if (known === null || deleted === null) return null;
  // A path git has never heard of (a typo, a file outside the repository) is unknown, and unknown is never light.
  const seen = new Set([...known.split('\n'), ...deleted.split('\n')].filter(Boolean));
  if (files.some(f => !seen.has(f.replace(/\\/g, '/')))) return null;
  const tracked = git(repoRoot, ['diff', '--numstat', base, '--', ...files]);
  if (tracked === null) return null;
  const lines = tracked.split('\n').filter(Boolean).reduce((sum, row) => {
    const [added, removed] = row.split('\t');
    // A binary file reports "-": its size is unknown, so it is never light.
    return added === '-' ? Infinity : sum + (Number(added) || 0) + (Number(removed) || 0);
  }, 0);
  const untracked = git(repoRoot, ['ls-files', '--others', '--exclude-standard', '--', ...files]);
  if (untracked === null) return null;
  const fresh = untracked.split('\n').filter(Boolean).reduce((sum, f) => sum + readText(path.join(repoRoot, f)).split('\n').length, 0);
  return lines + fresh;
}

function main() {
  const idx   = process.argv.indexOf('--files');
  const files = idx === -1 ? [] : String(process.argv[idx + 1] || '').split(',').map(f => f.trim()).filter(Boolean);
  const repoRoot = require('./config').resolveRepoRoot();
  const changedLines = countChangedLines(repoRoot, files);
  process.stdout.write(`${JSON.stringify({ ...classify({ files, changedLines }), files, changedLines }, null, 2)}\n`);
}

if (require.main === module) main();

module.exports = { classify, countChangedLines, MAX_FILES, MAX_LINES };
