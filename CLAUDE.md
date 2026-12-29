# EvyaGovernance — Claude Code Project Standards

This file is the authoritative reference for all code generation, review, and
modification in this repository. Read it completely before writing a single line.

---

## 1. Project Overview

EvyaGovernance is an AI-assisted SDLC delivery pipeline built by Evyasys Software Solutions.
It integrates Claude Code skills with Azure DevOps and Microsoft Teams to automate the full
story lifecycle: Plan (epic → stories → tasks) → Build (dev, review, checks) → Qa (test, sign-off).

### Architecture layers (top to bottom)

```
Claude Agent (AI prompt + agent result)
        ↓
skills/evyasys-*/hooks.js          orchestration — save artefacts, confirm, call integrations
        ↓
scripts/lib/                        utilities — config, ado-map, dryrun, markdown-to-html
        ↓
scripts/integrations/               external service clients — azure_devops, teams_webhook
        ↓
.evyasys/                           per-project runtime state — board/, .ado-map.json, project.yaml
        ↓
Azure DevOps API  /  Teams webhook  external systems
```

The hook runner `hooks/run-skill-hook.js` sits above the skills: it is the only code that loads a `hooks.js`, and nothing imports it.
Specialist agents live in `agents/` (one `evyasys-<role>.md` each) and are described in `.ai/core/agent-roster.md`.

**Never cross layers upward.** A lib utility must not import a hook. An integration
must not import another integration. State flows downward only.

---

## 2. Folder Structure

```
/
├── .ai/                        AI control plane (Git-backed, shared with team)
│   ├── core/                   Quality gates, output contract, human confirmation rules
│   ├── rules/                  Coding and naming standards applied by every workflow
│   ├── workflows/              Per-command: PROMPT.md, AGENT.md, CHECKLIST.md, templates
│   └── manifest.yaml           Plugin defaults (work-item types, dry-run flag)
├── .evyasys/                   Per-project runtime (generated, committed)
│   ├── board/                  Artefacts: epics/{id}/stories/{id}/ or stories/{id}/
│   ├── .ado-map.json           Evyasys ID → ADO numeric ID + directory mapping
│   └── project.yaml            Project config: org, ADO project, Git settings (never secrets)
├── agents/                     Specialist agents (evyasys-<role>.md: pinned model, tool allowlist, output format)
├── hooks/                      Session hooks (docs-live.js: documents follow the code) + run-skill-hook.js (runs a skill's hooks.js from the CLI)
├── commands/                   User-facing command definitions (PascalCase.md)
├── scripts/
│   ├── lib/                    Reusable utilities (kebab-case.js / snake_case.py)
│   └── integrations/           External API clients (azure_devops.js/.py, teams_webhook.js)
└── skills/
    └── evyasys-<command>/      One folder per skill: hooks.js + SKILL.md
```

**File naming rules:**
- JavaScript library/utility: `kebab-case.js` — e.g. `ado-map.js`, `markdown-to-html.js`
- JavaScript integration: `snake_case.js` — e.g. `azure_devops.js`, `teams_webhook.js`
- Python files: `snake_case.py` — mirrors the JS integration exactly
- Hook files: always `hooks.js` — never renamed, one per skill
- Skill folders: `evyasys-<kebab-command>` — matches the slash command name
- Workflow files: `UPPER_SNAKE_CASE.md` — e.g. `PROMPT.md`, `TASK_TEMPLATE.md`
- Commands: `PascalCase.md` — e.g. `Plan.md`, `Build.md`

---

## 3. JavaScript Standards

### Module system
CommonJS only. `require` / `module.exports`. No ESM (`import`/`export`).

```js
// ✅ correct
const path = require('path');
const { loadConfig, ensurePat } = require('../../scripts/lib/config');
const adoMap = require('../../scripts/lib/ado-map');

// ❌ never
import path from 'path';
```

### Variables
`const` by default. `let` only when the value is reassigned. Never `var`.

```js
// ✅
const storyId = ctx.args && ctx.args[0];
let epicAdoId = epicId;   // reassigned in the find-or-create block

// ❌
var storyId = ...;
let storyId = ...;        // no reassignment → use const
```

### Async
`async/await` throughout. No `.then()` chains, no callbacks.

```js
// ✅
const result = await runIntegration({ ... });

// ❌
runIntegration({ ... }).then(result => { ... });
```

### Guard clauses
Return early on invalid state. Never nest the happy path.

```js
// ✅
if (!storyId) { ctx.send('Missing StoryID.'); return; }
if (!story)   { ctx.send('No draft found — aborting.'); return; }

// ❌
if (storyId) {
  if (story) {
    // happy path buried in nesting
  }
}
```

### Strings
Single quotes. Template literals for interpolation.

```js
// ✅
const msg = `Story ${storyId} is now In Progress (ADO #${idForAdo}).`;
const key = 'AZURE_PAT';

// ❌
const msg = "Story " + storyId + " is now In Progress";
```

### Formatting
- 2-space indentation
- Semicolons required
- Align related assignments with padding spaces when it aids readability:

```js
// ✅ — aligned for scan-readability in import blocks
const path   = require('path');
const fs     = require('fs');
const adoMap = require('../../scripts/lib/ado-map');

// ✅ — aligned in patch arrays
const patch = [
  { op: 'add', path: '/fields/System.Title',       value: title },
  { op: 'add', path: '/fields/System.Description', value: description },
];
```

### Section dividers
Use `// ── Section name ──────...` dividers inside longer functions to signal
logical phases. Keep dividers consistent with the existing style.

```js
// ── Azure DevOps ─────────────────────────────────────────────────────────────
await ensurePat(cfg, ctx);
// ...

// ── Teams ─────────────────────────────────────────────────────────────────────
await ensureTeamsWebhook(cfg, ctx);
```

### Comments
Write comments only when the **why** is non-obvious. Never describe what the code
does — the code itself does that. Never leave TODO, FIXME, or commented-out blocks.

```js
// ✅ — explains a non-obvious constraint
// Resolve ADO numeric ID from the local map.
// The Evyasys ID (e.g. EVYA-1042) must be converted to the ADO work item number
// (e.g. 5678) — setState requires the numeric ADO ID, not the Evyasys ID.

// ❌ — describes what is already obvious
// Get the story ID from the arguments
const storyId = ctx.args && ctx.args[0];
```

### File-level JSDoc
Every `scripts/` file starts with a block comment: purpose, config source, and CLI
usage if it is a runnable script. See `azure_devops.js` or `config.js` as the model.

---

## 4. Hook Pattern (skills/evyasys-*/hooks.js)

Every hook follows this exact sequence. Do not reorder phases.

```js
module.exports = async function (ctx) {
  // 1. Load config
  const cfg     = await loadConfig({ ctx });
  const storyId = ctx.args && ctx.args[0];

  // 2. Guard — validate required arguments (early return, no nesting)
  if (!storyId) { ctx.send('Missing StoryID. Usage: /evyasys:<Cmd> <StoryID>'); return; }

  // 3. Save artefact — write agent output to the board hierarchy
  const artefact = ctx.agentResult;
  if (artefact) {
    const storyDir = adoMap.lookupDir(cfg.repoRoot, storyId)
      || path.join(cfg.repoRoot, '.evyasys', 'board', 'stories', storyId);
    fs.mkdirSync(storyDir, { recursive: true });
    const out = path.join(storyDir, `${storyId}_<Artefact>.md`);
    fs.writeFileSync(out, artefact, 'utf8');
    ctx.send(`Saved <artefact> → ${out}`);
  }

  // 4. Human confirmation gate — MUST come before any ADO or Teams action
  if (!(await ctx.confirm(`Set ${storyId} to "<State>" and notify Teams?`))) {
    ctx.send('Cancelled.'); return;
  }

  // 5. Resolve ADO numeric ID — never pass Evyasys IDs to setState
  const adoStoryId = adoMap.lookup(cfg.repoRoot, storyId);
  if (!adoStoryId && !cfg.dryRun) {
    ctx.send(`Warning: ADO ID for ${storyId} not in map — run /evyasys:Plan first.`);
  }
  const idForAdo = adoStoryId || storyId;

  // 6. Azure DevOps integration
  await ensurePat(cfg, ctx);
  await runIntegration({
    name: `azure-devops:set-state(<State>) [ADO #${idForAdo}]`,
    cfg,
    args: { storyId: idForAdo, state: '<State>' },
    live: async () =>
      require('../../scripts/integrations/azure_devops').setState({ storyId: idForAdo, state: '<State>' }),
  });

  // 7. Teams notification
  await ensureTeamsWebhook(cfg, ctx);
  await runIntegration({
    name: 'teams:<event>',
    cfg,
    args: { storyId },
    live: async () =>
      require('../../scripts/integrations/teams_webhook').<event>({ storyId }),
  });

  // 8. Success message — always ends with ADO ID visible
  ctx.send(`${storyId} is now <State> (ADO #${idForAdo}). Card sent to Teams.`);
};
```

**Rules that must never be broken in hooks:**
- `ctx.confirm` must be called before every ADO or Teams action. No exceptions.
- `adoMap.lookup` must be used to get the ADO numeric ID before `setState`. Never
  pass the Evyasys ID (e.g. `EVYA-1042`) directly — it is not the ADO work item number.
- `adoMap.lookupDir` must be used to resolve the story folder. Never hardcode paths.
- `runIntegration` wraps every external call — it handles dry-run and error capture.
- Every hook ends with a `ctx.send` success message that includes the ADO ID.

---

## 5. Integration Scripts (scripts/integrations/)

### Structure pattern (azure_devops.js model)
1. File-level JSDoc block (purpose, config source, CLI usage)
2. `require` imports — stdlib first, then local lib
3. Private helper functions (`authHeader`, `adoUrl`, `adoFetch`)
4. Public API functions — each calls `loadConfig()` internally
5. CLI entry point guarded by `if (require.main === module)`
6. `module.exports` as the last line

### ADO patch array convention
```js
const patch = [
  { op: 'add', path: '/fields/System.Title',       value: title },
  { op: 'add', path: '/fields/System.Description', value: markdownToHtml(description) },
];
```
Padding-align the `value:` columns. Always convert descriptions with `markdownToHtml()`
before posting — ADO renders HTML, not Markdown.

### Descriptions sent to ADO
Always call `stripWorkflowMeta(md)` before `markdownToHtml()` for story files.
`stripWorkflowMeta` removes metadata header lines (Status, Epic, Priority, Module, Owner)
and the `## Confirmation` section — these are local workflow artefacts, not story content.

