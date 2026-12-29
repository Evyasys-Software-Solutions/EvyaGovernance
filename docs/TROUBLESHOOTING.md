# Evyasys — update, repair, troubleshooting and FAQ

> Short version: [README](../README.md).

## Update, repair and upgrade

**Update**
```
/evyasys:Update
```
It guides you one step at a time: run the step, reply **done**, and the next one appears. The last step is to quit and reopen Claude Code. Your project files, config and credentials are never touched.

**Repair** (commands missing or broken): `/evyasys:Repair`, then `/reload-plugins`, `/plugin marketplace add https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git`, `/plugin install evyasys@EvyaGovernance`, and reopen Claude Code. Only plugin code is removed; `.evyasys/`, config and credentials stay. `/evyasys:Diagnose` shows what is wrong.

**Upgrading from an older version?** Nothing to migrate — artefacts keep their names and places.

| Old command | Now |
|---|---|
| `CreateStory`, `CreateSubtask` | `/evyasys:Plan` |
| `StartDev`, `ReviewDev`, `FinishDev`, `Deliver` | `/evyasys:Build` |
| `StartQa`, `FinishQa`, `GenerateReleaseNote` | `/evyasys:Qa` (`signoff`, `release`) |
| `TrainDocs`, `CreateFunctionalDocs` | `/evyasys:Docs` |

