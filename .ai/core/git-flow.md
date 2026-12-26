# Git flow — starting work and getting the latest version

Used by `/evyasys:Build` (before any code), and by the router when someone says "start …", "get the latest" or "which version am I on". You never run a state-changing git command yourself: the `evyasys-git` hook does it, after the person's yes.

**Git is optional.** If Setup recorded that the project does not use Git, or the folder is no repository, the hook says so in at most one line (or nothing) and finishes normally. Carry on in the folder and do not mention Git again.

## Run it

Write one block to `.evyasys/.cache/hook/git.md` and run the hook as in `run-the-hook.md` with skill `git`:

```
<!-- EVYAGIT { "action": "start", "storyId": "EVYA-1042" } -->
```

| `action` | What it does |
|---|---|
| `start` | Gives the story its own branch, from the latest server version, or continues the one it has |
| `latest` | Brings this folder up to the newest version, only when nothing can get mixed up |
| `status` | Says where things stand; changes nothing |

Optional fields for `start` — leave out what the person did not say:

| Field | When |
|---|---|
| `type` | They named the kind of work ("hotfix", "bug", "feedback"). Otherwise it comes from the story |
| `base` | They asked to start from a particular branch. **Never choose one for them** — the project's setting is used |
| `branch` | They gave an exact branch name |
| `changes` | Their answer about unsaved files: `"save"` or `"carry"` |
| `withoutPlan` | They chose to start without a plan that exists only on this branch |
| `identity` | `{ "name": "…", "email": "…" }` when Git has none; it is set for this project only |

## Read the result

- **Exit 0** — done, or nothing to do. Go on.
- **Exit 3** — a question. Ask it in the person's own terms, then re-run with `--answers`.
- **Exit 4** — a choice is missing, or Git refused. **Nothing was changed.** Show the reason and the options, add their choice to the block and run again.
- If it still cannot start, or the person says no, ask once: *carry on in this folder as it is, or stop?* Never block the work, and never work around it with git commands of your own (no stash, reset, force, or checkout of someone's files).

## How to talk about it

The hook words its questions for the person's role (Setup). Follow it: with people in design, planning or QA say "your copy of the project", "save", "the latest version" — not branch, commit or fetch. Developers get the names.

Names, bases and branch types come from the project's own settings (`git:` in `.evyasys/project.yaml`); `/evyasys:Setup` changes any of them. An unusual branch name is only ever questioned, never refused.

**Nothing is ever committed or pushed on** `main`, `master`, `develop`, `development`, `dev`, `release*`, `production`, `prod`, `trunk` or the project's own integration and production branches — for no role, no default and no fallback. Unsaved files found there can only come along into the new task.
