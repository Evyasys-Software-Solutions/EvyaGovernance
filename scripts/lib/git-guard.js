/**
 * Git guard — protected branches can only change through a pull request.
 *
 * `main`, `master`, `develop`, `development`, `dev`, `release*` (also `release/x`), `production`, `prod` and `trunk` are protected
 * ALWAYS (the built-in list cannot be shortened); a project may add more through `git.protected_branches` in `.evyasys/project.yaml`,
 * which Setup copies to `.evyasys/git-policy.json`.
 *
 * This file is COPIED into projects as `.claude/hooks/evyasys-git-guard.cjs` and must run with Node alone — no requires beyond the
 * standard library. It is one layer of three:
 *
 *   1. Claude Code PreToolUse hook (Bash / PowerShell)   — reads the command BEFORE it runs: stdin JSON, exit 2 blocks it
 *   2. Git hooks in `.githooks/` (core.hooksPath)        — pre-commit, pre-merge-commit, pre-push: block it for any tool, human or agent
 *   3. The server's branch protection                    — the only layer that cannot be bypassed locally (Setup offers it)
 *
 * What it refuses (naming the rule and the way out):
 *   · committing, merging, rebasing, cherry-picking, reverting, applying patches or resetting while a protected branch is checked out
 *   · pushing to a protected branch — by name, as HEAD, as `src:dst`, as a deletion, with --all / --mirror, or with an unverifiable refspec
 *   · moving, deleting or renaming a protected branch (`branch -f/-d/-m`, `update-ref`, `symbolic-ref HEAD`)
 *   · `--no-verify`, and changing core.hooksPath, which would switch the git hooks off
 *   · merging a pull request from the command line (`gh pr merge`, `gh api …/merge`, `az repos pr update --status completed`)
 *
 * What it only asks about or mentions, never refuses: a new branch whose name does not follow the project's pattern (`branch_name` in the
 * policy file). In Claude the person is asked; in a terminal the first push of such a branch prints a hint.
 *
 * Fail-safe: a command that cannot be parsed never wedges a session (exit 0) unless it plainly contains a git write.
 *
 * CLI:
 *   node evyasys-git-guard.cjs                                  Claude hook protocol — JSON { tool_name, tool_input, cwd } on stdin
 *   node evyasys-git-guard.cjs --git-hook <pre-commit|pre-merge-commit|pre-push> [remote url]   git hook (pre-push reads ref lines on stdin)
 *
 * API:
 *   isProtectedBranch(name, extra)            → boolean
 *   analyzeGitCommand(command, state)         → { blocked, rule?, reason?, ask? }   state = { protectedList, branch(), upstream(), oddName(name) }
 *   oddBranchName(projectDir, name)           → what to tell the person, or null when the name fits (or the project has no pattern)
 *   loadPolicy(projectDir)                    → string[] of protected patterns (built-ins + the project's)
 *   loadBlockedOperations(projectDir)         → string[] of git operations the project switched off (e.g. push, pull, switch)
 */
