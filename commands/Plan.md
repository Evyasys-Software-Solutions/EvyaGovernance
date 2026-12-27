---
description: End-to-end planning in one command — decides whether to attach to an existing epic or create a new one (reading the live board once), plans and drafts multiple stories, then writes expert-level tasks per story (architecture, DB schema, API contract, FE design, security, performance, failure modes) grounded in the real code. Five gates — epic decision, story plan, story drafts, task drafts, publish. A deterministic quality gate rejects incomplete plans; publishing to the PM tool is idempotent (re-runs update, never duplicate). Builds a project knowledge base in .evyasys/knowledge/.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: '[path to reference document | requirement text | with design "<id>" | StoryID] [--quick]'
skill: evyasys-plan
---

You are running **/evyasys:Plan $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Plan`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below. If a file is not found at the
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

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the footer it prints
(agents working, time taken, estimate, what is next).

## Final step — run the hook

When the workflow ends, persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `plan`: write the complete output
to `.evyasys/.cache/hook/plan.md`, run `node "<plugin>/hooks/run-skill-hook.js" plan --result .evyasys/.cache/hook/plan.md -- $ARGUMENTS`,
and ask the user each confirmation it prints, re-running with `--answers` until it exits 0. Nothing is saved, confirmed or sent until the hook has run.
