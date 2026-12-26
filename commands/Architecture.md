---
description: Keep the project's architecture sound without failure — scans the existing structure (layers, modules, core and shared code, constants, enums, API paths, queries, theme, UI components), writes the architecture documents, and advises the structure and maintenance a client needs (core and generic services, generic methods used everywhere, module-wise layout, no hard-coded values, query optimisation, a themed UI). Where a project has no core structure it designs one; where it has one it follows it. The client's own decisions live in .evyasys/architecture/client/ and always win over ours in .evyasys/architecture/evyasys/. Missing fixes are proposed as stories for Plan. Modes: --scan, --advise, --init, --check.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: "[--scan | --advise | --init | --check]"
skill: evyasys-architecture
---

You are running **/evyasys:Architecture $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Architecture`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the prompt gives you. If a file is not found at the plugin path (older install), fall back to the same path under `.ai/`.
Project files under `.evyasys/workflows/architecture/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/architecture/`: `AGENT.md`, `PROMPT.md`, `CHECKLIST.md`, `QUESTIONING.md`; the template `ARCHITECTURE_TEMPLATE.md` when you write the first document.

Then follow `PROMPT.md` exactly. **The client's folder `.evyasys/architecture/client/` is always on top and is never written by you; scan with `arch-scan.js brief` instead of reading the repository.**

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around the architect, and end every message with the footer it prints.

## Final step — run the hook

Persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `architecture`: write the complete output
to `.evyasys/.cache/hook/architecture.md`, run `node "<plugin>/hooks/run-skill-hook.js" architecture --result .evyasys/.cache/hook/architecture.md --delete-result -- $ARGUMENTS`,
and ask the user each confirmation it prints, re-running with `--answers` until it exits 0. Nothing is saved until the hook has run.
