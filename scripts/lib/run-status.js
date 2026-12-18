/**
 * Run status — which command is running, which phase and agents are working, how long it has taken, how long it is likely to take
 * and what comes next. The conductor prints `footer` at the bottom of its messages so the user always sees the whole picture.
 *
 * The numbers come from code, not from the model's guess: elapsed time from recorded timestamps, the estimate from the median of
 * earlier runs on this project (`history.json`), or from conservative defaults until a phase has run once. Phases whose name starts
 * with "Gate" are the user's turn — they are shown as "waiting for you" and never counted in the estimate.
 *
 * State lives in `.evyasys/.cache/run/` (git-ignored with the rest of `.cache`):
 *   current.json   the running command: phases, current phase, agents
 *   history.json   durations of finished phases / agents / commands (last 20 each)
 *
 * CLI (run from the repository root):
 *   node run-status.js start --command Plan --phases "Load,Scan,Gate 1,Draft,Gate 2,Publish" [--next "text"] [--scale 1.5]
 *   node run-status.js phase --name "Draft" [--next "text"]
 *   node run-status.js agent-start --name evyasys-task-writer [--model sonnet]
 *   node run-status.js agent-end --name evyasys-task-writer
 *   node run-status.js outlook --command Build --phases "A,B,Gate 1" [--agents "B=spec-reviewer,quality-reviewer;C=…"] [--scale 1.5]   the whole plan up front
 *   (--scale sizes the estimate to the work once the questions are answered: 0.6 small · 1 normal · 1.6 large · 2.5 very large)
 *   node run-status.js footer           prints the status board (also what every other subcommand prints)
 *   node run-status.js end              closes the run and records its durations
 *
 * API: begin, setPhase, agentStart, agentEnd, finish, footer, board, outlook, estimate, formatDuration
 */
const fs   = require('fs');
const path = require('path');
const { readJson } = require('./fs-utils');

const RUN_DIR         = ['.evyasys', '.cache', 'run'];
const KEEP_SAMPLES    = 20;
const DEFAULT_PHASE_MS = 90_000;
const GATE_RE         = /^gate\b/i;
const MS_MINUTE       = 60_000;

function runDir(repoRoot) {
  return path.join(repoRoot, ...RUN_DIR);
}

function load(repoRoot, name) {
  return readJson(path.join(runDir(repoRoot), name));
}

function save(repoRoot, name, value) {
  const dir = runDir(repoRoot);
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(dir, '..', '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n', 'utf8');
  // Written beside the target and renamed, so a reader never sees half a file.
  const target = path.join(dir, name);
  const temp   = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameWithRetry(temp, target);
}

// Windows refuses a rename while another process has the target open for a moment.
function renameWithRetry(from, to) {
  for (let attempt = 0; ; attempt++) {
    try { fs.renameSync(from, to); return; } catch (err) {
      if (attempt >= RENAME_TRIES || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      sleep(LOCK_RETRY_MS);
    }
  }
}

// Parallel agents are started by separate processes: every read-modify-write takes this short-lived lock (a directory — creating it is atomic).
const LOCK_NAME     = '.lock';
const LOCK_WAIT_MS  = 5_000;
const LOCK_STALE_MS = 10_000;
const LOCK_RETRY_MS = 15;
const RENAME_TRIES  = 40;
const BUSY_CODES    = ['EEXIST', 'EPERM', 'EACCES', 'EBUSY'];

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function withLock(repoRoot, fn) {
  const dir  = runDir(repoRoot);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, LOCK_NAME);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch (err) {
      if (!BUSY_CODES.includes(err.code)) throw err;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) fs.rmdirSync(lock); } catch { /* released meanwhile */ }
      if (Date.now() > deadline) break;
      sleep(LOCK_RETRY_MS);
    }
  }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch { /* not ours any more */ } }
}

const locked = fn => (repoRoot, ...rest) => withLock(repoRoot, () => fn(repoRoot, ...rest));

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid    = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function formatDuration(ms) {
  const minutes = Math.round(ms / MS_MINUTE);
  if (ms < MS_MINUTE) return `${Math.max(1, Math.round(ms / 1000))}s`;
  if (minutes < 60)   return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

const MIN_SCALE = 0.3;
const MAX_SCALE = 5;

function sizeFactor(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, n)) : 1;
}

function history(repoRoot) {
  return load(repoRoot, 'history.json') || { phases: {}, agents: {}, commands: {} };
}

