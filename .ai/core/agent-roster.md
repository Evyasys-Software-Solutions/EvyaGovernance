# Agent roster — specialist agents per command

Each command is run by one **conductor** (the main agent, which owns the conversation, the gates and the output blocks) and a fixed
sequence of **specialist agents** (`agents/evyasys-*.md`). Specialists do narrow work in their own context, on the model that suits
the work, and return a short structured result. The hooks and libraries still compute every verdict — an agent proposes, code decides.

## Roster

| Command | Sequence (in order) | Model |
|---|---|---|
| **Design** | `app-mapper` → questions (conductor) → `workflow-designer` → `ui-designer` ⇄ `design-reviewer` (loop, one person iterating) | haiku · opus · sonnet · opus |
| **Plan** | `plan-scout` → `plan-architect` → `architect` (enablers) → `security-advisor` (enablers) → `task-writer` (one per story, parallel) → `plan-reviewer` | haiku · opus · opus · opus · sonnet · opus |
| **Build** | `reference-scout` → `architect` (plan) → `security-advisor` (plan) → conductor implements → `test-author` (only with tests on) → `spec-reviewer` → `architect` (review) → `quality-reviewer` → `security-reviewer` (fix loop) → (checks run by `project-checks.js`) → `pr-reviewer` (only with a pull request) → `kb-writer` + `docs-updater` (only affected documents, parallel) | haiku · opus · opus · — · sonnet · opus · opus · opus · opus · opus · sonnet · set by the brief |
| **Qa** | `qa-designer` → `qa-runner` → `failure-analyst` | opus · sonnet · sonnet |
| **Security** | `sec-scan.js brief` (free) → `security-advisor` (advise / init) → hook writes `.evyasys/security/evyasys/` documents (`client/` always wins) | — · opus |
| **Architecture** | `arch-scan.js brief` (free) → `architect` (advise / init) → hook writes `evyasys/` documents (`client/` always wins) | — · opus |
| **Docs** | `docs-mapper` → `docs-writer` (one per document group, parallel) → `claim-checker` | haiku · sonnet · haiku |
| Documents follow the code (no command, `core/docs-sync.md`) | `docs-sync.js brief` (free) → `docs-updater` (one per package, parallel) → hook | — · set by the brief: opus for security, haiku for guides, else sonnet |
| Setup · Update · Repair · Diagnose | conductor only — they are short, deterministic and need no specialist | — |

The `security-advisor` is the architect's counterpart for security: it names, before any code, the controls a story must use and the permissions and input schemas it must declare, and drafts enabler stories for missing controls (`arch-stories.js --security`); the independent `security-reviewer` still judges the final diff. Both read the security rules (`.evyasys/security/evyasys/RULES.md`, the client's decisions on top).

The `architect` also drafts **enabler stories before development**: in Plan (before the story table) and in Build's plan, as business-language drafts with the technical shape in developer notes; `arch-stories.js` decides in code whether they come first (`story-first`: this story waits) or are built `inline`. Build's `architect` runs twice. **Plan** (before any code) says where each piece belongs, what to reuse and what to create once for everyone; **review** (after the spec review, before quality) judges the diff against the effective standard — ours with the client's `.evyasys/architecture/client/` decisions on top — and the hook scans only what the change added. A missing review or an open critical / high finding blocks the story and cannot be accepted away. `/evyasys:Architecture` runs the same agent over the whole project.

Build also keeps the module knowledge current: `kb-writer` runs last, once the code is final and writes only the module documents the change affects (the hook validates and writes them after the confirmation); `security-reviewer` always runs, also on the light path, and every critical or high finding is fixed before the story can be delivered.

## How to spawn

1. Use the `Agent` tool with `subagent_type` set to the agent's name (plugin agents appear as `evyasys:<name>` or `<name>`; use the one the tool lists)
   **and pass `model` explicitly** from the table. A `model:` line in a plugin agent file is not reliably honoured, so the spawn-time value is the rule.
2. The brief is the whole context. Give each agent only its slice: the requirement or story, the files it needs, the digest and rules that apply,
   and — when it exists — the design contract. Never forward the conversation. Reviewers get the diff and the acceptance criteria, **not your reasoning**.
3. Run independent agents **in parallel in one message** (task writers per story, docs writers per group). Run dependent ones in sequence, passing only the previous result.
4. A reviewer's `FIX` / `REVISE` verdict is acted on once, then re-reviewed (at most 2 rounds for Build and Plan; Design loops until the user says "ready").
   What remains after the rounds is reported to the user as is — never hidden.
5. If the `Agent` tool is unavailable, do the same steps inline in the same order, as a strict reviewer who did not write the work.

## Token and time rules

- **One context pack per command.** `context-pack.js` is the first call of every delivery command; briefs to specialists carry the paths it listed, not their contents, and a specialist reads only the documents named in its brief.
- **Narrow first, always.** Use the cheapest source that can answer: a script (`kb-standard.js resolve`, `affected`, `audit`, `survey`) before a model, the one document that answers before the folder, the touched folders before the repository. When a decision is still unclear ask the user once; when the user is unsure, take the narrow `survey` and decide as the expert. Never read or scan the whole repository to find a module, a pattern or a file — and never re-read what a script already summarised.

- Read `.evyasys/CONTEXT.md` and the stage digest once; specialists get the relevant extract, not the document.
- Cheap models scan and measure; the strongest model designs and judges; mid models write.
- Specialists return blocks, not prose. Their tool output stays in their context; only the block comes back.
- **Test only what is affected** until the final run: lint / format only changed files, unit and integration tests the change can affect, e2e specs that touch the
  changed code (`project-checks.js --scope related`, `qa-specs.js affected`). The full suite runs once per story at the final step — the pull-request gate —
  and for an application-wide or epic-final Qa run. Never inside a fix loop.
- **Test only the layers the change reaches** (`AGENT.md`, Build Phase 3c): unit for logic, integration for a changed boundary, e2e for a changed flow — update the existing test before adding one, never rewrite tests that still hold.
- Skip a specialist when its work is trivial (the **light path**, decided by `light-path.js`, not by feel): a change of at most 3 files and 60 lines that touches nothing about data shape, access, money, secrets, dependencies or delivery skips the spec reviewer; the quality reviewer, the checks, the final full run and the hook's verification still run. Anything unknown is not light.

## Model suggestion (never blocks)

A plugin cannot change the session model. At the start of a run, and again only when the next phase would clearly benefit, tell the user in one line which
session model suits the work (for example "design review and planning benefit from the strongest model; building and tests run well on a mid model"), then
**carry on without waiting** — specialists already run on their own models.

## Free-form requests

A user may name a command, give a story ID, or just describe what they want. All three follow the same architecture: the router skill (`evyasys-router`)
reads the request (question, tweak, change, new, discovery — `core/intake.md`), picks the command and only the agents that path needs, and the command runs the same gates, hooks, rules, memory and output contract. Nothing a command guarantees is skipped because it was reached by plain text.