### Error handling in integrations
```js
// ✅ — warn and degrade gracefully on non-critical failure
try {
  await linkToParent(cfg, created.id, epicId);
} catch (e) {
  console.warn(`[evyasys] Epic link failed (story still created): ${e.message}`);
}

// ✅ — throw on configuration errors (hard failure, show to user)
if (!cfg.azure.pat) throw new Error('No PAT available. Run setup.ps1 once.');
```

---

## 6. Python Standards (scripts/integrations/*.py)

Python files are exact mirrors of the corresponding JS integration. Apply:

```python
from __future__ import annotations

import re
import sys
import urllib.parse
from pathlib import Path
from typing import Any

# Private helpers: leading underscore prefix
def _ado_url(cfg: dict, suffix: str) -> str: ...
def _strip_workflow_meta(md: str) -> str: ...

# Public API: no underscore prefix, keyword-only args
def create_stories(*, story_id: str | None, file: str, epic_id: str | None = None) -> Any: ...
```

- snake_case for all names
- Type hints on every function signature
- `from __future__ import annotations` at the top
- Private functions prefixed with `_`
- `re` imported at the top — never use string manipulation as a regex substitute

---

## 7. Library Utilities (scripts/lib/)

### config.js
`loadConfig({ ctx })` — always the first call in every hook and integration.
Returns the full config object. Never call it more than once per execution path.
`ensurePat(cfg, ctx)` and `ensureTeamsWebhook(cfg, ctx)` prompt-and-persist if needed.

### ado-map.js
Maps Evyasys IDs to ADO numeric IDs and local directory paths.

| Function | Purpose |
|---|---|
| `lookup(repoRoot, evyasysId)` | Returns ADO numeric ID (number) or null |
| `lookupDir(repoRoot, evyasysId)` | Returns absolute story folder path or null |
| `save(repoRoot, entries)` | Persists one or more entries atomically |

Map value format:
- **Epics**: plain number — `{ "EP-001": 5678 }`
- **Stories**: object — `{ "EVYA-1042": { adoId: 5679, dir: "/abs/path" } }`

### dryrun.js
`runIntegration({ name, cfg, args, live })` — wraps every external call.
In dry-run mode prints a preview. In live mode calls `live()`, catches errors,
returns a result object. Never throws — callers must check `.error` if needed.

### markdown-to-html.js
`markdownToHtml(md)` — converts Markdown to HTML for ADO descriptions.
ADO does not render Markdown; it renders HTML. Always use this before posting
any description to ADO.

---

## 8. ADO ID Lifecycle

```
Plan hook (stories)
  → ADO creates Epic (#5678)  → adoMap.save({ 'EP-001': 5678 })
  → ADO creates Story (#5679) → adoMap.save({ 'EVYA-1042': { adoId: 5679, dir: '...' } })
  → Back-write 'Epic: EP-001 · ADO #5678' into story .md
  → Back-write '> **ADO Work Item:** [#5679](url)' into story .md

Plan hook (tasks)
  → ADO creates Task (#5680, 5681, ...) → back-write '· ADO #5680' into ## Task N header

Build / Qa (story sign-off) hooks
  → adoMap.lookup(repoRoot, storyId) → 5679
  → setState({ storyId: 5679, state: 'In Progress' })
```

**Rule**: Never pass an Evyasys-style ID (`EVYA-1042`, `EP-001`) to `setState` or any
ADO API call that expects a work item number. Always resolve through `adoMap.lookup` first.

---

## 9. Board Artefact Hierarchy

```
.evyasys/board/
├── epics/
│   └── EP-001/
│       └── stories/
│           └── EVYA-1042/
│               ├── EVYA-1042_UserStory.md
│               ├── EVYA-1042_TechBrainstorm.md
│               ├── EVYA-1042_DevSummary.md
│               ├── EVYA-1042_CodeReview.md
│               ├── EVYA-1042_ReleaseNotes.md
│               └── subtasks/
│                   └── EVYA-1042_Subtasks.md
└── stories/
    └── EVYA-1043/         ← stories with no epic
        └── ...
```

File naming: `<StoryID>_<Artefact>.md` — no exceptions. Artefact names:
`UserStory`, `TechBrainstorm`, `DevSummary`, `CodeReview`, `TestPlan`, `ReleaseNotes`, `Subtasks`.

---

## 10. Workflow & Prompt Files (.ai/workflows/)

Each workflow folder contains:

| File | Purpose |
|---|---|
| `PROMPT.md` | Step-by-step agent instructions |
| `AGENT.md` | Role definition and behaviour constraints |
| `CHECKLIST.md` | Self-review gate before output |
| `*_TEMPLATE.md` | Output template the agent fills in |
| `QUESTIONING.md` | When and how to ask clarifying questions |

**Layered loading order** (project overrides always win):
1. `.ai/workflows/<cmd>/*.md` — plugin defaults
2. `.evyasys/workflows/<cmd>/*.md` — project overrides

Every PROMPT.md must:
- Open with a `<HARD-GATE>` block naming the blocker
- Follow numbered steps
- End with an explicit `## Output` section listing every artefact produced
- Require `ctx.confirm` before any ADO or Teams action

---

## 11. Non-Negotiable Quality Rules

These apply to every file in this project — new or modified.

### No dirty code
- No dead code. No commented-out blocks. No `console.log` left in production paths.
- No TODO/FIXME in committed code — fix it or raise a story.
- No debug `console.log` in hooks or integrations (use `console.warn` for non-fatal,
  `console.error` for errors, with `[evyasys:...]` prefix).

### No magic values
```js
// ❌
return path.join(repoRoot, '.evyasys', '.ado-map.json');  // fine — this IS the spec
// ✅ — but if a value appears in more than one place, extract it
const ADO_MAP_FILE = '.ado-map.json';
```

### No hardcoded config
Work-item type names (`Epic`, `User Story`, `Task`) come from `cfg.workItemTypes`.
ADO org, project, and PAT come from `cfg.azure`. Never hardcode them.

### Separation of concerns
- Hooks orchestrate. They do not contain business logic.
- Lib utilities are stateless and reusable. They do not call ctx or log to console.
- Integration scripts communicate with one external system each. They do not
  call other integrations.

### Scalability
- Adding a new command must not require changes to existing commands.
- Adding a new work-item type must require only a `project.yaml` change.
- Adding a new integration must not require changes to hooks beyond a new
  `runIntegration` call.

### Dry-run parity
Every external call (ADO, Teams) must be wrapped in `runIntegration`. Every new
integration function must check `cfg.dryRun` at its entry point and return
`{ dryRun: true }` without making any HTTP call.

---

## 12. Adding a New Command — Checklist

1. Create `skills/evyasys-<cmd>/hooks.js` following the hook pattern in §4.
2. Create `skills/evyasys-<cmd>/SKILL.md` with `name`, `description`, `trigger`.
3. Create `commands/<CmdName>.md` referencing the skill.
4. Create `.ai/workflows/<cmd>/` with PROMPT.md, AGENT.md, CHECKLIST.md, and template.
5. Add the Teams notification function to `scripts/integrations/teams_webhook.js`
   and `teams_webhook.py` (Python mirror).
6. Verify dry-run: `EVYASYS_DRY_RUN=1 node skills/evyasys-<cmd>/hooks.js` logs
   what would happen without making any HTTP call.
7. Verify the new hook does not import from another hook — only from `scripts/`.

---

## 13. Documented Deviations

