/**
 * Notices, while a session goes on, that code and documents no longer say the same: also when no Evyasys command was used.
 *
 * Claude Code runs it at three moments (hooks/hooks.json), with JSON on standard input:
 *   SessionStart       remembers where the session begins. What already differed is not its doing, so it is only mentioned, in one line.
 *   UserPromptSubmit   compares the request with the project's decisions and rules. A match is put in front of Claude: ask before changing code.
 *   Stop               compares the code this session changed with the documents. What code can put right is put right at once; when sentences
 *                      are left, Claude is asked to go on with the skill `evyasys-docs-sync`.
 *
 * Nobody waits longer than WAIT_MS, and for the first look at a project not at all. The work runs in a process of its own; when it takes longer
 * (a pull that changed thousands of files) it simply goes on, is never started twice, and its message is given at the next occasion.
 *
 * It costs nothing when nothing is affected: no output, no tokens. It never goes round in circles: it says nothing while Claude is already going on
 * because of a hook, documents are never seen as code, and each state is reported once per session, remembered before it is reported.
 * When it does not know where a session began, it writes that down and stays silent. Silent without documents (it then creates nothing), while
 * an Evyasys command is running (its own hook looks after the documents), and with EVYASYS_DOCS_SYNC=off. Always exits 0: a problem here never
 * holds up anybody.
 *
 * API: work(repoRoot, { event, id, source?, prompt?, until? }) → does the work of one moment and leaves its message for the waiting process (docs-session.js)
 */
const fs   = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const map     = require('../scripts/lib/docs-map');
const { readJson } = require('../scripts/lib/fs-utils');

const OFF_RE       = /^(off|0|false|no)$/i;
const RUN_FILE     = ['.evyasys', '.cache', 'run', 'current.json'];
const RUN_ALIVE_MS = 6 * 60 * 60 * 1000;
const WORKER       = '--work';
const TASK         = 'EVYASYS_DOCS_TASK';
const WAIT_MS      = 4000;
const MAX_PROMPT   = 8000;
const MAX_SHOWN    = 5;
const [START, PROMPT, STOP] = ['SessionStart', 'UserPromptSubmit', 'Stop'];

const CHOICES = 'Say how it is now (name the document), what would change, and offer three ways: 1 change the rule and update the documents, 2 keep the rule and do it differently, 3 keep the rule and record this one exception. Recommend one.';

const listed  = names => `${names.slice(0, MAX_SHOWN).join(', ')}${names.length > MAX_SHOWN ? ` and ${names.length - MAX_SHOWN} more` : ''}`;
function isCommandRunning(repoRoot) {
  const run = readJson(path.join(repoRoot, ...RUN_FILE));
  if (!run || run.finishedAt) return false;
  return Date.now() - Math.max(run.startedAt || 0, run.phaseStartedAt || 0) < RUN_ALIVE_MS;
}

const idOf      = input => String(input.session_id || 'session');
const contextOf = (event, text) => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });

// ── The work ──────────────────────────────────────────────────────────────────

function sessionStart(repoRoot, id, { source }) {
  const session = require('../scripts/lib/docs-session');
  // After /compact the same work goes on. A session taken up again later begins anew: others may have changed things in between.
  if (session.recall(repoRoot, id) && source !== 'resume') return;
  session.record(repoRoot, id);
  require('../scripts/lib/docs-sync').exclusively(repoRoot, () => {
    const { docs } = require('../scripts/lib/docs-plan').make(repoRoot);
    if (docs.length > 0) session.put(repoRoot, id, START, contextOf(START, `Evyasys: ${docs.length} document(s) no longer match the code; it was changed outside this chat: ${listed(docs.map(d => d.id))}. Tell the person in one line and offer to bring them up to date (skill evyasys-docs-sync). Start only when they say yes.`));
  });
}

