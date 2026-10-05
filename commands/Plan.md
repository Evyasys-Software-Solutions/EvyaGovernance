---
description: End-to-end planning in one command — decides whether to attach to an existing epic or create a new one (reading the live board once), plans and drafts multiple stories, then writes expert-level tasks per story (architecture, DB schema, API contract, FE design, security, performance, failure modes) grounded in the real code. Five gates — epic decision, story plan, story drafts, task drafts, publish. A deterministic quality gate rejects incomplete plans; publishing to the PM tool is idempotent (re-runs update, never duplicate). Builds a project knowledge base in .evyasys/knowledge/.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: "[path to reference document]"
skill: evyasys-plan
---

You are running **/evyasys:Plan $ARGUMENTS**.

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

Use the printed path in place of `.ai` for every workflow file read below. If a file is not found at the
plugin path (older install), fall back to the same path under `.ai/`. Project files under
`.evyasys/workflows/plan/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/plan/`:
1. `AGENT.md` — your role, mandate and the five gates
2. `PROMPT.md` — the 8-phase workflow and the exact output contract
3. `CHECKLIST.md` — the self-review gate
4. `QUESTIONING.md` — when and how to ask

The templates (`EPIC_TEMPLATE.md`, `STORY_TEMPLATE.md`, `TASK_TEMPLATE.md`, `KB_TEMPLATE.md`) are loaded in Phase 0 of the prompt.

Then follow `PROMPT.md` exactly. **Run the board snapshot once, read each source file once, and never skip a gate** —
that discipline is what keeps the run fast and the plan correct.
