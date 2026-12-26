---
description: Development in one command, ending in a pull request — asks every technical question once up front, writes the code module by module (reusing shared parts) and (if you opt in) unit tests only — frontend and backend separately; integration and E2E are written and run by /evyasys:Qa — reviews it as an independent reviewer plus a security reviewer whose critical and high findings are fixed, keeps the module knowledge documents up to date by itself, then runs the project's real format/lint/type-check/build/test commands and finishes with recorded evidence. Asks up front whether to write and run unit tests. The hook re-derives the verdict from the evidence, so a claimed success cannot outrun failing, missing or stale checks. Sets In Progress at approval and Ready for QA at the end. When Setup configured git, a story whose full test run is green and whose delivery report is complete (deployment notes, regression, risks, skipped / not done) is pushed on its feature branch and opened as a pull request — the report goes on the story as a comment and the story and tasks move; otherwise no PR is raised and you are told what to fix. An independent reviewer pass runs automatically and its findings go on the PR and the story. main / release / develop are never written to and nothing is merged for you. Without git configured: no git by default; opt-in `--commit` makes a local commit (never pushed). Accepts one or more story IDs, an epic ID, or a mix.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell, Task
argument-hint: <StoryID> [StoryID ...] | <EpicID>  [--tests | --no-tests] [--commit] [--no-pr]
skill: evyasys-build
---

You are running **/evyasys:Build $ARGUMENTS**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Build`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load workflow

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below, and as `$EVYA_AI` in the script commands the
prompt gives you (`$EVYA_AI/../scripts/lib/…`). If a file is not found at the plugin path (older install), fall back to the
same path under `.ai/`. Project files under `.evyasys/workflows/build/` override same-named plugin files.

Load these from `<plugin-ai>/workflows/build/`:
1. `AGENT.md` — your role, mandate, test-writing standard and non-negotiables
2. `PROMPT.md` — the phased workflow, the gates and the exact output contract
3. `CHECKLIST.md` — the self-review checklist
4. `QUESTIONING.md` — Gate 1, including the unit-test question

The templates (`DEVSUMMARY_TEMPLATE.md` here; brainstorm, review and test-plan templates from this pack and the Qa pack) are loaded in Phase 0 of the prompt.

Then follow `PROMPT.md` exactly. **Never claim a check passed unless `project-checks.js` reported it for the code as it is now** —
the hook compares a fingerprint of the changed files and will downgrade any claim the evidence does not support.

## Progress — show the whole picture

Follow `<plugin-ai>/core/progress-footer.md`: start the run status after Step 0, update it at every phase and around every specialist, and end every message with the footer it prints
(agents working, time taken, estimate, what is next).

## Final step — run the hook

When the workflow ends, persist the result by following `<plugin-ai>/core/run-the-hook.md` with skill `build`: write the complete output
to `.evyasys/.cache/hook/build.md`, run `node "<plugin>/hooks/run-skill-hook.js" build --result .evyasys/.cache/hook/build.md -- $ARGUMENTS`,
and ask the user each confirmation it prints, re-running with `--answers` until it exits 0. Nothing is saved, confirmed or sent until the hook has run.
