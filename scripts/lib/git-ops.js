/**
 * Git helpers for everything that branches, commits or pushes (/evyasys:Build, git-task.js).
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
const MAX_OUTPUT      = 64 * 1024 * 1024;
const NETWORK_TIMEOUT_MS = 120_000;

// --literal-pathspecs: a file such as src/[id].tsx is a name, never a glob.
// Only the end is trimmed: a status line starts with a space (" M src/a.txt") that belongs to it.
function git(repoRoot, args, input) {
  return execFileSync('git', ['--literal-pathspecs', ...args], { cwd: repoRoot, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_OUTPUT }).trimEnd();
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
    // check-ignore refuses to run with literal pathspecs; it takes plain names anyway.
    try { git(repoRoot, ['--no-literal-pathspecs', 'check-ignore', '-q', '--', p]); return false; } catch (err) { return err.status !== 0 && err.status !== 1 ? true : err.status === 1; }
  });
}

function isRepo(repoRoot) {
  return gitSafe(repoRoot, ['rev-parse', '--is-inside-work-tree']).out === 'true';
}

/** Uncommitted changes under repoRoot as [{ code, path, from? }]; paths are relative to repoRoot, also when the repository starts higher up. */
function statusEntries(repoRoot) {
  const res = gitSafe(repoRoot, ['status', '--porcelain', '-z', '--untracked-files=all', '--', '.']);
  if (!res.ok || !res.out) return [];
  const prefix = gitSafe(repoRoot, ['rev-parse', '--show-prefix']).out || '';
  const local  = p => (p.startsWith(prefix) ? p.slice(prefix.length) : p);
  const fields = res.out.split('\0').filter(Boolean);
  const out    = [];
  for (let i = 0; i < fields.length; i++) {
    const entry = { code: fields[i].slice(0, 2), path: local(fields[i].slice(3)) };
    // A rename or copy carries the old path as an extra NUL-separated field.
    if (/[RC]/.test(entry.code)) entry.from = local(fields[++i] || '');
    out.push(entry);
  }
  return out;
}

/** Paths with uncommitted changes (tracked or untracked), or [] when clean / not a repo. */
function dirtyFiles(repoRoot) {
  return statusEntries(repoRoot).map(e => e.path);
}

function refExists(repoRoot, ref) {
  return gitSafe(repoRoot, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]).ok;
}

/** False for a repository without a single commit, and for a folder that is not a repository. */
function hasCommits(repoRoot) {
  return refExists(repoRoot, 'HEAD');
}

const localRef  = branch => `refs/heads/${branch}`;
const remoteRef = (remote, branch) => `refs/remotes/${remote}/${branch}`;

/** Default branch: the remote's HEAD, else main, else master. Returns null when none exists. */
function detectDefaultBranch(repoRoot, remote = 'origin') {
  const prefix = remoteRef(remote, '');
  const head   = gitSafe(repoRoot, ['symbolic-ref', '-q', `${prefix}HEAD`]);
  if (head.ok && head.out.startsWith(prefix)) return head.out.slice(prefix.length);
  return ['main', 'master'].find(name => refExists(repoRoot, localRef(name)) || refExists(repoRoot, remoteRef(remote, name))) || null;
}