function record(hist, bucket, key, ms) {
  hist[bucket][key] = [...(hist[bucket][key] || []), ms].slice(-KEEP_SAMPLES);
}

const phaseKey = (command, name) => `${String(command).toLowerCase()}:${name}`;

function phaseEstimate(hist, command, name) {
  if (GATE_RE.test(name)) return 0;
  return median(hist.phases[phaseKey(command, name)] || []) ?? DEFAULT_PHASE_MS;
}

// ── Recording ────────────────────────────────────────────────────────────────

function begin(repoRoot, { command, phases, next = '', scale = 1, now = Date.now() }) {
  const names = (Array.isArray(phases) ? phases : String(phases || '').split(',')).map(p => p.trim()).filter(Boolean);
  const priorRuns = (history(repoRoot).commands[String(command).toLowerCase()] || []).length;
  const state = { command, startedAt: now, phases: names, index: 0, phaseStartedAt: now, agents: [], next, priorRuns, scale: sizeFactor(scale) };
  save(repoRoot, 'current.json', state);
  return state;
}

function closePhase(repoRoot, state, now) {
  const name = state.phases[state.index];
  if (!name || GATE_RE.test(name)) return;
  const hist = history(repoRoot);
  record(hist, 'phases', phaseKey(state.command, name), now - state.phaseStartedAt);
  save(repoRoot, 'history.json', hist);
}

function setPhase(repoRoot, { name, next, now = Date.now() }) {
  const state = load(repoRoot, 'current.json');
  if (!state) return null;
  const target = state.phases.findIndex(p => p.toLowerCase() === String(name).toLowerCase());
  if (target === -1) state.phases.push(name);
  closePhase(repoRoot, state, now);
  state.index          = target === -1 ? state.phases.length - 1 : target;
  state.phaseStartedAt = now;
  state.steps          = [];
  if (next !== undefined) state.next = next;
  save(repoRoot, 'current.json', state);
  return state;
}

function agentStart(repoRoot, { name, model = 'sonnet', now = Date.now() }) {
  const state = load(repoRoot, 'current.json');
  if (!state) return null;
  state.agents.push({ name, model, startedAt: now, endedAt: null });
  save(repoRoot, 'current.json', state);
  return state;
}

function agentEnd(repoRoot, { name, now = Date.now() }) {
  const state = load(repoRoot, 'current.json');
  if (!state) return null;
  const agent = state.agents.find(a => a.name === name && !a.endedAt);
  if (agent) {
    agent.endedAt = now;
    const hist = history(repoRoot);
    record(hist, 'agents', name, now - agent.startedAt);
    save(repoRoot, 'history.json', hist);
  }
  save(repoRoot, 'current.json', state);
  return state;
}

function finish(repoRoot, { now = Date.now() } = {}) {
  const state = load(repoRoot, 'current.json');
  if (!state) return null;
  closePhase(repoRoot, state, now);
  const hist = history(repoRoot);
  record(hist, 'commands', String(state.command).toLowerCase(), now - state.startedAt);
  save(repoRoot, 'history.json', hist);
  state.finishedAt = now;
  save(repoRoot, 'current.json', state);
  return state;
}

// ── Estimate and render ──────────────────────────────────────────────────────

function estimate(repoRoot, state, now = Date.now()) {
  const hist    = history(repoRoot);
  const current = state.phases[state.index];
  const inPhase = now - state.phaseStartedAt;
  const scale   = sizeFactor(state.scale);
  const left    = Math.max(0, phaseEstimate(hist, state.command, current) * scale - inPhase);
  const after   = state.phases.slice(state.index + 1).reduce((sum, p) => sum + phaseEstimate(hist, state.command, p) * scale, 0);
  const gatesAhead = state.phases.slice(state.index + 1).filter(p => GATE_RE.test(p)).length;
  return { remainingMs: left + after, gatesAhead, waiting: GATE_RE.test(current), basis: state.priorRuns > 0 ? 'from earlier runs' : 'rough estimate' };
}

