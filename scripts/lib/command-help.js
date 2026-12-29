/**
 * Help for every /evyasys command — one short, accurate screen each, from data, so no command needs its own help text and none can drift
 * from the table: a test fails when a command has no entry here or does not point at this file.
 *
 * `/evyasys:<Command> --help` (or `help`) makes the command run this script and show its output, then stop: nothing is loaded, written or sent.
 *
 * Config source: none (pure).
 *
 * CLI:   node command-help.js            every command, one line each
 *        node command-help.js Build      the help for one command (case does not matter)
 *
 * API:   HELP · render(name) → string | null · overview() → string
 */
const { GUIDE } = require('./command-guide');

const DOCS = 'docs/COMMANDS.md';

const HELP = {
  Setup: {
    summary: 'Configure Evyasys for this project: board, notifications, Git rules and credentials. Safe to run again.',
    when: 'First thing in a project, or to change the board / channel, rotate a secret or change Git rules.',
    args: [['board | messages | git | pull-requests | release | you', 'set up only this part (default: everything that is still open); also turns a skipped part back on'], ['status', 'only show what is set, skipped and open, and what each setting means']],
    examples: ['/evyasys:Setup', '/evyasys:Setup board', '/evyasys:Setup status'],
    writes: ['.evyasys/project.yaml', 'encrypted credentials on this machine', 'Git guard files, only if you choose the Git step', 'workflows for your Git server (build check for pull requests, follow-up after a merge), only after a yes'],
    never: ['commits secrets', 'makes a check required before it has worked once', 'changes anything you decline', 'asks again what is set or what you skipped, or shows a password or token', 'makes you finish it: whatever is missing is left out, and the command that needs it offers it again'],
    next: '/evyasys:Docs',
  },
  Docs: {
    summary: 'Learn the code and write the documentation every other command works from: rules, digests, module knowledge, per-folder guides, playbooks.',
    when: 'Once per project; existing documents then follow every change by themselves. Again for new parts nobody described yet, or when the health check says a document is out of date.',
    args: [['--learn', 'first scan and full set of documents'], ['--update [path…]', 'refresh only what changed'], ['--retrain', 'rebuild from scratch'], ['--modules [Name…]', 'bring module knowledge to the standard'], ['--check', 'report only: are the documents well-formed, linked and still true']],
    examples: ['/evyasys:Docs', '/evyasys:Docs --check'],
    writes: ['.evyasys/docs/ · knowledge/modules/ · memory/', 'a marked block in CLAUDE.md / AGENTS.md and .claude/ (only text inside our markers)'],
    never: ['edits your own text outside the markers', 'writes without asking first'],
    next: '/evyasys:Architecture (structure) or /evyasys:Design',
  },
  Architecture: {
    summary: 'Keep the architecture sound: scan the structure, write the architecture documents, advise generic building blocks, module layout, queries and theme, and draft stories for what is missing.',
    when: 'Once to set the standard (or design a core structure if there is none); after that the documents follow every change of the code by themselves.',
    args: [['--scan', 'document what exists (default)'], ['--advise', 'also advise and draft enabler stories for missing building blocks'], ['--init', 'no core structure yet: design one that covers everything'], ['--check', 'report only: are the generated documents in step with the code']],
    examples: ['/evyasys:Architecture --advise', '/evyasys:Architecture --check', 'say a decision in plain words: "we always put money helpers in shared/finance" — it is recorded once under `## Decided` in client/overrides.md, shown in RULES.md, and never asked again'],
    writes: ['.evyasys/architecture/evyasys/ (ours, regenerated: RULES, REGISTRY, RECIPES, DECISIONS and the architect\'s documents)', '.evyasys/architecture/README.md (the map — start here)', 'story drafts in .evyasys/architecture/evyasys/stories/'],
    never: ['changes source code', 'overwrites .evyasys/architecture/client/ — your decisions always win', 'touches the board (Plan does, after its own questions)'],
    next: '/evyasys:Plan (it offers the story drafts first)',
  },
  Security: {
    summary: 'Keep the project secure without noise: scan for what is proven, find the security controls that exist and the ones missing, write the security documents, and draft stories for gaps. Works with the architecture; the stricter rule wins where they meet.',
    when: 'Once to set the standard (or design a security core if there is none); after that the documents follow every change by themselves, and in Build a security plan, an independent review and a scan of what the change added already run.',
    args: [['--scan', 'document what exists (default)'], ['--advise', 'also advise and draft enabler stories for missing controls'], ['--init', 'no security core yet: design one that covers every area'], ['--check', 'report only: are the generated documents in step with the code']],
    examples: ['/evyasys:Security --advise', '/evyasys:Security --check', 'say a decision in plain words: "session tokens last 15 minutes" — it is recorded once under `## Decided` in .evyasys/security/client/overrides.md, shown in RULES.md, and never asked again'],
    writes: ['.evyasys/security/evyasys/ (ours, regenerated: RULES, CONTROLS, RECIPES, DECISIONS and the advisor\'s documents)', '.evyasys/security/README.md (the map — start here)', 'story drafts in .evyasys/security/evyasys/stories/'],
    never: ['changes source code', 'overwrites .evyasys/security/client/ — your decisions always win', 'touches the board (Plan does, after its own questions)', 'blocks a story over anything but a credential in code or a confirmed new critical (security_gate: warn is the default; block is stricter, off is notes only)'],
    next: '/evyasys:Plan (it offers the story drafts first)',
  },
  Design: {
    summary: 'Design before you plan: read the existing app and its real theme, ask only the choices that are yours, then produce a contract and a clickable mockup in the look of your own app. It makes the design only; stories and tasks come from Plan.',
    when: 'An idea, a concept, or a new or unclear feature; skip it for a small, clear change.',
    args: [['<feature or module> | <design-id>', 'what to design, or the design to continue'], ['--types list,form,detail,workflow,report,dashboard', 'which standard behaviour to cover']],
    examples: ['/evyasys:Design vendor onboarding', '/evyasys:Design vendor-onboarding'],
    writes: ['.evyasys/knowledge/design/<id>/ (the current mockup, contract, design.json, inputs/ — earlier tries stay on your computer until the design is final)'],
    never: ['calls a design final by itself — only your yes does', 'deletes a file you changed by hand', 'writes stories or tasks, or changes anything on the board (Plan does)', 'starts another command — it only suggests the next step'],
    next: 'say "this is final"; then, when you want it, /evyasys:Plan with design "<id>" creates the stories and tasks from it',
  },
  Plan: {
    summary: 'Turn a requirement into an epic, stories and tasks. The architect drafts enabler stories first, so nothing is built by working around a missing building block.',
    when: 'You have a requirement, a design that is ready, a story without tasks, or a reference document.',
    args: [['<path to document | requirement text | with design "<id>" | StoryID>', 'the requirement, a finished design, or a story that still needs its tasks'], ['--quick', 'smaller plans, fewer questions']],
    examples: ['/evyasys:Plan docs/vendor-onboarding.md', '/evyasys:Plan with design "vendor-onboarding"', '/evyasys:Plan "let vendors upload tax certificates"'],
    writes: ['.evyasys/board/ (epic, stories, tasks)', '.evyasys/knowledge/', 'the board — only after Gate 5'],
    never: ['creates duplicates (re-runs update)', 'publishes before you approve'],
    next: '/evyasys:Build <StoryID>',
  },
  Build: {
    summary: 'Develop a story: architecture plan, code, unit tests only (frontend and backend separately; integration and E2E belong to Qa), spec / architecture / quality / security review, real checks, module docs and a pull request.',
    when: 'A story is planned.',
    args: [['<StoryID …> | <EpicID>', 'what to build (one story per run when pull requests are on)'], ['--tests | --no-tests', 'answer the test question up front'], ['--commit', 'local commit, never pushed (without Git set up)'], ['--no-pr', 'skip the pull request']],
    examples: ['/evyasys:Build EVYA-1042', '/evyasys:Build EP-001 --no-tests'],
    writes: ['source code and tests', '.evyasys/board/<story>/ artefacts', 'module knowledge and the architecture registry / rules / decisions — automatically, in the same commit'],
    never: ['merges anything', 'builds a story that needs a missing building block (it drafts the enabler stories and stops)', 'lets an open critical finding the change introduced through (high findings and medium ones are notes by default; set architecture_gate: block for the strict mode)'],
    next: '/evyasys:Qa',
  },
  Qa: {
    summary: 'One Excel of test scenarios per module (a tab per feature), unit + integration + E2E runs with progress and coverage, safe runs (never on production, never on the live database), grouped bugs, GO / NO-GO, sign-off and release notes.',
    when: 'A story is Ready for QA, or before a release.',
    args: [['plan | run | signoff | audit | release | guide', 'the stage (default: plan); guide asks a few questions to teach and set up QA'], ['<modules | Module › Feature | StoryID… | EpicID>', 'scope'], ['--env <name> · --url <url>', 'where to run'], ['--specs', 'write Playwright specs on request'], ['--layers unit,integration,e2e', 'which layers to run (default: every layer whose prerequisites hold)'], ['--screenshots on|failure|off', 'frontend / E2E only, asked before each run and never saved; never for backend work']],
    examples: ['/evyasys:Qa plan EVYA-1042', '/evyasys:Qa run Vendors --env staging', '/evyasys:Qa release EP-001'],
    writes: ['.evyasys/qa/workbooks/<module>.xlsx (one per module, a tab per feature) and scenarios/<module>.tsv (the compact copy agents read)', '.evyasys/qa/coverage/<module>.md', '.evyasys/qa/ (defect drafts, ledger, runs — the screenshot choice is not remembered; images are kept locally, git-ignored, for the last 10 runs)', 'bugs and states — only the ones you approve'],
    never: ['creates, changes or deletes data on production', 'runs integration or a writing E2E against anything but a verified standalone test database', 'files bugs one by one'],
    next: 'release, then /evyasys:Docs --update',
  },
  Update: {
    summary: 'Update the Evyasys plugin to the latest version: shows what changed, then the reinstall steps.',
    when: 'You want the newest version.',
    args: [],
    examples: ['/evyasys:Update'],
    writes: ['nothing in your project'],
    never: ['changes project config or credentials'],
    next: '/evyasys:Diagnose',
  },
  Repair: {
    summary: 'Clean reinstall for a broken plugin state: clears the plugin cache and settings entries, then shows the reinstall sequence.',
    when: 'Commands are missing or behave strangely after an update.',
    args: [],
    examples: ['/evyasys:Repair'],
    writes: ['plugin cache and settings entries only'],
    never: ['touches project config, credentials, docs, board or preferences'],
    next: '/evyasys:Diagnose',
  },
  Diagnose: {
    summary: 'Read-only 21-point health check: plugin, project config, integrations, docs and memory, board consistency, Git. Each result is PASS, WARN, FAIL or SKIP with the fix.',
    when: 'Something seems off, or after Update / Repair.',
    args: [],
    examples: ['/evyasys:Diagnose'],
    writes: ['nothing'],
    never: ['modifies any state'],
    next: 'the fix it names',
  },
};

