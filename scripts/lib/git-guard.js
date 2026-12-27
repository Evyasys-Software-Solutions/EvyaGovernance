/**
 * Git guard — protected branches can only change through a pull request.
 *
 * `main`, `master`, `develop`, `development`, `dev`, `release*` (also `release/x`), `production`, `prod` and `trunk` are protected
 * ALWAYS (the built-in list cannot be shortened); a project may add more through `git.protected_branches` in `.evyasys/project.yaml`,
 * which Setup copies to `.evyasys/git-policy.json`.
 *
 * This file is COPIED into projects as `.claude/hooks/evyasys-git-guard.cjs` (shared with the team) and into the repository's own Git folder as
 * `<git folder>/evyasys/evyasys-git-guard.cjs` (there on every branch and in every worktree), and must run with Node alone — no requires beyond
 * the standard library. It is one layer of three:
 *
 *   1. Claude Code PreToolUse hook (Bash / PowerShell)   — reads the command BEFORE it runs: stdin JSON, exit 2 blocks it
 *   2. Git hooks in `<git folder>/evyasys/hooks`         — pre-commit, pre-merge-commit, pre-push: block it for any tool, human or agent
 *   3. The server's branch protection                    — the only layer that cannot be bypassed locally (Setup offers it)
 *
 * What it refuses (naming the rule and the way out):
 *   · committing, merging, rebasing, cherry-picking, reverting, applying patches or resetting while a protected branch is checked out
 *   · pushing to a protected branch — by name, as HEAD, as `src:dst`, as a deletion, with --all / --mirror, or with an unverifiable refspec
 *   · moving, deleting or renaming a protected branch (`branch -f/-d/-m`, `update-ref`, `symbolic-ref HEAD`)
 *   · `--no-verify` (also shortened, as Git accepts it), and changing core.hooksPath, also through GIT_CONFIG_* variables: it would switch the hooks off
 *   · merging a pull request from the command line (`gh pr merge`, `gh api …/merge`, `az repos pr update --status completed`)
 *
 * What it only asks about or mentions, never refuses: a new branch whose name does not follow the project's pattern (`branch_name` in the
 * policy file). In Claude the person is asked; in a terminal the first push of such a branch prints a hint.
 *
 * The branch that counts is the one of the folder a command works in: `cd <dir>` and `git -C <dir>` are followed, also into another repository.
 *
 * Fail-safe: a command that cannot be parsed never wedges a session (exit 0) unless it plainly contains a git write.
 *
 * CLI:
 *   node evyasys-git-guard.cjs                                  Claude hook protocol — JSON { tool_name, tool_input, cwd } on stdin
 *   … --installed-only                                          the same, for the hook of the plugin itself: silent unless Setup installed the guard here
 *   node evyasys-git-guard.cjs --git-hook <pre-commit|pre-merge-commit|pre-push> [remote url]   git hook (pre-push reads ref lines on stdin)
 *
 * API:
 *   isProtectedBranch(name, extra)            → boolean
 *   analyzeGitCommand(command, state)         → { blocked, rule?, reason?, ask? }   state = { protectedList, blockedOps, branch(dir), upstream(dir), alias(name, dir), oddName(name), cwd, policyOf(dir) }
 *   oddBranchName(projectDir, name)           → what to tell the person, or null when the name fits (or the project has no pattern)
 *   loadPolicy(projectDir)                    → string[] of protected patterns (built-ins + the project's)
 *   commonGitDir(dir)                         → the Git folder all worktrees share, or null outside a repository
 *   loadBlockedOperations(projectDir)         → string[] of git operations the project switched off (e.g. push, pull, switch)
 */
