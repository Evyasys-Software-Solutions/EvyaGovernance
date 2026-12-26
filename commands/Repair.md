---
description: Repair a broken Evyasys plugin installation — clears the plugin cache and shows the full reinstall commands. Run this when commands are missing or broken and /evyasys:Update did not fix it. Project config, credentials, docs, and board artefacts are never touched.
allowed-tools: Read
skill: evyasys-repair
---

You are running **/evyasys:Repair**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Repair`, show its output exactly and stop — load nothing, write nothing, send nothing.

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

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