const ORDER = ['Setup', 'Docs', 'Architecture', 'Security', 'Design', 'Plan', 'Build', 'Qa', 'Update', 'Repair', 'Diagnose'];
const find = name => ORDER.find(n => n.toLowerCase() === String(name || '').toLowerCase()) || null;

function render(name) {
  const key = find(name);
  if (!key) return null;
  const h = HELP[key];
  const g = GUIDE[key];
  const lines = [`/evyasys:${key} — ${h.summary}`, '', `Where it fits: ${g.where}`, `Use it when: ${h.when}`, '', 'How it works:', ...g.steps.map((t, i) => `  ${i + 1}. ${t}`), '', `What it asks you: ${g.asks.join(' ')}`];
  if (h.args.length > 0) lines.push('', 'Arguments:', ...h.args.map(([a, what]) => `  ${a}  —  ${what}`));
  lines.push('', 'Examples:', ...h.examples.map(e => `  ${e}`), '', 'Writes:', ...h.writes.map(w => `  · ${w}`), '', 'Never:', ...h.never.map(n => `  · ${n}`), '', `Next: ${h.next}`, `Full guide: ${DOCS}`);
  return lines.join('\n');
}

function overview() {
  return ['Evyasys commands — `/evyasys:<Command> --help` explains one in full; or just describe what you want in plain words.', 'The usual journey: Setup → Docs → (Design) → Plan → Build → Qa. Architecture and Security keep themselves current; Update, Repair and Diagnose are for the plugin.', '',
    ...ORDER.map(n => `  /evyasys:${n.padEnd(12)} ${HELP[n].summary.split(/(?<=\.)\s/)[0]}`)].join('\n');
}

if (require.main === module) {
  const name = process.argv[2];
  const text = name ? render(name) : overview();
  if (!text) { process.stderr.write(`Unknown command "${name}". Try: ${ORDER.join(', ')}\n`); process.exit(1); }
  process.stdout.write(`${text}\n`);
}

module.exports = { HELP, GUIDE, ORDER, render, overview };
