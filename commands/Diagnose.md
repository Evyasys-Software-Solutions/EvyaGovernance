---
description: Run a 20-point health check across the plugin install, project config, PM/notification reachability, docs freshness, board consistency, and git state. Read-only — never changes state. Reports each check as PASS/WARN/FAIL/SKIP with an actionable fix. Target under 15 seconds end-to-end. Use before demos, after a plugin update, or when a command is behaving unexpectedly.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell
argument-hint: (no arguments)
skill: evyasys-diagnose
---

You are running **/evyasys:Diagnose**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Diagnose`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Then load these files from `<plugin-ai>/workflows/diagnose/` (fall back to `.ai/workflows/diagnose/` if not found at the plugin path):
1. `AGENT.md` — the diagnostician role
2. `PROMPT.md` — the 21 checks
3. `CHECKLIST.md` — the self-review

Follow `PROMPT.md` exactly. Run every check in parallel where possible. Emit the human-readable report and the structured `<!-- EVYADIAGNOSE ... -->` tail.

## Final step — run the hook

Nothing is saved until the hook has run. Follow `<plugin-ai>/core/run-the-hook.md` with skill `diagnose`: write the report and its `EVYADIAGNOSE` tail to `.evyasys/.cache/hook/diagnose.md` and run `node "<plugin>/hooks/run-skill-hook.js" diagnose --result .evyasys/.cache/hook/diagnose.md --delete-result -- $ARGUMENTS`. Show the user what it prints.
