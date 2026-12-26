/**
 * Install (and verify) the three layers of the protected-branch guard in a project — what /evyasys:Setup's Git step runs.
 *
 *   .claude/hooks/evyasys-git-guard.cjs    copy of scripts/lib/git-guard.js — Claude Code runs it before every Bash / PowerShell command
 *                                          (.cjs: a project whose package.json says "type": "module" cannot run it as .js)
 *   .claude/settings.json                  a PreToolUse entry for it, merged in (nothing else in the file is touched)
 *   .githooks/{pre-commit,pre-merge-commit,pre-push}   git hooks for EVERY tool, human or agent: the copy the team shares
 *   <git folder>/evyasys/                  the guard, its policy and the same git hooks once more. core.hooksPath points here (absolute), because the
 *                                          files above exist only on branches that contain them, and an older branch would be without any protection
 *   .evyasys/git-policy.json               the protected branches the project added to the built-in list, switched-off operations, the branch-name rule
 *   .gitattributes                         pins .githooks/* to LF so a Windows checkout cannot break the shell scripts
 *
 * Existing files that are not ours are never overwritten; a core.hooksPath that already points somewhere else (Husky, a shared
 * hooks folder) is never changed — it is reported, and the Claude hook plus the code-level refusals in git-ops still apply.
 * An earlier install, whose core.hooksPath is `.githooks`, is moved over unless that folder also holds
 * hooks of the project's own. Idempotent: running it twice changes nothing.
 *
 * API:
 *   install(repoRoot, { extraProtected, dropProtected, blockedOperations, nameRule }) → { written, removed, problems, hooksPathSet }
 *                                           dropProtected: branches the person took off the list; any other entry in the policy file is kept
 *   brokenAsModule(repoRoot)              → only an earlier .js copy is installed and Node cannot run it here: Claude is unguarded and git refuses every commit
 *   verify(repoRoot)                      → string[] of problems (empty = every layer is in place and current)
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { mergeHookEntry, hasHookEntry, removeOldCopy } = require('./settings-merge');
const { readJson } = require('./fs-utils');
const { DEFAULT_PROTECTED, POLICY_FILE, SHARED_DIR, SHARED_GUARD, SHARED_POLICY, loadPolicy, commonGitDir, sameFolder } = require('./git-guard');

const MARKER       = 'evyasys-git-guard';
const GUARD_SOURCE = path.join(__dirname, 'git-guard.js');
const GUARD_REL    = '.claude/hooks/evyasys-git-guard.cjs';
const OLD_GUARD    = '.claude/hooks/evyasys-git-guard.js';
const SIGNATURE    = 'Git guard — protected branches can only change through a pull request.';
const SETTINGS     = '.claude/settings.json';
const HOOKS_DIR    = '.githooks';
// Ours in an earlier place: the project folder was moved or renamed since.
const OUR_PATH_RE  = /[\\/]evyasys[\\/]hooks[\\/]?$/;
const GIT_HOOKS    = ['pre-commit', 'pre-merge-commit', 'pre-push'];
const ATTRIBUTES   = '.gitattributes';
const ATTR_LINE    = `${HOOKS_DIR}/* text eol=lf`;
const CLAUDE_CMD   = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/evyasys-git-guard.cjs"';
const CLAUDE_MATCH = 'Bash|PowerShell';
// Files in a hooks folder that Git would run.
const HOOK_FILE_RE = /^[a-z]+(?:-[a-z0-9]+)*$/;
const SHELL_SAFE   = /^[A-Za-z0-9][A-Za-z0-9._/*-]*$/;

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

const TRACKED_GUARD = ['root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0', `guard="$root/${GUARD_REL}"`];
const SHARED_LOOKUP = [`guard="$(dirname -- "$0")/../${SHARED_GUARD}"`];

function hookScript(name, protectedList = DEFAULT_PROTECTED, lookup = TRACKED_GUARD) {
  const names = protectedList.filter(p => SHELL_SAFE.test(p)).join('|');
  const stdinLoop = name === 'pre-push'
    ? [
      '  while read -r _local_ref _local_sha remote_ref _remote_sha; do',
      '    case "${remote_ref#refs/heads/}" in',
      `      ${names}) [ "$remote_ref" != "${'${remote_ref#refs/heads/}'}" ] && echo "[evyasys:git-guard] blocked: $remote_ref is protected — it only changes through a pull request." >&2 && exit 1;;`,
      '    esac',
      '  done',
    ]
    : [
      ...(name === 'pre-commit' ? ['  git rev-parse -q --verify HEAD >/dev/null 2>&1 || exit 0'] : []),
      '  branch=$(git symbolic-ref --short -q HEAD)',
      '  case "$branch" in',
      `    ${names}) echo "[evyasys:git-guard] blocked: $branch is protected — it only changes through a pull request." >&2; exit 1;;`,
      '  esac',
    ];
  return [
    '#!/bin/sh',
    `# ${MARKER} — blocks commits, merges and pushes on protected branches. Installed by /evyasys:Setup; do not edit.`,
    ...lookup,
    'if command -v node >/dev/null 2>&1 && [ -f "$guard" ]; then',
    `  exec node "$guard" --git-hook ${name} "$@"`,
    'fi',
    '# Node is not available: fall back to the protected names known when Setup ran.',
    'if true; then',
    ...stdinLoop,
    'fi',
    'exit 0',
    '',
  ].join('\n');
}

function runGit(repoRoot, args) {
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  return { ok: res.status === 0, out: String(res.stdout || '').trim() };
}

function writeIfChanged(file, content, mode) {
  if (read(file) === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  if (mode) { try { fs.chmodSync(file, mode); } catch { /* not supported on this file system */ } }
  return true;
}

