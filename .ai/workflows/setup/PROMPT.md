# Setup Workflow

Shows what is set up, asks only what is missing, and says for every question what it means. Run it as often as you like; it never starts from scratch.

**The questions come from a script, not from you.** `setup-status.js` knows every setting, whether it is set, skipped, open or does not apply here, and its explanation. Do not ask anything it does not list as a question, do not leave one out, and do not make up your own explanation: use its words, in the user's language.

**Nothing is compulsory.** A missing token, a script that fails, a server that does not answer: go on with the rest. If `setup-status.js` itself cannot run, say so in one line, ask only for the board, the channel and whether Git is used, and finish.

---

## Step 1 — See where the project stands

From the project folder (reads only):

```
node "<plugin>/scripts/lib/setup-status.js" --json
```

With `/evyasys:Setup <part>` (`board`, `messages`, `git`, `pull-requests`, `release`, `you`) add `--part <part>`: then what was skipped in that part is a question again, because naming the part is how it is turned back on. With `/evyasys:Setup status` run it **without** `--json`, show the page as it is, and stop.

| In the answer | What you do |
|---|---|
| `set` | Show it first, as a short table "Already set". Never ask about it. Secrets are only ever "saved (hidden)" |
| `skipped` | List it in the same message under "Skipped": name, and how to turn it on (`turnOn`). **Never ask about it again** |
| `questions` | The only things you ask, in this order (Step 2) |
| `onRequest` | Do not mention, except that anything can be changed on request |
| `notApplicable` | Do not mention; the reason is there in case somebody asks |

**No `questions`:** say that everything is set up, show the two lists and ask "Anything you want to change?" No → when the project uses Git, go to Step 4 with only `git_enabled` = `"yes"`: that renews the branch protection after an update. Otherwise stop.

**The user wants to change something that is set or skipped** ("another channel", "turn on the follow-up"): that always works, whatever its state. Ask for the new value with the same explanation, and put it into the block. Only the value they name changes.

**`firstRun: true`** — ask once:

> **Quick** (recommended: a few questions, I suggest the rest) · **Step by step** (every setting)

Quick asks only the groups with `"quick": true`. The others stay open and are named at the end in one line; they are not "skipped". On a later run there is no such choice: say how many questions are open ("3 short questions are left"), and ask them.

---

## Step 2 — Ask what is missing

**One group is one question.** For each setting in it say, in one or two short lines each: what it means (`means`), where it is used (`used`), what you recommend (`recommended`, and `suggested` when there is one), and what happens without it (`ifSkipped`). In a table, use these columns: *Setting · Suggestion · What it means and where it is used · If you skip it*.

| `ask` | How |
|---|---|
| `choice` | Offer the `options`, the suggestion first. Several settings in the group: show them in one message, answered together |
| `details` | Things only the user knows. Say what they need at hand (`find` tells where it is, `example` how it looks) and offer "later" **first**, then ask one after the other |
| `summary` | One table with all suggestions and one question: **"Use these? (yes · or tell me what to change · or skip)"**. Something without a suggestion: ask for it in the same message, it may stay empty |

**After every answer that decides what comes next** (`role`, `pm_tool`, `notification_tool`, `git_enabled`, the branches, `git_automation`, `git_pr_checks`, `git_pr_enabled`, `git_server_protection`) ask the script again, with every such answer so far — the questions that belong to it appear, the others go away:

```
node "<plugin>/scripts/lib/setup-status.js" --json --assume pm_tool=devops --assume git_enabled=yes
```

Answers to several of these in one message need one call. **Never pass a secret** (`"secret": true`) with `--assume`; the script refuses it. Keep in mind what was answered; a question you already asked is not asked twice, even if it is still listed.

**What the answer goes into:**

| The user says | In the block (Step 4) |
|---|---|
| a value, or "yes" to the suggestions | the field with the setting's `id`. An accepted suggestion is written out, so it counts as answered |
| "no", "skip", "leave it out" | field `""`, and the `group` (or the single `id`) goes into `"skipped"`: it is remembered on their computer and not asked again |
| yes to a group, but one value stayed empty | the same: put the `group` into `"skipped"`. Only what has no value is marked |
| "later", "I do not have it at hand", no answer | field `""`, nothing in `"skipped"`: it is asked again next time |
| "none" for a Git setting that has a value | `"none"`: back to the default, and not asked again |

"Your suggestions are fine" at any point accepts every remaining suggestion; still ask for what has none and is needed (a token), and still show Step 3. `"local"` and `"none"` as board and channel are answers ("only this folder", "no messages"), `""` is "not chosen".

### Check a sign-in at once

Right after the credentials of a board or channel:

| For | Command (`$V` = `<plugin>/scripts/lib/credential-validator.js`) |
|---|---|
| Azure DevOps | `node "$V" ado --org "<org>" --pat "<pat>"` |
| Jira | `node "$V" jira --domain "<domain>" --email "<email>" --token "<token>"` |
| GitHub | `node "$V" github --token "<token>"` |
| Teams · Slack | `node "$V" teams --webhook "<url>"` · `node "$V" slack --webhook "<url>"` — sends one test message; ask whether it arrived |
| WhatsApp | `node "$V" whatsapp --account-sid "<sid>" --auth-token "<token>"` |
| Email | `node "$V" email --host "<host>" --port "<port>" --user "<user>" --password "<pass>"` |

