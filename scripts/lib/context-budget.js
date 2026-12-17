/**
 * Context budget — what each command and its specialist agents name for loading before any project file is read, measured from the
 * real files.
 *
 * Read-only and free (no model tokens). Numbers are bytes ÷ 4 rounded up (`context-pack.js` divides by the same 4 and rounds to the nearest, so the two can differ by one token).
 *
 * What is counted: every markdown file whose NAME appears in the instructions — in prose, a table or an example alike, so a file that is
 * only described next to its name is counted too — with three exceptions: the pointers in the prose of the agent roster, the files that
 * the files an agent names name in turn, and a name held by several packs but not by the pack that names it (it is not guessed). For the
 * command the names are followed all the way down (a template named by a workflow file named by the command counts), including files read only when a phase or option applies (templates, the release pack of
 * Qa), so a run that never reaches them loads less. What is not counted: a file referred to without its name; data files read through a script
 * (`design/baseline.json`); the skill body (`skills/evyasys-<command>/SKILL.md`, listed separately because the model may or may not load
 * it); briefs given to agents; the code and documents read during the run; tool output; the conversation carried from turn to turn; how
 * many times an agent runs (task writers and docs writers run once per story / group). So it is the fixed instruction load that the
 * files themselves declare — neither a ceiling nor the cost of a whole run. Use it to see where the fixed cost sits and to prove that a
 * change to the instruction files made it smaller.
 *
 * Load map (nothing is hard-coded per command):
 *   workflow files  a path-qualified `workflows/<pack>/NAME.md` reaches that pack; a bare `NAME.md` is looked up in the pack of the file
 *                   that names it when that file is itself a workflow file, otherwise in the command's pack; failing that, in the one pack
 *                   that holds a file of that name (a name held by several packs is skipped)
 *   core files      a `<name>.md` (bare or as `core/<name>.md`) that exists in .ai/core/; followed too, except the agent roster, which is read
 *                   for its table — the pointers in its prose are not loads
 *   rules           a reference to the plugin's rules folder or to a file in it (`.ai/rules/`, `<plugin-ai>/rules/`, `$EVYA_AI/rules/`) counts
 *                   the whole folder, because the workflows load every rule that applies
 *   agents          the `agent` names in the command's row of .ai/core/agent-roster.md; each agent's own file plus the files it names
 *                   directly — not the files those name in turn, because an agent reads its own format, not the conductor's lookup tables.
 *                   Counted per agent (every agent runs in its own context, so a file two agents name is loaded twice)
 *
 * CLI (reads the plugin it lives in):
 *   node context-budget.js [--command <Name>] [--json]       exit 1 when a roster agent has no file, 2 on a bad argument
 *
 * API: measure(pluginRoot, command) → { command, files[], agents[], missingAgents[], skill, instructionBytes, agentBytes,
 *                                        instructionTokens, agentTokens }     agents[] = { agent, bytes, files[{ file, kind, bytes }] }
 *      commands(pluginRoot) → ['Build', ...]
 */
const fs   = require('fs');
const path = require('path');

const BYTES_PER_TOKEN = 4;
const AI_DIR          = '.ai';
const COMMANDS_DIR    = 'commands';
const WORKFLOWS_DIR   = 'workflows';
const CORE_DIR        = 'core';
const RULES_DIR       = 'rules';
const AGENTS_DIR      = 'agents';
const SKILLS_DIR      = 'skills';
const AGENT_PREFIX    = 'evyasys-';
const ROSTER_FILE     = 'agent-roster.md';

const NAME_RE         = /\b([A-Z][A-Z0-9_]*\.md)\b/g;
const QUALIFIED_RE    = /workflows\/([a-z]+)\/([A-Z][A-Z0-9_]*\.md)/g;
const CORE_BARE_RE    = /\b([a-z][a-z-]*\.md)\b/g;
const RULES_REF_RE    = /(?:\.ai|<plugin-ai>|\$EVYA_AI)\/rules\//;
const ROSTER_ROW_RE   = /^\|\s*\*\*([A-Za-z]+)\*\*\s*\|([^|]*)\|/gm;
const AGENT_NAME_RE   = /`([a-z][a-z-]*)`/g;
const COMMAND_FLAGS   = new Set(['--command', '--json']);
const DEPTH_COMMAND   = Infinity;
const DEPTH_AGENT     = 1;
const EXIT_MISSING    = 1;
const EXIT_USAGE      = 2;

