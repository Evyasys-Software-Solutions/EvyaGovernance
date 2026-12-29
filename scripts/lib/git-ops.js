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
 *   · pushBranch first reads every commit the server lacks (git-secrets.js) and refuses when one of them adds a password or key;
 *   · commitSourceChanges refuses to commit while a protected branch is checked out, whatever the caller asked for;
 *   · commitEntries commits exactly the named changes through a copy of the staging area: whatever happens, the person's own staging area, with
 *     its skip-worktree flags and the things they staged themselves, is as it was.
 *
 * Pure of ctx and console — callers report from the returned structures.
 */
const fs   = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const guard = require('./git-guard');
const { unpushedCredentials } = require('./git-secrets');
const { credentials } = require('./git-task-report');

const BRANCH_RE       = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const REMOTE_RE       = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_OUTPUT      = 64 * 1024 * 1024;
const MAX_BLOBS       = 256 * 1024 * 1024;
const NETWORK_TIMEOUT_MS = 120_000;

// --literal-pathspecs: a file such as src/[id].tsx is a name, never a glob.
// Only the end is trimmed: a status line starts with a space (" M src/a.txt") that belongs to it.
function git(repoRoot, args, input, env) {
  return execFileSync('git', ['--literal-pathspecs', ...args], { cwd: repoRoot, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: MAX_OUTPUT, windowsHide: true, env: { ...process.env, ...env } }).trimEnd();
}

function gitSafe(repoRoot, args, input, env) {
  try {
    return { ok: true, out: git(repoRoot, args, input, env) };
  } catch (err) {
    return { ok: false, err: err.stderr ? err.stderr.toString() : err.message };
  }
}

