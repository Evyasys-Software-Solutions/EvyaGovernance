---
name: evyasys-router
description: Use this skill when the user describes work in plain words, or gives a story ID, or asks how a module or screen works, instead of naming an /evyasys command — for example "design the vendor onboarding screen", "plan this requirement", "build EVYA-1042", "test the invoice module", "document the billing module", "here is the story, take it forward". Reads the request as a question, a small tweak, a change, a new requirement or a discovery (`.ai/core/intake.md`), picks the right Evyasys command (Design, Plan, Build, Qa, Docs) and only the agents that path needs, confirms the reading in one line, turns free text into that command's arguments, tells the user which model suits the step (advice only, never blocks), and then runs that command's workflow exactly — same gates, hooks, rules, memory, agents and output contract as if the user had typed the slash command. Does nothing when the user typed an /evyasys command themselves.
trigger: natural-language delivery request (no slash command)
---

# Skill: evyasys-router

Typing a command and describing the work in plain words must give the **same result**. This skill is the bridge, and it adds no behaviour of its own: it chooses, then hands over.

## 0. Read the request (before choosing a command)

Follow `<plugin-ai>/core/intake.md` (including §6: "remember / forget / what do you remember" is handled with `memory.js` at any time, in any client): classify the request as **Ask** (answer from the module knowledge base, no command, no agents), **Tweak**, **Change**, **New** or **Discover**; say the reading back in one line with the agents involved; ask one question only when it is genuinely ambiguous. Design makes only the design: when it is complete, pass on the next step its hook suggests and stop (`intake.md` §4); never go on into Plan, Build or Qa from it. After a path that wrote something, close with "Is this what you wanted?".

## 1. Choose the command

| The user wants … | Command | Typical signals |
|---|---|---|
| to shape a feature before it is planned: screens, workflow, mockup, wireframe, "how should it look / work" | **Design** | "design", "wireframe", "mockup", "UI for", a feature idea with no story yet |
| epics, stories and tasks from a requirement or document | **Plan** | "plan", "break down", "write stories", "estimate", a requirement or a reference document |
| code written for planned stories | **Build** | a story or epic ID with "build", "implement", "develop", "fix", "continue" |
| testing, a QA workbook, bug filing, sign-off, release notes | **Qa** | "test", "QA", "sign off", "regression", "release notes" |
| the project's structure, where things belong, reusable building blocks, constants / theme / naming | **Architecture** | "review the architecture", "where should this go", "is there something reusable for" |
| security of the project: secrets, access, input handling | **Security** | "check security", "is this safe", "review security" |
| how to use a command, what a command does, "help" | **any command with `--help`** | "how do I use Plan", "what does Qa do", "help" — run `/evyasys:<Command> --help` (or `node scripts/lib/command-help.js` for the list) |
| project documentation, rules, module knowledge | **Docs** | "document", "learn the codebase", "update the docs", "the module docs are wrong" (a plain question such as "what does module X do" is an **Ask** — answered from the module knowledge, no command) |
| the existing documents to match the code again, or to know whether they do | **none** — follow `<plugin-ai>/core/docs-sync.md` | "update the docs for this change", "are the docs still right" |
| only to start a task ("start EVYA-1042" creates its branch, then offers Build in one line), save or share their work, get the latest version, or know where they are | **none** — follow `<plugin-ai>/core/git-flow.md` | "start EVYA-1042", "save my work", "commit this", "open a pull request", "get the latest", "am I up to date", "which branch am I on" |
| install, configure, update, repair, health check | **Setup / Update / Repair / Diagnose** | "set up", "connect Azure DevOps", "something is broken" |

- A **story ID** (`EVYA-1042`) with no verb: if `_UserStory.md` exists and has no `_DevSummary.md` → Build; if it has a DevSummary and no sign-off → Qa; if it does not exist → Plan. Say which you chose and why in one line.
- A **new feature idea with UI or workflow impact** and no design yet → suggest **Design** first (one line, with the reason: the contract removes guessing for Plan, Build and Qa). Do not force it — if the user declines or the change is small (a one-line fix), skip Design. Build still needs a story, so a small change with no story goes to **Plan in quick mode** (`--quick`: one story, attached to the epic you name or the best match, one batch of questions with defaults, one review instead of four gates, the usual publish confirmation), then Build.
- **More than one command fits** (for example "plan and build this"): run them in order, one at a time, each through its own gates. Never merge their gates. **Design is the exception:** "design and plan this" runs Design, which ends with a suggestion; Plan starts when the user asks for it once the design is complete.
- **Ambiguous** — ask **one** question with the options, recommended first. Do not guess between Plan and Build when a story may or may not exist.

## 2. Turn the words into arguments

Map the request to the command's `argument-hint`: IDs, module names, flags (`--tests`, `--no-pr`, `--types list,form`, `--env <name>`). A free-form requirement for Plan or Design is passed as the requirement text. Do not invent IDs or flags; if a required argument is missing, the command's own questioning asks for it.

## 3. Advise on the model (never block)

Follow `<plugin-ai>/core/model-advice.md`: one line naming the session model that suits this step, then **continue in the same message**.

## 4. Hand over — run the command exactly

1. The plugin root is `${CLAUDE_PLUGIN_ROOT}`. A command file you Read is not filled in by Claude Code: wherever it shows the plugin-root placeholder, use this path.
2. Read `commands/<Command>.md` and follow it **exactly**, with the arguments from step 2 as `$ARGUMENTS`: its Step 0 (workflow files, project overrides), its workflow prompt, its specialist agents (`<plugin-ai>/core/agent-roster.md`), its gates, and its **Final step — run the hook** (`<plugin-ai>/core/run-the-hook.md`).
3. Nothing a command guarantees may be skipped because it was reached by plain text: no confirmation gate, no hook run, no board or notification action without the hook's confirmation, no write outside what the command is allowed to write.

## Limits

- Typed `/evyasys:*` commands are handled by the command itself; do nothing extra.
- Never answer a hook's confirmation on the user's behalf; ask the user.
- If the project has no Evyasys setup (`.evyasys/project.yaml` missing), carry on in the project folder; the command itself offers what it could use (`<plugin-ai>/core/setup-needs.md`). Route to **Setup** only when they ask for it or accept the offer.