- `ok: true` → show the `message` and go on.
- `ok: false` → show the `message` and ask: "**Try again · Leave it out for now** (recommended if you do not have it at hand) **· Save it unchecked**". *Leave it out* saves the choice of tool without the token (this is "later"). *Save it unchecked* is for a computer that cannot reach the server; the first use will show whether it works.
- The script is not there → say once: "I cannot test the sign-in here (`/evyasys:Repair` would fix that); I will save it and we see at first use."

### Notes for single questions

- **Pull requests:** on GitHub suggest `gh auth login` in their own terminal (nothing to paste here, no field to fill); else a token into `github_token` or `azure_pat`.
- **Follow-up after a merge:** `github` or `azure` is where the **code** is, not the board. The hook asks again before it writes files, and says in one line when it is not possible. If `git_state_after_pr` is already set to "Ready for QA", offer "In Review" with it: testing then starts with the merge.
- **Tester and owner:** say that the names are committed with the project.
- **Aikido in the pipeline:** never offer it. Connecting Aikido in its own dashboard is the usual way (Step 5 explains it). Only when they want it in the pipeline → `git_aikido_scan` = `yes`: it needs an Aikido account for local scanning and its key, and we have not tried it on a live account.
- **Git operations switched off:** the hooks refuse `push` and `commit` for everybody, the rest only for Claude and Evyasys. Say so.
- **`/evyasys:Setup git` in a folder without Git:** they came for it, so ask `git_enabled` anyway and go on with `--assume git_enabled=yes`. The hook saves the choices and installs the guard once the folder is connected.

**Making the build check required** — on GitHub, when `git.pr_checks` is already on, look first (reads only):

```
node "<plugin>/scripts/lib/server-steps.js" required
```

Only with `"green": true` and a branch in `open`, ask: "The build check has passed on a pull request. Shall it become required for <open>? Then a change that does not build cannot be merged." Yes → `git_require_checks` = `"yes"`; the hook asks once more before it changes GitHub. Anything else → say nothing and leave it empty. Never suggest it before it was green once: a check that does not work would stop every merge.

**Filling the Git fields:** set `git_enabled` = `"yes"` whenever a Git question was answered, `"no"` when the project does not use it (then leave the other `git_*` fields empty); in a run for another part leave it empty. In a full run of a project that uses Git always write `"yes"`, also when nothing about Git changed: that keeps the protection up to date. `git_pointer` = `"yes"` only when they want the Git rules mentioned in CLAUDE.md / AGENTS.md after having said no; the hook asks about it by itself the first time. **Never put a token, password or webhook into a `git_*` field**, and never run a state-changing git command yourself.

---

## Step 3 — Confirmation

Show a summary table before saving anything — **only what this run changes**. One confirmation for everything:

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
| Skipped | [what is not asked again] | `~/.evyasys/settings.json` (this computer only) |
| Context Compression | [only include this row if compress_preference is "enable" or "disable"] Enable / Disable | `~/.evyasys/settings.json` (this machine only) |

Omit the Context Compression row entirely when `compress_preference` is `"keep"` — the user made no change to it.

Tell the user:
- What goes into `project.yaml` (safe to commit — the whole team gets it via `git pull`)
- What goes into `~/.evyasys/credentials` (machine-specific, encrypted, never committed — each team member enters their own)
- If compression is being enabled or disabled: it is saved to `~/.evyasys/settings.json` on this machine only — never committed, never reset by plugin updates

Ask: "Save this configuration?"

---

## Step 4 — Output the config block

Output **exactly one** block in this format. All fields are required even if empty:

```
<!-- EVYACONFIG
{
  "only": "",
  "skipped": "",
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
  "git_pointer": "",
  "git_server_protection": "skip",
  "git_required_reviews": "",
  "git_require_checks": ""
}
-->
```

`"only"` is the part of `/evyasys:Setup <part>`, else `""`. `"skipped"` lists groups and settings, separated by commas (Step 2). Fill in **only** what was answered in this run. Everything else stays `""`, which keeps what is saved: never repeat a saved value, and never write a default for a question nobody answered.

After the hook has run, tell the user what it reported, in a few lines:

- what was saved, and what is still open or skipped (the hook names what is open);
- with one part only: go back to the work that was interrupted, and leave the rest alone;
- otherwise the **next step**: `/evyasys:Docs` learns the code and writes the documents the other commands work from. Then `/evyasys:Plan` → `/evyasys:Build` → `/evyasys:Qa`.

---

## Step 5 — What is left on the server (when the hook added or updated files for the server, or the user asks for the steps)

Nothing changed and nobody asked → skip this step without a word. "Show me the server steps" works at any time, without running Setup again. Lead through it **one step at a time**. Show one step, wait for "done" or "skip", then the next:

```
node "<plugin>/scripts/lib/server-steps.js" <N>
```

- Show the step's text in the user's language, nothing more. Every step may be skipped or done later; only that part is then left out.
- **Secrets are typed by the user, on the server or in their own terminal.** Never ask for a secret here, never run `gh secret set` yourself or suggest running it with `!`, never write one to a file. If one is pasted into the chat, do not use it: say it should be replaced with a new one.
- To see what is set: `gh secret list --env evyasys-delivery` (names only) — offer it, do not insist.
- The Aikido step is optional advice; with "Always Pass" it holds nothing up. Never write a workflow yourself: the hook writes the only ones we have. Never make Aikido's check required.
- Saving the new files: "save my work" right after Setup is enough. No story is needed; the settings go on a branch of their own (`chore/evyasys-setup`) with a pull request.