Where the code intentionally departs from §4, §7, §8 or §9, the departure is recorded here so it is a
decision, not drift. Anything not listed below is a defect.

### Hooks (/evyasys:Plan, /evyasys:Build, /evyasys:Qa — the only delivery commands since 4.0)
- **Orchestration only.** Parsing, verification, publishing, rendering and notification live in
  `scripts/lib/plan-*.js`, `scripts/lib/build-*.js` and `scripts/lib/qa-*.js`; the hooks sequence them.
- **`evyasys-qa` asks more than once.** One gate covers story state and notification (§4 step 4); bug filing is a separate
  `ctx.confirm` per defect cluster, because the user approves each work item individually (at most ten are offered per run).
  The cluster questions are asked right after the gate and **before** any story or notification action, so the hook can be re-run with the answers
  (see "Hook runner") without repeating a state change.
  Local artefacts (workbook, defect drafts, specs, knowledge notes) are saved before the gate, as in §4 step 3.
- **`evyasys-build` writes artefacts after the confirmation, not before (§4 step 3).** The Phase 0
  idempotency guard treats an existing `_DevSummary.md` as "already built", so a declined run must leave none.
  The review and evidence of a BLOCKED story are the exception: they are saved immediately as
  `_CodeReview.md` and `_BuildReport.md`.
- **Tool-specific field names stay in the integration.** `plan-sync` passes process-neutral `semantic` values
  (story points, acceptance criteria, estimate, activity); `azure_devops.js` maps them to fields.

### Plugin folder and cache (all commands, /evyasys:Update)
- **Never search the disk for the plugin.** Old version folders stay in Claude Code's cache, so every command takes `${CLAUDE_PLUGIN_ROOT}` (filled in when the command loads), with one shared fallback that reads `installed_plugins.json` (`tests/plugin-root.test.js`). Files opened with Read are not filled in — they use `<plugin>` / `<plugin-ai>`.
- **Old version folders** are deleted only by `/evyasys:Update` on the latest version, after `ctx.confirm` (`scripts/lib/plugin-cache.js`, fails closed). Never at session start.
- **Guided update** (`scripts/lib/update-flow.js`): the /plugin commands are the user's to type, so one step is shown at a time and the next only when Claude Code's records show the last took effect (read only). After the restart the session-start hook says once that the new version is in place (`systemMessage`; it records the version in `~/.evyasys/last-version`).
- **Runtime packages** install into `~/.evyasys/packages`, not the version folder (`ensure-package.js`).

### Hook runner (all commands that emit blocks)
- **Nothing calls `skills/*/hooks.js` by itself** — Claude Code has no per-skill hook mechanism. `hooks/run-skill-hook.js` supplies `ctx` (`agentResult` from a file, `args`, `send` to stdout,
  `confirm` from `--answers`) and runs the hook. A confirmation without an answer exits 3 after printing the question; the conductor asks the user and re-runs with the answers so far (`.ai/core/run-the-hook.md`).
- **Replay-safe by contract.** Before its first confirmation a hook does only local, repeatable work; every confirmation is asked before the action it guards. A hook must keep this property.
- It writes `.evyasys/.cache/.gitignore` (`*`) when the agent's output file lives there. It never answers a confirmation itself.
- **Secrets never touch a file.** Setup's output holds credentials, so it is piped on standard input (`--result -`); the other utility commands use `--delete-result`.
- **Guarding Claude without the project's files.** `hooks/hooks.json` also registers `git-guard.js --installed-only` before every Bash / PowerShell command: it reads whether `<git-common-dir>/evyasys/` exists and is silent (exit 0) when Setup did not install the guard there. Where the project's own hook runs too, both refuse the same command.
- **Session start.** `hooks/hooks.json` registers `hooks/session-start-cli.js`, which shows the onboarding / readiness line and prunes `.evyasys/.cache/` (`scripts/lib/cache-prune.js`). It does not inject the workflow or rule files (commands load those on demand, which keeps sessions lean) and always exits 0.
- **Cache pruning deletes files without `ctx.confirm`, by design.** `cache-prune.js` removes only files inside `.evyasys/.cache/` (git-ignored, rebuildable): temporary files after 1 day, anything unlisted after 14, run status after 30, check evidence after 90, then the oldest unlisted files first while over 20 MB (never one touched in the last day; run state is never evicted by size). It never removes `.gitignore`, `build/baseline.json`, `run/history.json`, `docs/baseline.tsv`, `docs/journal.json`, `hook/*` (a pending confirmation's replay needs it; only the manual `--all` clears it) or any folder, re-checks a file's modified time before deleting, never follows a symbolic link and never throws. `EVYASYS_CACHE_PRUNE=off` switches off the automatic run at session start (the command-line run always runs).
- **Run status** (`scripts/lib/run-status.js`, `.ai/core/progress-footer.md`): every delivery command ends its messages with a footer (phase, agents working, elapsed, estimate, next). Numbers come from recorded timestamps and the median of earlier runs; gates are never counted. The estimate is labelled rough until a command has run before.
- **Git operations** — `git-policy.json` may list `blocked_operations` (chosen in Setup); the guard refuses them for Claude and, for `push`, in the pre-push hook. Defaults block nothing.
- **Design storage** — `.evyasys/knowledge/design/<id>/`, indexed with the rest of the knowledge base (`rounds/`, and `history/` of older designs, are not index entries).
- **Light path** (`scripts/lib/light-path.js`): at most 3 files / 60 changed lines and no data, access, money, secret, dependency or delivery file → Build skips the spec reviewer only. Unknown is never light.

### Module knowledge and the security pass in Build (/evyasys:Build, /evyasys:Docs)
- **Module knowledge standard** (`scripts/lib/kb-standard.js`): every module folder under `.evyasys/knowledge/modules/` holds the same nine documents (overview `<m>.md`, `fields`, `validations`, `calculations`, `business-rules`, `linked-modules`, `history`, `how-to-use`, `reuse`); `shared/` is a reserved module for code that belongs to no single module. `docs-model.lintDoc` enforces frontmatter (`module`, `doc`) and the **Frontend** / **Backend** sections; `docs-check.js` warns about gaps and `/evyasys:Docs --modules` regenerates a module that is not to standard.
- **Build writes module knowledge** (`evyasys-kb-writer` → `kb-update.js`): after the code is final, only the documents the change affects, only under `knowledge/modules/**`, after the hook's confirmation (the same deviation as the other Build artefacts), and the files ride in the same commit or pull request. A new module must arrive with the whole set. The gate (`knowledge`) blocks a story whose touched module (found from the `sources` globs, a module-named folder or the registry's entity prefix) was neither updated nor given a written reason in `kb.unchanged`. This is the one place Build writes under `.evyasys/knowledge/modules/`; registry, module index and knowledge index are regenerated with them.
- **Security reviewer in Build** (`evyasys-security-reviewer`, always — also on the light path): its `EVYASECURITY` findings are fixed by the conductor (critical and high, two rounds); `build-security.js` computes the decision from the findings left open and scans the changed files itself (credentials, disabled TLS = critical; injection, raw HTML, weak crypto, open CORS = important). **Security never holds work for its own sake** — `security_gate` in the client's `overrides.md`: `warn` (default) reports everything as *notes* (severity `note`: shown in the report and the pull request, never counted in the verdict) and blocks only a credential in code (private key, AKIA, ghp_, xox, live sk/rk keys; a public Firebase / Maps key, a JWT, or anything in a test / sample / template file is a note) and a critical the reviewer confirmed **and the change introduced** (`introduced: true`), neither of which `acceptedFailures` can override; `block` adds an open high and a missing review; `off` keeps notes only. `security_plan: advise` (default) saves the plan's enabler drafts and shows them at Gate 2 without stopping the story; `strict` brings back story-first. The layer **fails open**: a scan that throws, an unreadable or missing review, or an unknown severity is a note (unknown → medium). Tool documents under an ignored `.evyasys/` are dropped from the story commit (`git-ops.dropIgnored`) so they can never stop the code commit; the baseline pairing of moved files is bounded (20 candidates, 3 s).
- **Intake** (`.ai/core/intake.md`, router skill): a plain-words request is read as Ask (answered from the module knowledge, no agents), Tweak, Change, New or Discover; the reading is confirmed in one line with the agents named, and a complete Design ends with a suggestion, never with the next command (Plan runs when the person asks for it, and asks before the board changes).

### Specialist agents (`agents/`)
- One conductor (the main agent) per command, plus a fixed sequence of specialists with their own model and tools; the hooks and libraries still compute every verdict. The spawn-time `model` is the rule — a `model:` line in a plugin agent file is not reliably honoured.
- `evyasys-kb-writer`, `evyasys-docs-updater` and `evyasys-security-reviewer` are read-only: the first two emit `EVYA_DOC` / `EVYA_DOCPART` blocks that the hook validates and writes, the third only reports.
- Only `evyasys-test-author` (test files) and `evyasys-ui-designer` (`.evyasys/knowledge/design/<id>/draft-mockup.html`) may write; every other agent is read-only. `tests/agents.test.js` enforces this.
- **Affected-only checks.** `project-checks.js --scope related`, `qa-specs.js affected` and `affected-tests.js` run only what an edit can affect; the full suite runs once per story at the final step (the pull-request gate). If nothing related is found the full suite runs, never nothing.

