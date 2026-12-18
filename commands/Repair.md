---
description: Repair a broken Evyasys plugin installation — clears the plugin cache and shows the full reinstall commands. Run this when commands are missing or broken and /evyasys:Update did not fix it. Project config, credentials, docs, and board artefacts are never touched.
allowed-tools: Read
skill: evyasys-repair
---

You are running **/evyasys:Repair**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `D=$(find "$HOME/.claude/plugins" -maxdepth 6 -type d -name ".ai" 2>/dev/null | grep -i "EvyaGovernance" | head -1); node "${D:-.ai}/../scripts/lib/command-help.js" Repair`, show its output exactly and stop — load nothing, write nothing, send nothing.

1. Tell the user clearly what will happen:
   - Plugin cache (`~/.claude/plugins/cache/EvyaGovernance`) will be cleared
   - Marketplace source (`~/.claude/plugins/marketplaces/EvyaGovernance`) will be cleared
   - The evyasys plugin entry will be removed from Claude Code settings files so reinstall works cleanly
   - After cleanup, you will be shown 4 commands for a complete fresh reinstall
   - `.evyasys/` docs, board artefacts, `project.yaml`, `~/.evyasys/credentials`, and memory are **never touched** — only plugin code is removed

2. Ask the user to confirm before proceeding.

3. On confirmation, output **exactly** this block and nothing else after it:

<!-- EVYAREPAIR confirmed -->

## Final step — run the hook

Nothing is saved until the hook has run. Follow `<plugin-ai>/core/run-the-hook.md` with skill `repair`: write the output to `.evyasys/.cache/hook/repair.md` and run `node "<plugin>/hooks/run-skill-hook.js" repair --result .evyasys/.cache/hook/repair.md --delete-result -- $ARGUMENTS`. Show the user what it prints.
