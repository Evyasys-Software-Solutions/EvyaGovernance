---
description: Design before you plan — maps the existing application, asks every design question up front (including the standard ones people forget — sorting, search, filters, paging, validation, empty/loading/error states, roles, data rules, boundaries), then builds a design contract and a clickable mockup made only from your application's own components and tokens, and iterates with you until you say it is ready. Multi-agent: app mapper, workflow designer, UI designer, independent consistency reviewer. Every round is versioned. Plan, Build and Qa then work from the contract. Accepts a feature description, a module, a story ID or an existing design ID.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: <feature or module> | <design-id>  [--types list,form,detail,workflow,report,dashboard]
skill: evyasys-design
---

You are running **/evyasys:Design $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `D=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); node "${D:-.ai}/../scripts/lib/command-help.js" Design`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**First — find the plugin's installed workflow directory** (do this before any file read):

macOS / Linux — run via **Bash**:
```bash
EVYA_AI=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); [ -z "$EVYA_AI" ] && EVYA_AI=".ai"; echo "$EVYA_AI"
```

Windows — run via **PowerShell**:
```powershell
$EVYA_AI = (Get-ChildItem "$env:USERPROFILE\.claude\plugins" -Recurse -Directory -Filter ".ai" -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like '*EvyaGovernance*' } | Select-Object -First 1 -ExpandProperty FullName); if (-not $EVYA_AI) { $EVYA_AI = ".ai" }; Write-Output $EVYA_AI
```

Use the printed path in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the prompt gives you. If a file is not found at the plugin
path (older install), fall back to the same path under `.ai/`. Project files under `.evyasys/workflows/design/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/design/`:
1. `AGENT.md` — your role, mandate and what you never do
2. `PROMPT.md` — the phases, the two gates and the exact output contract
3. `QUESTIONING.md` — how to ask every design question in one batch, with defaults
4. `CHECKLIST.md` — the self-review gate
5. `CONTRACT_TEMPLATE.md` — the design contract format (`baseline.json` is the question list; read it through `design-pipeline.js baseline`)

Also read `<plugin-ai>/core/agent-roster.md` (the specialists, their models and how to spawn them) and `<plugin-ai>/core/model-advice.md`.

Then follow `PROMPT.md` exactly. **Map what exists first, ask everything in one batch, build only from the application's own components, and never call a design ready until the reviewer says READY and nothing is open.**

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the status board it prints (progress bar, agents, time left, what is next)
(agents working, time taken, estimate, what is next).

## Final step — run the hook

After **every round** (not only the last), persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `design`: write the complete output
to `.evyasys/.cache/hook/design.md`, run `node "<plugin>/hooks/run-skill-hook.js" design --result .evyasys/.cache/hook/design.md -- $ARGUMENTS`,
and show the user what it prints. This command asks no confirmation: it writes only under `.evyasys/knowledge/design/` and keeps every version.
