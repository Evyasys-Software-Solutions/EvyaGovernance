# Git workflow — from an idea to live

How a change travels, who does what, and how to look after the automatic part. Plain language; no Git knowledge needed for the first half.

## The way of a change

| Step | Who | What happens |
|---|---|---|
| 0. Story | `/evyasys:Plan`, after `/evyasys:Design` when the idea needs screens | The idea becomes a story with a number, for example EVYA-1042. No story means nothing to start yet |
| 1. Start | You say "start EVYA-1042" | A branch (a separate copy to work on) is created for the story, after you agree. Then you are asked whether to build it now |
| 2. Save | You say "save my work" | Your files are stored and sent to the server; a draft pull request (a request to take over your work) is opened; the story becomes *In Progress* and is linked to your work. The first time, the team gets one message |
| 3. Prove | `/evyasys:Build` | Tests, reviews and checks run. Only when they pass is the pull request marked ready; the story becomes *In Review* (with the automation) or *Ready for QA* (without) |
| 3b. Build check (optional) | The server | It tries whether the project still builds with this change and shows the result on the pull request |
| 4. Merge for testing | **A person** on GitHub / Azure | The work goes into the integration branch, for example `develop` |
| 5. Test | The tester, `/evyasys:Qa` | The story is tested and signed off |
| 6. Merge to live | **A person** on GitHub / Azure | The integration branch goes into the live branch, for example `main` |

The design, the plan and the test results can be saved the same way ("save"): on the branch you are on, or on one of their own when you are on a shared branch such as `develop` or `main`. A design is offered for saving when you say "this is final"; the team is told once, and `/evyasys:Plan` can use it whenever you like. Earlier tries of a mockup are never shared. Before your first start, save or build you are asked how your team uses Git, or to sign in for pull requests, if that is missing. You may say no: the work goes on without it, and you are not asked again until you run `/evyasys:Setup`.

Evyasys never merges, never approves, and never sends anything straight into a protected branch. A hotfix starts from the live branch, goes back into it, and must then be brought into the integration branch too; the card reminds you.

A project with only one main branch has steps 0 to 5. A merge there counts as "merged for testing". If it reaches your users at once, say so in `/evyasys:Setup git` (`main_is_live`): then it counts as live, with a release note.

## Your project's rules on one page

Setup writes `.evyasys/GIT_WORKFLOW.md`: which branches are protected, how branches and commits are named, what happens on the board. It is made from your settings and follows them when they change (`/evyasys:Setup git`, or the next `/evyasys:Docs`). Write your team's own agreements under "Team notes"; they stay. Setup also asks whether `CLAUDE.md` and `AGENTS.md` may point to the page, so every AI tool follows the same rules.

If Setup protects the branches on GitHub for you, rules that are already set there, such as required checks, stay.

## The build check before a merge (optional)

Setup offers it when it finds a build command (or a type check) in your project. The server then runs it for every pull request and shows **Evyasys build**: green or red. It only reads the code, has no secret, and stops nobody.

- **GitHub:** nothing more to do once the file is merged. **Azure Repos:** choose the pipeline once under *Branch policies → Build validation*, as "Optional"; the steps are shown to you.
- **Red although it builds on your computer?** The server usually lacks a private package source or a setting. Name the right commands as `build` and `install` in `.evyasys/checks.json` and run `/evyasys:Setup git`, or edit the workflow file yourself; it is then left alone.
- **Make it required** once it has been green: run `/evyasys:Setup git` on GitHub, it offers that and asks first. On Azure Repos change "Optional" to "Required". From then on a change that does not build cannot be merged. We never do it earlier, because a check that does not work would stop every merge.
- **Merge queue on GitHub?** The check runs there too, so the queue does not wait for it in vain.
- **Switch it off**, in this order: say so in `/evyasys:Setup git`; if the check was required, remove the rule (GitHub: *Settings → Rules → Rulesets* → "Evyasys checks"; Azure Repos: *Branch policies → Build validation*); then delete `.github/workflows/evyasys-pr-checks.yml` (on Azure the pipeline, then `.evyasys/pipelines/pr-checks.yml`). With the file gone first, a required check never reports and no pull request can be merged.

## The automatic part (optional)

Without it, somebody updates the board and tells the team after a merge. With it, the server does:

| After a merge into | The story becomes | It is given to | The team gets | Also |
|---|---|---|---|---|
| the integration branch | *Ready for QA* | the tester | a "Merged for testing" card | |
| the live branch | *Done* | the owner | a "Live" card with what is new in each story | a release note: a pre-release on GitHub, a file attached to the run on Azure |

A story that is already further stays where it is. A second run repeats nothing: one comment on the pull request remembers what is done. Please leave that comment there.

### Switch it on

1. Run `/evyasys:Setup` and say yes to the delivery automation. It asks before it writes any file.
2. Save the new files and merge them through a pull request, as usual.
3. Follow the steps Setup shows, one at a time. To see them again at any time, say "show me the server steps". Setup does not repeat them when nothing changed.

