---
description: Build and maintain the project's whole documentation layer in one command (replaces TrainDocs and CreateFunctionalDocs) — core quality-gate documents, one-concern rule files with ✅/❌ examples, per-stage digests with machine-checked claims, architecture and project boundaries, module knowledge with the rules that must not break, a module registry and per-project version documents — all under .evyasys/. It then wires everything into Claude Code (a managed block in CLAUDE.md, path-scoped .claude/rules, .claude/skills) so no document is skipped, and a health check proves the documents are well-formed, linked, still true and loaded. Modes: --learn, --update, --retrain, --modules, --check.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: "[--learn | --update [path…] | --retrain | --modules [Name…] | --check]"
skill: evyasys-docs
---

You are running **/evyasys:Docs $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `D=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); node "${D:-.ai}/../scripts/lib/command-help.js" Docs`, show its output exactly and stop — load nothing, write nothing, send nothing.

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

Use the printed path in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the prompt gives you
(`$EVYA_AI/../scripts/lib/…`). If a file is not found at the plugin path (older install), fall back to the same path under `.ai/`.
Project files under `.evyasys/workflows/docs/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/docs/`:
1. `AGENT.md` — your role, the document layers, what you never do
2. `PROMPT.md` — modes, scan phases, the nine generation phases and the output contract
3. `SCHEMA.md` — the exact manifest and block formats the hook accepts
4. `CHECKLIST.md` — the self-review gate
5. `QUESTIONING.md` — when and how to ask

Templates, loaded when you reach the phase that needs them: `DOC_MANIFEST.md` (core documents), `RULE_TEMPLATE.md`, `DIGEST_TEMPLATE.md`,
`BOUNDARIES_TEMPLATE.md`, `MODULE_TEMPLATE.md`, `KB_MODULE_DOCS_TEMPLATE.md`.

Then follow `PROMPT.md` exactly. **Run `docs-versions.js scan` for the project inventory instead of hand-reading manifests; measure every number you state and
record it in `CLAIMS.tsv`; never write the generated files (INDEX, README indexes, versions, registry); only ever add detail to an existing document.**

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the footer it prints
(agents working, time taken, estimate, what is next).

## Final step — run the hook

When the workflow ends, persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `docs`: write the complete output
to `.evyasys/.cache/hook/docs.md`, run `node "<plugin>/hooks/run-skill-hook.js" docs --result .evyasys/.cache/hook/docs.md -- $ARGUMENTS`,
and ask the user each confirmation it prints, re-running with `--answers` until it exits 0. Nothing is saved, confirmed or sent until the hook has run.
