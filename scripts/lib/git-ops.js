/**
 * Git helpers for commands that opt in to branch + local-commit handling (/evyasys:Build --commit).
 *
 * Safety properties:
 *   · every git call uses an argument array (no shell), so file names and branch names
 *     from agent output can never inject commands;
 *   · branch names and staged paths are validated before use; one unsafe path aborts the
 *     whole commit (no partial staging);
 *   · nothing here pushes except pushBranch, which pushes ONE explicitly named, non-protected branch — never a protected
 *     branch (main, release, develop, …), never forced, never with --all / --mirror;
 *   · commitSourceChanges refuses to commit while a protected branch is checked out, whatever the caller asked for.
 *
 * Pure of ctx and console — callers report from the returned structures.
 */
const fs   = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const guard = require('./git-guard');

const BRANCH_RE       = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const REMOTE_RE       = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PUSH_TIMEOUT_MS = 120_000;

// --literal-pathspecs: a file such as src/[id].tsx is a name, never a glob.
function git(repoRoot, args, input) {
  return execFileSync('git', ['--literal-pathspecs', ...args], { cwd: repoRoot, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function gitSafe(repoRoot, args, input) {
  try {
    return { ok: true, out: git(repoRoot, args, input) };
  } catch (err) {
    return { ok: false, err: err.stderr ? err.stderr.toString() : err.message };
  }
}

/** The paths git would refuse to stage because the project ignores them — tool documents under an ignored .evyasys/ must never stop the code commit. */
function dropIgnored(repoRoot, paths) {
  return paths.filter(p => {
    try { git(repoRoot, ['check-ignore', '-q', '--', p]); return false; } catch (err) { return err.status !== 0 && err.status !== 1 ? true : err.status === 1; }
  });
}

function isRepo(repoRoot) {
  return gitSafe(repoRoot, ['rev-parse', '--is-inside-work-tree']).out === 'true';
}

/** Paths with uncommitted changes (tracked or untracked), or [] when clean / not a repo. */
function dirtyFiles(repoRoot) {
  const res = gitSafe(repoRoot, ['status', '--porcelain', '-z', '--untracked-files=all']);
  if (!res.ok || !res.out) return [];
  const entries = res.out.split('\0').filter(Boolean);
  // Rename entries carry the old path as an extra NUL-separated field.
  return entries.filter((e, i) => !(i > 0 && /^R/.test(entries[i - 1]))).map(e => e.slice(3));
}

/** Default branch: origin/HEAD, else main, else master. Returns null when none exists. */
function detectDefaultBranch(repoRoot) {
  const head = gitSafe(repoRoot, ['symbolic-ref', 'refs/remotes/origin/HEAD']);
  const m    = head.ok && head.out.match(/refs\/remotes\/origin\/(.+)$/);
  if (m) return m[1].trim();
  return ['main', 'master'].find(name => gitSafe(repoRoot, ['rev-parse', '--verify', name]).ok) || null;
}

function validateBranchName(name) {
  if (typeof name !== 'string' || !BRANCH_RE.test(name) || name.includes('..') || name.endsWith('/') || name.endsWith('.lock')) {
    return `unsafe branch name: ${name}`;
  }
  return null;
}

/** Reject paths that could stage files outside the intended scope. Returns null when safe. */
function validateStagingPath(p) {
  if (typeof p !== 'string' || p.length === 0)     return 'empty path';
  if (path.isAbsolute(p))                          return `absolute path not allowed: ${p}`;
  if (p.includes('..'))                            return `path traversal not allowed: ${p}`;
  if (/["'`$;&|<>\\\r\n]/.test(p))                   return `shell metacharacters not allowed: ${p}`;
  if (p.startsWith('.git/') || p === '.git')       return `.git directory not allowed: ${p}`;
  return null;
}

/**
 * Ensure the feature branch exists locally, creating it from `base` (auto-detected when omitted).
 * Returns { branch, created, base, error? }.
 */
function ensureFeatureBranch(repoRoot, branchName, base = null) {
  const invalid = validateBranchName(branchName);
  if (invalid) return { branch: branchName, created: false, error: invalid };

  const resolvedBase = base || detectDefaultBranch(repoRoot);
  if (!resolvedBase) {
    return { branch: branchName, created: false, error: 'Cannot determine default branch (checked origin/HEAD, main, master). Set base explicitly.' };
  }

  const exists = gitSafe(repoRoot, ['branch', '--list', branchName]);
  const switched = exists.ok && exists.out.trim().length > 0
    ? gitSafe(repoRoot, ['checkout', branchName, '--'])
    : gitSafe(repoRoot, ['checkout', '-b', branchName, resolvedBase]);
  const created = !(exists.ok && exists.out.trim().length > 0);
  return switched.ok
    ? { branch: branchName, created, base: resolvedBase }
    : { branch: branchName, created: false, base: resolvedBase, error: switched.err };
}

/** The checked-out branch, or null when HEAD is detached / the directory is not a repository. */
function currentBranch(repoRoot) {
  const res = gitSafe(repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return res.ok && res.out ? res.out : null;
}

/** Returns the reason `branch` may not be written to, or null when it is a normal working branch. */
function protectedReason(repoRoot, branch) {
  return guard.isProtectedBranch(branch, guard.loadPolicy(repoRoot))
    ? `"${branch}" is a protected branch — changes reach it only through a pull request`
    : null;
}

/** URL of the named remote, or null. */
function remoteUrl(repoRoot, remote) {
  const res = gitSafe(repoRoot, ['remote', 'get-url', remote]);
  return res.ok && res.out ? res.out : null;
}

/**
 * Push one feature branch to `remote` under the same name. Refuses protected branches before any git call and passes an
 * explicit refspec, so the push can never touch another branch. Returns { pushed, error? }.
 */
function pushBranch(repoRoot, { remote, branch }) {
  const invalid = validateBranchName(branch) || (REMOTE_RE.test(String(remote)) ? null : `unsafe remote name: ${remote}`);
  if (invalid) return { pushed: false, error: invalid };
  const refused = protectedReason(repoRoot, branch);
  if (refused) return { pushed: false, error: `Refusing to push: ${refused}` };

  try {
    execFileSync('git', ['push', '--set-upstream', remote, `refs/heads/${branch}:refs/heads/${branch}`], {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PUSH_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { pushed: true };
  } catch (err) {
    return { pushed: false, error: String(err.stderr || err.message).trim().split(/\r?\n/).slice(-3).join(' ') };
  }
}

/**
 * Stage the listed paths and create a local commit. Returns { sha, error?, empty? }.
 * Deleted files are staged as deletions. Never pushes, and never commits on a protected branch.
 */
function commitSourceChanges(repoRoot, filePaths, commitMessage) {
  if (filePaths.length === 0) return { sha: null, empty: true };

  const branch  = currentBranch(repoRoot);
  const refused = branch && protectedReason(repoRoot, branch);
  if (refused) return { sha: null, error: `Refusing to commit: ${refused}` };

  for (const p of filePaths) {
    const err = validateStagingPath(p);
    if (err) return { sha: null, error: `Rejected unsafe file path: ${err}` };
  }

  for (const p of filePaths) {
    const args = fs.existsSync(path.join(repoRoot, p)) ? ['add', '--', p] : ['add', '-A', '--', p];
    const res  = gitSafe(repoRoot, args);
    if (!res.ok) return { sha: null, error: `Staging ${p}: ${res.err}` };
  }

  const staged = gitSafe(repoRoot, ['diff', '--cached', '--name-only']);
  if (staged.ok && staged.out.trim() === '') return { sha: null, empty: true };

  // --only: commit exactly the listed paths even if the user had other changes staged.
  const commit = gitSafe(repoRoot, ['commit', '-F', '-', '--only', '--', ...filePaths], commitMessage);
  if (!commit.ok) return { sha: null, error: commit.err };
  const sha = gitSafe(repoRoot, ['rev-parse', '--short', 'HEAD']);
  return { sha: sha.ok ? sha.out : null };
}

module.exports = {
  dropIgnored,
  isRepo, dirtyFiles, detectDefaultBranch, validateStagingPath, validateBranchName,
  ensureFeatureBranch, commitSourceChanges, currentBranch, protectedReason, remoteUrl, pushBranch,
};