const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const POLICY_FILE = ['.evyasys', 'git-policy.json'];
// Inside the Git folder, so it is there whatever is checked out.
const SHARED_DIR    = 'evyasys';
const SHARED_GUARD  = 'evyasys-git-guard.cjs';
const SHARED_POLICY = 'git-policy.json';
const DEFAULT_PROTECTED = ['main', 'master', 'develop', 'development', 'dev', 'release*', 'release/*', 'releases/*', 'production', 'prod', 'trunk'];
const WRITE_ON_PROTECTED = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'apply-and-commit']);
// An all-zero commit in pre-push means "nothing there": on the right a new branch, on the left a deletion.
const NO_COMMIT_RE    = /^0+$/;
const RESET_MODES     = ['--hard', '--soft', '--mixed', '--keep', '--merge'];
const RESET_TARGET_RE = /^(HEAD[~^@]|@[~^{]|ORIG_HEAD|[0-9a-f]{7,40}$|origin\/|upstream\/)/i;
const SHELLS          = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'cmd']);
const WRAPPERS        = new Set(['sudo', 'command', 'env', 'time', 'exec', 'nohup', 'builtin', 'nice', 'timeout', 'xargs', 'stdbuf']);
const PUSH_VALUE_OPTS = ['--push-option', '--repo', '--receive-pack', '--exec'];
const GLOBAL_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
// Settings that decide which hooks run: directly, or by reading another settings file.
const HOOKS_KEY_RE    = /^(?:core\.hookspath|include\.path|includeif\..*\.path)\s*(?:=|$)/i;
// Git reads these variables as settings that win over the repository's own.
const CONFIG_ENV_RE   = /^(?:\$?\{?env:\\?)?GIT_CONFIG_(?:COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)\b/i;
const CONFIG_FILE_RE  = /^(?:\$?\{?env:\\?)?GIT_CONFIG_(?:GLOBAL|SYSTEM)\}?=(.+)$/i;
const NO_FILE_RE      = /^(?:\/dev\/null|nul|\$null)$/i;
const VARIABLE_SETTERS = new Set(['export', 'declare', 'typeset', 'readonly', 'local', 'set', 'setx', 'set-item', 'si', 'new-item']);
const KEYWORDS        = new Set(['then', 'do', 'else', 'elif', '{', '}', '!', 'if', 'while', 'until', 'coproc']);
const CHANGE_DIR      = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);
const FOOTER = 'Work on a feature branch and raise a pull request (/evyasys:Build does this); the PR is the only way into this branch.';

function escapeRe(text) { return text.replace(/[.+^${}()|[\]\\]/g, '\\$&'); }

function patternToRegExp(pattern) {
  return new RegExp(`^${escapeRe(String(pattern).trim()).replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
}

function isProtectedBranch(name, extra = []) {
  if (typeof name !== 'string' || name === '') return false;
  const clean = name.trim().replace(/^\+/, '').replace(/^(?:refs\/)?heads\//i, '');
  return [...DEFAULT_PROTECTED, ...extra].some(p => patternToRegExp(p).test(clean));
}

// A project can switch whole operations off (Setup's git step): "push" stops every push from any branch, "switch" covers git switch and git checkout.
// Git accepts every long option shortened: --no-verif is --no-verify.
const optionIs = (arg, full) => { const name = String(arg).split('=')[0]; return name.length > 2 && name.startsWith('--') && full.startsWith(name); };

// Blocking an operation also blocks its other spellings: pull merges, send-pack / subtree push push, remote update fetches.
const OPERATION_ALIASES = { switch: ['switch', 'checkout'], merge: ['merge', 'pull'], push: ['push', 'send-pack'] };

function effectiveOperation(sub, args) {
  if (sub === 'subtree' && ['push', 'pull'].includes(args[0])) return args[0];
  if (sub === 'remote' && args[0] === 'update') return 'fetch';
  // "git checkout -- <paths>" restores files; it does not switch branches.
  if (sub === 'checkout' && args.includes('--')) return 'restore';
  return sub;
}

function commonGitDir(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    const entry = path.join(at, '.git');
    if (fs.existsSync(entry)) {
      try {
        if (fs.statSync(entry).isDirectory()) return entry;
        const own    = path.resolve(at, fs.readFileSync(entry, 'utf8').replace(/^gitdir:\s*/, '').trim());
        const shared = path.join(own, 'commondir');
        return fs.existsSync(shared) ? path.resolve(own, fs.readFileSync(shared, 'utf8').trim()) : own;
      } catch { return null; }
    }
    if (path.dirname(at) === at) return null;
  }
}

/** The top folder of the working copy `dir` belongs to: all folders below it have the same branch checked out. */
function worktreeOf(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) return at;
    if (path.dirname(at) === at) return dir;
  }
}

/** The project's own policy; on a branch or worktree that does not contain it, the copy Setup left in the Git folder. */
function policyFile(projectDir) {
  const own    = path.join(projectDir, ...POLICY_FILE);
  const common = fs.existsSync(own) ? null : commonGitDir(projectDir);
  return common ? path.join(common, SHARED_DIR, SHARED_POLICY) : own;
}

// The policy file is read on every command, so it must never silently turn the rules off: a byte-order mark (Notepad, PowerShell 5.1) is ignored,
// a comma-separated string is accepted, and a file that exists but cannot be parsed fails closed for push (the built-in protected branches still apply).
function readPolicy(projectDir) {
  const file = policyFile(projectDir);
  if (!fs.existsSync(file)) return { json: {}, broken: false };
  try {
    return { json: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), broken: false };
  } catch {
    process.stderr.write('[evyasys:git-guard] .evyasys/git-policy.json is not valid JSON — pushing is refused until it is fixed (re-run /evyasys:Setup).\n');
    return { json: {}, broken: true };
  }
}

const asList = value => (Array.isArray(value) ? value : String(value || '').split(',')).map(v => String(v).trim()).filter(Boolean);

function loadBlockedOperations(projectDir) {
  const { json, broken } = readPolicy(projectDir);
  return broken ? ['push'] : asList(json.blocked_operations).map(o => o.toLowerCase());
}

// Anything unreadable here means "no opinion": a naming hint must never get in the way.
function oddBranchName(projectDir, name) {
  const rule = readPolicy(projectDir).json.branch_name;
  if (!rule || typeof rule.regex !== 'string' || typeof name !== 'string' || !/^[A-Za-z0-9][\w./-]*$/.test(name)) return null;
  try {
    return new RegExp(rule.regex, 'i').test(name) ? null : `"${name}" does not follow this project's branch names (for example ${rule.example})`;
  } catch { return null; }
}

