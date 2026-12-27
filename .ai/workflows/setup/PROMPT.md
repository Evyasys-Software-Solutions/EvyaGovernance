# Setup Workflow

Run once per project to configure Evyasys. Re-run at any time to change tools or update credentials.

---

## Only one part — `/evyasys:Setup <part>`

When a command found something missing, the person may set up just that (`<plugin-ai>/core/setup-needs.md`). Ask only what that part needs, show the short confirmation, output the block with `"only": "<part>"`, every other field `""` (empty keeps what is saved) and go back to the work that was interrupted. Never lead them into the rest.

| Part | Ask | Fields |
|---|---|---|
| `board` | Steps 1 and 1a. The tool is already chosen in `project.yaml` → only what is missing on this computer, usually the token | `pm_tool` and that tool's fields |
| `messages` | Steps 2 and 2a | `notification_tool` and that channel's fields |
| `git` | Step 3b: question 1 when no role is saved yet, then 2 to 4b. Ask even when `git.enabled` is `"false"`: they came to change it | `role`, `git_enabled`, `git_*` |
| `pull-requests` | GitHub: suggest `gh auth login` in their own terminal (nothing to paste here), or a token with the `repo` scope. Azure Repos: a token with "Code: Read & write" (plus "Work Items: Read & write" when the board is there too) | none after `gh auth login`, else `github_token` / `azure_pat` |

Without a part, run everything below. A full run also switches back on whatever the person had said no to earlier; say so in one line if `node "<plugin>/scripts/lib/setup-needs.js" declined` lists anything.

**Nothing here is compulsory.** Every question may be answered "skip" or "later": record what is known, leave the rest empty, finish. The command that needs it offers it again — so never fill in a default for a question that was skipped: `"local"` and `"none"` are answers ("only this folder", "no messages"), `""` is "not chosen".

---

## Step 0 — Check existing config

Read `.evyasys/project.yaml` from the current working directory (not the plugin folder).

- If `pm_tool` is already set, show it and ask: "Keep [tool] or change it?"
- If `notification_tool` is already set, do the same.
- Only ask for tool-specific details that are **missing** — never re-ask for values already saved.
- Show a clear "what I already know" summary before asking anything new.

If everything is already configured and credentials are present, confirm with the user and offer to update a specific section if they want to change something.

**First time in this project** (nothing saved yet) — ask once how much they want to decide:

> **Quick** (recommended, a few questions, I suggest the rest) · **Step by step** (every setting)

