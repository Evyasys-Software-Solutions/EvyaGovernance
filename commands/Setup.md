---
description: Configure Evyasys for this project — choose PM tool (Local / Azure DevOps / JIRA / GitHub Projects) and notification channel (None / Teams / Slack / WhatsApp / Email), then collect and validate credentials. Also sets up Git: a guard that stops any commit, push or merge straight into main / release / develop (Claude hook + git hooks + optional server-side protection), and the pull-request settings /evyasys:Build uses. Safe to re-run to update config or rotate secrets.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell
skill: evyasys-setup
---

You are running **/evyasys:Setup**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `D=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); node "${D:-.ai}/../scripts/lib/command-help.js" Setup`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load the workflow  ⛔ HARD GATE

**First — find the plugin's installed workflow directory** (do this before any file read):

macOS / Linux — run via **Bash**:
```bash
EVYA_AI=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); [ -z "$EVYA_AI" ] && EVYA_AI=".ai"; echo "$EVYA_AI"
```
Windows — run via **PowerShell**:
```powershell
$EVYA_AI = (Get-ChildItem "$env:USERPROFILE\.claude\plugins" -Recurse -Directory -Filter ".ai" -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like '*EvyaGovernance*' } | Select-Object -First 1 -ExpandProperty FullName); if (-not $EVYA_AI) { $EVYA_AI = ".ai" }; Write-Output $EVYA_AI
```

Use the printed path in place of `.ai` for every workflow file read below. If a file is not found at the plugin path (older install), fall back to the same path under `.ai/`. Then read both files:

1. `<plugin-ai>/workflows/setup/AGENT.md` — your agent role and rules
2. `<plugin-ai>/workflows/setup/PROMPT.md` — the full step-by-step wizard

**Do not ask any questions, do not read project files, and do not take any action until you have loaded both files.**

---

Once you have read both files, follow the PROMPT.md wizard exactly — one question at a time — and at the end output the `<!-- EVYACONFIG { ... } -->` block exactly as the PROMPT.md instructs.

## Final step — run the hook

Nothing is saved until the hook has run. Follow `<plugin-ai>/core/run-the-hook.md` with skill `setup`: **the output holds credentials, so never write it to a file** — pipe the `EVYACONFIG` block to the runner on standard input:
`node "<plugin>/hooks/run-skill-hook.js" setup --result -` (Bash: a `<<'EVYA_EOF'` here-document; PowerShell: an `@'…'@` here-string piped to `node`). It asks no confirmation, except one: applying GitHub branch protection (Git step) exits 3 with the question. Ask the user, then run the **same command again, piping the same block again**, with `--answers yes` (or `no`) — standard input is empty on a re-run unless you pipe it. In PowerShell 5.1 set `$OutputEncoding = [Text.UTF8Encoding]::new($false)` first so non-ASCII characters survive. Show the user what it prints.