function sizeOf(file) {
  try { const st = fs.statSync(file); return st.isFile() ? st.size : null; } catch { return null; }
}

function textOf(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return ''; }
}

function allMatches(re, text, group = 1) {
  return [...text.matchAll(re)].map(m => m[group]);
}

function tokens(bytes) {
  return Math.ceil(bytes / BYTES_PER_TOKEN);
}

function sum(items) {
  return items.reduce((total, item) => total + item.bytes, 0);
}

function commands(pluginRoot) {
  try {
    return fs.readdirSync(path.join(pluginRoot, COMMANDS_DIR))
      .filter(f => f.endsWith('.md'))
      .map(f => f.slice(0, -3))
      .sort();
  } catch { return []; }
}

function packsHolding(pluginRoot, name) {
  const dir = path.join(pluginRoot, AI_DIR, WORKFLOWS_DIR);
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isDirectory() && sizeOf(path.join(dir, e.name, name)) !== null)
      .map(e => e.name);
  } catch { return []; }
}

function packOf(rel) {
  const m = new RegExp(`^${AI_DIR}/${WORKFLOWS_DIR}/([a-z]+)/`).exec(rel);
  return m ? m[1] : null;
}

function ruleFiles(pluginRoot) {
  try {
    return fs.readdirSync(path.join(pluginRoot, AI_DIR, RULES_DIR)).filter(f => f.endsWith('.md')).sort().map(f => `${AI_DIR}/${RULES_DIR}/${f}`);
  } catch { return []; }
}

// The files `text` names. `pack` is the workflow pack a bare name belongs to first: the pack of the file that names it when that is a
// workflow file, otherwise the command's pack.
function namedBy(pluginRoot, pack, text) {
  const found = new Map();
  const add   = (file, kind) => { if (sizeOf(path.join(pluginRoot, file)) !== null) found.set(file, kind); };
  const wf    = (dir, name) => add(`${AI_DIR}/${WORKFLOWS_DIR}/${dir}/${name}`, 'workflow');

  for (const m of text.matchAll(QUALIFIED_RE)) wf(m[1], m[2]);
  // A qualified path names its own pack only; its trailing file name must not also be read as a bare name.
  for (const name of allMatches(NAME_RE, text.replace(QUALIFIED_RE, ''))) {
    const holders = packsHolding(pluginRoot, name);
    if (holders.includes(pack)) wf(pack, name);
    else if (holders.length === 1) wf(holders[0], name);
  }
  for (const name of allMatches(CORE_BARE_RE, text)) add(`${AI_DIR}/${CORE_DIR}/${name}`, 'core');
  if (RULES_REF_RE.test(text)) for (const file of ruleFiles(pluginRoot)) found.set(file, 'rules');
  return found;
}

// Everything reachable from `rootRel` through named files, down to `maxDepth` levels. The roster is a table, so what its prose points at is
// not followed.
function closure(pluginRoot, commandPack, rootRel, kindOfRoot, maxDepth) {
  if (sizeOf(path.join(pluginRoot, rootRel)) === null) return [];
  const kinds = new Map([[rootRel, kindOfRoot]]);
  let level   = [rootRel];
  for (let depth = 0; depth < maxDepth && level.length > 0; depth++) {
    const next = [];
    for (const current of level) {
      if (path.posix.basename(current) === ROSTER_FILE) continue;
      const pack = packOf(current) || commandPack;
      for (const [file, kind] of namedBy(pluginRoot, pack, textOf(path.join(pluginRoot, current)))) {
        if (kinds.has(file)) continue;
        kinds.set(file, kind);
        next.push(file);
      }
    }
    level = next;
  }
  return [...kinds].map(([file, kind]) => ({ file, kind, bytes: sizeOf(path.join(pluginRoot, file)) || 0 }));
}

function rosterAgents(pluginRoot, command) {
  const roster = textOf(path.join(pluginRoot, AI_DIR, CORE_DIR, ROSTER_FILE));
  const row    = [...roster.matchAll(ROSTER_ROW_RE)].find(m => m[1].toLowerCase() === command.toLowerCase());
  return row ? [...new Set(allMatches(AGENT_NAME_RE, row[2]))] : [];
}