### Architecture (/evyasys:Architecture and the architect in /evyasys:Build)
- **Two folders, the client on top.** `.evyasys/architecture/client/` is the client's: `overrides.md` (settings `theme_files`, `constants_files`, `http_wrappers`, `core_dirs`, `module_roots`, `ignore`, `rules_off`, plus decisions) and any document with the name of one of ours, which replaces ours. `.evyasys/architecture/evyasys/` holds ours (`ARCHITECTURE`, `CORE_SERVICES`, `CONVENTIONS`, `DATA_ACCESS`, `UI_THEME`, `BACKLOG`, `scan.json`), regenerated between markers. No agent and no hook writes into `client/` except to seed an empty `overrides.md` once and to **append** text a person added inside one of our blocks (kept before the block is regenerated, `arch-model.persistDoc`). Text outside the markers is never touched.
- **Local files only, one confirmation.** The command writes under `.evyasys/architecture/` after `ctx.confirm` (documents are overwritten); no PM tool, no notification. Missing fixes are *proposed* as stories (manifest + `BACKLOG.md`); Plan creates them after its own gates.
- **`evyasys-architect` in Build runs twice** — plan (before the code, shown at Gate 2) and review (after the spec review). Read-only. The decision is computed in code (`build-architecture.js`, gate `architecture`): a missing review or an open critical / high finding BLOCKS the story and cannot be accepted away; the scan charges a story only for what it *added* (findings already in the file before this work are legacy: `git-ops.workBase` is where the branch left its base once a start or a save recorded it, else `HEAD`; the light path and the check evidence use the same place, so a half-way save hides nothing from the gate).
- **Documents that write themselves** (`arch-registry.js`): `RULES.md` (the whole standard on one page — client decisions first, then the project's own architecture documents, then ours), `REGISTRY.md` (modules, generic methods in core / shared, constants / enums, theme tokens — what to reuse) and `DECISIONS.md` (one line per decision or generic thing a delivered story created) are produced from the code, never by an agent (`docs-model`-style generated files; `validateDocName` refuses them). Build regenerates them after its confirmation and commits them with the code; `/evyasys:Architecture` regenerates them and, when `/evyasys:Docs` created a CLAUDE.md / AGENTS.md block, refreshes it (`docs-wire.wire`) so every AI tool is pointed at `RULES.md` and `REGISTRY.md`. Order of authority: `client/` → the project's own architecture documents (`arch-model.discoverExisting`) → ours. `auto_docs: off` in `client/overrides.md` stops the automation. Deterministic (no timestamps), so an unchanged project produces no diff. **Client text is never lost:** adoption only appends to `client/overrides.md`; a block that cannot be compared with what we last wrote (state file lost, damaged markers) is saved untouched in `evyasys/history/` and reported; client text is stripped of our markers before it is embedded in `RULES.md`. The Architecture hook's confirmation lists every write, and each step after it runs on its own. `node arch-registry.js check` reports drift.
- **Architecture-first story drafts** (`arch-stories.js`): before development, the architect proposes *enabler* stories for what the structure lacks (a generic building block from `arch-model.GENERICS`, a missing core pillar, a duplicate to merge). They are **business language** (`no-tech-in-story.md`; the technical shape is in a separate Developer notes section), saved to `.evyasys/architecture/evyasys/stories/` and offered first by Plan (`Source: ARCH-xxxxxx` marks one as planned). `decide` is computed in code: a blocking or large enabler, or more than three small ones, means `story-first` (Build writes no code for the story that needs them; Plan puts them ahead of it); a few small ones are built `inline` and reported in `EVYAARCH.created`. Nothing here touches the PM tool — Plan publishes after its own gates. `sync` and the story library never throw into a delivery.
- **Agent-run scripts outside `ctx.confirm`:** `scripts/lib/arch-stories.js` (`draft` writes only `.evyasys/architecture/evyasys/stories/`, `list` reads), `scripts/lib/arch-registry.js` (`sync` writes only `.evyasys/architecture/evyasys/`) and `scripts/lib/arch-scan.js` (`brief`, `scan`, `files`) and `scripts/lib/build-architecture.js scan` — **read-only** (they read project files and `git show <where the work began>:<file>`, write nothing).

### Security (/evyasys:Security and the security agents in /evyasys:Build and /evyasys:Plan)
- **Same model as the architecture, one folder over.** `.evyasys/security/client/` (the client's `overrides.md` with settings and `## Decided` lines; a same-named file replaces ours) is on top of `.evyasys/security/evyasys/` (ours: `SECURITY`, `THREATS`, `DATA_PROTECTION`, `BACKLOG` written by the advisor after the confirmation; `RULES`, `CONTROLS`, `RECIPES`, `DECISIONS` generated from the code by `sec-registry.js`). The persistence, adoption of client edits, history preservation, decisions and story drafts are the architecture's code with a `domain` argument (`arch-model.js`, `arch-pipeline.js`, `arch-stories.js`) — there is one implementation, not two. The project's own SECURITY.md / RBAC.md / threat model win over ours (`sec-model.discoverExisting`).
- **Decisions are recorded once** (`arch-decide.js … --security`): a line under `## Decided`, a stable `D-` id, shown in `RULES.md`, never asked again (`find` before any question), never overridden; `replaces S-<rule>` removes our rule from `RULES.md`. A declined draft (`declined-SEC-…`) is never offered again.
- **Calibrated, deterministic scan** (`sec-scan.js`, the rules of `build-security.js` plus the ones added there): only a credential in code, disabled certificate checks and disabled token verification are `critical`; every other proven pattern is `important` (the story is PARTIAL). The client's `rules_off` (a check id or `S-<id>`) and `ignore:` apply; `evyasys:allow-security` is accepted except for a credential. Build charges a story only for what it **added** (the baseline is `git-ops.workBase`, as for the architecture). One bounded walk; files over 300 KB and lines over 2000 characters are skipped; Build reads only changed files.
- **`evyasys-security-advisor`** (opus, read-only) writes the documents and, in Build's plan and in Plan, names the controls a story must use and drafts enabler stories (`SEC-xxxxxx`, business language, same `decide` rule as the architect's). `evyasys-security-reviewer` is unchanged in role: independent, on the final diff, now reading the security rules and citing rule ids; the gate is unchanged (open critical / high blocks and cannot be accepted away; a missing review blocks).
- **Build** regenerates the security documents after the confirmation (like the architecture) from the `EVYASECURITY` block's `created` / `decisions`, and commits them with the code.
- **Agent-run scripts outside `ctx.confirm`:** `scripts/lib/sec-scan.js` (`brief`, `scan`, `files`) and `scripts/lib/sec-registry.js` (`sync` writes only `.evyasys/security/evyasys/` and the map) and `scripts/lib/arch-decide.js` (appends one decision line to `client/overrides.md`, the client's file — only because the person stated it) — the first is read-only.

### Setup on demand (`setup-needs.js`, `.ai/core/setup-needs.md`)
- **No command waits for Setup.** What is missing is judged per feature (`board`, `messages`, `git`, `pull-requests`, `docs`; the first two from `config.gaps`); the context pack's CLI adds it as `setup[]` and the conductor offers it once (never in Design, whose list is empty: it starts no other command). An error in the check counts as nothing missing.
- **A "no" is personal:** `~/.evyasys/settings.json` → `projects[<folder>].declined`, never the project. `loadConfig` then reports an *incomplete* declined board as `local` and channel as `none` (and `prEnabled` false, with `prDeclined`: Build then still commits and pushes, without a pull request — `build-pr.deliveryOf`, also in the context pack), so hooks need no extra case; a complete one is never switched off. An answer to that part clears it, or a run with `"only": "<part>"`; a full run that does not mention it leaves it declined. `setup-needs.js decline` writes only that entry and runs outside `ctx.confirm`.
- **One catalogue** (`setup-catalogue.js`): every value Setup can save or that stands in `project.yaml`, with its four explanations (means, used, recommended, skipped), its group (one group = one question) and when it applies. Setup's questions, the table in `docs/CONFIGURATION.md` (`setup-report.js docs`) and the tests come from it; an answer key without an entry fails `tests/setup-status.test.js`. A new setting = one entry, one field in the block of `PROMPT.md`, one line in `setup-git.ANSWERS` or the hook.
- **States** (`setup-status.js`): `set`, `missing` (the only ones asked), `skipped`, `on-request`, `not-applicable`. A secret is only ever "saved (hidden)", and `--assume` refuses one. A skipped single question is personal too: `projects[<folder>].setup` (`setup-memory.js`, written after the hook's questions and saves); protection set up on the server is noted there because no file shows it.
- **Agent-run scripts outside `ctx.confirm`:** `setup-status.js` — **read-only** (with Git in use it runs `git-detect.js` for suggestions).
- **Setup keeps what it did not ask about:** an empty `pm_tool` / `notification_tool` in the block means the saved value, or "not chosen" when there is none: no default is ever recorded for a question that was skipped.

### Design (/evyasys:Design)
- **Boundary: design documents only.** Design writes no epic, story or task, never calls the PM tool, and never starts or continues into another command (Plan, Build, Qa, Docs, Setup) — also when reached through the router or a discovery. Not complete: it says what is open. Complete: `design-report.renderSuggestion` names one next step and the run ends. The hook therefore requires neither a `plan-*` module nor `pm-adapter` (`tests/design-boundary.test.js`); `design-stories.js` only reads which stories carry `Design: <id>`, so the suggestion fits. Stories and tasks from a design are Plan's work; its story header names the design.
- **Local files without a confirmation gate; Git and the team after one.** The design is written under `.evyasys/knowledge/design/<id>/`; **only the final version is tracked** (`design-versions.js`): `mockup.html`, the contract, `design.json` and `CHANGELOG.md` are committed, every try goes to `rounds/`, which ignores itself. `final: true` is written only after the person's yes and is lost again when the mockup or contract changes; `tidy` then deletes the tries **we** wrote (fingerprints in `rounds/.files.json`; a file somebody edited stays). The older layout (`mockup-vN.html`, `history/`) still opens and is moved on final. Once the design is ready the hook asks, in this order and before anything happens: final? save (`save-step.js`, only the design's own files; a pull request opened that way is not linked to a board item)? "Not final" ends the questions. One notification, `design-final`, after the save.
- **Agent-run script outside `ctx.confirm`:** `scripts/lib/design-ui.js brief` — **read-only** (theme, components and similar screens from the code, for the mapper and the UI designer).
- **Questions have an owner:** each item of the question list says `ask`: `person` (at most about eight, really asked), `code-first` (the code answers, a person only when it does not) or `never` (a default). Every decision records `from` (`person`, `code`, `default`) and its source; a missing source is a warning.
- **The mockup must match the project** (`design-ui.js`): with screens in the project, "ready" needs at least one `matched` entry naming an existing theme, style, component or screen file; colours outside the theme are a warning only. No screens, or unreadable, never holds a design back.
- **"Ready" is computed** in `design-pipeline.js` (reviewer `READY`, every applicable baseline question decided, nothing open, contract and mockup present), never declared by the agent.
- **Self-contained mockups.** A mockup with an external link, font, image, script or network call is rejected.
- The question list is data (`.ai/workflows/design/baseline.json`, extended by `.evyasys/knowledge/design/baseline.json`). Plan records `Design: <id>` on stories; Build and Qa read the contract.
- **Router skill** (`evyasys-router`) has no hook: it only chooses a command and runs it, so every guarantee of the command applies to plain-text requests.

### Git guard and pull requests (/evyasys:Setup Git step, /evyasys:Build)
- **Writes outside `.evyasys/`, by design.** `git-install.js` writes `.claude/hooks/evyasys-git-guard.cjs` (a copy of `scripts/lib/git-guard.js`, standard library only), a PreToolUse entry **merged** into `.claude/settings.json` (`settings-merge.js`; an unparseable file is never overwritten), `.githooks/{pre-commit,pre-merge-commit,pre-push}`, a `.gitattributes` line, and in the repository's own Git folder `<git-common-dir>/evyasys/` (guard, policy copy with the configured branches, the three hooks), where an **absolute** `core.hooksPath` points: tracked files are missing on older branches, these are not. An install that still uses `.githooks` is moved over unless that folder holds hooks of the project's own. A foreign hook file or a different `core.hooksPath` is reported, never replaced. **Honest limit:** a moved or freshly cloned project needs `/evyasys:Setup git` once.
- **Git is optional** (`git.enabled`; a project without a `git:` section behaves as before). Without Git, a repository, a server, a token, a webhook or a board number the step is skipped with one plain line (`hook-ctx.available`, `git-task.unavailable`) — never an error. The gate reports a missing repository as a *note*, and scan findings in files the story did not create become notes when there is no commit to compare with (`build-verify.withoutBaseline`; a critical security finding still blocks). The one thing that never falls back: nothing is committed or pushed on a protected branch — the built-in list, the project's integration and production branches (`git-guard.configuredBranches` reads them from `project.yaml` too) and the repository's own default branch.
- **`evyasys-git`** (skill and hook, no slash command) starts a task's branch, saves the work, gets the latest version and says where things stand. `git-task.js` decides (`inspect…`, which only fetches) and acts on exactly that plan after `ctx.confirm`; `git-task-report.js` holds every sentence, worded by role. `start` and `latest` touch no PM tool and never push; nothing here stashes, resets, rebases or forces. The one merge: a new branch that starts from its plan takes in the freshly fetched integration branch, only when `git merge-tree` says it is clean and no unknown file is in the way; otherwise the branch stays as it was, with one line. Open work (unsaved, unfinished, only on this computer) is a `choose` with one recommended option before anything starts; `changes` or `"pending": "start"` answers it. It writes local Git config for the repository only: `branch.<name>.evyasysbase` (where the pull request goes back to), `branch.<name>.evyasyspending` (a save that was not completely shared) and, when asked, `user.name` / `user.email`.
- **Saving** (`git-save.js` decides and acts, `git-messages.js` words, `git-publish.js` push / pull request / board, `save-step.js` the question inside Plan, Design, Qa and `evyasys-git`): one `ctx.confirm` covers the commit, the push of that one branch, the **draft** pull request and the board link; every outside call goes through `runIntegration`. An ordinary branch is saved in place; only work found on a protected branch (or on none) gets a branch of its own, and a plan, design or test run always a new name. **Committing goes through a copy of the index** (`git-ops.commitEntries`, also Build's): a refused commit has nothing to undo, skip-worktree flags survive, a file taken out with `rm --cached` is not added back. **No push without a look** (`git-secrets.js` in `git-ops.pushBranch`): every commit the server lacks is scanned for added credentials. Kind `setup` (`git-task.SETUP_FILES`) is found by itself when nothing else is open and goes on `chore/evyasys-setup`. A story started from a branch that holds only records takes that branch as its start and the integration branch as `evyasysbase` (`plan.into`). Trailers: `Evyasys-Story` stands for delivered work; `Evyasys-Plan`, `Evyasys-Design`, `Evyasys-QA` never move a story. The first commit with a story's trailer sets `git.state_after_first_commit` and, when a channel is set up, sends `dev-kickoff` once (named in the confirmation; a failure is one line). A step that fails after the commit is one line, never a failure. Descriptions are written only inside `EVYASYS:WORK` (saves) and `EVYASYS:REPORT` (Build) markers; damaged markers → nothing is written. Files that look like keys and `inputs/` are left out; a credential in a new line stops the save.
- **Plan asks twice before it publishes** (publish, then save) and commits last, so the board numbers are in the commit; Qa asks its save question with its other questions for the same reason.
- **Every project-specific Git value is a `git:` key** in `project.yaml` with a default in `config.gitConfig` — never a constant elsewhere. `setup-git.ANSWERS` lists them with their checks (`""` keeps, `none` clears). `state_after_dev_merge`, `state_after_main_merge`, `automation`, `qa_assignee` and `owner` are read by the delivery automation (below); `EVYASYS_QA_ASSIGNEE` / `EVYASYS_OWNER` win. The person's role lives in `~/.evyasys/settings.json` (`user-settings.js`), webhooks in the encrypted credentials under a per-project key. `yaml-merge.js` is the only writer of `project.yaml`.
- **Every commit subject comes from `git-messages.subject`**, Build's too: what the agent wrote is only the text (`fromAgent` drops a prefix it brought).
- **Agent-run script outside `ctx.confirm`:** `scripts/lib/git-detect.js` — **read-only** (branches, recent commit subjects, the build command, one `git ls-remote`); Setup runs it to pre-fill its summary.
- **Build commits its own records** with the story (its board folder except `inputs/`, the ID map, scenarios) and traceability / `CONTEXT.md` in a second small commit on the same branch, because they name the first one. The confirmation says so.
- **The guard hook runs on every Bash / PowerShell command.** It only reads the command, the current branch, `.evyasys/git-policy.json` and the branch names in `.evyasys/project.yaml`, never runs a shell command of its own beyond read-only `git`, and exits 0 on malformed input (it blocks only a command it can read or that plainly contains a git write). A new branch with an unusual name is *asked* about (`permissionDecision: ask`), never blocked.
- **Setup's questions about the server** live in `setup-server.js`: each `ask…` changes nothing and returns the function that acts, so all questions precede the first change and `--answers` always meet the same questions.
- **Setup applies server-side branch protection** (`git-protect.js`, GitHub via `gh api`) only after `ctx.confirm`, through `runIntegration`. GitHub's call replaces all rules of a branch, so the present ones are read first and carried over; ours only make them stricter. Rules that cannot be read are never replaced (the manual steps are shown instead).
- **`evyasys-build` pushes and opens a pull request** (`build-pr.js`): besides a save this is the only place Evyasys pushes — one explicit, non-protected story branch (at most twice per story: the work, then its records), never forced — or writes to a git host. `git-publish.describeWork` writes the WORK text for saves and Build alike (why, what it must do, the board item), worded by stage: draft, ready, or saved again after it was ready. A draft a save opened gets both blocks and is marked ready (`markReady`) only when the story is READY, the reviewer has no blockers and `git.draft` is off; if that fails, the story does not move either. It happens after the hook's confirmation (§4 step 4); the confirmation lists each story's readiness first. The host client (`scripts/integrations/pr_host.js`) has no merge, approve or complete call. It has no Python mirror (§6) — like the Teams events below, a known gap; `setAssignee` and `linkBranch` in `azure_devops.js` have none either. `setAssignee` is ready for the merge automation and not called yet.
- **The reviewer pass is part of `evyasys-build`**, not a separate command: the agent emits `EVYAPRREVIEW`; after the confirmation the hook posts it on the pull request and the story and notifies. The decision is computed in code (`build-review.js`), a missing review makes a story not ready, and review blockers stop the story and task moves.
- **No ready PR without proof.** Readiness is computed in code (`pr-report.js`, `test-summary.js`); a story that is not ready changes nothing on the board.
- **New notification events** `pr-raised`, `pr-blocked`, `pr-reviewed` (§12 step 5: Plan/Build/Qa otherwise reuse existing events); Slack / WhatsApp / Email carry a one-line summary.
- **Task states.** After the pull request the story's tasks (keys `<StoryID>-T<n>` in `.ado-map.json`) are set to `git.task_state` through numeric IDs only (§8).

### Delivery automation (/evyasys:Setup, `scripts/automation/`)
- **Runs on the client's Git server, not in Claude.** `automation-install.js` copies `on-merge.js` and the closure of its `require` lines into `.evyasys/automation/` (with its own `package.json`, so an ES-module project does not break it, and a manifest of fingerprints) and writes `.github/workflows/evyasys-delivery.yml` or `.evyasys/automation/azure-pipelines.yml` — after `ctx.confirm`. A workflow that is not ours or was edited is reported, never overwritten; the copied scripts are replaced. Impossible or declined → `git.automation` goes back to `off`, because it also decides the default of `state_after_pr` (*In Review* when on).
- **No `ctx.confirm` at run time (§4).** A person merging the pull request is the approval. Trigger: a push to the integration or production branch only — never `pull_request_target`, never code of the project. It has no merge, approve or push call; the only thing it creates in the repository is the release note (GitHub pre-release with its tag; on Azure a build artifact).
- **`merge-events.js` is pure and decides, `on-merge.js` acts.** It always exits 0; whatever is missing or fails is one line. Text from a pull request is read in Node, made harmless (`plain`, `logSafe`) and never part of a `run:` line. A story counts only with a strict ID in an `Evyasys-Story:` line **and** a story entry in `.ado-map.json`. States only move forward (`getProgress`, `isPast`).
- **One comment is the memory** (`EVYASYS:DELIVERY`): done steps are recorded there, believed only when our own identity wrote it. No names or addresses in it.
- **Secrets** live in the server's store and are typed by the person (`automation-install.js steps`). Least rights: `contents: write` only in the release job, which gets no secret. The one action is pinned by commit SHA; when changing it, look the SHA up in the official repository.
- **`console` in integrations** is routed through the masking log of `on-merge.js`. Email cards are not sent from the server (they need a package). `azure-auth.js` chooses between the pipeline's token and a PAT. New events `pr-merged`, `released` (with one line of news per story from its release notes). No Python mirror (§6, known gap).
- **Jira IDs in `.ado-map.json`** are keys (`ABC-7`, §7); numbers written by earlier versions are Jira's internal IDs and still work (`jira.issueRef`).
- **One branch for both** (`git.main_is_live`, asked only then, default no): a merge into it is the *production* event (`merge-events.deliveryBranches` gives no integration branch), so the workflow gets the release job.
- **Agent-run script outside `ctx.confirm`:** `server-steps.js [N] | verify | required` — **read-only** (`required` asks GitHub through `gh api`).

### Checks for pull requests (/evyasys:Setup, `pr-checks-install.js`)
- **Two optional workflows, after `ctx.confirm`:** `git.pr_checks` (the project's own build, else its type check; command from `check-detect`, or `build` / `install` in `.evyasys/checks.json`) and `git.aikido_scan` (Aikido's local scanner). GitHub: `.github/workflows/evyasys-{pr-checks,aikido}.yml`; Azure: `.evyasys/pipelines/*.yml`, which only a person can attach (branch policy). The first line holds a fingerprint of the rest (`workflow-files.js`): an edited or foreign file is reported, never overwritten.
- **They run code from a pull request, so they get nothing:** `pull_request` only (never `pull_request_target`), `contents: read`, no secret in the build check, no path filter (a required check that is filtered out would wait forever), actions pinned by SHA and the scanner by digest. Text from the pull request reaches a command only through the environment. A command a server would misread (`${{`, `$(`, `##`, Windows-only) is refused with the reason.
- **Never required by default.** `git-protect.requireCheck` writes a ruleset of its own ("Evyasys checks") only when a run was green, only for branches that hold the workflow, and after a yes; a ruleset somebody switched off stays off.
- **Aikido's dashboard is the recommended way.** The pipeline scan needs `AIKIDO_API_KEY`, skips itself without it, and a skipped scan is never shown as passed (`merge-events.securityCheck`). It follows Aikido's documentation and has **not been run against a live account**.

### Documents that follow the code (skill `evyasys-docs-sync`, `hooks/docs-live.js`, /evyasys:Build Phase 6b)
- **Found by comparison, never by a model's memory.** `docs-drift.js` keeps the fingerprint of every source file as the documents describe it (`.evyasys/.docs-state/code/_<first two folders>.tsv`, committed; white space and line endings ignored; `.evyasys/.cache/docs/baseline.tsv` until the first shared one). In a Git project it follows only what `git ls-files -co --exclude-standard` lists, so an ignored file never reaches the committed list. **The list is made to merge on a server that ignores `merge=union`:** one file for each part of the project, path and fingerprint on two lines, so changes to different files that exist never touch neighbouring lines (two branches that change the same file, or add files to the same folder, can still conflict there). `docs-map.js` reads which code each section names, `docs-plan.js` decides which sections a change reaches (named files and lines, the same function, something the change defines, folders, a module's subject, building blocks, counted facts). A file is settled only when every document it reached was written or got a reason; a change that reaches nothing is remembered in the cache only, so an ordinary edit leaves the project clean. **Line numbers count from the listed version:** correct them once, only for files being settled, never in a document that was just written (`settle`: `fresh`, `done`).
- **One implementation:** `docs-sync.js` splices the returned sections into the text we wrote last and hands it to `docs-pipeline` / `arch-pipeline` / `arch-model.persistDoc`, so linting, merge with a person's edits, copies and wiring are the same as in every other run. Build, Docs, Architecture and Security settle through it too. A new kind of document needs an entry in `docs-map.documents`, nothing else.
- **`hooks/docs-live.js`** runs at SessionStart, UserPromptSubmit and Stop (`hooks/hooks.json`). At Stop it may answer `decision: block` once for each state in a session: remembered **before** it is printed, never while `stop_hook_active`, never while a command is running (`run/current.json`, six hours at most), only for this session's own work. What differed before is only mentioned at the start of a session.
- **Time:** the hook waits four seconds at most (`WAIT_MS`), and not at all for the first look at a project. The work runs in a detached process of its own (`--work`, one at a time: `work.lock`), is never stopped half-way or started twice, and a late message is given at the next stop or request. Whoever adds work here keeps Git calls in batches (`git-ops.blobs`, one `git diff` for many files): one process for each file took 48 seconds for 150 files.
- **One writer, all or nothing** (`docs-sync.exclusively` / `whenFree`): whoever writes these documents or the list — the hook, the skill, Build, Docs, Architecture, Security — holds `work.lock` and makes its plan inside it, because a plan counts line numbers from the listed version. What `settle` is about to write stands in `.evyasys/.cache/docs/journal.json` first; `recover` finishes it at the start of the next run, each step may be done twice. A full command notes what the documents looked like before it writes (`writing` in `scan.json`). Documents are replaced in one step (`fs-utils.writeWhole`).
- **Whose work** (`docs-session.js`): one file for each session, replaced in one step. It holds the commit and the open files at the start. Counted are files that are open now and were not like this then, and commits by this person made here since; a checkout or a pull is not work. A session whose start is not known is written down and stays silent.
- **Silent** and without creating a file in a project without documents; any problem ends in exit 0. `EVYASYS_DOCS_SYNC=off`, or `auto_docs: off` for one standard.
- **Written without `ctx.confirm`, by design (§4 step 4):** what code alone corrects (at Stop) and sections in which no rule changed. They are local files, a copy is kept of what might be a person's, and the alternative is a wrong document. Code corrects only lines that stand in our record (between our markers in a standard); a person's own line and `history.md` stay as they are, and the person is told. **A changed or added rule is always asked about** (`docs-rules.changedRules`: every sentence that says something else, only brackets with evidence, line numbers and moved paths are left out; one confirmation for each document; Build asks after its gate and before any action) unless the manifest quotes the person's answer in `agreed`, which is then printed. "No" keeps the rule and leaves the file on the list.
- **Before code is written** `docs-rules.against` compares the words of a request with decisions and rule sentences (the hook, Build Gate 1, the router). It proposes; Claude judges and asks (`.ai/core/docs-sync.md`).
- **Never written:** `client/**`, the project's own architecture and security documents (`group: 'own'`), documents that do not exist. In Build a missing or refused update never blocks the story.
- **Decisions change by addition:** `arch-decide.js change` appends a line with `replaces D-…`; `listDecisions` leaves the earlier one out.
- **Agent-run script outside `ctx.confirm`:** `docs-sync.js` (`status` and `against` read; `brief` writes only `.evyasys/.cache/docs/`). A brief gives settings files by name of the setting only. In code `hide-values.js` hides what **looks** like a credential (`***`): known key formats, logins in addresses, values beside a name such as password or token. It goes by patterns: `login('admin', 'x')` or a phrase of plain words is not recognised.
- **Honest limits:** what was out of date before following began is not known; a sentence that names no code is found only inside its module; whether new wording is right is a model's work; edits outside Claude are found at the next session, not at once; a tool other than Claude Code has no hooks. Two sessions in one folder at the same time cannot be told apart: both may count the other's open files. In a conflict in the shared list both versions may stay, and a file neither describes is found again. Lines in a document without a record are treated as a person's, so their line numbers are not corrected. A comparison of a request with the rules that takes longer than `WAIT_MS` is dropped.

### Documentation layer (/evyasys:Docs)
- **Tool-neutral and structure-wise.** The same managed block is written to `AGENTS.md` (read by Codex, Copilot, Cursor, Windsurf and others; plain links, no `@` imports) as well as `CLAUDE.md`, and per folder to `<folder>/AGENTS.md` as well as `<folder>/CLAUDE.md`. **Never shadowing:** Claude Code reads `CLAUDE.md` instead of `AGENTS.md`, so where the person owns an `AGENTS.md` (root or folder) and has no `CLAUDE.md` of their own, only `AGENTS.md` is wired and a `CLAUDE.md` that holds nothing but our block is removed (`docs-wire.targetsFor`). Their own text, `.ai/` layer and `.claude/` agents, skills and rules are never edited — ours carry the `evyasys-` prefix and a marker.
- **What a person wrote is never lost** (`docs-merge.js` pure, `docs-state.js` files, `managed-block.js` markers). A document an agent wrote is merged part by part (front matter key by key, text above the first `## `, each `## ` section, each `CLAIMS.tsv` row) against the version we offered last, kept in `.evyasys/.docs-state/<document>.json`: untouched by the person → ours; changed by them and nothing new → theirs; both → ours when it still holds all their lines, otherwise theirs, with our version in `.docs-state/history/` and one line about it; new parts are added; what they deleted stays deleted. A document without a record is *unknown*: `/evyasys:Docs` asks once (update with a copy, or keep and only add); Build updates with a copy and says so in its confirmation. Files generated whole (indexes, versions, registry, `.claude/*/evyasys-*`) are rebuilt, after a copy when somebody edited them (`generated.json` holds fingerprints and block texts). Lines added inside one of our blocks move right below it. A block whose markers are incomplete is not written at all and is reported; a file of the person's with one of our names is left alone. The records are committed with the documents: whoever changes a document in code must update its record (`amendRecord`, as `kb-standard.syncSources` does). `knowledge/index.md` and `CONTEXT.md` are still rebuilt without this.
- **The page about Git** (`git-doc.js`, `.evyasys/GIT_WORKFLOW.md`) is rendered from the committed `git:` settings only — no names, no dates — between markers, with the team's notes outside. `docs-wire.wire` and Setup (`wireRoot`) write it; the root block then carries three "Git — mandatory" lines. Setup asks once before it touches `CLAUDE.md` / `AGENTS.md` for the first time; the block names only what exists. Git off removes our part. Drift is a warning in `docs-check`, never an error.
- **Areas and playbooks.** A folder guide with `area: <slug>` (a layer, project or service root) becomes the agent `.claude/agents/evyasys-area-<slug>.md` (its guide, the digests, rules and modules that overlap its folder, inner areas); `docs/playbooks/<task>.md` becomes the thin skill `.claude/skills/evyasys-play-<task>/` pointing at the playbook. Both are pruned when their source goes, and listed in the root block.
- **Writes outside `.evyasys/`, by design.** Claude Code only loads `CLAUDE.md`, `.claude/rules/` and `.claude/skills/`, so `docs-wire.js` generates a thin, marked layer there:
  a managed block in `CLAUDE.md` (between `EVYASYS:BEGIN/END` markers — text outside is never touched), `.claude/rules/evyasys-*.md` and `.claude/skills/evyasys-*/SKILL.md` carrying a
  generated marker; `.claude/agents/evyasys-*`; folder guides as a marked block in `<folder>/CLAUDE.md`; and, whenever the layer has rules or digests, `.claude/hooks/evyasys-docs-guard.cjs` plus a PostToolUse entry
  **merged** into `.claude/settings.json` (an unparseable settings file is never overwritten). Only marked content is rewritten or pruned. The sources of truth stay in `.evyasys/`.
- **The guard hook runs project-local code on every write.** It is generated from `scripts/lib/docs-guard.js` (installed whenever the layer has rules or digests), reads only `.evyasys/docs/rules/**` and the text just written, never runs a shell, and exits 0 on any internal problem. It enforces `forbid:` and `protect:` rules and always blocks real-looking secrets.
- **Confirmation before writing.** The hook confirms before it writes any document (documents are the quality gate and overwriting them is never silent); it touches no PM tool and sends no notification.
- **Generated, never agent-written:** `docs/INDEX.md`, `docs/rules/README.md`, `docs/digests/README.md`, `docs/versions/*`, `knowledge/modules/README.md`, `knowledge/design/README.md` (Design's index, grouped by module), `memory/MEMORY.md` (the memory index), `memory/modules-registry.md` (`docs-model.validatePath` refuses them). A work item's `inputs/` folder is the person's own: never generated, never indexed, never written by an agent.
- **Claims are data, not shell.** `docs/digests/CLAIMS.tsv` rows are evaluated by `docs-check.js` reading files directly (`count-matches` / `count-files` / `count-glob`); no command from a document is ever executed.

### Agent-run scripts outside `ctx.confirm` (§4 "no exceptions")
The first two are disclosed to the user in the prompt before they run:
- `scripts/lib/board-snapshot.js` — a **read-only** board query at Plan Phase 0. The hook re-reads the board after the
  user's confirmation (inside `runIntegration`, fail-closed) before it writes anything.
- `scripts/lib/pm-state.js` — the one PM **write** the agent triggers: moving a story to *In Progress* once the user has
  approved the approach at Build Gate 2 (the Gate 2 prompt states it). It resolves the numeric ID through the map and
  skips unmapped stories. *Ready for QA* and every notification remain behind the hook's confirmation.

None of the following touches the PM tool or the notifier; they act on the application under test or on local files and are
guarded in code (see "QA safety" below). The Qa prompt discloses them before the agent runs them:
- `scripts/lib/qa-http.js` — the only way the agent calls an application API. Refuses writes on any environment that is not
  registered as writable (`prod` and unregistered environments never are), never logs credentials, records every call, tracks created
  records in the ledger. In dry-run it still reads but only describes writes.
- `scripts/lib/qa-env.js add` — writes `.evyasys/qa/environments.json`. A `prod` or unclassifiable environment stays read-only whatever it says.
- `scripts/lib/qa-specs.js run` — runs Playwright specs under the generated guard fixture.
- `scripts/lib/context-pack.js` — **read-only**: the first call of every delivery command; lists the sources to read (paths, sizes, one-line summaries, never contents), the module decision and what to skip. It is what keeps every command reading the same context and nothing more.
- `scripts/lib/memory.js` — adds, updates, lists, searches and removes **one named entry** under `.evyasys/memory/` (and regenerates `MEMORY.md`). Local, repeatable and reversible; the person asks for it in words ("remember …", "forget …") or states a lasting rule at a gate. It refuses credentials, over-long text and reserved names, and never touches the generated registry or any other entry.
- `scripts/lib/inputs.js` — creates a work item's `inputs/` folder (design, epic, story or requirement) with a README and lists its file names and sizes. It never reads contents; no agent writes there, and `knowledge-base.js` never indexes it.
- `scripts/lib/kb-standard.js` (`audit`, `affected`, `survey`) — **read-only** queries of `.evyasys/knowledge/modules/`; Build and Docs run them to find the modules a change touches.
- `scripts/lib/qa-workbook.js`, `consistency-scan.js`, `docs-versions.js scan`, `docs-scan.js`, `docs-check.js` — read-only.

### Test scenarios, layers and the test database (/evyasys:Plan, /evyasys:Build, /evyasys:Qa)
- **One workbook per module, a tab per feature** (`.evyasys/qa/workbooks/<module>.xlsx`), plus a generated compact copy `.evyasys/qa/scenarios/<module>.tsv` that agents read a slice of (`qa-module-workbook.js cases`) — never the workbook. Columns, status machine (Proposed → Planned → Written → Passing ⇄ Failing; Blocked, Skipped, Obsolete), ids that are never reused and merge rules are code (`qa-scenarios.js`): **a person's edit of a definition wins** and the machine's suggestion is appended to Notes; machine columns are never typed by hand. A workbook that is open (Windows) is written beside as `<module>.pending.xlsx` — a run never fails for it. The legacy single `QA_TestPlan.xlsx` is untouched.
- **Who writes what.** *Plan* records the story's scenarios (`plan-scenarios.js`, after the local save, idempotent, fail-open). *Build* writes **unit tests only**, frontend and backend as separate parallel `evyasys-test-author` calls, and records their status; a boundary or flow with no integration / E2E scenario gets a Planned one for Qa. *Qa* owns all three layers, reviews what is missing (`evyasys-qa-designer`, deltas only, at most five proposals per feature and twenty per run, each citing an acceptance criterion or `path:line` and a risk; duplicates dropped, the dropped listed — `qa-scenarios.reviewProposals`) and writes integration and E2E tests.
- **The test database is never the application's** (`qa-db.js`, fail closed). Integration, and E2E unless its target is declared read-only (`--read-only`), run only when `QA_TEST_DATABASE_URL` (the variable name is configurable in `.evyasys/qa/test-db.json`, which holds no secret) names a database whose name says test / qa / e2e / ci, is not production-looking, is on this machine (every loopback alias is one place) or in `allowHosts` — a shared remote database is never assumed standalone — and is not any connection the application is configured with (environment variables and config files); the URL is never read from a file and never printed. The verified fingerprint reaches the test process by environment, **every** application database variable (set or not) is pointed at the test URL — and for the unit layers, which get no database of their own, at an address that cannot connect — and a generated guard (`.evyasys/qa/runs/_db-guard.cjs` — git-ignored because it holds this machine's plugin path — loaded through `NODE_OPTIONS` in Node processes started by `qa-run.js`) re-checks and exits 97. No verified database → the layer is *Blocked* with the reason; nothing falls back to a live database. **Honest limits:** a project that reads its connection from a config file rather than those variables, a non-Node stack (.NET, Python, Java — environment override only) and a test started outside `qa-run.js` are not stopped by the guard; `qa-run.js check` lists the config files that name a database so the run can warn. The project's plain `test` script is never used as the unit layer (it usually runs everything).
- **Never stuck** (`qa-run.js`): every layer has a time budget (unit 10 min, integration 10 min, E2E 15 min) after which its process tree is killed and the layer reported — a child that keeps the output pipes open never holds the run (a 2 s grace after exit, then the pipes are closed); failures never stop later layers; a heartbeat updates the status footer every 15 s; progress is shown one level deep under the phase (`run-status.js step`). Safety is fail-closed; everything else fails open with a visible note.
- **Screenshots** are a frontend / E2E verification aid only: never for backend or integration work (`QA_SCREENSHOTS` is forced `off` there), asked **before each run and not saved** (`--screenshots on|failure|off` answers in advance; default off). The generated fixture (v3) takes viewport-only images, masks password fields and `[data-qa-mask]`, and a failure to capture never changes a result. Images live under `.evyasys/qa/runs/<run>/` (git-ignored), at most 400 KB each, 60 per run, 50 MB over the newest 10 runs; pruning touches only that folder. An agent opens an image only for a failed E2E case whose error text does not explain it (at most three per run).
- **Coverage** (`qa-coverage.js`) is parsed and computed, never instrumented: automation and pass rates by layer / type / feature, acceptance criteria with a passing scenario, missing types per feature, a priority-weighted score and — when the project already writes one — code coverage. Thresholds are **advisory**; sign-off keeps its own hard rules.
- **Guided questions** (`qa-guide.js`, data in `.ai/workflows/qa/guide.json`): at most eight per role (QA, Design / Discover), each with a recommended default and what it feeds; answers are project memory, so a question is never asked twice. Screenshots are deliberately not among them.
- **Agent-run scripts outside `ctx.confirm`**, all local and repeatable: `qa-module-workbook.js` (`upsert`, `record`, `coverage` write only under `.evyasys/qa/`; `cases`, `modules` read), `qa-run.js` (runs the project's own test commands — the Qa prompt discloses it — and prunes only `.evyasys/qa/runs/`), `qa-db.js` (`check` reads, `guard` writes the generated guard file), `qa-guide.js` (reads; `answer` adds one memory entry).

### QA safety (/evyasys:Qa)
- **No data is created, changed or deleted on production.** Enforced by `qa-env.js` (environment kinds; `allowWrites` only
  for `staging`), `qa-http.js`, the generated `tests/e2e/qa/_fixtures.ts` and `qa-pipeline.js` (a Pass/Fail claimed for a
  mutating case on a read-only environment is recorded as Skipped; unrun mutating cases are Skipped). No flag overrides it.
- **Static first.** A case's `basis` is `static-rule` / `static-data` / `read-only` / `live-write`; live writes need a cleanup
  and are tracked in `.evyasys/qa/ledger.json`; pending test data blocks story sign-off (`qa-signoff.js`).
- **Failures are never filed one by one.** `qa-defects.js` clusters them by root cause; the user approves each cluster; approval
  files exactly one work item listing every linked case.
- **Sign-off is computed in code** (`qa-signoff.js`), not decided in prose.

### `.ado-map.json` (§7 map formats)
- Stories written by Plan: `{ adoId, dir, hash }` — `hash` fingerprints what was last synced; `adoId` may be `null` for a
  story saved locally but never published (such an entry does **not** count as "known").
- Tasks, keyed by task ID (`EVYA-1042-T3`): `number` or `{ adoId, hash? }`; a missing `hash` means "re-sync me".
- Epics remain a plain number.

### Board artefacts and folders (§9)
- **`<StoryID>_BuildReport.md`** — generated by /evyasys:Build from the recorded check evidence (the DevSummary also
  receives the same Verification section). It is the only artefact name beyond the §9 list; the four agent-written Build
  artefacts are unchanged and no other name can be written (whitelisted in `build-verify.js`).
- **`.evyasys/knowledge/`** — committed planning knowledge base (epic notes, data model, API contracts, decisions,
  glossary) with a generated `index.md`. Separate from `.evyasys/docs/`, which /evyasys:Docs regenerates.
- **`.evyasys/.cache/`** — git-ignored (it ships its own `.gitignore`); holds Build's check evidence and baseline, run status (`run/`) and the hook result files (`hook/`); pruned at session start by `cache-prune.js` (see "Hook runner").
- **`tests/`** — `node --test` suites for the Plan, Build and Qa libraries and hooks.
- **`.evyasys/qa/`** — `QA_TestPlan.xlsx` (workbook), `environments.json`, `ledger.json`, `defects/<runId>.md` (bug drafts),
  `specs.json` (Playwright case → spec index) are committed; `runs/` (call logs) ships its own `.gitignore` because responses can contain data.
- **`.evyasys/docs/{rules,digests,architecture,versions}/`**, **`.evyasys/knowledge/modules/`**, **`.evyasys/memory/modules-registry.md`** — the documentation layer written by /evyasys:Docs (see "Documentation layer" above); committed.
- **`tests/e2e/qa/`** — Playwright specs written only on request, plus the generated `_fixtures.ts` guard.
- **`.evyasys/knowledge/qa/<module>.md`** — what each QA run learned about a module (rules, endpoints, roles, gotchas).

### Back-write formats (§8)
The code uses the label of the configured PM tool, as earlier releases did: `> **Azure DevOps Work Item:** #id`,
`Azure DevOps Epic: #id` and `· Azure DevOps #id` on task headers (not `ADO #`). No hyperlink is emitted.

### Notifications (§12 step 5)
Plan, Build and Qa reuse existing events (`epics-created`, `subtasks-batch-created`, `dev-finished`, `qa-started`,
`qa-finished`, `bug-found`) instead of adding new ones; `design-final` (Design) is the exception and, like the richer `dev-kickoff`, has no Python mirror yet. An application-level Qa run (no story) passes its scope label as the `storyId`. The Python Azure DevOps mirror (`azure_devops.py`) now has the same state resolution and strict numeric-ID check as `setState`, but it could not be run on the machine it was written on — verify it with Python before relying on it. The Python Teams mirror still lacks `epics-created` and `subtasks-batch-created` (pre-existing gap).