function runningAgents(state, now) {
  return state.agents.filter(a => !a.endedAt).map(a => ({ ...a, elapsedMs: now - a.startedAt }));
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** One line of sub-progress under the current phase (a test layer, a batch): { name, state: queued|running|done|failed|blocked|timeout, done, total, failed, note }. Replaced by name; never counted in the estimate. */
function step(repoRoot, { name, state = 'running', done, total, failed = 0, note = '', now = Date.now() }) {
  const run = load(repoRoot, 'current.json');
  if (!run || !name) return null;
  const steps = (run.steps || []).filter(s => s.name !== name);
  const before = (run.steps || []).find(s => s.name === name);
  steps.push({ name: String(name).slice(0, 24), state, done, total, failed, note: String(note).slice(0, 80), startedAt: before && before.state === state ? before.startedAt : now, at: now });
  run.steps = steps.slice(-8);
  save(repoRoot, 'current.json', run);
  return run;
}

const STEP_MARK = { queued: '·', running: '…', done: '✔', failed: '✖', blocked: '⛔', timeout: '⏱' };
function stepLines(run, now) {
  return (run.steps || []).map(s => {
    const counts = s.total ? ` ${s.done === undefined ? 0 : s.done}/${s.total}` : '';
    const bad = s.failed ? ` ${s.failed} failing` : '';
    const time = s.state === 'running' ? ` ${formatDuration(now - s.startedAt)}` : '';
    return `    ${STEP_MARK[s.state] || '·'} ${s.name.padEnd(12)}${s.state}${counts}${bad}${time}${s.note ? ` — ${s.note}` : ''}`;
  });
}

function footer(repoRoot, now = Date.now()) {
  const state = load(repoRoot, 'current.json');
  if (!state) return 'No Evyasys command is running.';
  const elapsed = formatDuration(now - state.startedAt);
  if (state.finishedAt) return `▸ /evyasys:${state.command} · finished in ${formatDuration(state.finishedAt - state.startedAt)}${state.next ? ` · next: ${state.next}` : ''}`;

  const est     = estimate(repoRoot, state, now);
  const agents  = runningAgents(state, now);
  const working = est.waiting ? 'waiting for you' : agents.length > 0
    ? `working: ${agents.map(a => `${a.name.replace(/^evyasys-/, '')} (${a.model}, ${formatDuration(a.elapsedMs)})`).join(', ')}`
    : 'working: the conductor';
  const remaining = est.remainingMs > 0
    ? `~${formatDuration(est.remainingMs)} remaining (${est.basis})${est.gatesAhead > 0 ? ` + your review at ${est.gatesAhead} gate${est.gatesAhead > 1 ? 's' : ''}` : ''} · done ≈ ${clock(now + est.remainingMs)}`
    : 'finishing';
  return [
    `▸ /evyasys:${state.command} · phase ${state.index + 1} of ${state.phases.length}: ${state.phases[state.index]} · elapsed ${elapsed} · ${working}`,
    ...stepLines(state, now),
    `  ${remaining}${state.next ? ` · next: ${state.next}` : ''}`,
  ].join('\n');
}

const BAR_WIDTH = 16;

function bar(fraction) {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * BAR_WIDTH);
  return `[${'█'.repeat(filled)}${'░'.repeat(BAR_WIDTH - filled)}] ${Math.round(fraction * 100)}%`;
}

/**
 * The status board: the two-line footer plus a progress bar with the phases ticked off, who has finished and who is working, and
 * how many answers are still needed from the person. Four short lines, all from recorded data.
 */
function board(repoRoot, now = Date.now()) {
  const state = load(repoRoot, 'current.json');
  const base  = footer(repoRoot, now);
  if (!state || state.finishedAt) return base;
  const hist     = history(repoRoot);
  const current  = state.phases[state.index];
  const inPhase  = GATE_RE.test(current) ? 0 : Math.min(1, (now - state.phaseStartedAt) / Math.max(1, phaseEstimate(hist, state.command, current) * sizeFactor(state.scale)));
  const steps    = state.phases.map((p, i) => `${i < state.index ? '✔' : (i === state.index ? '▶' : '○')} ${p}`).join('  ');
  const done     = state.agents.filter(a => a.endedAt).map(a => `${a.name.replace(/^evyasys-/, '')} ${formatDuration(a.endedAt - a.startedAt)}`);
  const working  = runningAgents(state, now).map(a => a.name.replace(/^evyasys-/, ''));
  const gates    = state.phases.slice(state.index + (GATE_RE.test(current) ? 0 : 1)).filter(p => GATE_RE.test(p)).length;
  return [
    base,
    `  Progress  ${bar((state.index + inPhase) / state.phases.length)}  ${steps}`,
    `  Agents    ${working.length > 0 ? `working: ${working.join(', ')}` : 'none running'}${done.length > 0 ? ` · done ${done.length}: ${done.join(', ')}` : ''}`,
    `  You       ${gates > 0 ? `${gates} more point${gates > 1 ? 's' : ''} where I need your answer` : 'nothing more needed from you'}`,
  ].join('\n');
}