function installPolicy(repoRoot, { extraProtected, dropProtected, blockedOperations, nameRule }) {
  const file = path.join(repoRoot, ...POLICY_FILE);
  let existing = [];
  try { existing = JSON.parse(read(file) || '{}').protected || []; } catch { existing = []; }
  const extras = [...new Set([...existing.filter(b => !dropProtected.includes(b)), ...extraProtected].map(s => String(s).trim()).filter(Boolean))].sort();
  const blocked = [...new Set(blockedOperations.map(o => String(o).trim().toLowerCase()).filter(Boolean))].sort();
  return writeIfChanged(file, `${JSON.stringify({ version: 1, protected: extras, blocked_operations: blocked, ...(nameRule ? { branch_name: nameRule } : {}) }, null, 2)}\n`);
}

function installGitHooks(repoRoot, written, problems) {
  for (const name of GIT_HOOKS) {
    const rel  = `${HOOKS_DIR}/${name}`;
    const file = path.join(repoRoot, rel);
    const current = read(file);
    if (current !== null && !current.includes(MARKER)) { problems.push(`${rel} already exists and is not ours — left untouched`); continue; }
    if (writeIfChanged(file, hookScript(name, loadPolicy(repoRoot)), 0o755)) written.push(rel);
  }
  const attrFile = path.join(repoRoot, ATTRIBUTES);
  const attrs    = read(attrFile) || '';
  if (!attrs.split(/\r?\n/).includes(ATTR_LINE) && writeIfChanged(attrFile, `${attrs}${attrs === '' || attrs.endsWith('\n') ? '' : '\n'}${ATTR_LINE}\n`)) written.push(ATTRIBUTES);
}

const sharedHooks = shared => path.join(shared, 'hooks').replace(/\\/g, '/');

/** Where the copies inside the Git folder live, or null outside a repository. */
function sharedDir(repoRoot) {
  const common = runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']).ok ? commonGitDir(repoRoot) : null;
  return common ? path.join(common, SHARED_DIR) : null;
}

function installShared(repoRoot, shared) {
  const names = loadPolicy(repoRoot);
  const own   = readJson(path.join(repoRoot, ...POLICY_FILE)) || {};
  writeIfChanged(path.join(shared, SHARED_GUARD), fs.readFileSync(GUARD_SOURCE, 'utf8'));
  // project.yaml may be missing on another branch as well, so its branches are written out here.
  writeIfChanged(path.join(shared, SHARED_POLICY), `${JSON.stringify({ ...own, protected: names.filter(n => !DEFAULT_PROTECTED.includes(n)) }, null, 2)}\n`);
  GIT_HOOKS.forEach(name => writeIfChanged(path.join(shared, 'hooks', name), hookScript(name, names, SHARED_LOOKUP), 0o755));
}

/** Hooks in .githooks that are not ours: they would stop running if core.hooksPath moved away. */
function foreignHooks(repoRoot) {
  const dir = path.join(repoRoot, HOOKS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => HOOK_FILE_RE.test(name) && !(read(path.join(dir, name)) || '').includes(MARKER));
}

function activateHooksPath(repoRoot, shared, problems) {
  if (!shared) { problems.push('this folder is not a git repository — the git hooks were written but not activated (run `git init`, then Setup again)'); return false; }
  const wanted  = sharedHooks(shared);
  const current = runGit(repoRoot, ['config', '--local', '--get', 'core.hooksPath']);
  if (current.ok && sameFolder(current.out, wanted)) return true;
  if (current.ok && current.out === HOOKS_DIR) {
    const foreign = foreignHooks(repoRoot);
    if (foreign.length > 0) {
      problems.push(`${HOOKS_DIR}/ also holds hooks of your own (${foreign.join(', ')}), so Git keeps using that folder. The git-level guard then only covers branches that contain it`);
      return true;
    }
  } else if (current.ok && current.out !== '' && !OUR_PATH_RE.test(current.out)) {
    problems.push(`core.hooksPath already points at "${current.out}" — not changed. Add the Evyasys hooks from ${wanted}/ to that folder, or the git-level guard stays off (the Claude hook and the server rules still apply)`);
    return false;
  }
  const set = runGit(repoRoot, ['config', '--local', 'core.hooksPath', wanted]);
  if (!set.ok) problems.push('could not set core.hooksPath');
  return set.ok;
}