/** Bring the remote-tracking branches up to date. Touches no file and no local branch. Returns { ok, error? }. */
function fetchRemote(repoRoot, remote) {
  if (!REMOTE_RE.test(String(remote))) return { ok: false, error: `unsafe remote name: ${remote}` };
  const res = network(repoRoot, ['fetch', '--prune', '--no-recurse-submodules', remote]);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** The last lines say why; Git's "hint:" lines are advice to pull or force, which would push the reason itself out of view. */
function reasonOf(stderr) {
  const said = stderr.trim().split(/\r?\n/);
  const why  = said.filter(l => !/^(?:remote: )?hint:/.test(l));
  return (why.length > 0 ? why : said).slice(-3).join(' ');
}

/** One git command that talks to the server: never waits for a typed password, never hangs. */
function network(repoRoot, args) {
  try {
    execFileSync('git', args, {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: NETWORK_TIMEOUT_MS,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: reasonOf(String(err.stderr || err.message)) };
  }
}

/** Where a new branch starts: the server's copy of `base` when known, else the local one. null when neither exists. */
function resolveBase(repoRoot, base, remote = 'origin') {
  const name = base || detectDefaultBranch(repoRoot, remote);
  if (!name) return null;
  if (refExists(repoRoot, remoteRef(remote, name))) return { name, ref: `${remote}/${name}` };
  return refExists(repoRoot, localRef(name)) ? { name, ref: name } : null;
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
 * Check out `branchName` with whatever is in the folder. Continues the branch when it exists here or on the server, otherwise creates it
 * from `base` (the server's copy first). The base never becomes the upstream. Git itself refuses when a file would be overwritten, ignored
 * files included (--no-overwrite-ignore) — then nothing has changed.
 * Returns { branch, created, base, ref, error? }.
 */
function ensureFeatureBranch(repoRoot, branchName, base = null, { remote = 'origin' } = {}) {
  const invalid = validateBranchName(branchName);
  if (invalid) return { branch: branchName, created: false, error: invalid };
  if (currentBranch(repoRoot) === branchName) return { branch: branchName, created: false, base };

  const here   = refExists(repoRoot, localRef(branchName));
  const server = !here && refExists(repoRoot, remoteRef(remote, branchName));
  const start  = here || server ? null : resolveBase(repoRoot, base, remote);
  if (!here && !server && !start) {
    return { branch: branchName, created: false, error: base ? `The branch "${base}" was not found` : 'Cannot determine default branch (checked the remote HEAD, main, master). Set base explicitly.' };
  }

  const how = here ? [branchName, '--'] : (server ? ['-b', branchName, '--track', `${remote}/${branchName}`] : ['-b', branchName, '--no-track', start.ref]);
  const res = gitSafe(repoRoot, ['checkout', '--no-overwrite-ignore', ...how]);
  const out = { branch: branchName, created: !here && !server, base: start ? start.name : base, ref: start ? start.ref : null };
  // A failing post-checkout hook makes git report an error although the switch is complete.
  return res.ok || currentBranch(repoRoot) === branchName ? out : { ...out, created: false, error: res.err };
}

/** The checked-out branch, or null when HEAD is detached / the directory is not a repository. */
function currentBranch(repoRoot) {
  const res = gitSafe(repoRoot, ['symbolic-ref', '--short', '-q', 'HEAD']);
  return res.ok && res.out ? res.out : null;
}

/** Returns the reason `branch` may not be written to, or null when it is a normal working branch. */
function protectedReason(repoRoot, branch) {
  // The branch the project itself starts from counts too, even when Setup never ran and its name is unusual.
  return guard.isProtectedBranch(branch, guard.loadPolicy(repoRoot)) || (!!branch && branch === detectDefaultBranch(repoRoot))
    ? `"${branch}" is a protected branch — changes reach it only through a pull request`
    : null;
}

/**
 * The commit the work on this branch is compared with: where it left the branch it goes back into, once a task start or a save recorded that one.
 * Work that is saved half-way is still this story's work; compared with HEAD it would count as code that was always there. Otherwise "HEAD".
 */
function workBase(repoRoot) {
  const branch   = currentBranch(repoRoot);
  const setting  = key => gitSafe(repoRoot, ['config', '--local', '--get', `branch.${branch}.${key}`]).out;
  const recorded = branch && setting('evyasysbase');
  const base     = recorded ? resolveBase(repoRoot, recorded, setting('remote') || undefined) : null;
  const res      = base ? gitSafe(repoRoot, ['merge-base', 'HEAD', base.ref]) : { ok: false };
  return res.ok && res.out ? res.out : 'HEAD';
}

/** Every path this work changed, saved or not; relative to repoRoot. */
function workFiles(repoRoot) {
  const base  = workBase(repoRoot);
  const saved = base === 'HEAD' ? { out: '' } : gitSafe(repoRoot, ['diff', '--name-only', '-z', '--relative', base, 'HEAD']);
  return [...new Set([...dirtyFiles(repoRoot), ...String(saved.out || '').split('\0').filter(Boolean)])];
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

  const res = network(repoRoot, ['push', '--set-upstream', remote, `${localRef(branch)}:${localRef(branch)}`]);
  return res.ok ? { pushed: true } : { pushed: false, error: res.error };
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
  gitSafe, dropIgnored, localRef, remoteRef, refExists, hasCommits, statusEntries, fetchRemote, resolveBase,
  isRepo, dirtyFiles, detectDefaultBranch, validateStagingPath, validateBranchName,
  ensureFeatureBranch, commitSourceChanges, currentBranch, protectedReason, workBase, workFiles, remoteUrl, pushBranch,
};
