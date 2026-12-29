/**
 * Plain-words guidance per /evyasys command, shown by `/evyasys:<Command> --help` (command-help.js): where the command sits in the journey,
 * how it works step by step, and what it will ask you. Pure data; a test fails when a command has no entry or an incomplete one.
 *
 * Config source: none (pure).
 *
 * API: GUIDE — { <Command>: { where, steps[], asks[] } }
 */
const GUIDE = {
  Setup: {
    where: 'Step 1 of the journey — once per project. Optional: every command also works without it, in the project folder only.',
    steps: ['It shows what is already set and asks only what is missing. Every question says what it means, where it is used, what we recommend and what happens without it.', 'The first time, quick or step by step: "quick" asks a few questions and suggests the rest.', 'Pick your board (Azure DevOps, Jira, GitHub, or none) and where team messages go.', 'Enter the credentials when asked — they are stored encrypted on this machine, never in the project. Do not have one yet? Skip it; the command that needs it asks again.', 'Optionally set Git rules. They are detected and shown once, to accept or change. On GitHub and Azure Repos the server can also check that every pull request builds, and do the follow-up after a merge.', 'Said "no" to something? It is listed as skipped and not asked again; /evyasys:Setup <part> turns it on.', 'Review what will be written; nothing is saved until you confirm.'],
    asks: ['Only what is open: which board and project, which notification channel, which Git rules, if any. What does not apply to your project is left out.'],
  },
  Docs: {
    where: 'Step 2 — right after Setup. Existing documents then follow every change by themselves.',
    steps: ['It scans the code (read-only) and works out the modules, rules and conventions.', 'It drafts the documents every other command reads — rules, summaries, one knowledge folder per module, short guides per folder.', 'You confirm, then they are written under .evyasys/ and a short pointer is added to CLAUDE.md / AGENTS.md so every AI tool finds them.', '/evyasys:Docs --check later tells you which document went out of date.'],
    asks: ['Which folders count as modules (only if it cannot tell).'],
  },
  Architecture: {
    where: 'Any time after Docs — and it keeps itself current after every change.',
    steps: ['It scans the structure (read-only): modules, core services, constants, theme, data access, duplicated code.', 'It writes our standard into .evyasys/architecture/evyasys/ and leaves your own decisions in .evyasys/architecture/client/ — yours always win.', 'Missing building blocks are drafted as business-language stories for Plan; nothing is built or changed.', 'After this you never need to run it by hand: the documents follow every change, and you are asked first when a change goes against a rule.'],
    asks: ['Only when something is unclear — and each answer is recorded once under "## Decided", never asked again.'],
  },
  Security: {
    where: 'Any time after Docs — and Build applies it to every story.',
    steps: ['It scans for what is provably risky (committed credentials, disabled certificate checks, injection patterns) and which security controls exist.', 'It writes the security documents the same way Architecture does; your decisions in .evyasys/security/client/ win.', 'It informs, it does not hold work hostage: by default only a leaked credential or a confirmed new critical flaw stops a story.', 'Gaps become draft stories for Plan.'],
    asks: ['Only when something is unclear — answers are recorded once.'],
  },
  Design: {
    where: 'Before Plan — only for new or unclear features.',
    steps: ['It reads the existing app: its theme, components and how similar screens behave.', 'It asks only what the code cannot answer — about eight real choices at most, each with a suggestion — and wants to hear your own ideas. What it took from the code or decided itself is listed.', 'It writes a design contract and a clickable mockup in the look of your app, with a short list of what it matched. No screens yet? It says so and asks for your colours.', 'You change it as often as you like. Only the current version is shared; earlier tries stay on your computer.', '"Ready" is computed from the answers, not declared. Say "this is final" and the earlier tries go away, it offers to save the design, tells the team once, suggests the next step and stops. It writes no stories or tasks and changes nothing on the board.'],
    asks: ['Who uses it and for what, special data rules, what is out of scope, export, approval, who is told — only where the code does not say.', 'At the end: is it final? Save it?'],
  },
  Plan: {
    where: 'Step 3 — turn a requirement or a ready design into work.',
    steps: ['It reads your requirement (and any design or reference document) and the module knowledge.', 'It drafts epics, stories and tasks — plus the test scenarios for each story — and shows them as a table.', 'Missing building blocks (security or architecture) appear first as small enabler stories.', 'You confirm; it saves locally, then publishes to your board and notifies the team only after that confirmation.'],
    asks: ['Anything the requirement does not answer — one short round, with recommended defaults.'],
  },
  Build: {
    where: 'Step 4 — for a planned story.',
    steps: ['Gate 1: one message with every technical question (and whether to write unit tests). After that it runs on its own.', 'Gate 2: it shows the approach, grounded in the closest existing feature; approving moves the story to In Progress.', 'It writes the code, then only the unit tests the change needs, runs your real checks, and has independent reviewers look at spec, architecture, quality and security.', 'Gate 3: you see the evidence; on your confirmation it commits, opens the pull request and updates the board.'],
    asks: ['Gate 1 (technical questions), Gate 2 (approve the approach), Gate 3 (accept the result).'],
  },
  Qa: {
    where: 'Step 5 — when a story is Ready for QA, or before a release.',
    steps: ["Scenarios live in one Excel per module (a tab per feature); Plan already added the story's, Qa reviews what is missing.", 'It runs unit, integration and E2E layers with a time limit each, showing progress as it goes — integration and writing E2E only against a standalone test database, never the live one.', 'It groups failures by root cause, writes the coverage report, and shows GO / NO-GO.', 'Sign-off, bug filing and the board update happen only after your confirmation.'],
    asks: ['Screenshots for screen tests (asked each run, not remembered); which environment; whether to file each bug cluster. New to testing? Run /evyasys:Qa guide.'],
  },
  Update: {
    where: 'Whenever you want the newest version — safe at any time.',
    steps: ['It shows what changed since your version.', 'It prints the exact reinstall steps for your tool.', 'It does not touch your project files.'],
    asks: ['Nothing.'],
  },
  Repair: {
    where: 'Only when commands are missing or behave strangely after an update.',
    steps: ['It clears the plugin cache and stale settings entries.', 'It shows the reinstall sequence to run.', 'Your project files and .evyasys/ are not touched.'],
    asks: ['A confirmation before it clears anything.'],
  },
  Diagnose: {
    where: 'Any time something seems off — it only reads.',
    steps: ['It runs a 21-point health check: plugin, project config, integrations, documents, memory, board consistency, Git.', 'Each result is PASS, WARN, FAIL or SKIP, with the fix next to it.', 'It changes nothing.'],
    asks: ['Nothing.'],
  },
};

module.exports = { GUIDE };