function install(repoRoot, { extraProtected = [], dropProtected = [], blockedOperations = [], nameRule = null } = {}) {
  const written  = [];
  const problems = [];

  if (writeIfChanged(path.join(repoRoot, GUARD_REL), fs.readFileSync(GUARD_SOURCE, 'utf8'))) written.push(GUARD_REL);
  if (installPolicy(repoRoot, { extraProtected, dropProtected, blockedOperations, nameRule })) written.push(POLICY_FILE.join('/'));

  const settingsFile = path.join(repoRoot, SETTINGS);
  const merged = mergeHookEntry(read(settingsFile), {
    file: SETTINGS, event: 'PreToolUse', marker: `${MARKER}.`, what: 'git guard hook',
    entry: { matcher: CLAUDE_MATCH, hooks: [{ type: 'command', command: CLAUDE_CMD }] },
  });
  if (merged.error) problems.push(merged.error);
  else if (writeIfChanged(settingsFile, merged.text)) written.push(SETTINGS);

  installGitHooks(repoRoot, written, problems);
  const removed = removeOldCopy(repoRoot, OLD_GUARD, SIGNATURE) ? [OLD_GUARD] : [];
  const shared  = sharedDir(repoRoot);
  if (shared) installShared(repoRoot, shared);
  const hooksPathSet = activateHooksPath(repoRoot, shared, problems);
  return { written, removed, problems, hooksPathSet };
}

const ourOldCopy = repoRoot => (read(path.join(repoRoot, OLD_GUARD)) || '').includes(SIGNATURE);

function brokenAsModule(repoRoot) {
  if (!ourOldCopy(repoRoot) || read(path.join(repoRoot, GUARD_REL)) !== null) return false;
  const nearest = ['.claude/hooks', '.claude', '.'].map(dir => path.join(repoRoot, dir, 'package.json')).find(file => fs.existsSync(file));
  return Boolean(nearest) && (readJson(nearest) || {}).type === 'module';
}

function verifyShared(repoRoot) {
  const shared = sharedDir(repoRoot);
  if (!shared) return ['this folder is not a git repository — the git hooks are not active'];
  const current = runGit(repoRoot, ['config', '--local', '--get', 'core.hooksPath']).out;
  if (current === HOOKS_DIR) return ['the git hooks only cover branches that contain them — run /evyasys:Setup git'];
  if (!sameFolder(current, sharedHooks(shared))) return ['core.hooksPath does not point at the Evyasys hooks — the git hooks are not active'];
  const stale = read(path.join(shared, SHARED_GUARD)) !== fs.readFileSync(GUARD_SOURCE, 'utf8') || GIT_HOOKS.some(name => !(read(path.join(shared, 'hooks', name)) || '').includes(MARKER));
  return stale ? ['the branch guard in the Git folder is missing or out of date — run /evyasys:Setup git'] : [];
}

function verify(repoRoot) {
  const problems = [];
  const copy = read(path.join(repoRoot, GUARD_REL));
  if (copy === null) problems.push(ourOldCopy(repoRoot) ? `the branch guard is from an older version${brokenAsModule(repoRoot) ? ' and cannot run in this project (package.json says "type": "module")' : ''} — run /evyasys:Setup` : `${GUARD_REL} is missing`);
  else if (copy !== fs.readFileSync(GUARD_SOURCE, 'utf8')) problems.push(`${GUARD_REL} is out of date — run /evyasys:Setup`);
  if (!hasHookEntry(read(path.join(repoRoot, SETTINGS)), 'PreToolUse', path.posix.basename(GUARD_REL))) problems.push(`the Claude PreToolUse guard is not registered in ${SETTINGS}`);
  for (const name of GIT_HOOKS) {
    const body = read(path.join(repoRoot, HOOKS_DIR, name));
    if (body === null || !body.includes(MARKER)) problems.push(`${HOOKS_DIR}/${name} is missing`);
  }
  return [...problems, ...verifyShared(repoRoot)];
}

module.exports = { install, verify, brokenAsModule, sharedDir, GUARD_REL, OLD_GUARD, HOOKS_DIR, GIT_HOOKS };