function measure(pluginRoot, requested) {
  const wanted      = String(requested);
  const command     = commands(pluginRoot).find(c => c.toLowerCase() === wanted.toLowerCase()) || wanted;
  const pack        = command.toLowerCase();
  const files       = closure(pluginRoot, pack, `${COMMANDS_DIR}/${command}.md`, 'command', DEPTH_COMMAND);

  const agents        = [];
  const missingAgents = [];
  for (const name of rosterAgents(pluginRoot, command)) {
    const rel   = `${AGENTS_DIR}/${AGENT_PREFIX}${name}.md`;
    if (sizeOf(path.join(pluginRoot, rel)) === null) { missingAgents.push(`${AGENT_PREFIX}${name}`); continue; }
    const loads = closure(pluginRoot, pack, rel, 'agent', DEPTH_AGENT);
    agents.push({ agent: `${AGENT_PREFIX}${name}`, bytes: sum(loads), files: loads.filter(l => l.kind !== 'agent') });
  }

  const skillRel = `${SKILLS_DIR}/${AGENT_PREFIX}${pack}/SKILL.md`;
  const skill    = sizeOf(path.join(pluginRoot, skillRel));

  const instructionBytes = sum(files);
  const agentBytes       = sum(agents);
  return {
    command, files, agents, missingAgents,
    skill: skill === null ? null : { file: skillRel, bytes: skill },
    instructionBytes, agentBytes, instructionTokens: tokens(instructionBytes), agentTokens: tokens(agentBytes),
  };
}

function render(results) {
  const lines = [];
  const row   = (bytes, text) => `    ${String(tokens(bytes)).padStart(6)}  ${text}`;
  for (const r of results) {
    const agentPart = r.agents.length ? `, agents ≈ ${r.agentTokens} tokens in total (${r.agents.length} ${r.agents.length === 1 ? 'agent' : 'agents'}, each in its own context)` : '';
    lines.push(`/evyasys:${r.command} — instructions ≈ ${r.instructionTokens} tokens${agentPart}`);
    for (const f of r.files) lines.push(row(f.bytes, f.file));
    for (const a of r.agents) {
      lines.push(row(a.bytes, `${AGENTS_DIR}/${a.agent}.md  (agent total, with what it names)`));
      for (const f of a.files) lines.push(row(f.bytes, `  └ ${f.file}`));
    }
    if (r.skill) lines.push(row(r.skill.bytes, `${r.skill.file}  (not counted — the model may load it)`));
    for (const name of r.missingAgents) lines.push(`    MISSING  the roster lists ${name} but ${AGENTS_DIR}/${name}.md does not exist`);
  }
  lines.push('',
    'Counts every markdown file whose name appears in the instructions (also in a table or an example, so a file only described next to its name is',
    'counted too), including ones read only when a phase or option applies — except the pointers in the roster\'s prose, what the files an agent',
    'names name in turn, and a name held by several packs but not by the pack that names it. Rules count as a whole folder, and only when the rules folder or a file in it is referred to with its path; a bare rules file name counts nothing.',
    'A file referred to without its name is not counted. Briefs, code read, tool output, conversation turns and repeated agent runs are not included.');
  return lines.join('\n');
}

function parseArgs(args) {
  const out = { command: null, json: false, error: null };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!COMMAND_FLAGS.has(arg)) { out.error = `Unknown argument: ${arg}`; return out; }
    if (arg === '--json') { out.json = true; continue; }
    const value = args[i + 1];
    if (out.command !== null) { out.error = '--command was given twice'; return out; }
    if (!value || value.startsWith('--')) { out.error = '--command needs a name'; return out; }
    out.command = value;
    i++;
  }
  return out;
}

function main(args) {
  const parsed     = parseArgs(args);
  const pluginRoot = path.join(__dirname, '..', '..');
  const all        = commands(pluginRoot);
  const chosen     = parsed.command ? all.filter(c => c.toLowerCase() === parsed.command.toLowerCase()) : all;
  const error      = parsed.error || (chosen.length === 0 ? (parsed.command ? `No such command: ${parsed.command}. Commands: ${all.join(', ')}` : 'No command files found in this plugin.') : null);
  if (error) {
    process.stderr.write(`[evyasys:error] ${error}\nUsage: node context-budget.js [--command <Name>] [--json]\n`);
    return EXIT_USAGE;
  }
  const results = chosen.map(c => measure(pluginRoot, c));
  process.stdout.write(`${parsed.json ? JSON.stringify(results, null, 2) : render(results)}\n`);
  return results.some(r => r.missingAgents.length > 0) ? EXIT_MISSING : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { measure, commands, main };
