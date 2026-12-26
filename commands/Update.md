---
description: Update the Evyasys plugin and manage context compression — shows version diff, changelog highlights, asks for confirmation, then always asks about compression state. Project config, credentials, docs, and board artefacts are never touched.
allowed-tools: Read
skill: evyasys-update
---

You are running **/evyasys:Update**.

**Help first.** If the arguments are `--help`, `-h` or `help`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/command-help.js" Update`, show its output exactly and stop — load nothing, write nothing, send nothing.

**Plugin folder:** `${CLAUDE_PLUGIN_ROOT}`

Claude Code fills in the folder of the version that is loaded. `<plugin>` is this path; `<plugin-ai>` and `$EVYA_AI` are this path + `/.ai`. Write the path out literally, in quotes, in every command (a shell variable does not last between calls). **Never search the disk for the plugin** — older versions stay in the cache.

Only if the line above still shows a dollar sign or is empty, ask Claude Code's install record (Bash or PowerShell) and use the printed path; on `PLUGIN_NOT_FOUND` stop and suggest `/evyasys:Repair`:
```
node -e "const f=require('fs'),p=require('path'),h=process.env.CLAUDE_CONFIG_DIR||p.join(require('os').homedir(),'.claude'),r=process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR||p.join(h,'plugins'),n=s=>p.resolve(s).toLowerCase()+p.sep;let d='';try{const a=Object.entries(JSON.parse(f.readFileSync(p.join(r,'installed_plugins.json'),'utf8')).plugins).filter(e=>e[0].startsWith('evyasys@')).flatMap(e=>e[1]).filter(e=>e.installPath&&f.existsSync(p.join(e.installPath,'.ai')));d=(a.filter(e=>e.projectPath&&n(process.cwd()).startsWith(n(e.projectPath))).sort((x,y)=>y.projectPath.length-x.projectPath.length)[0]||a.find(e=>e.scope==='user')||{}).installPath||''}catch{}console.log(d?d.split(p.sep).join('/'):'PLUGIN_NOT_FOUND')"
```

## Step 1 — Explain what will happen

Tell the user:
- The command checks your current plugin version against the latest on GitHub and shows what's new
- After confirming, you will also be asked about context compression (update / enable / disable / keep)
- Then the update steps are shown one at a time; each is checked before the next
- `.evyasys/` docs, board artefacts, `project.yaml`, and `~/.evyasys/credentials` are **never touched**
- If commands are still missing or broken after updating, run `/evyasys:Repair`

## Step 2 — Ask for plugin update confirmation

Ask the user to confirm they want to proceed with the plugin update before doing anything else.

**Stop here until the user confirms.**

## Step 3 — Check compression state and ask

Use the Read tool to read `~/.evyasys/settings.json` (ignore error if file does not exist).

Show the user their current compression status and ask one clear question:

**If `compress.enabled` is `true`:**
> **Context compression:** ✅ Enabled (v`{compress.version}`)
>
> What would you like to do?
> **(U) Update** — upgrade the compression engine to the latest version
> **(K) Keep** — leave it as-is
> **(D) Disable** — turn off compression

**If `compress.enabled` is `false`:**
> **Context compression:** ❌ Disabled
>
> **(E) Enable** — install and activate compression (requires Python 3.8+)
> **(K) Keep disabled** — leave it off

**If `~/.evyasys/settings.json` does not exist or has no `compress` key:**
> **Context compression:** ⚙️ Not configured on this machine
>
> **(E) Enable** — install and activate compression (requires Python 3.8+)
> **(S) Skip** — configure later via `/evyasys:Update`

Wait for the user's answer.

## Step 4 — Output markers

Output **exactly** these two lines and nothing else after them.

Choose the compress marker based on the Step 3 answer:

| User chose | Marker |
|---|---|
| Update / Enable | `<!-- EVYACOMPRESS update -->` |
| Disable | `<!-- EVYACOMPRESS disable -->` |
| Keep / Skip | `<!-- EVYACOMPRESS skip -->` |

```
<!-- EVYAUPDATE confirmed -->
<!-- EVYACOMPRESS update|disable|skip -->
```

## Final step — run the hook

Nothing is saved until the hook has run. Follow `<plugin-ai>/core/run-the-hook.md` with skill `update`: write the output to `.evyasys/.cache/hook/update.md` and run `node "<plugin>/hooks/run-skill-hook.js" update --result .evyasys/.cache/hook/update.md --delete-result -- $ARGUMENTS`. Show the user what it prints. If it asks to delete old version folders, ask the user and re-run with their answer.

## Guide the update, one step at a time

If the hook printed **Step N of 4**, show only that step. Never list the later steps. Each step ends with a hidden `next:` comment holding the exact command: when the user replies that it is done ("done", "next", "ok"), run that command, show its output exactly and wait again. It repeats a step that has not taken effect; if the user then says **continue**, run the same command with `--skip-check`. Step 2 is typed in a terminal, not in the Claude Code prompt. After step 4 there is nothing to wait for. If the user asks something else in between, answer it, then offer to continue.
