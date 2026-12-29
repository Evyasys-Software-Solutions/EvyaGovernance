# Intake — what is this request, and who works on it?

Used by the router (`evyasys-router`) whenever someone describes work in plain words. The aim: the **right agents, no more**, with the person confirming only what matters. It adds no behaviour of its own — it chooses a path and hands over to the command, which runs its usual gates.

## 1. Read the request — five kinds

| Kind | It sounds like | Path | Agents | Writes anything? |
|---|---|---|---|---|
| **Ask** | "how does X work", "where is Y validated", "what happens when Z", "what fields does the invoice have" | Answer from the module knowledge base (`.evyasys/knowledge/modules/<module>/`, the document that fits the question), then the code if the docs are silent. Cite the file. If the answer was missing or wrong in the docs, say so and offer `/evyasys:Docs --modules <name>`. | none — no specialist, no command | no |
| **Tweak** | a small, clear change to something that exists: a label, a limit, a rule, one field, a bug with a known cause | `Plan --quick` (one story, one batch of questions, one review) → `Build` | plan-scout · plan-architect · task-writer · plan-reviewer, then Build's | board + code |
| **Change** | a defined change to existing behaviour with several parts: a story ID, a ticket, "add X to the Y screen" | `Plan` (or the existing story) → `Build` | per command | board + code |
| **New** | a new feature, screen, module or workflow; "we need …"; a requirement or document | `Design` when there is UI or workflow impact: it ends with the finished design. `Plan`, then `Build`, each when the person asks for it. No UI or workflow impact: `Plan` → `Build` | per command | Design: local files only; Plan: board; Build: code |
| **Discover** | an idea or a problem still being shaped: "we are thinking about …", "what would it take to …", "explore", an unclear scope | `Design` only: it makes the design, suggests the next step and stops (step 4) | app-mapper · workflow-designer · ui-designer · design-reviewer | local files only |

Signals beyond the words: an existing story ID or `_UserStory.md` (Build or Qa, not Plan); an existing design id (a change to how it looks or works → Design; "plan it", "write the stories" → Plan from it); a screen or workflow impact (Design); a one-line change with a known file (Tweak); a question mark and no verb of change (Ask).

## 2. Confirm the reading — one short message, only when it matters

- **Ask**: no confirmation — just answer. End with one line offering to turn it into work if the answer suggests a gap.
- **Everything else**: say it back in one line and name the agents, then continue unless the person corrects it:
  `I read this as a **Change** to the invoice approval screen. Plan: Plan (scout → architect → reviewer) then Build (reference scout → build → spec · quality · security review → checks → PR reviewer → module docs → PR). Right? (go · or tell me what it is)`
- **Genuinely ambiguous** (could be Tweak or New; could be a question or a request): ask **one** question with the options, the recommended one first. Never guess between a path that writes and one that does not.
- A request that spans kinds ("explain it, then fix it") runs in order — Ask first, then the writing path — each through its own gates.

**Modules are never part of the question.** Whatever the kind, the module is resolved from the files and the words (`kb-standard.js resolve`); the person is not asked for a name, a code or a parameter. See Build Phase 0. The ladder is always: free deterministic resolve → one question if still unsure → a narrow survey of just the touched folders if the person is unsure too → decide as the expert. A whole-repository scan is never the answer.

## 3. Hand over

**Context first:** every path starts with `scripts/lib/context-pack.js --command <Command|Ask> --text "<the request in a line>"` — an **Ask** answers from the documents it lists for the resolved module (no agents, nothing written); a **New** or **Discover** request tells the user, in one line, the folder for their documents (`inputs.js --scope requirement:<slug>`, or `design:<id>` once a design id exists) and carries on without waiting.

**Against what is written down?** When Evyasys says that a request may go against a recorded decision or a rule, settle that with the person first, as `docs-sync.md` describes (how it is now, what would change, three ways, a recommendation). A change made without a command ends with the documents brought up to date (skill `evyasys-docs-sync`); nobody has to run Docs, Architecture or Security for it.

Run the chosen command exactly as typed (`.ai/core/agent-roster.md`; `skills/evyasys-router/SKILL.md` step 4): its questions, gates, hook and confirmations. Nothing is skipped because the request arrived as plain words. Specialists are spawned only for the steps the path contains — an Ask spawns none, a Tweak spawns the quick-plan trio and Build's, never Design's.

**Its own branch, when the project uses Git.** A Tweak, Change or New request gets one as Build's first step, once the story has its ID (`git-flow.md`); do not create or mention one earlier. Pass on the person's own words where they matter: "hotfix" or "urgent fix on live" is the type, "from the release branch" is the base. Someone who only asks to start, to save, to get the latest version or where they are is served by `git-flow.md` directly. For people who test or design, offer "shall I get the latest version first?" before they start.

## 4. After a design — suggest, then stop

**Design makes designs, nothing else.** It writes no epic, story or task, touches no board, and never runs on into Plan, Build or Qa: not from a concept, not from a discovery, and not when the first request also said "and plan it". When the design is complete, its hook suggests one next step. Repeat it in the person's words, once, as a suggestion (`/evyasys:Plan with design "<id>"` creates the stories and tasks from it), and stop. When it is not complete, say what is still open and name no next command.
Plan starts when the person asks for it after that. It divides the design into epics, stories and tasks, and **asks before anything reaches the board** (its own confirmation, through the hook).

## 5. Close the loop

After a path that wrote something, finish with: what was done (files, story IDs, PR), what was not (anything declined), and **"Is this what you wanted? (done · or tell me what to change)"** — on a change request, re-enter the same path at the step it affects, not from the start. Suggest the next step in the chain (Design → Plan → Build → Qa) with its effect in one line; never start it unasked. After Design it is always only a suggestion (step 4).

## 6. Project memory — managed in any client, whenever it is needed

Memory is not a request kind; it is a side action available at any moment, in any command or in plain words (`scripts/lib/memory.js`, `.evyasys/memory/`, committed and shared with the team):

- **"Remember …", "from now on …", "always / never …"** → save it: `node "$EVYA_AI/../scripts/lib/memory.js" add --name <kebab-name> --type decision|preference|gotcha|reference --text "<the fact, short>" [--description "<one line>"] [--module <m>]`, then say in one line: *"Saved to project memory: <name>."* A fact about one module carries `--module`; a standing rule for the whole project does not.
- **"Forget …"** → `memory.js list` (or `search --text`), confirm which entry in one line when more than one fits, then `remove --name`. Only the named entry is removed.
- **"What do you remember about …"** → `memory.js search --text "<words>"` and answer from the hits; nothing is written.
- **Stated at a gate** — when the person answers a question with a lasting rule ("we always paginate server-side", "never show amounts without currency"), save it the same way without asking again; it is what stops the question being asked next time.
- **Never save:** anything specific to one story (it is in that story's artefacts), anything the code or module knowledge already says, or a secret — `memory.js` refuses text that looks like a credential, and you do not paraphrase it either.
- **Keep it small:** one fact per entry, a line or two. Before adding, `search` for the same fact and update that entry (same `--name`) instead of adding a near-duplicate. Update an entry that turned out to be wrong; remove one that no longer matters.

The context pack loads `MEMORY.md` (one line per fact) and only the entries that matter for the modules at hand, so memory costs a few lines, not the whole store.
