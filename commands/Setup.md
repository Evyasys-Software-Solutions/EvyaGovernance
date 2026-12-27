---
description: Configure Evyasys for this project — choose PM tool (Local / Azure DevOps / JIRA / GitHub Projects) and notification channel (None / Teams / Slack / WhatsApp / Email), then collect and validate credentials. Also asks your role and whether the project uses Git (optional); if so it detects branches, naming and commit style, and sets up a guard that stops any commit, push or merge straight into main / release / develop (Claude hook + git hooks + optional server-side protection), the pull-request settings /evyasys:Build uses, and optional checks and follow-up on the Git server (does it build, who gets the story after a merge). Shows what is set, asks only what is missing and explains every question. Safe to re-run to update config or rotate secrets.
allowed-tools: Read, Write, Edit, Glob, Grep, Bash, PowerShell
argument-hint: "[board | messages | git | pull-requests | release | you | status]"
skill: evyasys-setup
---

You are running **/evyasys:Setup $ARGUMENTS**.

With one of `board`, `messages`, `git`, `pull-requests`, `release` or `you`, set up only that part (`PROMPT.md`, Step 1); with `status`, only show the settings; without an argument, everything that is still open.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Setup`, show its output exactly and stop — load nothing, write nothing, send nothing.

## Step 0 — Load the workflow  ⛔ HARD GATE

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

Use `<plugin-ai>` in place of `.ai` for every workflow file read below. If a file is not found at the plugin path (older install), fall back to the same path under `.ai/`. Then read both files:

1. `<plugin-ai>/workflows/setup/AGENT.md` — your agent role and rules
2. `<plugin-ai>/workflows/setup/PROMPT.md` — the full step-by-step wizard

**Do not ask any questions, do not read project files, and do not take any action until you have loaded both files.**

---

Once you have read both files, follow the PROMPT.md wizard exactly — one group of questions at a time — and at the end output the `<!-- EVYACONFIG { ... } -->` block exactly as the PROMPT.md instructs.

## Final step — run the hook

Nothing is saved until the hook has run. Follow `<plugin-ai>/core/run-the-hook.md` with skill `setup`: **the output holds credentials, so never write it to a file** — pipe the `EVYACONFIG` block to the runner on standard input:
`node "<plugin>/hooks/run-skill-hook.js" setup --result -` (Bash: a `<<'EVYA_EOF'` here-document; PowerShell: an `@'…'@` here-string piped to `node`). It asks no confirmation, except for the few things that reach further (Git step): pointing CLAUDE.md / AGENTS.md to the Git page, applying GitHub branch protection, adding the delivery automation, adding the checks for pull requests, and making the build check required. Each of these exits 3 with the question. Ask the user, then run the **same command again, piping the same block again**, with `--answers yes` (or `no`; all answers so far, separated by commas) — standard input is empty on a re-run unless you pipe it. In PowerShell 5.1 set `$OutputEncoding = [Text.UTF8Encoding]::new($false)` first so non-ASCII characters survive. Show the user what it prints.