function userPrompt(repoRoot, id, { prompt, until }) {
  const session = require('../scripts/lib/docs-session');
  const git     = require('../scripts/lib/docs-drift').headOf(repoRoot) !== '';
  // Documents written during this session, or a plugin updated in the middle of it: from here on is better than not at all.
  const known   = session.recall(repoRoot, id) || (git ? session.record(repoRoot, id) : { reported: [] });
  if (String(prompt || '').trim() === '' || String(prompt).startsWith('/')) return;
  const hits = require('../scripts/lib/docs-rules').against(repoRoot, prompt).filter(r => !known.reported.includes(r.id));
  // Too late to ask before the code is changed; not remembered, so the next request is compared again.
  if (hits.length === 0 || Date.now() > until) return;
  if (session.recall(repoRoot, id)) session.remember(repoRoot, id, { reported: [...known.reported, ...hits.map(r => r.id)] });
  session.put(repoRoot, id, PROMPT, contextOf(PROMPT, [
    'Evyasys: this request may go against what the project has written down:', ...hits.map(r => `- "${r.text}" (${r.at})`),
    `If it does, ask before you change any code. ${CHOICES} If it does not, go on and do not mention this.`,
  ].join('\n')));
}

function reasonText({ docs, against, own, undescribed }) {
  const lines = [];
  if (against.length > 0) lines.push('Evyasys: code changed in this session goes against the project\'s own rules:', ...against.map(a => `- ${a.text} — ${a.at}`), `Ask the person before anything else. ${CHOICES}`);
  if (docs.length > 0) lines.push(`Evyasys: code changed in this session is described in ${docs.length} document(s) that are no longer true: ${listed(docs.map(d => d.id))}. Bring them up to date now with the skill evyasys-docs-sync, without asking whether to; it reads only the parts concerned.`);
  if (own.length > 0) lines.push(`These belong to the person and are never rewritten; name them and what no longer fits: ${listed(own.map(d => d.id))}.`);
  if (undescribed.length > 0) lines.push(`Not described anywhere yet: ${listed(undescribed.map(u => u.name))}. Offer once, in one line, to add it.`);
  return lines.join('\n');
}

function followUp(repoRoot, id) {
  const session = require('../scripts/lib/docs-session');
  const drift   = require('../scripts/lib/docs-drift');
  const { sha } = require('../scripts/lib/arch-model');
  const known   = session.recall(repoRoot, id);
  if (!known) { session.record(repoRoot, id); return; }
  const mine    = session.workOf(repoRoot, known, drift.changed(repoRoot, drift.begin(repoRoot)));
  const looked  = sha(JSON.stringify(mine.map(c => [c.path, drift.versionOf(c)])));
  if (mine.length === 0 || looked === known.looked) return;

  const sync    = require('../scripts/lib/docs-sync');
  const plan    = require('../scripts/lib/docs-plan').make(repoRoot, { files: mine.map(c => c.path) });
  // A command that began in the meantime looks after the documents itself.
  if (isCommandRunning(repoRoot)) return;
  const { wrote, theirs } = plan.open.length === 0 ? { wrote: [], theirs: [] } : sync.settle(repoRoot, plan, { today: new Date().toISOString().slice(0, 10) });
  const keyOf   = (kind, text) => `${kind}:${sha(text)}`;
  const isNew   = item => !known.reported.includes(item.key);
  const keyed   = (kind, items, textOf) => items.map(item => ({ ...item, key: keyOf(kind, textOf(item)) })).filter(isNew);
  const versions = new Map(plan.changes.map(c => [c.path, drift.versionOf(c)]));
  const state   = { key: keyOf('docs', JSON.stringify(plan.docs.map(d => [d.id, d.files.map(f => versions.get(f))]))) };
  const report  = {
    docs:        plan.docs.length > 0 && isNew(state) ? plan.docs : [],
    against:     keyed('against', sync.conflicts(repoRoot, plan), a => a.text.replace(/:\d+ /, ' ')),
    own:         keyed('own', plan.own, d => d.id),
    theirs:      keyed('theirs', theirs.map(doc => ({ id: doc })), d => d.id),
    undescribed: keyed('new', plan.undescribed, u => u.name),
  };
  const news    = [...(report.docs.length > 0 ? [state] : []), ...report.against, ...report.own, ...report.theirs, ...report.undescribed].map(item => item.key);
  // Remembered first: if this cannot be written, nothing is reported, so the same thing is never asked for again and again.
  session.remember(repoRoot, id, { looked, reported: [...session.recall(repoRoot, id).reported, ...news] });

  const output = messageOf(report, wrote);
  if (output) session.put(repoRoot, id, STOP, { output, list: drift.listStamp(repoRoot) });
}