function isOperationBlocked(sub, blockedOps) {
  return blockedOps.some(op => (OPERATION_ALIASES[op] || [op]).includes(sub));
}

/**
 * The integration, production and extra protected branches straight from the `git:` section of project.yaml. Read here as well, so a policy
 * file that is missing, older or damaged never leaves them open. This file is copied into projects, so it cannot use the config loader.
 */
function configuredBranches(projectDir) {
  let text;
  try { text = fs.readFileSync(path.join(projectDir, '.evyasys', 'project.yaml'), 'utf8'); } catch { return []; }
  const section = text.replace(/^\uFEFF/, '').match(/^git\s*:[^\n]*\n((?:[ \t#][^\n]*\n?|\r?\n)*)/m);
  if (!section) return [];
  return [...section[1].matchAll(/^[ \t]+(?:base_branch|production_branch|protected_branches)\s*:\s*["']?([^"'#\r\n]*)/gm)]
    .flatMap(m => m[1].split(',')).map(s => s.trim()).filter(Boolean);
}

function loadPolicy(projectDir) {
  const { json } = readPolicy(projectDir);
  return [...new Set([...DEFAULT_PROTECTED, ...asList(json.protected), ...configuredBranches(projectDir)])];
}

// ── Parsing ───────────────────────────────────────────────────────────────────

function stripHeredocs(command) {
  const lines = String(command).split(/\r?\n/);
  const kept  = [];
  let end = null;
  for (const line of lines) {
    if (end !== null) { if (line.trim() === end) end = null; continue; }
    kept.push(line);
    const m = line.match(/<<-?\s*['"]?([A-Za-z_][\w]*)['"]?/);
    if (m) end = m[1];
  }
  return kept.join('\n');
}

function splitSegments(command) {
  const segments = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && quote === '"' && i + 1 < command.length) { current += command[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === '\'') { quote = ch; current += ch; continue; }
    if (ch === '\\' && i + 1 < command.length) { current += ch + command[++i]; continue; }
    if (ch === '&' || ch === '|' || ch === ';' || ch === '\n' || ch === '(' || ch === ')') {
      if (current.trim() !== '') segments.push(current);
      current = '';
      // Kept as segments of their own: a "cd" between parentheses ends with them.
      if (ch === '(' || ch === ')') segments.push(ch);
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') segments.push(current);
  return segments;
}

// Bash treats a backslash as an escape; Windows paths ("C:\\Program Files\\Git\\git.exe") use it literally. Each segment is read both ways and refused if either reading is.
function tokenize(segment, literalBackslash = false) {
  const tokens = [];
  let current = '';
  let has = false;
  let quote = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < segment.length && (!literalBackslash || segment[i + 1] === '"')) { current += segment[++i]; continue; }
      if (ch === quote) { quote = null; continue; }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === '\'') { quote = ch; has = true; continue; }
    if (ch === '\\' && i + 1 < segment.length && !literalBackslash) { current += segment[++i]; has = true; continue; }
    if (/\s/.test(ch)) { if (has) tokens.push(current); current = ''; has = false; continue; }
    current += ch;
    has = true;
  }
  if (has) tokens.push(current);
  return tokens;
}

function embeddedCommands(command) {
  const found = [];
  for (const m of command.matchAll(/\$\(([^()]*)\)/g)) found.push(m[1]);
  for (const m of command.matchAll(/`([^`]*)`/g)) found.push(m[1]);
  return found;
}

function baseName(token) { return path.basename(String(token).replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase(); }

// ── Rules ─────────────────────────────────────────────────────────────────────

const block = (rule, reason) => ({ blocked: true, rule, reason });

function pushTarget(refspec, branch) {
  if (/[$`%*?\[]/.test(refspec)) return { unverifiable: true };
  const spec = refspec.replace(/^\+/, '');
  const dst  = spec.includes(':') ? spec.slice(spec.lastIndexOf(':') + 1) : spec;
  if (dst === '' ) return { unverifiable: true };
  if (dst.startsWith('refs/') && !dst.startsWith('refs/heads/')) return { name: null };
  return { name: dst === 'HEAD' || dst === '@' ? branch : dst.replace(/^refs\/heads\//, '') };
}

function checkPush(args, state) {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (['--all', '--branches', '--mirror'].some(full => optionIs(a, full))) return block('push-all', `"git push ${a}" would update every branch, protected ones included`);
    if (optionIs(a, '--no-verify')) return block('no-verify', '--no-verify switches the push guard off');
    if (a === '-o' || (!a.includes('=') && PUSH_VALUE_OPTS.some(full => optionIs(a, full)))) { i++; continue; }
    if (a.startsWith('-') && a !== '-') continue;
    positional.push(a);
  }
  const viaRepoOption = args.some(a => optionIs(a, '--repo'));
  const refspecs = viaRepoOption ? positional : positional.slice(1);
  const extra    = state.protectedList;

  if (refspecs.length === 0) {
    const branch = state.branch();
    if (isProtectedBranch(branch, extra)) return block('push-protected', `"${branch}" is a protected branch — nothing is pushed from it`);
    const upstream = state.upstream();
    if (upstream && isProtectedBranch(upstream, extra)) return block('push-protected', `"${branch}" tracks the protected branch "${upstream}" — a bare push would update it`);
    return null;
  }
  for (const spec of refspecs) {
    const target = pushTarget(spec, state.branch());
    if (target.unverifiable) return block('push-unverifiable', `cannot verify that "${spec}" avoids a protected branch — name the branch explicitly`);
    if (target.name && isProtectedBranch(target.name, extra)) return block('push-protected', `"${target.name}" is a protected branch — it only changes through a pull request`);
  }
  return null;
}

function checkBranchMove(args, extra) {
  const forceLike = args.some(a => /^-(?:[a-zA-Z]*[fdDmM][a-zA-Z]*)$/.test(a) || ['--force', '--delete', '--move'].some(full => optionIs(a, full)));
  const copies    = args.some(a => /^-[a-zA-Z]*[cC]/.test(a) || optionIs(a, '--copy'));
  if (!forceLike && !copies) return null;
  const names = args.filter(a => !a.startsWith('-'));
  // A copy only writes to the last name.
  const hit = (copies ? names.slice(-1) : names).find(a => isProtectedBranch(a, extra));
  return hit ? block('branch-protected', `"${hit}" is a protected branch — it cannot be moved, renamed or deleted from here`) : null;
}

/** The name in "git branch <name> [<start>]"; null for every other form (listing, deleting, renaming, upstream). */
function createdByBranch(args) {
  const creates = args.length > 0 && args.every(a => !a.startsWith('-') || ['-f', '--force', '-t', '--track', '--no-track', '-q', '--quiet'].includes(a));
  return creates ? args.find(a => !a.startsWith('-')) || null : null;
}

function checkReset(args, extra) {
  const moves = args.some(a => RESET_MODES.some(full => optionIs(a, full))) || args.some(a => !a.startsWith('-') && RESET_TARGET_RE.test(a));
  return moves ? block('write-protected', 'resetting would move the protected branch') : null;
}

/** The branch "git checkout -b / git switch -c" makes, in every spelling: { name, forced }, or null when none is made. */
function createdByCheckout(sub, args) {
  const short = sub === 'switch' ? /^-[a-zA-Z]*?([cC])(.*)$/ : /^-[a-zA-Z]*?([bB])(.*)$/;
  const long  = ['--orphan', ...(sub === 'switch' ? ['--create', '--force-create'] : [])];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return null;
    const [, letter, attached] = (!a.startsWith('--') && a.match(short)) || [];
    const full = letter ? null : long.find(o => optionIs(a, o));
    if (!letter && !full) continue;
    const value = letter ? attached : a.split('=').slice(1).join('=');
    return { name: value || args[i + 1], forced: full === '--force-create' || letter === 'B' || letter === 'C' };
  }
  return null;
}

const KNOWN_SUBCOMMANDS = new Set(['push', 'pull', 'fetch', 'commit', 'merge', 'rebase', 'reset', 'checkout', 'switch', 'branch', 'status', 'log', 'diff', 'add', 'stash', 'clone',
  'config', 'update-ref', 'symbolic-ref', 'cherry-pick', 'revert', 'am', 'remote', 'show', 'tag', 'init', 'restore', 'rm', 'mv', 'apply', 'blame', 'describe', 'grep', 'ls-files', 'rev-parse', 'subtree', 'send-pack']);

/** Works like "git -C": the folder counts for this command only. */
function checkGit(tokens, state) {
  const from = state.dir;
  const hit  = checkGitIn(tokens, state);
  Object.assign(state, { dir: from, moved: null });
  return hit;
}

function checkGitIn(tokens, state) {
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const opt = tokens[i];
    if (opt === '-c' || opt === '--config-env') {
      const kv = String(tokens[i + 1] || '');
      if (HOOKS_KEY_RE.test(kv)) return block('hooks-path', 'overriding core.hooksPath would switch the git guard off');
    }
    if (HOOKS_KEY_RE.test(opt.replace(/^(?:--config-env=|-c)/, ''))) return block('hooks-path', 'overriding core.hooksPath would switch the git guard off');
    if (opt === '-C' || opt === '--git-dir') state.enter(tokens[i + 1]);
    else if (opt.startsWith('--git-dir=')) state.enter(opt.slice('--git-dir='.length));
    i += GLOBAL_VALUE_OPTS.has(opt) ? 2 : 1;
  }
  const sub  = tokens[i];
  const args = tokens.slice(i + 1);
  if (!sub) return null;
  const extra = state.protectedList;

  if (/^alias\./i.test(String(tokens[i - 1] || '')) || (sub === 'config' && args.some(a => /^alias\./i.test(a)) && !args.includes('--get') && !args.includes('--list') && args.length > 1)) {
    return block('alias', 'defining a git alias could hide a blocked command from the guard');
  }
  const expansion = KNOWN_SUBCOMMANDS.has(sub) ? null : state.alias(sub);
  if (expansion) return expansion.startsWith('!') ? analyse(expansion.slice(1), state, 1) : analyse(`git ${expansion} ${args.join(' ')}`, state, 1);

  if (args.some(a => optionIs(a, '--no-verify')) || (sub === 'commit' && args.some(a => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)))) {
    if (['commit', 'push', 'merge', 'cherry-pick', 'revert', 'rebase', 'am'].includes(sub)) return block('no-verify', '--no-verify / -n switches the git guard off');
  }
  if (sub === 'config' && args.some(a => /^core\.hookspath$/i.test(a)) && !args.includes('--get') && !args.includes('--list') && args.length > 1) {
    return block('hooks-path', 'changing core.hooksPath would switch the git guard off');
  }
  if (sub === 'config' && args.includes('core') && args.some(a => /^(?:--)?(?:remove|rename)-section$/.test(a))) return block('hooks-path', 'removing these settings would switch the git guard off');
  if (isOperationBlocked(effectiveOperation(sub, args), state.blockedOps)) return block('operation-blocked', `"git ${sub}" is switched off for this project (Setup → Git → blocked operations)`);
  if (sub === 'push') return checkPush(args, state);
  if (sub === 'fetch' || sub === 'pull') {
    const hit = args.filter(a => !a.startsWith('-') && a.includes(':')).map(a => a.slice(a.lastIndexOf(':') + 1)).find(dst => isProtectedBranch(dst, extra));
    if (hit) return block('branch-protected', `"${hit}" is a protected branch — a refspec must not overwrite it locally`);
  }
  if (sub === 'branch') {
    state.created(createdByBranch(args));
    return checkBranchMove(args, extra);
  }
  if (sub === 'update-ref') {
    const hit = args.find(a => /^refs\/heads\//.test(a) && isProtectedBranch(a, extra));
    return hit ? block('branch-protected', `"${hit}" is a protected branch — refs cannot be rewritten from here`) : null;
  }
  if (sub === 'symbolic-ref' && args.some(a => a === 'HEAD') && args.some(a => isProtectedBranch(a, extra))) {
    return block('branch-protected', 'pointing HEAD at a protected branch is refused');
  }
  if (sub === 'checkout' || sub === 'switch') {
    const made  = createdByCheckout(sub, args);
    const names = args.filter(a => !a.startsWith('-'));
    if (made && made.forced && isProtectedBranch(made.name, extra)) return block('branch-protected', `"${made.name}" is a protected branch — it cannot be reset by re-creating it`);
    if (made) state.created(made.name);
    if (!args.includes('--') && (made ? made.name : names.length > 0)) state.set(made ? made.name : names[names.length - 1]);
    return null;
  }

  const needsBranch = WRITE_ON_PROTECTED.has(sub) || sub === 'reset';
  if (!needsBranch) return null;
  const branch = state.branch();
  if (!isProtectedBranch(branch, extra)) return null;
  if (sub === 'reset') return checkReset(args, extra);
  if (sub === 'rebase' && args.some(a => a === '--abort' || a === '--quit')) return null;
  if (sub === 'merge' && args.some(a => a === '--abort' || a === '--quit')) return null;
  return block('write-protected', `"${branch}" is a protected branch — "git ${sub}" would change it`);
}

function checkPullRequestMerge(tokens) {
  const name = baseName(tokens[0]);
  const rest = tokens.slice(1);
  if (name === 'gh') {
    if (rest[0] === 'pr' && rest[1] === 'merge') return block('merge-pr', 'merging a pull request is a human decision — review and merge it in the web UI');
    if (rest[0] === 'api') {
      const method = String((rest[rest.findIndex(a => a === '-X' || a === '--method') + 1]) || '').toUpperCase();
      if (rest.some(a => /\/pulls\/\d+\/merge\b/.test(a))) return block('merge-pr', 'merging a pull request through the API is refused — merge it in the web UI');
      if (rest.some(a => /\/git\/refs\/heads\//.test(a)) && ['PATCH', 'POST', 'PUT', 'DELETE'].includes(method)) {
        return block('branch-protected', 'rewriting branch refs through the API is refused');
      }
    }
  }
  if (name === 'az' && rest[0] === 'repos' && rest[1] === 'pr' && rest[2] === 'update'
      && rest.some(a => /^(completed|--auto-complete|--bypass-policy)$/i.test(a))) {
    return block('merge-pr', 'completing a pull request is a human decision — complete it in Azure DevOps');
  }
  return null;
}

// Options of a wrapper that take a value ("env -u NAME", "nice -n 5", "timeout 60"); everything else starting with "-" is a flag.
const WRAPPER_VALUE_OPTS = new Set(['-u', '-C', '-S', '-n', '-s', '-k']);
const DURATION_RE        = /^\d+(?:\.\d+)?[smhd]?$/;

function skipWrapper(tokens, at) {
  const wrapper = baseName(tokens[at]);
  let i = at + 1;
  while (i < tokens.length) {
    if (WRAPPER_VALUE_OPTS.has(tokens[i])) { i += 2; continue; }
    if (tokens[i].startsWith('-') || /^[A-Za-z_][\w]*=/.test(tokens[i]) || (wrapper === 'timeout' && DURATION_RE.test(tokens[i]))) { i++; continue; }
    break;
  }
  return i;
}

/** Settings handed to Git through variables, before the command or by a command of their own. */
function checkVariables(tokens, at) {
  const setter = VARIABLE_SETTERS.has(baseName(tokens[at] || '')) || /^\$\{?env:/i.test(tokens[0]);
  const hit    = (setter ? tokens : tokens.slice(0, at)).find((token) => {
    const [, file] = token.match(CONFIG_FILE_RE) || [];
    return CONFIG_ENV_RE.test(token) || (file && !NO_FILE_RE.test(file));
  });
  return hit ? block('hooks-path', `${hit.split('=')[0]} hands Git other settings, which could switch the git guard off`) : null;
}

/** "{git push}" in PowerShell: the braces belong to the block, not to the command. */
function withoutBlockBraces(tokens) {
  if (tokens.length === 0 || !/^\{[^{}]+$/.test(tokens[0])) return tokens;
  return tokens.map((token, i) => (i === 0 ? token.slice(1) : token)).map((token, i, all) => (i === all.length - 1 && !token.includes('{') ? token.replace(/\}+$/, '') : token));
}

/** Where "cd" goes: options skipped ("cd /d", "Set-Location -Path"), the home folder without a name, null for "back". */
function changedDir(args) {
  const target = args.find(a => a === '-' || !/^(?:-|\/d$)/i.test(a));
  return target === '-' ? null : target || '~';
}

function analyseTokens(raw, state, depth) {
  const tokens = withoutBlockBraces(raw);
  let at = 0;
  while (at < tokens.length) {
    if (KEYWORDS.has(tokens[at])) { at++; continue; }
    if (tokens[at] === 'function') { at += 2; continue; }
    if (/^[A-Za-z_][\w]*=/.test(tokens[at])) {
      if (tokens[at].startsWith('GIT_DIR=')) state.enter(tokens[at].slice('GIT_DIR='.length));
      at++;
      continue;
    }
    if (WRAPPERS.has(baseName(tokens[at]))) { at = skipWrapper(tokens, at); continue; }
    break;
  }
  if (tokens.length === 0) return null;
  const variables = checkVariables(tokens, at);
  if (variables) return variables;
  const rest = tokens.slice(at);
  if (rest.length === 0) return null;
  const name = baseName(rest[0]);

  if (CHANGE_DIR.has(name)) { state.move(changedDir(rest.slice(1))); return null; }
  if (name === 'popd' || name === 'pop-location') { state.move(null); return null; }

  if (SHELLS.has(name) || name === 'eval' || name === 'iex' || name === 'invoke-expression') {
    const flag = rest.findIndex((a, i) => i > 0 && /^(?:-[a-z]*c[a-z]*|-command|\/c)$/i.test(a));
    const evaluates = name === 'eval' || name === 'iex' || name === 'invoke-expression';
    const inner = evaluates ? rest.slice(1).join(' ') : (flag > 0 ? rest.slice(flag + 1).join(' ') : '');
    if (!inner) return null;
    const from = state.dir;
    const hit  = analyse(inner, state, depth + 1);
    // Another shell has a folder of its own; "eval" runs in this one.
    if (!evaluates) state.dir = from;
    state.moved = state.dir === from ? null : state.dir;
    return hit;
  }
  if (name === 'git') return checkGit(rest, state);
  return checkPullRequestMerge(rest);
}

function analyse(command, state, depth) {
  if (depth > 4) return null;
  const cleaned = stripHeredocs(command);
  const start = state.dir;
  for (const inner of embeddedCommands(cleaned)) {
    const hit = analyse(inner, state, depth + 1);
    state.dir = start;
    if (hit) return hit;
  }
  const outer = [];
  for (const segment of splitSegments(cleaned)) {
    if (segment === '(') { outer.push(state.dir); continue; }
    if (segment === ')') { if (outer.length > 0) state.dir = outer.pop(); continue; }
    const hit = analyseSegment(segment, state, depth);
    if (hit) return hit;
  }
  return null;
}

/** Both readings of a segment. One that names a folder which does not exist is the wrong reading, unless the other one fails too. */
function analyseSegment(segment, state, depth) {
  const from     = state.dir;
  const readings = [false, true].map((literal) => {
    Object.assign(state, { dir: from, moved: null, lost: false });
    const hit = analyseTokens(tokenize(segment, literal), state, depth);
    return { hit, lost: state.lost, moved: state.moved };
  });
  const valid = readings.filter(r => !r.lost);
  state.dir   = (readings.find(r => r.moved) || { moved: from }).moved;
  return ((valid.length > 0 ? valid : readings).find(r => r.hit) || { hit: null }).hit;
}

/** The folder a name means from `base`, or null when there is none. Git Bash writes C:\x as /c/x. */
function existingDir(base, name) {
  const text  = String(name || '').replace(/^~(?=$|[\\/])/, os.homedir());
  const plain = process.platform === 'win32' ? text.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:/') : text;
  try {
    const dir = path.resolve(base, plain);
    return plain !== '' && fs.statSync(dir).isDirectory() ? dir : null;
  } catch { return null; }
}

/**
 * branch() / upstream() of the state are only called when a rule needs them, so a command that never touches a branch never runs git.
 * A `checkout` / `switch` inside the same command updates the branch seen by later ones in that folder; policyOf(dir) returns
 * { protectedList, blockedOps } for a folder other than the starting one.
 */
function analyzeGitCommand(command, state) {
  const home     = state.cwd || process.cwd();
  const branches = new Map();
  const policies = new Map([[home, { protectedList: state.protectedList || DEFAULT_PROTECTED, blockedOps: state.blockedOps || [] }]]);
  let ask = null;
  let back = home;
  const view = {
    dir: home,
    // Set while one reading of a segment is analysed: where a "cd" goes, and whether a folder it names is missing.
    moved: null,
    lost:  false,
    policy() {
      if (!policies.has(this.dir)) policies.set(this.dir, state.policyOf ? state.policyOf(this.dir) : policies.get(home));
      return policies.get(this.dir);
    },
    get protectedList() { return this.policy().protectedList; },
    get blockedOps() { return this.policy().blockedOps; },
    enter(name) {
      const dir = existingDir(this.dir, name);
      if (dir) this.dir = dir; else this.lost = true;
    },
    move(name) {
      const dir = name === null ? back : existingDir(this.dir, name);
      if (!dir) return;
      back = this.dir;
      this.moved = dir;
      this.dir = dir;
    },
    branch() {
      const key = worktreeOf(this.dir);
      if (!branches.has(key)) branches.set(key, state.branch ? state.branch(this.dir) : null);
      return branches.get(key);
    },
    upstream() { return state.upstream ? state.upstream(this.dir) : null; },
    set(name) { branches.set(worktreeOf(this.dir), name); },
    alias(name) { return state.alias ? state.alias(name, this.dir) : null; },
    created:  (name) => { if (name && !ask && state.oddName) ask = state.oddName(name); },
  };
  return analyse(String(command || ''), view, 0) || { blocked: false, ...(ask ? { ask } : {}) };
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function runGit(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return res.status === 0 ? String(res.stdout).trim() : null;
}

const sameFolder = (a, b) => {
  try { return Boolean(a && b) && fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch { return a === b; }
};

/** The rules of a folder a command moved to: this project's in all its worktrees, that repository's own elsewhere. */
function policyOf(projectDir, dir) {
  const top = !sameFolder(commonGitDir(dir), commonGitDir(projectDir)) && runGit(dir, ['rev-parse', '--show-toplevel']);
  return { protectedList: loadPolicy(top || projectDir), blockedOps: loadBlockedOperations(top || projectDir) };
}

function currentBranch(cwd) {
  return runGit(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
}

function upstreamBranch(cwd) {
  const branch = currentBranch(cwd);
  const ref    = branch ? runGit(cwd, ['config', '--get', `branch.${branch}.merge`]) : null;
  return ref ? ref.replace(/^refs\/heads\//, '') : null;
}

function message(rule, reason) {
  return `[evyasys:git-guard] blocked (${rule}): ${reason}.\n${FOOTER}\n`;
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

/** Did Setup install the guard in this repository? Reads two or three file names, because the plugin asks before every command. */
function isInstalled(dir) {
  const common = commonGitDir(dir);
  return Boolean(common) && fs.existsSync(path.join(common, SHARED_DIR, SHARED_GUARD));
}

function claudeHook({ installedOnly = false } = {}) {
  let payload;
  try { payload = JSON.parse(readStdin()); } catch { return 0; }
  const command = payload && payload.tool_input && (payload.tool_input.command || payload.tool_input.cmd);
  if (typeof command !== 'string' || command.trim() === '') return 0;
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const cwd        = (payload.cwd && fs.existsSync(payload.cwd)) ? payload.cwd : projectDir;
  if (installedOnly && !isInstalled(projectDir) && !isInstalled(cwd)) return 0;
  try {
    const verdict = analyzeGitCommand(command, {
      protectedList: loadPolicy(projectDir),
      blockedOps:    loadBlockedOperations(projectDir),
      cwd,
      policyOf:      dir => policyOf(projectDir, dir),
      // Another repository without any commit yet: its first one cannot come from a pull request.
      branch:        dir => (worktreeOf(dir) !== worktreeOf(cwd) && runGit(dir, ['rev-parse', '-q', '--verify', 'HEAD']) === null ? null : currentBranch(dir)),
      upstream:      dir => upstreamBranch(dir),
      alias:         (name, dir) => runGit(dir, ['config', '--get', `alias.${name}`]),
      oddName:       name => oddBranchName(projectDir, name),
    });
    if (verdict.ask) {
      process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `[evyasys:git-guard] ${verdict.ask}. Create it anyway?` } })}\n`);
      return 0;
    }
    if (!verdict.blocked) return 0;
    process.stderr.write(message(verdict.rule, verdict.reason));
    return 2;
  } catch {
    if (/\bgit\b[^\n]*\b(push|commit|merge)\b/.test(command)) {
      process.stderr.write(message('unverifiable', 'the guard could not analyse this git command — run it yourself if it is safe'));
      return 2;
    }
    return 0;
  }
}

function gitHook(name, rest) {
  const projectDir = runGit(process.cwd(), ['rev-parse', '--show-toplevel']) || process.cwd();
  const list       = loadPolicy(projectDir);
  if (name === 'pre-commit' || name === 'pre-merge-commit') {
    // The very first commit of a new repository cannot come from a pull request.
    if (name === 'pre-commit' && isOperationBlocked('commit', loadBlockedOperations(projectDir))) {
      process.stderr.write(message('operation-blocked', '"git commit" is switched off for this project (Setup → Git → blocked operations)'));
      return 1;
    }
    if (name === 'pre-commit' && runGit(process.cwd(), ['rev-parse', '-q', '--verify', 'HEAD']) === null) return 0;
    const branch = currentBranch(process.cwd());
    if (!isProtectedBranch(branch, list)) return 0;
    process.stderr.write(message(name, `"${branch}" is a protected branch — it cannot be committed to or merged into locally`));
    return 1;
  }
  if (name === 'pre-push') {
    if (isOperationBlocked('push', loadBlockedOperations(projectDir))) {
      process.stderr.write(message('operation-blocked', '"git push" is switched off for this project (Setup → Git → blocked operations)'));
      return 1;
    }
    for (const line of readStdin().split(/\r?\n/)) {
      const parts  = line.trim().split(/\s+/);
      const remote = parts[2];
      if (parts.length < 4 || !remote || !remote.startsWith('refs/heads/')) continue;
      const hint = !NO_COMMIT_RE.test(parts[1]) && NO_COMMIT_RE.test(parts[3]) ? oddBranchName(projectDir, remote.replace('refs/heads/', '')) : null;
      if (isProtectedBranch(remote, list)) {
        process.stderr.write(message('pre-push', `"${remote.replace('refs/heads/', '')}" is a protected branch — it only changes through a pull request`));
        return 1;
      }
      if (hint) process.stderr.write(`[evyasys:git-guard] note: ${hint}. The push goes ahead.\n`);
    }
    return 0;
  }
  void rest;
  return 0;
}

function main(argv) {
  const at = argv.indexOf('--git-hook');
  return at >= 0 ? gitHook(argv[at + 1], argv.slice(at + 2)) : claudeHook({ installedOnly: argv.includes('--installed-only') });
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { isProtectedBranch, analyzeGitCommand, oddBranchName, loadPolicy, loadBlockedOperations, commonGitDir, sameFolder, DEFAULT_PROTECTED, POLICY_FILE, SHARED_DIR, SHARED_GUARD, SHARED_POLICY };
