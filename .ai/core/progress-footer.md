# Progress footer — always show which agents work, how long it may take and what is next

Every delivery command shows the user, at the bottom of each message, the whole picture: the command, the phase, the agents working, the time taken, an estimate of the time left
and what comes next. The numbers come from `scripts/lib/run-status.js` (recorded timestamps and the median of earlier runs on this project), **not from your guess** — never write
the footer by hand and never invent a duration.

## Steps

0. **Show the plan first** (once, before any work): `… run-status.js outlook --command <Command> --phases "<phases below>" --agents "<Phase>=<agent>,<agent>;…"` — every phase with its likely time and agents, the total,
   and a near-by finish time. Paste it as-is. It is an estimate, labelled rough until the command has run before on this project.
1. **Start** (right after Step 0, before the first phase):
   `node "<plugin>/scripts/lib/run-status.js" start --command <Command> --phases "<phases below>" --next "<first thing the user will be asked>"`
2. **At each phase change:** `… run-status.js phase --name "<phase>" --next "<what follows>"`. Phase names starting with `Gate` are the user's turn — they show as "waiting for you" and are not counted in the estimate.
3. **Around each specialist:** `… agent-start --name <agent> --model <model>` before you spawn it and `… agent-end --name <agent>` when it returns (for parallel agents, start each one).
4. **Show the footer:** the output of each call above is the footer. Paste it as the **last lines of your message**, after your content — at least at every phase change and every gate.
5. **End:** `… run-status.js end` when the hook has finished; paste the final line.

The estimate is labelled *rough estimate* on a project's first runs and *from earlier runs* afterwards. It is an estimate: say so if the user asks, and never promise a finish time.

## Phases per command

| Command | `--phases` |
|---|---|
| Design | `Load,Map,Gate 1,Specify,Mockup,Review,Gate 2,Hook` |
| Plan | `Load,Snapshot,Gate 1,Story plan,Gate 2,Story drafts,Gate 3,Task drafts,Gate 4,Hook,Gate 5` |
| Build | `Load,Gate 1,Reference,Gate 2,Code,Review,Verify,Knowledge,Gate 3,Hook,Gate 4` |
| Qa | `Load,Scan,Design cases,Run,Report,Hook,Gate 1` |
| Docs | `Load,Map,Write,Check,Gate 1,Hook` |

Rename nothing: the names are keys for the history. A phase you skip is simply not entered; an extra phase is appended.

## Example

```
▸ /evyasys:Build · phase 6 of 11: Review · elapsed 11m · working: spec-reviewer (opus, 1m), quality-reviewer (opus, 1m), security-reviewer (opus, 1m)
  ~14m remaining (from earlier runs) + your review at 2 gates · done ≈ 15:42 · next: Verify — affected checks, then Gate 3
```