function messageOf(report, wrote) {
  const asks  = report.docs.length + report.against.length > 0;
  const shown = [...new Set(wrote.filter(rel => /\.(md|tsv)$/.test(rel) && !rel.includes('/.docs-state/')).map(rel => rel.replace(/^\.evyasys\//, '')))];
  const said  = [
    ...(shown.length > 0 ? [`📚 Evyasys updated what follows directly from the code: ${listed(shown)}`] : []),
    ...report.theirs.map(d => `ℹ️  Your own text in ${d.id} names a line, a path or a number that moved. It was left as you wrote it.`),
    ...(asks ? [] : report.own.map(d => `ℹ️  Your document ${d.id} names code that changed: ${listed(d.files)}`)),
    ...(asks ? [] : report.undescribed.map(u => `ℹ️  New code without a description: ${u.name}. Say "describe ${u.name}" to add it.`)),
  ];
  if (said.length === 0 && !asks) return null;
  return { ...(said.length > 0 ? { systemMessage: said.join('\n') } : {}), ...(asks ? { decision: 'block', reason: reasonText(report) } : {}) };
}

function work(repoRoot, task) {
  const { event, id } = task;
  if (event === START) sessionStart(repoRoot, id, task);
  else if (event === PROMPT) userPrompt(repoRoot, id, task);
  else require('../scripts/lib/docs-sync').exclusively(repoRoot, () => followUp(repoRoot, id));
}

// ── Waiting for it ────────────────────────────────────────────────────────────

/** Resolves when the work is done, or after `wait`; the work is never stopped half-way. */
function runWorker(repoRoot, input, wait = WAIT_MS) {
  return new Promise((resolve) => {
    const task  = JSON.stringify({ event: input.hook_event_name, id: idOf(input), source: input.source, prompt: String(input.prompt || '').slice(0, MAX_PROMPT), until: Date.now() + wait });
    // No pipe between the two: one that is still open would keep this process, and so Claude Code, waiting.
    const child = spawn(process.execPath, [__filename, WORKER], { cwd: repoRoot, env: { ...process.env, EVYASYS_REPO_ROOT: repoRoot, [TASK]: task }, detached: true, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => { child.unref(); resolve(); }, wait);
    const done  = () => { clearTimeout(timer); resolve(); };
    child.on('error', done);
    child.on('exit', done);
  });
}

/** A late message says nothing any more once somebody brought the documents up to date. */
function takeStop(repoRoot, id) {
  const session = require('../scripts/lib/docs-session');
  const found   = session.take(repoRoot, id, STOP);
  if (found && found.list === require('../scripts/lib/docs-drift').listStamp(repoRoot)) return found.output;
  if (found) session.remember(repoRoot, id, { looked: '' });
  return null;
}

async function answer(input) {
  const event = input.hook_event_name;
  if (OFF_RE.test(process.env.EVYASYS_DOCS_SYNC || '') || ![START, PROMPT, STOP].includes(event)) return null;
  const repoRoot = map.projectRoot([input.cwd, process.cwd()]);
  if (!repoRoot || (event === STOP && (input.stop_hook_active === true || isCommandRunning(repoRoot)))) return null;
  const id = idOf(input);
  const { take } = require('../scripts/lib/docs-session');
  if (event === STOP) {
    const late = takeStop(repoRoot, id);
    if (late) return late;
    await runWorker(repoRoot, input);
    return takeStop(repoRoot, id);
  }
  // The very first look reads every file and has nothing to say yet.
  const isFirst = event === START && !require('../scripts/lib/docs-drift').loadBaseline(repoRoot);
  await runWorker(repoRoot, input, isFirst ? 0 : WAIT_MS);
  const said = [take(repoRoot, id, START), event === PROMPT ? take(repoRoot, id, PROMPT) : null].filter(Boolean).map(m => m.hookSpecificOutput.additionalContext);
  return said.length > 0 ? contextOf(event, said.join('\n\n')) : null;
}

async function main() {
  try {
    if (process.argv[2] === WORKER) { work(process.env.EVYASYS_REPO_ROOT, JSON.parse(process.env[TASK])); return; }
    const output = await answer(JSON.parse(fs.readFileSync(0, 'utf8')));
    if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch { /* what is missed here is found again at the next stop or the next session */ }
}

if (require.main === module) main();

module.exports = { work };
