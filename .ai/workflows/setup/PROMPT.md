# Setup Workflow

Run once per project to configure Evyasys. Re-run at any time to change tools or update credentials.

---

## Step 0 — Check existing config

Read `.evyasys/project.yaml` from the current working directory (not the plugin folder).

- If `pm_tool` is already set, show it and ask: "Keep [tool] or change it?"
- If `notification_tool` is already set, do the same.
- Only ask for tool-specific details that are **missing** — never re-ask for values already saved.
- Show a clear "what I already know" summary before asking anything new.

If everything is already configured and credentials are present, confirm with the user and offer to update a specific section if they want to change something.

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

For Azure DevOps, JIRA, or GitHub Projects, collect credentials then validate before continuing.

> **Finding the credential validator** (run once, then use `$VALIDATOR` in the commands below):
> ```bash
> # bash / macOS / Linux
> VALIDATOR=$(find ~/.claude -name 'credential-validator.js' 2>/dev/null | grep -i 'EvyaGovernance' | head -1); [ -z "$VALIDATOR" ] && echo "VALIDATOR_NOT_FOUND"
> ```
> ```powershell
> # Windows PowerShell
> $VALIDATOR = (Get-ChildItem "$env:USERPROFILE\.claude" -Recurse -Filter credential-validator.js -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like '*EvyaGovernance*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName; if (-not $VALIDATOR) { Write-Output "VALIDATOR_NOT_FOUND" }
> ```
>
> **If the output is `VALIDATOR_NOT_FOUND` or `$VALIDATOR` is empty**, stop and tell the user:
> > "❌ Credential validator not found. Your plugin install may be incomplete. Run `/evyasys:Repair` and then re-run `/evyasys:Setup`. Setup cannot proceed without the validator — saving unverified credentials would cause silent failures in later commands."
> Wait for the user to confirm before aborting.