Secrets (the board's token, the address of the team channel) are typed **by you**, on the server or in your own terminal. Never paste them into a chat or a file.

| You use | Secrets |
|---|---|
| Azure DevOps board | `AZURE_PAT` — not needed when the code is on Azure Repos in the same organisation |
| Jira | `JIRA_EMAIL`, `JIRA_API_TOKEN` |
| GitHub Issues | none |
| Teams · Slack · WhatsApp | `TEAMS_WEBHOOK` · `SLACK_WEBHOOK` · `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` |
| Email | not sent from the server |

On GitHub, put the secrets into the environment `evyasys-delivery` and limit it to your two branches. Then nobody can read them from another branch.

### Settings

In `.evyasys/project.yaml` under `git:`; change them with `/evyasys:Setup git`. These are the ones for the server; all of them are explained in [Settings and what they mean](CONFIGURATION.md#settings-and-what-they-mean).

| Setting | Meaning |
|---|---|
| `automation` | `github`, `azure` or `off`. `off` stops everything at once |
| `base_branch`, `production_branch` | the integration branch and the live branch |
| `main_is_live` | only with one branch for both: `true` when a merge into it reaches your users at once (default `false`) |
| `pr_checks` | `true`: the server checks that every pull request builds |
| `aikido_scan` | `true`: Aikido's scanner in the pipeline (see below) |
| `state_after_dev_merge`, `state_after_main_merge` | the two board states |
| `qa_assignee`, `owner` | who gets the story. These are visible to everybody who can see the code; to avoid that, set `EVYASYS_QA_ASSIGNEE` and `EVYASYS_OWNER` on the server, which also win |

## Looking after it

- **The protection covers every branch**, also older ones that do not have our files: Git runs a copy inside the repository's own `.git/evyasys/` folder. Projects set up earlier get it with one run of `/evyasys:Setup git`; so do projects whose folder was moved or renamed, because Git remembers the full path. A new clone needs Setup once as well.
- **The shared copy of the protection** is a small file, `.claude/hooks/evyasys-git-guard.cjs`. Projects set up earlier have it as `.js`, which cannot run when the project's `package.json` says `"type": "module"`: every save then fails. Run `/evyasys:Setup` once; it replaces the file. A message at the start of a session tells you when that is needed.
- **After an Evyasys update** run `/evyasys:Setup`. It renews the copied scripts if they changed. `/evyasys:Diagnose` tells you when that is due.
- **You renamed a branch, or changed the board or channel?** Run `/evyasys:Setup`, so the workflow knows.
- **You want to change the workflow file** (for example your own build machine): do so. Evyasys then leaves it alone and says so. To get the original back, delete it and run Setup.
- **Do not edit `.evyasys/automation/scripts/`** — Setup replaces it.
- **A token expired:** create a new one and type it in the same place. Then re-run the last run on the server.
- **Protect the files.** They decide what runs with your secrets. If you use a `CODEOWNERS` file, add `.evyasys/automation/`, `.evyasys/pipelines/` and `.github/workflows/`, so changes need the right reviewer.
- **Switch it off:** `/evyasys:Setup` → automation off. The files stay and do nothing; delete `.evyasys/automation/` and the workflow file if you like.

## When something does not happen

Open the run: GitHub → *Actions* → *Evyasys delivery*; Azure → *Pipelines*. It never turns red because something optional is missing; it says so in one line.

| The line says | Do this |
|---|---|
| the secret … is not set | Type it in (see above), then re-run |
| did not come from a pull request | Nothing. Somebody sent the change directly |
| delivers no story | The saved work names no story. Start tasks with "start EVYA-…" and save with "save my work". When merging as one commit ("squash"), stories are still found through the pull request |
| Not a story of this project | The story is not in `.evyasys/.ado-map.json` on that branch. Plan it, and save the plan |
| is not on the board | Publish it with `/evyasys:Plan` |
| Nobody is set as … | Set the tester or owner, or leave it |
| is already further | Nothing. Somebody moved it by hand |
| could not be noted on the pull request (Azure) | Allow "Contribute to pull requests" for the build service |
| No security scan: the secret AIKIDO_API_KEY is not set | Nothing, or type the key in (see below) |
| there is no run at all | The files are not merged into that branch yet, or the pipeline was not created (Azure), or Actions are switched off (GitHub) |

## Optional: a security check by Aikido

If your team uses [Aikido](https://www.aikido.dev), connect it in Aikido's own dashboard. That is the way we recommend: no key, no file, and results on the pull request.

- **GitHub:** Aikido → Settings → Integrations → GitHub under *CI gating* → install the "Aikido PR Checks" app → select the repository → *Setup PR Scans*.
- **Azure Repos:** Aikido → Integrations → *PR Quality Gating* → Azure DevOps, and follow [Aikido's guide](https://www.aikido.dev/docs/pr-and-release-gating/azure-pipelines-ci-pr-gating-via-aikido-dashboard-with-a-personal-access-token).

Start with "Always Pass": it reports without holding anything up. When it has checked a pull request, the card shows the result. A missing or unfinished check never stops the delivery.

**In the pipeline instead.** For teams with an Aikido account for *local scanning* that want the scan to run on their own build server: say so in `/evyasys:Setup git` (`aikido_scan`). Setup writes one more workflow, `.github/workflows/evyasys-aikido.yml` or `.evyasys/pipelines/aikido.yml`, and shows where you type the key `AIKIDO_API_KEY`. Without the key, and for pull requests from a fork, it skips itself with one line. It turns red only for *new critical* problems, and it is never made required by us. If your team did, take it out of that rule before you delete the file.

> This workflow follows [Aikido's documentation](https://help.aikido.dev/code-scanning/local-code-scanning/github-action-setup-for-local-code-scanning.md), but we have not run it against a live Aikido account. Try it on one pull request first.