/** Map name → the text of each object (`HEAD:./src/a.js` or a blob id), null when there is none; in one call, because one process per file takes minutes on Windows. */
function blobs(repoRoot, names) {
  const texts = new Map(names.map(name => [name, null]));
  const asked = [...texts.keys()].filter(name => !name.includes('\n'));
  const res   = asked.length === 0 ? null : spawnSync('git', ['cat-file', '--batch'], { cwd: repoRoot, input: `${asked.join('\n')}\n`, maxBuffer: MAX_BLOBS, windowsHide: true });
  if (!res || res.status !== 0) return texts;
  let at = 0;
  for (const name of asked) {
    const end = res.stdout.indexOf(0x0a, at);
    if (end === -1) break;
    const header = res.stdout.toString('utf8', at, end).match(/ (\w+) (\d+)$/);
    at = end + 1;
    if (!header) continue;
    const size = Number(header[2]);
    if (header[1] === 'blob') texts.set(name, res.stdout.toString('utf8', at, at + size));
    at += size + 1;
  }
  return texts;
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
  // Edits inside a submodule belong to that other repository and cannot be saved from here; a submodule moved to another commit can.
  const res = gitSafe(repoRoot, ['-c', 'diff.ignoreSubmodules=dirty', 'status', '--porcelain', '-z', '--untracked-files=all', '--', '.']);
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

/** Every path an entry changes: a rename also takes the old name away, a copy leaves its source alone. */
const pathsOf = entry => (entry.from && /R/.test(entry.code) ? [entry.path, entry.from] : [entry.path]);

/** Paths with uncommitted changes (tracked or untracked, both names of a rename), or [] when clean / not a repo. */
function dirtyFiles(repoRoot) {
  return [...new Set(statusEntries(repoRoot).flatMap(pathsOf))];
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
 * from `startRef` when given, else from `base` (the server's copy first). The base never becomes the upstream. Git itself refuses when a file would be overwritten, ignored
 * files included (--no-overwrite-ignore) — then nothing has changed.
 * Returns { branch, created, base, ref, error? }.
 */
function ensureFeatureBranch(repoRoot, branchName, base = null, { remote = 'origin', startRef = null } = {}) {
  const invalid = validateBranchName(branchName);
  if (invalid) return { branch: branchName, created: false, error: invalid };
  if (currentBranch(repoRoot) === branchName) return { branch: branchName, created: false, base };

  const here   = refExists(repoRoot, localRef(branchName));
  const server = !here && refExists(repoRoot, remoteRef(remote, branchName));
  const start  = here || server ? null : (startRef && refExists(repoRoot, startRef) ? { name: base, ref: startRef } : resolveBase(repoRoot, base, remote));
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

  const leaks = unpushedCredentials(repoRoot, localRef(branch), remote);
  if (leaks.length > 0) return { pushed: false, error: credentials([...new Set(leaks.map(l => l.path))], [...new Set(leaks.map(l => l.commit))]) };

  const res = network(repoRoot, ['push', '--set-upstream', remote, `${localRef(branch)}:${localRef(branch)}`]);
  return res.ok ? { pushed: true } : { pushed: false, error: res.error };
}

/**
 * Commit exactly these changes (entries of statusEntries, paths relative to repoRoot) on the current branch, as they are in the folder.
 *
 * The commit is built in a copy of the staging area. What the person staged besides stays staged and is not taken along, and a refused commit
 * leaves nothing to undo. Restoring a tree instead would drop the skip-worktree flags, and local-only edits would be shared with the next save.
 * Returns { sha } | { sha: null, empty: true } | { sha: null, error }.
 */
function commitEntries(repoRoot, entries, message) {
  const index = path.resolve(repoRoot, gitSafe(repoRoot, ['rev-parse', '--git-path', 'index']).out || '');
  const copy  = `${index}.evyasys-${process.pid}`;
  const env   = { GIT_INDEX_FILE: copy };
  const run   = (args, input) => gitSafe(repoRoot, args, input, env);
  const mine  = new Set(entries.flatMap(pathsOf));
  // Staged by the person, but not part of this commit; also outside the project's folder when that lies below the top of the repository.
  const prefix = gitSafe(repoRoot, ['rev-parse', '--show-prefix']).out || '';
  const top    = gitSafe(repoRoot, ['rev-parse', '--show-toplevel']).out || repoRoot;
  const staged = gitSafe(top, ['diff', '--cached', '--name-only', '--no-renames', '-z']).out || '';
  const others = staged.split('\0').filter(p => p && !(p.startsWith(prefix) && mine.has(p.slice(prefix.length))));
  // "D" in the first column: already gone from the staging area. A file of that name still in the folder was taken out of Git on purpose.
  const removed = new Set(entries.filter(e => e.code[0] === 'D').map(e => e.path));
  const gone    = p => !fs.existsSync(path.join(repoRoot, p));
  const update  = [...new Set(entries.flatMap(e => (e.code[1] === 'R' ? pathsOf(e) : [e.path])))].filter(p => !removed.has(p));
  // A commit now would finish the merge, with whatever is still unresolved in it.
  const busy = ['MERGE_HEAD', 'CHERRY_PICK_HEAD'].find(name => refExists(repoRoot, name));
  if (busy) return { sha: null, error: 'an earlier merge or cherry-pick in this folder was never finished' };
  try {
    if (fs.existsSync(index)) fs.copyFileSync(index, copy);
    const steps = [
      ...(others.length > 0 ? [() => gitSafe(top, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], others.join('\0'), env)] : []),
      // Deletions first, so a folder that became a file (or the other way round) finds its place free.
      ...(update.length > 0 ? [() => run(['update-index', '--add', '--remove', '-z', '--stdin'], [...update.filter(gone), ...update.filter(p => !gone(p))].map(p => `${p}\0`).join(''))] : []),
    ];
    for (const step of steps) { const res = step(); if (!res.ok) return { sha: null, error: res.err }; }
    if (run(['write-tree']).out === gitSafe(repoRoot, ['rev-parse', '-q', '--verify', 'HEAD^{tree}']).out) return { sha: null, empty: true };

    const commit = run(['commit', '-F', '-'], message);
    if (!commit.ok) return { sha: null, error: commit.err };
    // Only now the person's own staging area learns that these paths are saved; everything else in it stays untouched.
    gitSafe(repoRoot, ['reset', '-q', '--pathspec-from-file=-', '--pathspec-file-nul'], [...mine].join('\0'));
    return { sha: gitSafe(repoRoot, ['rev-parse', '--short', 'HEAD']).out || null };
  } catch (err) {
    return { sha: null, error: err.message };
  } finally {
    [copy, `${copy}.lock`].forEach(file => fs.rmSync(file, { force: true }));
  }
}

/**
 * Commit the listed paths. Returns { sha, error?, empty? }. Deleted files are committed as deletions, a renamed file with its old name. Paths
 * without a change are passed over. Never pushes, and never commits on a protected branch.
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

  const wanted  = new Set(filePaths.map(p => p.replace(/^\.\//, '').replace(/\/+$/, '')));
  const covers  = p => wanted.has(p) || p.split('/').some((_, i, parts) => i > 0 && wanted.has(parts.slice(0, i).join('/')));
  const entries = statusEntries(repoRoot).filter(e => !e.path.endsWith('/') && pathsOf(e).some(covers));
  const listed  = new Set(entries.flatMap(pathsOf));
  const silent  = [...wanted].filter(p => !listed.has(p) && fs.existsSync(path.join(repoRoot, p)));
  // A new file the project ignores would be missing from the pull request without anyone noticing.
  const allowed = new Set(dropIgnored(repoRoot, silent));
  const ignored = silent.filter(p => !allowed.has(p));
  if (ignored.length > 0) return { sha: null, error: `Staging ${ignored[0]}: this file is ignored by .gitignore` };
  return entries.length === 0 ? { sha: null, empty: true } : commitEntries(repoRoot, entries, commitMessage);
}

module.exports = {
  gitSafe, blobs, dropIgnored, localRef, remoteRef, refExists, hasCommits, statusEntries, fetchRemote, resolveBase,
  isRepo, dirtyFiles, detectDefaultBranch, validateStagingPath, validateBranchName,
  ensureFeatureBranch, commitEntries, commitSourceChanges, currentBranch, protectedReason, workBase, workFiles, remoteUrl, pushBranch,
};