**If Azure DevOps:**
- Ask: "Azure DevOps organisation name?" (e.g. `EvyaCorp`)
- Ask: "Azure DevOps project name?" (e.g. `CustomerPortal`)
- Ask: "Do you have a Personal Access Token?" — scope needed: Work Items Read & write. Generate at: `https://dev.azure.com/<org>/_usersSettings/tokens`. Collect the token — it will be saved encrypted.
- **→ Validate immediately:**
  ```
  node "$VALIDATOR" ado --org "<org>" --pat "<pat>"
  ```
  - `ok: true`  → Show the `message` field verbatim (e.g. "✅ Azure DevOps connected…") and continue.
  - `ok: false` → Show the `message` field. Ask: "Would you like to **(1) re-enter** the token, or **(2) skip** and proceed without validation?"
    - If they choose **skip**, first show this warning and require an explicit "yes, proceed" response before continuing:
      > "⚠️ Skipping validation means Azure DevOps commands (Plan, Build, Qa) will fail with 401/403 the first time they try to sync. You will need to re-run `/evyasys:Setup` to fix the credentials before any story sync works. Type **`yes, proceed unverified`** to confirm, or choose re-enter to try again."
    - Only save unverified credentials if the user typed that exact confirmation phrase.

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
  - `ok: false` → Show the `message` field. Ask: "**(1) re-enter** or **(2) skip** without validation?" If skip: warn that this credential will fail 401/403 on first use and require the exact confirmation phrase `yes, proceed unverified` before saving. Only save if the phrase matches.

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
  - `ok: false` → Show the `message` field. Ask: "**(1) re-enter** or **(2) skip** without validation?" If skip: warn that this credential will fail 401/403 on first use and require the exact confirmation phrase `yes, proceed unverified` before saving. Only save if the phrase matches.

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
> VALIDATOR=$(find ~/.claude -name 'credential-validator.js' 2>/dev/null | grep -i 'EvyaGovernance' | head -1)
> ```
> ```powershell
> # Windows PowerShell
> $VALIDATOR = (Get-ChildItem "$env:USERPROFILE\.claude" -Recurse -Filter credential-validator.js -ErrorAction SilentlyContinue | Where-Object { $_.FullName -like '*EvyaGovernance*' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
> ```

**If Teams:**
- Ask: "Teams incoming webhook URL for this project's channel?" — Teams channel → ··· → Connectors → Incoming Webhook → copy URL. This URL goes into `project.yaml` (not the credentials file).
- **→ Validate immediately** (this sends a one-time test card to the channel):
  ```
  node "$VALIDATOR" teams --webhook "<url>"
  ```
  - `ok: true`  → Show the `message` field. Tell the user: "A test card was posted to the channel — please confirm it appeared."
  - `ok: false` → Show the `message` field. Ask to re-enter the URL or skip.

**If Slack:**
- Ask: "Slack incoming webhook URL?" — create at `https://api.slack.com/messaging/webhooks`. Goes into `project.yaml`.
- **→ Validate immediately** (this sends a one-time test message to the channel):
  ```
  node "$VALIDATOR" slack --webhook "<url>"
  ```
  - `ok: true`  → Show the `message` field. Tell the user: "A test message was posted to the channel — please confirm it appeared."
  - `ok: false` → Show the `message` field. Ask to re-enter the URL or skip.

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
  - `ok: false` → Show the `message` field. Ask: "**(1) re-enter** or **(2) skip** without validation?" If skip: warn that this credential will fail 401/403 on first use and require the exact confirmation phrase `yes, proceed unverified` before saving. Only save if the phrase matches.

**If Email:**
- Ask: "Recipient (To) address for notifications?" (team distribution list or individual — e.g. `dev-team@yourcompany.com`) — goes into `project.yaml`. This is the only required field for now.
- Say: "SMTP server details (host, port, username, password) will be collected the first time a notification is sent — or you can add them now. Would you like to configure SMTP now?"
  - **If yes:** Ask SMTP host, port (default 587), username (saved encrypted), password (saved encrypted), from address (defaults to username).
    - **→ Validate immediately:**
      ```
      node "$VALIDATOR" email --host "<host>" --port "<port>" --user "<user>" --password "<pass>"
      ```
      - `ok: true`  → Show the `message` field and continue.
      - `ok: false` → Show the `message` field. Ask to re-enter SMTP details or skip.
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

## Step 3b — Git (protected branches and pull requests)

Code reaches `main`, `release` and `develop` **only through a pull request** — Setup installs the guard that enforces it, and `/evyasys:Build` raises the pull requests. Ask once, plainly:

> **Set up Git for pull requests and branch protection?** (strongly recommended)
> Installs a guard so nothing can be committed, pushed or merged straight into `main`, `master`, `develop`, `development`, `release*`, `production`, `prod` or `trunk` — not by Claude, not by a mistake, not by `git push`. `/evyasys:Build` then pushes a feature branch and opens the pull request when the story's tests and report are complete.
> **(Y) Yes** · **(N) No — skip** (nothing changes; Build keeps its older behaviour)

If **N**: set `git_enabled = "no"`, leave every `git_*` field empty and move on. If a `git:` section already exists in `project.yaml`, show it and ask whether to keep or change it.

If **Y** (read-only git only — `git remote get-url origin`, `git symbolic-ref refs/remotes/origin/HEAD`, `git branch -r`):

1. **Remote** — show the detected remote (default `origin`) and where it points (GitHub / Azure Repos / other). For anything that is not GitHub or Azure Repos say: "I can guard your branches, but you will open pull requests by hand" and set `git_pr_enabled = "false"`. No remote at all → same, and say so.
2. **Base branch** — the branch pull requests target. Default: the detected default branch (`git_base_branch`).
3. **More protected branches** — "The built-in list is always protected. Any other branch to protect (comma-separated, e.g. `staging`, `hotfix/*`)? Enter to skip." (`git_protected_branches`)
4. **Branch prefix** — feature branches are `<prefix><StoryID>`; default `feature/` (`git_branch_prefix`).
5. **Pull requests from Build** — "Should `/evyasys:Build` raise the pull request when a story is ready? (Y default)" → `git_pr_enabled`; "As a draft?" (N default) → `git_draft`; "After the PR, set the story to which state?" default `Ready for QA` (`git_state_after_pr`); "Should Build run an independent reviewer on the pull request?" (Y default) → `git_review`.
6. **Blocked operations** — "Is any git operation to be switched off completely for this project? Choose from `push`, `pull`, `fetch`, `switch` (also covers `checkout`), `merge`, `rebase`, `reset`, `stash`, `commit`, `clone` — comma-separated, Enter for none." (`git_blocked_operations`). **What is enforced where:** Claude's own git commands are refused for every blocked operation; the git hooks also refuse `push` and `commit` for anyone; Evyasys itself (Build's branch, commit and pull request) refuses `switch`, `commit` and `push`, and Build then raises no pull request and says so. Other operations are not blocked in your own terminal — say so when you confirm. This is per project and can be changed by re-running Setup.
7. **Server-side protection** — explain: "The local guards stop mistakes. Only the git host can stop a determined push. I can apply branch protection on GitHub for you (needs admin rights and `gh auth login`), or show you the steps for Azure Repos." Ask: **(A) apply it now** (GitHub only) · **(M) show me the steps** · **(S) skip** → `git_server_protection` = `apply` / `manual` / `skip`; and "How many approvals must a pull request have? (1 by default; 0 if you work alone)" → `git_required_reviews`. The hook asks for a final confirmation before touching the server.

Never run any state-changing git command yourself. Set `git_enabled = "yes"`.

---

## Step 4 — Confirmation

Show a summary table before saving anything:

| Setting | Value | Saved to |
|---|---|---|
| PM Tool | [tool name] | `project.yaml` |
| [PM-specific fields, e.g. Org, Project Key] | [values] | `project.yaml` |
| [PM credential, e.g. PAT, API token] | ••••••• (hidden) | `~/.evyasys/credentials` (encrypted) |
| Notification Tool | [tool name] | `project.yaml` |
| [Notification URL / numbers] | [values] | `project.yaml` |
| [Notification auth token if applicable] | ••••••• | `~/.evyasys/credentials` (encrypted) |
| Git | [remote → provider], base [branch], protected: built-in list + [extras], blocked operations [list or none], prefix [feature/], PRs [on/off], after PR → [state], server protection [apply/manual/skip] | `project.yaml` (`git:`) + `.claude/` · `.githooks/` · `.evyasys/git-policy.json` |
| Context Compression | [only include this row if compress_preference is "enable" or "disable"] Enable / Disable | `~/.evyasys/settings.json` (this machine only) |

Omit the Git row when the user answered **N** to Step 3b.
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
  "pm_tool": "local",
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
  "notification_tool": "none",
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
  "git_enabled": "no",
  "git_remote": "",
  "git_base_branch": "",
  "git_protected_branches": "",
  "git_branch_prefix": "",
  "git_pr_enabled": "",
  "git_draft": "",
  "git_review": "",
  "git_state_after_pr": "",
  "git_server_protection": "skip",
  "git_required_reviews": "",
  "git_blocked_operations": ""
}
-->
```

Fill in **only** the fields relevant to the chosen tools. Leave all others as empty strings.

After outputting the block, tell the user:

> ✅ Configuration saved.
> - PM tool: [tool name]
> - Notifications: [tool name]
>
> - Git: [protected branches guarded, pull requests on/off — only if Step 3b was answered Y]
>
> **Next step:** Run `/evyasys:Docs` to scan your codebase and generate the documentation layer (core documents, rules, digests, architecture, module knowledge) that all delivery commands depend on — and wire it into Claude Code.
>
> Once done, the full pipeline is available: `/evyasys:Plan` → `/evyasys:Build` → `/evyasys:Qa`
>