- **Quick** = Step 1 (board), Step 2 (messages), Step 3b with question 1, question 2, the one summary (3) and 4b. Leave out Step 3, Step 3a and question 4: their fields stay `""` and `compress_preference` stays `"keep"`. Say at the end, in one line, that `/evyasys:Setup` offers them later.
- "Your suggestions are fine" at any point accepts every remaining default; still ask for what cannot be guessed (the board's name, a token) and still show Step 4.
- Before a question that needs something they may not have at hand (a token, a webhook), say so and offer "later" first, so nobody gets stuck half-way.

---

## Step 1 — Project Management Tool

Ask:
> Which tool should Evyasys use to track your epics, stories, and tasks?

Present exactly these four options (one brief sentence each):

1. **Local folder only** — All artefacts stay in `.evyasys/board/`. No external connectivity, no credentials needed. Best for solo work or when the team manages tracking separately.
2. **Azure DevOps** — Syncs epics, stories, and tasks to an ADO board with hierarchy links and state transitions. Requires org name, project name, and a Personal Access Token.
3. **JIRA** — Creates issues in your JIRA Cloud project with Epic parent links and transitions. Requires your Atlassian domain, project key, email, and API token.
4. **GitHub Projects** — Creates GitHub Issues and adds them to a Projects v2 board. Requires repo owner, repo name, project number, and a personal access token.

Wait for the user's answer.

---

## Step 1a — PM tool credentials

**If the user chose Local folder only:** no credentials or validation needed — skip directly to Step 2.

**If a sign-in does not work**, show the `message` and ask: "**Try again · Leave it out for now** (recommended if you do not have it at hand) **· Save it unchecked**". *Leave it out* saves the choice of tool without the token: everything works in the project folder, and the first command that needs the board offers it again. *Save it unchecked* is for a computer that cannot reach the server; say that the first use will show whether it works.

For Azure DevOps, JIRA, or GitHub Projects, collect credentials then validate before continuing.

> **Finding the credential validator** (run once, then use `$VALIDATOR` in the commands below):
> ```bash
> # bash / macOS / Linux
> VALIDATOR="<plugin>/scripts/lib/credential-validator.js"; [ -f "$VALIDATOR" ] || echo "VALIDATOR_NOT_FOUND"
> ```
> ```powershell
> # Windows PowerShell
> $VALIDATOR = "<plugin>/scripts/lib/credential-validator.js"; if (-not (Test-Path $VALIDATOR)) { "VALIDATOR_NOT_FOUND" }
> ```
>
> **If the output is `VALIDATOR_NOT_FOUND` or `$VALIDATOR` is empty**, say once: "I cannot test the sign-in here (`/evyasys:Repair` would fix that); I will save it and we see at first use." Then go on without the checks.

**If Azure DevOps:**
- Ask: "Azure DevOps organisation name?" (e.g. `EvyaCorp`)
- Ask: "Azure DevOps project name?" (e.g. `CustomerPortal`)
- Ask: "Do you have a Personal Access Token?" — scope needed: Work Items Read & write, plus Code Read & write if the code is in Azure Repos (for pull requests). Generate at: `https://dev.azure.com/<org>/_usersSettings/tokens`. Collect the token — it will be saved encrypted.
- **→ Validate immediately:**
  ```
  node "$VALIDATOR" ado --org "<org>" --pat "<pat>"
  ```
  - `ok: true`  → Show the `message` field verbatim (e.g. "✅ Azure DevOps connected…") and continue.
  - `ok: false` → ask as in **If a sign-in does not work** (Step 1a).

**If JIRA:**
- Ask: "JIRA domain?" (e.g. `your-org.atlassian.net`)
- Ask: "JIRA project key?" (e.g. `PORTAL`)
- Ask: "Your Atlassian account email?"
- Ask: "JIRA API token?" — generate at `https://id.atlassian.com/manage-profile/security/api-tokens`. Saved encrypted.
- **→ Validate immediately:**
  ```
  node "$VALIDATOR" jira --domain "<domain>" --email "<email>" --token "<token>"
  ```
  - `ok: true`  → Show the `message` field and continue.
  - `ok: false` → ask as in **If a sign-in does not work** (Step 1a).

**If GitHub Projects:**
- Ask: "GitHub owner (user or org)?" (e.g. `acme-corp`)
- Ask: "Repository name?" (e.g. `customer-portal`)
- Ask: "GitHub Projects v2 project number?" (the number in the URL: `.../projects/N`)
- Ask: "GitHub personal access token?" — scopes needed: `repo`, `project`. Generate at `https://github.com/settings/tokens`. Saved encrypted.
- **→ Validate immediately:**
  ```
  node "$VALIDATOR" github --token "<token>"
  ```
  - `ok: true`  → Show the `message` field and continue.
  - `ok: false` → ask as in **If a sign-in does not work** (Step 1a).

---

## Step 2 — Notification Tool

Ask:
> Where should Evyasys send status updates when stories move through the pipeline?

Present exactly these five options:

1. **Not needed** — No notifications sent. The team tracks progress directly in the PM tool or `.evyasys/board/`. Choose this if you prefer no automated messaging.
2. **Microsoft Teams** — Sends a card to a Teams channel via an incoming webhook.
3. **Slack** — Posts a message to a Slack channel via an incoming webhook.
4. **WhatsApp** — Sends a WhatsApp message via Twilio.
5. **Email** — Sends an HTML email to a team address via SMTP (works with Gmail, Outlook, SendGrid, or any SMTP server).

Wait for the user's answer.

---

## Step 2a — Notification credentials

**If the user chose Not needed:** no credentials or validation needed — skip directly to Step 3.

For Teams, Slack, WhatsApp, or Email, collect credentials then validate before continuing.

> **Finding the credential validator** (only needed if you did not already locate it in Step 1a — e.g. user chose Local folder only for PM tool):
> ```bash
> # bash / macOS / Linux
> VALIDATOR="<plugin>/scripts/lib/credential-validator.js"; [ -f "$VALIDATOR" ] || echo "VALIDATOR_NOT_FOUND"
> ```
> ```powershell
> # Windows PowerShell
> $VALIDATOR = "<plugin>/scripts/lib/credential-validator.js"; if (-not (Test-Path $VALIDATOR)) { "VALIDATOR_NOT_FOUND" }
> ```

**If Teams:**
- Ask: "Teams incoming webhook URL for this project's channel?" — Teams channel → ··· → Connectors → Incoming Webhook → copy URL. The URL is a secret: it is stored encrypted on this computer, never in `project.yaml`.
- **→ Validate immediately** (this sends a one-time test card to the channel):
  ```
  node "$VALIDATOR" teams --webhook "<url>"
  ```
  - `ok: true`  → Show the `message` field. Tell the user: "A test card was posted to the channel — please confirm it appeared."
  - `ok: false` → Show the `message` field. Ask as in **If a sign-in does not work** (Step 1a).

**If Slack:**
- Ask: "Slack incoming webhook URL?" — create at `https://api.slack.com/messaging/webhooks`. The URL is a secret: it is stored encrypted on this computer, never in `project.yaml`.
- **→ Validate immediately** (this sends a one-time test message to the channel):
  ```
  node "$VALIDATOR" slack --webhook "<url>"
  ```
  - `ok: true`  → Show the `message` field. Tell the user: "A test message was posted to the channel — please confirm it appeared."
  - `ok: false` → Show the `message` field. Ask as in **If a sign-in does not work** (Step 1a).

**If WhatsApp:**
- Ask: "Twilio Account SID?" — from `https://console.twilio.com/`
- Ask: "Twilio Auth Token?" — saved encrypted.
- Ask: "WhatsApp sender number?" (e.g. `+14155238886` — from Twilio sandbox or approved number)
- Ask: "WhatsApp recipient number for the team?" (e.g. `+1234567890`) — goes into `project.yaml`.
- **→ Validate immediately:**
  ```
  node "$VALIDATOR" whatsapp --account-sid "<sid>" --auth-token "<token>"
  ```
  - `ok: true`  → Show the `message` field and continue.
  - `ok: false` → ask as in **If a sign-in does not work** (Step 1a).

**If Email:**
- Ask: "Recipient (To) address for notifications?" (team distribution list or individual — e.g. `dev-team@yourcompany.com`) — goes into `project.yaml`. This is the only required field for now.
- Say: "SMTP server details (host, port, username, password) will be collected the first time a notification is sent — or you can add them now. Would you like to configure SMTP now?"
  - **If yes:** Ask SMTP host, port (default 587), username (saved encrypted), password (saved encrypted), from address (defaults to username).
    - **→ Validate immediately:**
      ```
      node "$VALIDATOR" email --host "<host>" --port "<port>" --user "<user>" --password "<pass>"
      ```
      - `ok: true`  → Show the `message` field and continue.
      - `ok: false` → Show the `message` field. Ask as in **If a sign-in does not work** (Step 1a).
  - **If no / skip:** Save just the recipient. The system will prompt for SMTP details the first time it needs to send an email.

---

## Step 3 — Release Notes & PDF Branding

Ask:
> "Would you like to configure release note settings for `/evyasys:Qa release`? This is optional — you can skip it now and configure later."

If the user says **skip / no / later**: use defaults and move on.

If the user says **yes / configure**:

- Ask: "Company or project name for the PDF header?" (e.g. `Acme Corp` or `Customer Portal Team`) — saved to `project.yaml`.
- Ask: "Company logo path? (relative to your project root, PNG or JPEG — or press Enter to skip)" — saved to `project.yaml`, optional.
- Ask: "Brand color for PDF headers? (hex, e.g. `#0078d4` — or press Enter for the default Evyasys blue)" — default `#0078d4`, saved to `project.yaml`.
- Ask: "Where should PDFs be saved? (relative path — default: `.evyasys/releases/`)" — saved to `project.yaml`.
- Ask: "Release naming convention?" — present these options:
  1. `v{version}` — semantic version e.g. v1.2.0 (recommended for product releases)
  2. `Sprint-{N}` — sprint number e.g. Sprint-15 (recommended for agile/scrum)
  3. `{date}` — ISO date e.g. 2026-05-21 (recommended for continuous delivery)
  4. Custom — I'll enter my own format
  Saved to `project.yaml`.

**If Local folder only:** skip the company/logo questions (no stakeholder distribution needed), but still ask for naming convention.

---

## Step 3a — Context Compression

Use the Read tool to read `~/.evyasys/settings.json` (ignore error if file does not exist).

**If the file exists and contains a `compress` key with `enabled` set to `true` or `false`:**
The user has already decided. Do **not** ask anything. Set `compress_preference = "keep"` and move on.

**If the file does not exist, or exists but has no `compress` key:**
Ask the user exactly once:

> **Enable context compression?**
>
> Automatically reduces token usage by 40–70% on Plan, Build and Qa — with no change to output quality. Requires Python 3.8+ on this machine (checked silently during save).
>
> **(Y) Yes — enable it**
> **(N) No — skip for now** (you can enable it any time via `/evyasys:Update`)

- **(Y):** set `compress_preference = "enable"`
- **(N):** set `compress_preference = "disable"`

> This preference is saved to `~/.evyasys/settings.json` on this machine and is **never reset by plugin updates**.

---

## Step 3b — Your role, and Git

**1. Role** — ask once (skip if it is already known: `node -e "require('<plugin>/scripts/lib/config').loadConfig({}).then(c => console.log(c.user.role || ''))"`):

> **What do you mostly do here?** Design / concept · Planning · Development · QA / testing · All of it

→ `role` = `design` / `planner` / `developer` / `qa` / `all`. It is saved on this computer only and just decides how things are worded and which questions you get. Anyone can run any command.

**2. Git** — in a full run, if `project.yaml` has `git.enabled: "false"`, do not ask (mention it in the "what I already know" summary). Otherwise:

> **Does this project use Git (GitHub, Azure Repos, …)?** Yes · No · Not sure

Always run the free, read-only detection first — it answers "Not sure" (`repo: true` = yes):

```
node "<plugin>/scripts/lib/git-detect.js" --board-name "<Azure DevOps project / Jira key / GitHub repository from Step 1a>"
```

- **No** → `git_enabled = "no"`, leave the other `git_*` fields empty, say "Fine — everything works without it" and move on. Never bring it up again.
- **Yes, but this folder is no repository** → still accept the settings; the hook saves them and installs the guard on the next Setup.
- **Detection fails or finds nothing** → use the defaults below. Never stop Setup for it.

**3. One summary to accept or change.** Everything here differs between projects and is saved in `project.yaml` (`git:`), so on a re-run show the `saved` values from the detection. Show it as a table in plain words, with the detected value or the default, and ask once: **"Use these? (yes · or tell me what to change)"**

| Setting | Field | Default when nothing is found |
|---|---|---|
| Finished work comes together in | `git_base_branch` | `integration` from the detection, else the main branch |
| What is live | `git_production_branch` | `production` from the detection, else `main` |
| Only when the two branches above are the same: does a merge into it reach your users at once? | `git_main_is_live` | `no`: a merge there counts as "merged for testing". `yes`: it counts as live, with *Done*, the owner and a release note |
| Kinds of work, and where each starts | `git_branch_types` | `feature=integration,bugfix=integration,feedback=integration,hotfix=production` (`integration` / `production` mean the two branches above; any other word is a branch name) |
| Short name of the project | `git_alias` | `alias.value`; **ask when `alias.from` is `none`** and say what it is for: "used in branch names, e.g. `feature-cp-1042`". No answer → leave it out, names simply have none |
| Branch names look like | `git_branch_pattern` | `pattern.value`, shown as the `example` |
| Commit messages | `git_commit_style` | `commitStyle` (`ticket` = "[1042] Title", `conventional` = "feat(EVYA-1042): Title") |
| First saved work → the story becomes | `git_state_after_first_commit` | `In Progress` |
| After the pull request is proven ready, the story becomes | `git_state_after_pr` | `Ready for QA`; `In Review` when the automation below is on (testing then starts with the merge) |
| Merged for testing → the story becomes | `git_state_after_dev_merge` | `Ready for QA` |
| Live → the story becomes | `git_state_after_main_merge` | `Done` |
| Who tests a merged story | `git_qa_assignee` | empty |
| Who owns a released story | `git_owner` | empty |

Say with the last two: *"These names are saved in the project and committed with it, so everyone with access to the code can see them. Leave them empty to set them on the server instead (`EVYASYS_QA_ASSIGNEE`, `EVYASYS_OWNER`), which also wins over what is saved here."* The two merge states and the two names are used by the delivery automation (4b); when it stays off, say they are only saved and do not press for answers.

**4. Only for Development and All** — offer "Any technical settings to change? (Enter for the defaults)", and ask only about what they pick:

| Setting | Field | Default |
|---|---|---|
| Remote | `git_remote` | the detected one, else `origin` |
| Build raises the pull request | `git_pr_enabled` | yes; no when `pullRequests` is false (not GitHub / Azure Repos: "you open pull requests by hand") |
| A finished pull request stays a draft · open a draft with the first save | `git_draft` · `git_draft_first` | no · yes |
| Independent reviewer on the pull request | `git_review` | yes |
| More protected branches | `git_protected_branches` | none. `main`, `master`, `develop`, `development`, `dev`, `release*`, `production`, `prod`, `trunk` and the two branches above always are |
| Git operations switched off | `git_blocked_operations` | none. From `push`, `pull`, `fetch`, `switch` (also `checkout`), `merge`, `rebase`, `reset`, `stash`, `commit`, `clone`. Claude and Evyasys refuse all of them; the git hooks also refuse `push` and `commit` for anyone; the rest still work in your own terminal — say so |
| Task state after the pull request | `git_task_state` | `Done` |
| Protection on the server | `git_server_protection` | `skip`. "The local guard stops mistakes; only the server can stop a determined push." `apply` (GitHub, needs admin rights and the GitHub CLI; rules already set there stay) · `manual` (show the steps) |
| Approvals a pull request needs | `git_required_reviews` | 1 (0 when working alone) |

**4b. What the server does** — only when the code is on GitHub or Azure Repos (skip it for other servers). Show both offers in one message, answered together ("yes to both" is enough). Leave out what is already on, and a check that was answered no (`pr_checks: "false"`); a saved automation `off` is asked again.

**After a merge**

> **After somebody merges a pull request, shall the server do the follow-up by itself?** Merged for testing: the story moves on, the tester gets it, the team is told. Live: the story is done, its owner gets it, the team is told and a release note is written. It never merges, approves or pushes anything. Yes · No (you can switch it on later)

→ `git_automation` = `github` or `azure` (where the **code** is, not the board) / `off`. The hook asks again before it writes the files; when it is not possible, it says why in one line and keeps it off.

**Before a merge** — only when `buildCheck.command` came with the detection. With `buildCheck.gap` and somebody technical, mention the reason in one line; otherwise say nothing.

> **Shall the server check, for every pull request, that the project still builds?** It runs `<buildCheck.command>`, only reads the code, and stops nobody from merging. Yes (recommended) · No

→ `git_pr_checks` = `yes` / `no`.

**Aikido** — do not ask. Only when they use Aikido or ask for a security check: connecting it in Aikido's own dashboard is the usual way (the last server step explains it; no file, no key). Only when they want it **in the pipeline** → `git_aikido_scan` = `yes`: it needs an Aikido account for local scanning and its key, and skips itself until the key is set. Say that this scan follows Aikido's documentation but has not been tried by us on a live account.

**Making the build check required** — on GitHub, when `git.pr_checks` is already on, look first (reads only):

```
node "<plugin>/scripts/lib/server-steps.js" required
```

Only with `"green": true` and a branch in `open`, ask: "The build check has passed on a pull request. Shall it become required for <open>? Then a change that does not build cannot be merged." Yes → `git_require_checks` = `"yes"`; the hook asks once more before it changes GitHub. Anything else → say nothing and leave it empty. Never suggest it before it was green once: a check that does not work would stop every merge.

What the guard does, in one line: nobody — not Claude, not a mistake — commits or pushes straight into the protected branches; an unusual branch name is only questioned, never refused.

**Filling the fields:** `""` keeps what is saved, `"none"` clears a setting back to its default, anything else is checked and saved. Set `git_enabled = "yes"` with the accepted values; when Git was not discussed on a re-run leave `git_enabled` empty. For the yes / no fields (`git_main_is_live`, `git_pr_checks`, `git_aikido_scan`) write `"yes"` or `"no"`. **Never put a token, password or webhook into a `git_*` field**, and never run a state-changing git command yourself.

---

## Step 4 — Confirmation

Show a summary table before saving anything:

| Setting | Value | Saved to |
|---|---|---|
| PM Tool | [tool name] | `project.yaml` |
| [PM-specific fields, e.g. Org, Project Key] | [values] | `project.yaml` |
| [PM credential, e.g. PAT, API token] | ••••••• (hidden) | `~/.evyasys/credentials` (encrypted) |
| Notification Tool | [tool name] | `project.yaml` |
| [Numbers / addresses] | [values] | `project.yaml` |
| [Teams / Slack webhook] | ••••••• | `~/.evyasys/credentials` (encrypted) |
| [Notification auth token if applicable] | ••••••• | `~/.evyasys/credentials` (encrypted) |
| Your role | [role] | `~/.evyasys/settings.json` (this computer only) |
| Git | [not used] or [branches, name pattern with its example, commit style, states, names, pull requests on/off, checks for pull requests, extra protected / switched-off] | `project.yaml` (`git:`) + `.claude/` · `.githooks/` · `.evyasys/git-policy.json` |
| Context Compression | [only include this row if compress_preference is "enable" or "disable"] Enable / Disable | `~/.evyasys/settings.json` (this machine only) |

Omit the Context Compression row entirely when `compress_preference` is `"keep"` — the user made no change to it.

Tell the user:
- What goes into `project.yaml` (safe to commit — the whole team gets it via `git pull`)
- What goes into `~/.evyasys/credentials` (machine-specific, encrypted, never committed — each team member enters their own)
- If compression is being enabled or disabled: it is saved to `~/.evyasys/settings.json` on this machine only — never committed, never reset by plugin updates

Ask: "Save this configuration?"

---

## Step 5 — Output the config block

Output **exactly one** block in this format. All fields are required even if empty:

```
<!-- EVYACONFIG
{
  "only": "",
  "pm_tool": "",
  "azure_org": "",
  "azure_project": "",
  "azure_pat": "",
  "jira_domain": "",
  "jira_project_key": "",
  "jira_email": "",
  "jira_api_token": "",
  "github_owner": "",
  "github_repo": "",
  "github_project_number": "",
  "github_token": "",
  "notification_tool": "",
  "teams_webhook": "",
  "slack_webhook": "",
  "twilio_account_sid": "",
  "twilio_auth_token": "",
  "whatsapp_from": "",
  "whatsapp_to": "",
  "email_to": "",
  "email_smtp_host": "",
  "email_smtp_port": "",
  "email_smtp_user": "",
  "email_smtp_password": "",
  "email_from": "",
  "release_company_name": "",
  "release_logo_path": "",
  "release_brand_color": "",
  "release_output_dir": "",
  "release_naming_convention": "",
  "compress_preference": "keep",
  "role": "",
  "git_enabled": "",
  "git_remote": "",
  "git_alias": "",
  "git_branch_types": "",
  "git_branch_pattern": "",
  "git_base_branch": "",
  "git_production_branch": "",
  "git_main_is_live": "",
  "git_protected_branches": "",
  "git_commit_style": "",
  "git_pr_enabled": "",
  "git_draft": "",
  "git_draft_first": "",
  "git_review": "",
  "git_state_after_first_commit": "",
  "git_state_after_pr": "",
  "git_state_after_dev_merge": "",
  "git_state_after_main_merge": "",
  "git_task_state": "",
  "git_automation": "",
  "git_pr_checks": "",
  "git_aikido_scan": "",
  "git_qa_assignee": "",
  "git_owner": "",
  "git_blocked_operations": "",
  "git_server_protection": "skip",
  "git_required_reviews": "",
  "git_require_checks": ""
}
-->
```

Fill in **only** the fields relevant to the chosen tools. Leave all others as empty strings: skipped questions stay `""` (see the top of this page).

After outputting the block, tell the user:

> ✅ Configuration saved.
> - PM tool: [tool name]
> - Notifications: [tool name]
>
> - Git: [not used, or: protected branches guarded, pull requests on/off, branches like <example>]
>
> **Next step:** Run `/evyasys:Docs` to scan your codebase and generate the documentation layer (core documents, rules, digests, architecture, module knowledge) that all delivery commands depend on — and wire it into Claude Code.
>
> Once done, the full pipeline is available: `/evyasys:Plan` → `/evyasys:Build` → `/evyasys:Qa`

---

## Step 6 — What is left on the server (when the hook added or updated files for the server, or the user asks for the steps)

Nothing changed and nobody asked → skip this step without a word. "Show me the server steps" works at any time, without running Setup again. Lead through it **one step at a time**. Show one step, wait for "done" or "skip", then the next:

```
node "<plugin>/scripts/lib/server-steps.js" <N>
```

- Show the step's text in the user's language, nothing more. Every step may be skipped or done later; only that part is then left out.
- **Secrets are typed by the user, on the server or in their own terminal.** Never ask for a secret here, never run `gh secret set` yourself or suggest running it with `!`, never write one to a file. If one is pasted into the chat, do not use it: say it should be replaced with a new one.
- To see what is set: `gh secret list --env evyasys-delivery` (names only) — offer it, do not insist.
- The Aikido step is optional advice; with "Always Pass" it holds nothing up. Never write a workflow yourself: the hook writes the only ones we have. Never make Aikido's check required.
- Saving the new files: "save my work" right after Setup is enough. No story is needed; the settings go on a branch of their own (`chore/evyasys-setup`) with a pull request.