const fs   = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const POLICY_FILE = ['.evyasys', 'git-policy.json'];
const DEFAULT_PROTECTED = ['main', 'master', 'develop', 'development', 'dev', 'release*', 'release/*', 'releases/*', 'production', 'prod', 'trunk'];
const WRITE_ON_PROTECTED = new Set(['commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'apply-and-commit']);
// An all-zero commit in pre-push means "nothing there": on the right a new branch, on the left a deletion.
const NO_COMMIT_RE    = /^0+$/;
const RESET_MODE_RE   = /^--(hard|soft|mixed|keep|merge)$/;
const RESET_TARGET_RE = /^(HEAD[~^@]|@[~^{]|ORIG_HEAD|[0-9a-f]{7,40}$|origin\/|upstream\/)/i;
const SHELLS          = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'cmd']);
const WRAPPERS        = new Set(['sudo', 'command', 'env', 'time', 'exec', 'nohup', 'builtin', 'nice', 'timeout', 'xargs', 'stdbuf']);
const PUSH_VALUE_OPTS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const GLOBAL_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env']);
const FOOTER = 'Work on a feature branch and raise a pull request (/evyasys:Build does this); the PR is the only way into this branch.';

function escapeRe(text) { return text.replace(/[.+^${}()|[\]\\]/g, '\\$&'); }

function patternToRegExp(pattern) {
  return new RegExp(`^${escapeRe(String(pattern).trim()).replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
}

function isProtectedBranch(name, extra = []) {
  if (typeof name !== 'string' || name === '') return false;
  const clean = name.replace(/^refs\/heads\//, '').replace(/^\+/, '').trim();
  return [...DEFAULT_PROTECTED, ...extra].some(p => patternToRegExp(p).test(clean));
}

// A project can switch whole operations off (Setup's git step): "push" stops every push from any branch, "switch" covers git switch and git checkout.
// Blocking an operation also blocks its other spellings: pull merges, send-pack / subtree push push, remote update fetches.
const OPERATION_ALIASES = { switch: ['switch', 'checkout'], merge: ['merge', 'pull'], push: ['push', 'send-pack'] };

function effectiveOperation(sub, args) {
  if (sub === 'subtree' && ['push', 'pull'].includes(args[0])) return args[0];
  if (sub === 'remote' && args[0] === 'update') return 'fetch';
  // "git checkout -- <paths>" restores files; it does not switch branches.
  if (sub === 'checkout' && args.includes('--')) return 'restore';
  return sub;
}

// The policy file is read on every command, so it must never silently turn the rules off: a byte-order mark (Notepad, PowerShell 5.1) is ignored,
// a comma-separated string is accepted, and a file that exists but cannot be parsed fails closed for push (the built-in protected branches still apply).
function readPolicy(projectDir) {
  const file = path.join(projectDir, ...POLICY_FILE);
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
    if (a === '--all' || a === '--mirror') return block('push-all', `"git push ${a}" would update every branch, protected ones included`);
    if (a === '--no-verify' || a === '--no-verify=true') return block('no-verify', '--no-verify switches the push guard off');
    if (PUSH_VALUE_OPTS.has(a)) { i++; continue; }
    if (a.startsWith('-') && a !== '-') continue;
    positional.push(a);
  }
  const viaRepoOption = args.some(a => a === '--repo' || a.startsWith('--repo='));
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
  const forceLike = args.some(a => /^-(?:[a-zA-Z]*[fdDmM][a-zA-Z]*)$/.test(a) || a === '--force' || a === '--delete' || a === '--move');
  if (!forceLike) return null;
  const hit = args.filter(a => !a.startsWith('-')).find(a => isProtectedBranch(a, extra));
  return hit ? block('branch-protected', `"${hit}" is a protected branch — it cannot be moved, renamed or deleted from here`) : null;
}

/** The name in "git branch <name> [<start>]"; null for every other form (listing, deleting, renaming, upstream). */
function createdByBranch(args) {
  const creates = args.length > 0 && args.every(a => !a.startsWith('-') || ['-f', '--force', '-t', '--track', '--no-track', '-q', '--quiet'].includes(a));
  return creates ? args.find(a => !a.startsWith('-')) || null : null;
}

function checkReset(args, extra) {
  const moves = args.some(a => RESET_MODE_RE.test(a)) || args.some(a => !a.startsWith('-') && RESET_TARGET_RE.test(a));
  return moves ? block('write-protected', 'resetting would move the protected branch') : null;
}

const KNOWN_SUBCOMMANDS = new Set(['push', 'pull', 'fetch', 'commit', 'merge', 'rebase', 'reset', 'checkout', 'switch', 'branch', 'status', 'log', 'diff', 'add', 'stash', 'clone',
  'config', 'update-ref', 'symbolic-ref', 'cherry-pick', 'revert', 'am', 'remote', 'show', 'tag', 'init', 'restore', 'rm', 'mv', 'apply', 'blame', 'describe', 'grep', 'ls-files', 'rev-parse', 'subtree', 'send-pack']);

function checkGit(tokens, state) {
  let i = 1;
  while (i < tokens.length && tokens[i].startsWith('-')) {
    const opt = tokens[i];
    if (opt === '-c' || opt === '--config-env') {
      const kv = String(tokens[i + 1] || '');
      if (/^core\.hookspath\s*=/i.test(kv)) return block('hooks-path', 'overriding core.hooksPath would switch the git guard off');
    }
    if (/^--?config-env=core\.hookspath/i.test(opt) || /^-ccore\.hookspath=/i.test(opt)) return block('hooks-path', 'overriding core.hooksPath would switch the git guard off');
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

  if (args.includes('--no-verify') || (sub === 'commit' && args.some(a => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)))) {
    if (['commit', 'push', 'merge', 'cherry-pick', 'revert', 'rebase', 'am'].includes(sub)) return block('no-verify', '--no-verify / -n switches the git guard off');
  }
  if (sub === 'config' && args.some(a => /^core\.hookspath$/i.test(a)) && !args.includes('--get') && !args.includes('--list') && args.length > 1) {
    return block('hooks-path', 'changing core.hooksPath would switch the git guard off');
  }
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
    const create = args.some(a => /^(-b|-B|-c|-C|--orphan|--create|--force-create)$/.test(a));
    const names  = args.filter(a => !a.startsWith('-'));
    if (args.some(a => /^(-B|-C|--force-create)$/.test(a)) && isProtectedBranch(names[0], extra)) return block('branch-protected', `"${names[0]}" is a protected branch — it cannot be reset by re-creating it`);
    if (create) state.created(names[0]);
    if (names.length > 0 && !args.includes('--')) state.set(create ? names[0] : names[names.length - 1]);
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

function analyseTokens(tokens, state, depth) {
  let at = 0;
  while (at < tokens.length) {
    if (/^[A-Za-z_][\w]*=/.test(tokens[at])) { at++; continue; }
    if (WRAPPERS.has(baseName(tokens[at]))) { at = skipWrapper(tokens, at); continue; }
    break;
  }
  const rest = tokens.slice(at);
  if (rest.length === 0) return null;
  const name = baseName(rest[0]);

  if (SHELLS.has(name) || name === 'eval' || name === 'iex' || name === 'invoke-expression') {
    const flag = rest.findIndex((a, i) => i > 0 && /^(?:-[a-z]*c[a-z]*|-command|\/c)$/i.test(a));
    const evaluates = name === 'eval' || name === 'iex' || name === 'invoke-expression';
    const inner = evaluates ? rest.slice(1).join(' ') : (flag > 0 ? rest.slice(flag + 1).join(' ') : '');
    return inner ? analyse(inner, state, depth + 1) : null;
  }
  if (name === 'git') return checkGit(rest, state);
  return checkPullRequestMerge(rest);
}

function analyse(command, state, depth) {
  if (depth > 4) return null;
  const cleaned = stripHeredocs(command);
  for (const inner of embeddedCommands(cleaned)) {
    const hit = analyse(inner, state, depth + 1);
    if (hit) return hit;
  }
  for (const segment of splitSegments(cleaned)) {
    for (const literal of [false, true]) {
      const hit = analyseTokens(tokenize(segment, literal), state, depth);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * state = { protectedList, blockedOps, branch(), upstream() }. branch() / upstream() are only called when a rule needs them, so a command
 * that never touches a branch never runs git. A `checkout` / `switch` inside the same command updates the branch seen by later ones.
 */
function analyzeGitCommand(command, state) {
  let current;
  let known = false;
  let ask   = null;
  const view = {
    protectedList: state.protectedList || DEFAULT_PROTECTED,
    blockedOps:    state.blockedOps || [],
    branch:   () => { if (!known) { current = state.branch ? state.branch() : null; known = true; } return current; },
    upstream: () => (state.upstream ? state.upstream() : null),
    set:      (name) => { current = name; known = true; },
    alias:    name => (state.alias ? state.alias(name) : null),
    created:  (name) => { if (name && !ask && state.oddName) ask = state.oddName(name); },
  };
  return analyse(String(command || ''), view, 0) || { blocked: false, ...(ask ? { ask } : {}) };
}

// ── CLI ───────────────────────────────────────────────────────────────────────

function runGit(cwd, args) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return res.status === 0 ? String(res.stdout).trim() : null;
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

function claudeHook() {
  let payload;
  try { payload = JSON.parse(readStdin()); } catch { return 0; }
  const command = payload && payload.tool_input && (payload.tool_input.command || payload.tool_input.cmd);
  if (typeof command !== 'string' || command.trim() === '') return 0;
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const cwd        = (payload.cwd && fs.existsSync(payload.cwd)) ? payload.cwd : projectDir;
  try {
    const verdict = analyzeGitCommand(command, {
      protectedList: loadPolicy(projectDir),
      blockedOps:    loadBlockedOperations(projectDir),
      branch:        () => currentBranch(cwd),
      upstream:      () => upstreamBranch(cwd),
      alias:         name => runGit(cwd, ['config', '--get', `alias.${name}`]),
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
  return at >= 0 ? gitHook(argv[at + 1], argv.slice(at + 2)) : claudeHook();
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { isProtectedBranch, analyzeGitCommand, oddBranchName, loadPolicy, loadBlockedOperations, DEFAULT_PROTECTED, POLICY_FILE };
