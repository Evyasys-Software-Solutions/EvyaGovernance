/**
 * How the state of the settings (setup-status.js) is shown: a page for people, the questions for the agent, the table of docs/CONFIGURATION.md. Pure.
 *
 * API:
 *   forPeople(result, { cfg, project }) → text
 *   forAgent(result, { cfg, project })  → { project, firstRun, set, skipped, questions, onRequest, notApplicable }     (JSON)
 *   leftOpen(result)                    → string[]     what a run left open, in one line; empty when nothing is
 *   docsTable()                         → Markdown, all settings
 *
 * CLI:   node setup-report.js docs      prints the table for docs/CONFIGURATION.md
 */
const { GROUPS, SETTINGS, partOf } = require('./setup-catalogue');

const byId   = new Map(SETTINGS.map(s => [s.id, s]));
const inState = (result, state) => result.settings.filter(s => s.state === state).map(s => ({ ...byId.get(s.id), ...s }));
const FEW    = 4;
const DOCS_DECLINED = { label: 'Project documents', turnOn: '/evyasys:Docs' };

/** What the person sees for a saved or suggested value. */
function worded(setting, value) {
  const option = (setting.options || []).find(([v]) => v === value);
  return option ? option[1] : value;
}

const turnOn = setting => (partOf(setting) ? `/evyasys:Setup ${partOf(setting)}` : 'edit .evyasys/project.yaml');
const skippedOf = (result, cfg) => [
  ...inState(result, 'skipped').map(s => ({ id: s.id, label: s.label, without: s.skipped, turnOn: turnOn(s) })),
  ...(cfg.declined.docs && !cfg.hasDocs ? [{ ...DOCS_DECLINED, without: 'The rules are read from the code each time.' }] : []),
];
const openGroups = result => GROUPS.map(group => ({ group, items: inState(result, 'missing').filter(s => s.group === group.id) })).filter(g => g.items.length > 0);

function byReason(items) {
  const reasons = new Map();
  for (const item of items) reasons.set(item.reason, [...(reasons.get(item.reason) || []), item.label]);
  return [...reasons].map(([reason, labels]) => ({ reason, settings: labels.length > FEW ? `${labels.length} settings` : labels.join(', ') }));
}

const isFirstRun = result => !result.settings.some(s => ['set', 'skipped'].includes(s.state) && !s.assumed && !['computer', 'by-hand', 'pull-requests'].includes(s.group));

// ── For the agent ─────────────────────────────────────────────────────────────

function question(s) {
  return {
    id: s.id, label: s.label, means: s.means, used: s.used, recommended: s.recommended, ifSkipped: s.skipped,
    ...(s.suggested ? { suggested: s.suggested } : {}),
    ...(s.options ? { options: Object.fromEntries(s.options) } : s.flag ? { options: { yes: 'Yes', no: 'No' } } : {}),
    ...(s.example ? { example: s.example } : {}), ...(s.find ? { find: s.find } : {}),
    ...(s.saved === 'secret' ? { secret: true } : {}),
  };
}

function forAgent(result, { cfg, project }) {
  return {
    project, firstRun: isFirstRun(result),
    set:       inState(result, 'set').map(s => ({ id: s.id, label: s.label, value: worded(s, s.value), ...(s.assumed ? { justAnswered: true } : {}) })),
    skipped:   skippedOf(result, cfg),
    questions: openGroups(result).map(({ group, items }) => ({ group: group.id, title: group.title, ask: group.ask, quick: group.quick, settings: items.map(question) })),
    onRequest: inState(result, 'on-request').map(s => ({ id: s.id, label: s.label, now: s.skipped })),
    notApplicable: byReason(inState(result, 'not-applicable')),
  };
}

// ── For people ────────────────────────────────────────────────────────────────

const pad = (items, pick) => Math.max(...items.map(i => pick(i).length)) + 2;

function explained(s) {
  const extra = [s.find && `Where to find it:  ${s.find}`, !s.suggested && s.example && `For example:       ${s.example}`].filter(Boolean);
  return [
    `   ${s.label}${s.suggested ? ` — suggested: ${worded(s, s.suggested)}` : ''}`,
    `     What it means:     ${s.means}`,
    `     Where it is used:  ${s.used}`,
    `     Recommended:       ${s.recommended}`,
    `     If you skip it:    ${s.skipped}`,
    ...extra.map(line => `     ${line}`),
  ];
}

function forPeople(result, { cfg, project }) {
  const set     = inState(result, 'set');
  const skipped = skippedOf(result, cfg);
  const open    = openGroups(result);
  const request = inState(result, 'on-request');
  const other   = byReason(inState(result, 'not-applicable'));
  const count   = open.reduce((n, g) => n + g.items.length, 0);
  const lines   = [`Evyasys settings of "${project}"`, ''];

  lines.push(set.length > 0 ? `Already set (${set.length})` : 'Nothing is set yet. That is fine: every command also works without it.');
  if (set.length > 0) { const width = pad(set, s => s.label); lines.push(...set.map(s => `  ${s.label.padEnd(width)}${worded(s, s.value)}`)); }

  if (skipped.length > 0) lines.push('', `Skipped or switched off (${skipped.length}) — not asked again`, ...skipped.map(s => `  ${s.label}: ${s.without} To set it: ${s.turnOn}`));

  lines.push('', count > 0 ? `Still open (${count} settings in ${open.length} question${open.length > 1 ? 's' : ''}) — answer, accept the suggestion, or skip` : 'Nothing is open. To change something, just say what.');
  open.forEach(({ group, items }, i) => lines.push('', `${i + 1}. ${group.title}`, ...items.flatMap(explained)));

  if (request.length > 0) lines.push('', 'Not asked; the default is fine. Say so if you want to change one', ...request.map(s => `  ${s.label}: ${s.skipped}`));
  if (other.length > 0) lines.push('', 'Does not apply here', ...other.map(o => `  ${o.settings}: ${o.reason}`));
  return lines.join('\n');
}

/** Compression is left out: its answer is saved after this line is said. */
function leftOpen(result) {
  const titles = openGroups(result).filter(({ group }) => group.id !== 'computer').map(({ group }) => group.title.toLowerCase());
  return titles.length > 0 ? [`Not answered yet: ${titles.join(' · ')}. Everything works without; /evyasys:Setup asks only about these.`] : [];
}

// ── For the documentation ─────────────────────────────────────────────────────

const PLACE = { secret: 'your computer, encrypted', person: 'your computer', server: 'the Git server', project: '`CLAUDE.md`, `AGENTS.md`' };
const cell  = text => text.replace(/\|/g, '\\|');

function docsTable() {
  return GROUPS.map((group) => {
    const rows = SETTINGS.filter(s => s.group === group.id).map(s =>
      `| **${cell(s.label)}** | ${cell(s.means)} | ${cell(s.used)} | ${cell(s.recommended)} | ${cell(s.skipped)} | ${s.at ? [].concat(s.at).map(a => `\`${a}\``).join(', ') : PLACE[s.saved]} |`);
    const how = group.part ? ` (\`/evyasys:Setup ${group.part}\`)` : '';
    return [`### ${group.title}${how}`, '', '| Setting | What it means | Where it is used | Recommended | If you skip it | Saved in |', '|---|---|---|---|---|---|', ...rows].join('\n');
  }).join('\n\n');
}

if (require.main === module) {
  if (process.argv[2] === 'docs') process.stdout.write(`${docsTable()}\n`);
  else { process.stderr.write('Usage: node setup-report.js docs\n'); process.exitCode = 2; }
}

module.exports = { forPeople, forAgent, leftOpen, docsTable };
