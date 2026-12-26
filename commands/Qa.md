---
description: All of QA in one command — builds and maintains the Excel QA workbook (strategy, every module's test cases, role matrix, data rules, findings, run history with when/where each case passed) for the whole application, chosen modules or one feature, derived from the code first and a URL second; runs the cases with a hard no-writes-on-production guard; groups failures into bug drafts you approve one by one; signs off stories (In QA → Done, release notes); audits UI/BE consistency; compiles branded PDF release notes from signed-off stories (`release`); and keeps Playwright specs in step on request. Shows CLI tables alongside the workbook. Replaces StartQa and FinishQa.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: "[plan|run|signoff|audit|release|guide] [modules | Module › Feature | StoryID… | EpicID] [--env <name>] [--url <url>] [--specs] [--layers unit,integration,e2e] [--screenshots on|failure|off]"
skill: evyasys-qa
---

You are running **/evyasys:Qa $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Qa`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the
prompt gives you (`$EVYA_AI/../scripts/lib/…`). If a file is not found at the plugin path (older install), fall back to the
same path under `.ai/`. Project files under `.evyasys/workflows/qa/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/qa/`:
1. `AGENT.md` — your role, mandate and what you never do
2. `PROMPT.md` — the nine steps, the HARD-GATE and the output contract
3. `PLAN_SCHEMA.md` — the exact manifest and block formats the hook accepts
4. `CHECKLIST.md` — the self-review gate
5. `QUESTIONING.md` — when and how to ask (mode, scope, source, environment, token variable name, Playwright)

The templates (`TEST_PLAN_TEMPLATE.md`, `RELEASE_NOTES_TEMPLATE.md`) are used in story mode.

**`release` mode only** — also load `RELEASE_AGENT.md`, `RELEASE_PROMPT.md`, `RELEASE_CHECKLIST.md` and `RELEASE_DOC_TEMPLATE.md`, and follow `RELEASE_PROMPT.md` instead of `PROMPT.md` (its output is one `<!-- EVYARELEASE {…} -->` block).

Then follow `PROMPT.md` exactly. **Never write to production. Never call an application API except through `qa-http.js`.
Plan from the code before touching any environment. Never file bugs yourself — the hook groups failures and the user approves each one.**

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the footer it prints
(agents working, time taken, estimate, what is next).

## Final step — run the hook

When the workflow ends, persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `qa`: write the complete output
to `.evyasys/.cache/hook/qa.md`, run `node "<plugin>/hooks/run-skill-hook.js" qa --result .evyasys/.cache/hook/qa.md -- $ARGUMENTS`,
and ask the user each confirmation it prints, re-running with `--answers` until it exits 0. Nothing is saved, confirmed or sent until the hook has run.