If you overrode a workflow in `.evyasys/workflows/<old-name>/`, move it to `plan/`, `build/`, `qa/` or `docs/`. Full history: [CHANGELOG.md](CHANGELOG.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `claude` not found | Install Node.js 18+, then `npm install -g @anthropic-ai/claude-code` |
| Commands missing after install or update | Quit and reopen Claude Code, then `/reload-plugins`; still missing → `/evyasys:Repair` |
| Setup skips steps | A stale `.ai/` folder in your project shadows the plugin — delete it, re-run `/evyasys:Setup` |
| 401 / credentials not found / webhook missing | Run `/evyasys:Setup` and re-enter them |
| Nothing happened after a merge, or a part is missing | Open the run on the server: each missing part is one line. See [Git workflow guide](GIT_WORKFLOW.md#when-something-does-not-happen) |
| Wrong project loaded | Open Claude Code from inside the right project folder |
| Blocked: "[evyasys:git-guard] … protected branch" | By design — create a feature branch (`git switch -c feature/<name>`) and raise a pull request. Setup's own files take the same road |
| Build: "No pull request was raised" | Fix the numbered points it lists (usually a missing report section or a not-green full test run) and run Build again — nothing was changed on the board |
| `require is not defined` on every `git commit` | The older protection file cannot run in a project with `"type": "module"`. Run `/evyasys:Setup` once; it replaces it |
| A command no longer offers the board, messages or pull requests | You said no to it in this project. `/evyasys:Setup status` lists it as skipped; `/evyasys:Setup board` (or `messages`, `git`, `pull-requests`) switches it back on |
| "Evyasys build" is red on every pull request | The server lacks something your computers have (a package source, a setting). Edit `.github/workflows/evyasys-pr-checks.yml`, or name the right `build` / `install` in `.evyasys/checks.json` and run `/evyasys:Setup git`. It stops nobody unless you made it required |
| Design: earlier tries are missing for a colleague | Only the current mockup is shared. Tries are in `rounds/` on the computer they were made on, until the design is final |
| Design: "not shown which of the project's own colours …" | The mockup must name the project files it follows. Ask: "match our theme and components and list what you matched" |
| Build: "the protected-branch guard is not fully in place" | Run `/evyasys:Setup` (Git step) to repair it |
| "Your work is saved on this computer, but not on the server yet" | Nothing is lost. Sign in to your Git server or get back online, then say "save" again. If the server has newer changes of the same work, a developer has to bring both together — Evyasys never overwrites them |
| "… the pull request could not be opened" | The work is on the server. Check the token (GitHub: `gh auth login` or a token with "repo"; Azure Repos: a PAT with *Code: Read & write*), then say "save" again |
| "The branch could not be linked in Azure DevOps" | The PAT also needs *Code: Read*. The save itself is complete |
| "This folder is not connected to Git" | Fine if that is intended — everything else works. Otherwise open Claude Code from inside your repository |
| "I stopped: … switching would have overwritten yours" | Nothing was changed. Save or move the named files, then try again |
| "Both your copy and the one on the server have new changes" | Nothing was combined. Ask a developer to bring the two together |
| Setup warns that a webhook is in `project.yaml` | It still works, but anyone who can read the repository can post to your channel. Create a new webhook, enter it in Setup (stored encrypted), delete the old `webhook:` line |
| Build: a check "was never run" / "passed on different code" | Something changed after the checks ran; run them again after your last edit |
| Build finds no checks | Add a `test`/`lint`/`build` script, or describe your commands in `.evyasys/checks.json` |
| Plan: "an ID was taken on the board" | A teammate used it meanwhile — re-run `/evyasys:Plan` (fresh IDs from the live board) |
| Qa: a write was refused | The environment is production or not registered as writable — by design; register a dev/test environment |
| Docs: health check fails | `/evyasys:Docs --update` for the files it names |
| Docs: "your text stays in …. My version, to compare: …" | You and the new version changed the same part. Yours is kept. Open the named file, take over what you like, and delete it afterwards if you wish |
| "… was left alone" because its marker lines are incomplete | A line `<!-- EVYASYS:… -->` was removed or doubled. Delete the ones that are left together with the old Evyasys text between them, keep your own text, and run the command again |
| "… is a file of your own, so ours was not written" | Your file has a name we use. Rename yours and run `/evyasys:Docs --update` |
| Setup: "the rules it has now could not be read, so nothing was changed" | You need admin rights on the repository and a signed-in GitHub CLI (`gh auth login`). Or set the rules by hand with the steps shown |
| `python: command not found` | Optional — everything works without it |

## FAQ

**What is Evyasys?** An open-source Claude Code plugin that adds an AI delivery workflow — planning, development with verified checks, QA and release — to your existing board and chat tools.

**Does it work with Jira, GitHub or only Azure DevOps?** Azure DevOps, Jira and GitHub Projects are supported, plus a "local" mode that keeps everything in files.

**Do I have to run Docs, Architecture or Security after a change?** No. The documents that describe the changed code are brought up to date by themselves, also when you asked for the change in your own words. If a change goes against a written rule you are asked first. See [Documents that follow the code](COMMANDS.md#documents-that-follow-the-code).

**Will it change my board or message my team without asking?** No. Every board update, notification, bug and overwrite waits for your approval, and `EVYASYS_DRY_RUN=1` previews them.

**Can it harm production data?** No. QA never writes to production or unregistered environments — enforced in code, not just instructions.

**Does it replace my CI or test runner?** No. Build runs *your* lint, type-check, build and test commands and records the results.

**Where is my data stored?** In your repository under `.evyasys/` and in your own board; credentials are encrypted on your machine.

**Is it free?** Yes — MIT licensed.

## Updating to the latest version

**Step 1 — Run the update (inside Claude Code):**

```
/evyasys:Update
```

Confirm when prompted. The update command checks your installed version against the latest on GitHub, shows what's new from the changelog, then shows you the commands to complete the update.

Your `.evyasys/` docs, board artefacts, `project.yaml`, and credentials are **never touched**.

**Steps 2–4 — Run these in order (the second in a terminal, the others inside Claude Code):**

```
/plugin marketplace update EvyaGovernance
```
```
claude plugin update evyasys@EvyaGovernance
```
```
/reload-plugins
```

**Step 5 — Fully quit Claude Code and reopen it.**

All commands appear at the new version. Project config and credentials unchanged.

**Upgrading to 4.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- Removed: `CreateStory`, `CreateSubtask` → **`/evyasys:Plan`** · `StartDev`, `ReviewDev`, `FinishDev` → **`/evyasys:Build`**. Same artefacts, same
  names, same places, so existing epics, stories, `.ado-map.json` and `.evyasys/` keep working. Project overrides under
  `.evyasys/workflows/<old-name>/` are no longer read — move them to `plan/`, `build/` or `qa/`.
- Run `/evyasys:Diagnose` afterwards — it now expects 8 commands.

**Upgrading to 3.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- `/evyasys:StartQa` and `/evyasys:FinishQa` were merged into **`/evyasys:Qa`**. Stories keep their `_TestPlan.md` and
  `_ReleaseNotes.md` in the same place with the same names, so release compilation (now `/evyasys:Qa release`) and existing stories keep working.
  `StartQa EVYA-1042` → `Qa signoff EVYA-1042` (start) · `FinishQa EVYA-1042` → `Qa signoff EVYA-1042` (finish).
- New project folder, created only when you use `/evyasys:Qa`: `.evyasys/qa/` (commit the workbook, `environments.json` and the ledger;
  run logs are git-ignored because responses can contain real data) and, if you ask for them, `tests/e2e/qa/`.
- Run `/evyasys:Diagnose` afterwards — it now expects 15 commands.

**Upgrading from 1.x to 2.0**
- The update steps are exactly the same — nothing to migrate and nothing to reinstall.
- `/evyasys:Deliver` was replaced by **`/evyasys:Build`**. Stories already delivered keep their artefacts (`TechBrainstorm`,
  `DevSummary`, `CodeReview`, `TestPlan`) in the same place with the same names, so the QA command keeps working.
- New commands: **`/evyasys:Plan`** and **`/evyasys:Build`**. All other commands behave as before.
- New project folders appear only when you use the new commands: `.evyasys/knowledge/` (commit it) and `.evyasys/.cache/`
  (git-ignored automatically). Existing `.evyasys/.ado-map.json` entries are read as they are.
- Azure DevOps requests now retry on transient errors (rate limits, 5xx); creating a work item is never retried on 5xx, so duplicates are not possible.
- Check everything with `/evyasys:Diagnose` — it expects 8 commands from 4.0 (15 in 3.x, 16 in 2.x).

---

## About the two command forms

Typing `/evya` shows two forms for each command:

| Form | Example | Use |
|---|---|---|
| `/evyasys:Build` | namespaced command | ✅ Manual invocation |
| `/evyasys-build` | skill trigger | Auto-invokes in agentic context |

Both run the same workflow. Use `/evyasys:*` when triggering explicitly.

---

## License

MIT — see [LICENSE](LICENSE) for details.
