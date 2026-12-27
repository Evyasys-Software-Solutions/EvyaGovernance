---
description: Design before you plan — maps the existing application, reads the real theme and components from the code, asks only the real choices up front (about eight at most, each with a suggestion), then builds a design contract and a clickable mockup made only from your application's own components and tokens, and iterates with you until you say it is final. Multi-agent: app mapper, workflow designer, UI designer, independent consistency reviewer. Every try is kept while you iterate; only the final version stays in the project. It makes the design only: no stories, no tasks, nothing on the board. When it is complete it suggests the next step. Plan, Build and Qa then work from the contract. Accepts a feature description, a module, a story ID or an existing design ID.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: <feature or module> | <design-id>  [--types list,form,detail,workflow,report,dashboard]
skill: evyasys-design
---

You are running **/evyasys:Design $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Design`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the prompt gives you. If a file is not found at the plugin
path (older install), fall back to the same path under `.ai/`. Project files under `.evyasys/workflows/design/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/design/`:
1. `AGENT.md` — your role, mandate and what you never do
2. `PROMPT.md` — the phases, the two gates and the exact output contract
3. `QUESTIONING.md` — how to ask only the real choices, in one batch, with suggestions
4. `CHECKLIST.md` — the self-review gate
5. `CONTRACT_TEMPLATE.md` — the design contract format (`baseline.json` is the question list; read it through `design-pipeline.js baseline`)

Also read `<plugin-ai>/core/agent-roster.md` (the specialists, their models and how to spawn them) and `<plugin-ai>/core/model-advice.md`.

Then follow `PROMPT.md` exactly. **Map what exists first, ask everything in one batch, build only from the application's own components, never call a design ready until the reviewer says READY and nothing is open, and never go beyond the design: no story, no task, no board, no other command.**

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the status board it prints (progress bar, agents, time left, what is next)
(agents working, time taken, estimate, what is next).

## Final step — run the hook

After **every round** (not only the last), persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `design`: write the complete output
to `.evyasys/.cache/hook/design.md`, run `node "<plugin>/hooks/run-skill-hook.js" design --result .evyasys/.cache/hook/design.md -- $ARGUMENTS`,
and show the user what it prints. Writing the design asks no confirmation: it stays in the project folder. When the design is ready the hook asks, as far as they apply: is this the final version, save it for the team (exit 3 each time: ask the user, then re-run with all answers so far in `--answers`). When it says the design is complete, pass on its suggested next step in plain words and **stop**; do not run it.
