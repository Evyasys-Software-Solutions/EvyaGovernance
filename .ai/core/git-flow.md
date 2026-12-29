# Git flow — starting work, saving it and getting the latest version

Used by `/evyasys:Build` (before any code), and by the router when someone says "start …", "save my work", "get the latest" or "which version am I on". You never run a state-changing git command yourself: the `evyasys-git` hook does it, after the person's yes.

**Git is optional.** If Setup recorded that the project does not use Git, or the folder is no repository, the hook says so in one line, with the way to change it, and finishes normally. Carry on in the folder and do not mention Git again. When a command starts the task by itself (Build), add `"quiet": true`: then a project without Git hears nothing.

**Not set up yet?** Before the first `start` or `save` of a session, `node "$EVYA_AI/../scripts/lib/setup-needs.js" check Save` lists what is missing (the team's Git rules, the sign-in for pull requests). Offer it once as `setup-needs.md` says; a "no" is remembered and the work goes on.

## Run it

Write one block to `.evyasys/.cache/hook/git.md` and run the hook as in `run-the-hook.md` with skill `git`:

```
<!-- EVYAGIT { "action": "start", "storyId": "EVYA-1042" } -->
```

| `action` | What it does |
|---|---|
| `start` | Gives the story its own branch, from the latest server version, or continues the one it has |
| `save` | Commits the work on its own branch, pushes that branch and opens a **draft** pull request, or updates the one that is open |
| `latest` | Brings this folder up to the newest version, only when nothing can get mixed up |
| `status` | Says where things stand; changes nothing |

Optional fields for `start` — leave out what the person did not say:

| Field | When |
|---|---|
| `type` | They named the kind of work ("hotfix", "bug", "feedback"). Otherwise it comes from the story |
| `base` | They asked to start from a particular branch. **Never choose one for them** — the project's setting is used |
| `branch` | They gave an exact branch name |
| `changes` | Their answer about unsaved files: `"save"` or `"carry"`. It also settles the saved work named in the same question |
| `pending` | `"start"`: they were asked about work that is saved but not finished or not shared yet, and want to start the new task now |
| `withoutPlan` | They chose to start without a plan that exists only on this branch. (A branch that holds nothing but the plan or design is used as the start without a question; the work still goes into the integration branch, and the newest version of that branch is brought in when Git can do it by itself) |
| `quiet` | `true` only when a command starts the task by itself, never when the person asked |
| `identity` | `{ "name": "…", "email": "…" }` when Git has none; it is set for this project only |

**Documents first:** when Evyasys said in this session that documents no longer match the code and that is still open, bring them up to date (`docs-sync.md`) before `save`, so both arrive together.

Fields for `save`:

```
<!-- EVYAGIT { "action": "save", "kind": "story", "storyId": "EVYA-1042", "message": "add the login form", "details": ["checks the password rules"] } -->
```

| Field | When |
|---|---|
| `kind` | `story` (default: everything that is open), `plan`, `design`, `qa` or `setup` (only the files of that kind; no story ever moves). `setup` is what `/evyasys:Setup` wrote; when only that is open, a plain `save` finds it by itself, on `chore/evyasys-setup` |
| `storyId` | The story or ticket; leave it out when the folder is already on its branch |
| `ids` · `title` | For `plan`, `design` and `qa`: the epic, design or story IDs and a short name |
| `message` | What this save adds, in a few words ("add the login form"), taken from the real change. The hook puts it into the project's own commit style |
| `details` | Up to 12 short points for the message, only for a larger change |
| `identity`, `type`, `base`, `withoutPlan` | As for `start` |

## Work that is still open

Before a task is started the hook looks for unsaved files and for saved work that is not finished or exists only on this computer, and ends with exit 4 and the choices. **Always ask the person; never pick for them.** Show the choices as printed, the recommended one first.

| They choose | What you do |
|---|---|
| share first | Run `save` (its own question), then `start` again with `"pending": "start"` |
| save · carry | `start` again with that `changes` |
| start the new one | `start` again with `"pending": "start"` |
| take along | `start` again with the `base` that is printed |
| stay | Start nothing |

Nothing open → no question. A new branch always starts from the version just fetched from the server; when the server cannot be reached the confirmation says so.

## "Start EVYA-1042"

It always means the same: give the story its branch, nothing else. When that is done (or it already had one), offer the next step in one line: *"Ready. Shall I build it now? (/evyasys:Build EVYA-1042)"* — and start Build only after a yes. "Build", "implement" or "develop" goes to Build directly, which starts the branch itself.

## What a save does

- **One question covers all of it**: which files, where they go, the push, the pull request and the board. Ask it as it is printed.
- Work found on a protected branch moves to a branch of its own first; on any other branch it is saved where it is.
- **The first save of a story** opens the draft pull request with a description (why, what it must do, saved changes, files), links it to the board item and sets the item to `git.state_after_first_commit` (default *In Progress*). The team gets one message about it when a channel is set up; without one, say nothing. Later saves refresh the description, only between Evyasys's own markers.
- **It is never "ready" by itself.** Only `/evyasys:Build`, with its full proof, marks the pull request ready and moves the story on. Do not promise otherwise, and never mark one ready by hand.
- Plan, Design and Qa ask about saving by themselves when they finish; do not run `save` right after them.
- Files that look like keys and people's `inputs/` folders are left out and named. A real-looking password in a new line stops the save, and one in an earlier commit that is not on the server yet stops the sending: help the person take it out.
- When the server, the sign-in, the pull request or the board fails, the work stays saved on this computer; the hook says what is missing, and the next `save` finishes it.

## Read the result

- **Exit 0** — done, or nothing to do. Go on.
- **Exit 3** — a question. Ask it in the person's own terms, then re-run with `--answers`.
- **Exit 4** — a choice is missing, or Git refused. **Nothing was changed.** Show the reason and the options, add their choice to the block and run again.
- If it still cannot start, or the person says no, ask once: *carry on in this folder as it is, or stop?* Never block the work, and never work around it with git commands of your own (no stash, reset, force, or checkout of someone's files).

## How to talk about it

The hook words its questions for the person's role (Setup). Follow it: with people in design, planning or QA say "your copy of the project", "save", "request for review", "the latest version" — not branch, commit, push or fetch. Developers get the names.

Names, bases and branch types come from the project's own settings (`git:` in `.evyasys/project.yaml`); `/evyasys:Setup` changes any of them. An unusual branch name is only ever questioned, never refused.

**Nothing is ever committed or pushed on** `main`, `master`, `develop`, `development`, `dev`, `release*`, `production`, `prod`, `trunk` or the project's own integration and production branches — for no role, no default and no fallback. Unsaved files found there can only come along into the new task; changes somebody saved there on this computer only can be taken along with `base`.