// ── CLI ──────────────────────────────────────────────────────────────────────

// "Scan=a,b;Review=c" → { scan: ['a','b'], review: ['c'] }
function parseAgents(text) {
  return Object.fromEntries(String(text || '').split(';').map(part => part.split('=')).filter(([name, list]) => name && list)
    .map(([name, list]) => [name.trim().toLowerCase(), list.split(',').map(a => a.trim()).filter(Boolean)]));
}

/** The whole plan before work starts: each phase with its likely time and agents, the total, and a near-by finish time (never exact). */
function outlook(repoRoot, { command, phases, agents = {}, scale = 1, now = Date.now() }) {
  const factor = sizeFactor(scale);
  const hist  = history(repoRoot);
  const names = (Array.isArray(phases) ? phases : String(phases || '').split(',')).map(p => p.trim()).filter(Boolean);
  const basis = (hist.commands[String(command).toLowerCase()] || []).length > 0 ? 'from earlier runs on this project' : 'rough estimate — improves after the first run';
  const rows  = names.map((name, i) => {
    const ms = phaseEstimate(hist, command, name) * factor;
    const who = (agents[name.toLowerCase()] || []).join(', ');
    return `  ${String(i + 1).padStart(2)}. ${name.padEnd(14)} ${GATE_RE.test(name) ? 'your turn' : `~${formatDuration(ms)}`}${who ? `  · agents: ${who}` : ''}`;
  });
  const total = names.reduce((sum, name) => sum + phaseEstimate(hist, command, name) * factor, 0);
  const gates = names.filter(n => GATE_RE.test(n)).length;
  return [
    `Run plan — /evyasys:${command} (${basis}${factor !== 1 ? `, sized ×${factor} to your answers` : ''})`,
    ...rows,
    `  Total ≈ ${formatDuration(total)} of work${gates > 0 ? ` + your review at ${gates} gate${gates > 1 ? 's' : ''}` : ''} · finish around ${clock(now + total)} if you answer promptly (an estimate, not a promise)`,
  ].join('\n');
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function main() {
  const [sub, ...rest] = process.argv.slice(2);
  const args     = parseArgs(rest);
  const repoRoot = require('./config').resolveRepoRoot();
  const actions  = {
    start:         () => args.command && args.phases && locked(begin)(repoRoot, { command: args.command, phases: args.phases, next: args.next, scale: args.scale }),
    phase:         () => args.name && locked(setPhase)(repoRoot, { name: args.name, next: args.next }),
    'agent-start': () => args.name && locked(agentStart)(repoRoot, { name: args.name, model: args.model }),
    'agent-end':   () => args.name && locked(agentEnd)(repoRoot, { name: args.name }),
    step:          () => args.name && locked(step)(repoRoot, { name: args.name, state: args.state, done: args.done === undefined ? undefined : Number(args.done), total: args.total === undefined ? undefined : Number(args.total), failed: Number(args.failed || 0), note: args.note }),
    end:           () => locked(finish)(repoRoot),
    footer:        () => true,
    outlook:       () => args.command && args.phases && true,
  };
  if (!actions[sub] || actions[sub]() === undefined) {
    process.stderr.write('Usage: run-status.js start --command C --phases "A,B,Gate 1" [--scale 1.5] | phase --name N | agent-start --name N [--model M] | agent-end --name N | step --name N --state running|done|failed|blocked [--done 3 --total 9 --failed 1 --note T] | end | footer | outlook --command C --phases "A,B" [--agents "B=x,y"]\n');
    process.exit(2);
  }
  if (sub === 'outlook' && args.scale) {
    // The plan is sized to the answers; the running board then uses the same size for its estimate.
    const state = load(repoRoot, 'current.json');
    if (state && !state.finishedAt) locked((root) => save(root, 'current.json', { ...state, scale: sizeFactor(args.scale) }))(repoRoot);
  }
  if (sub === 'outlook') { process.stdout.write(`${outlook(repoRoot, { command: args.command, phases: args.phases, agents: parseAgents(args.agents), scale: args.scale })}\n`); return; }
  process.stdout.write(`${board(repoRoot)}\n`);
}

if (require.main === module) main();

module.exports = { step: locked(step), begin: locked(begin), setPhase: locked(setPhase), agentStart: locked(agentStart), agentEnd: locked(agentEnd), finish: locked(finish), footer, board, outlook, estimate, formatDuration };
