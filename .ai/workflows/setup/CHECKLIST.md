# Setup Checklist

## Before asking
- [ ] `setup-status.js --json` run in the project folder; "Already set" and "Skipped" shown first
- [ ] `/evyasys:Setup <part>`: `--part` used, only that part asked, `only` set, and went back to the interrupted work
- [ ] First time: "Quick" or "Step by step" offered; Quick asked only the groups marked `quick`

## Questions
- [ ] Only what is listed under `questions` was asked, group by group; nothing set, skipped or not applicable was asked
- [ ] Every question said what it means, where it is used, the recommendation, and what happens without it — in the script's words
- [ ] After the answers that decide what comes next, the script was asked again with `--assume` (never with a secret)
- [ ] A `summary` group was one table and one question
- [ ] "No" and "skip" went into `skipped`; "later" did not
- [ ] Git settings: no token or webhook in any `git_*` field; names of tester and owner named as visible to everybody with the code
- [ ] The build check made required only after a green run and a yes; the pipeline scan of Aikido only on request, named as not tried by us

## Sign-ins
- [ ] Checked at once with `credential-validator.js`; the message shown as it is. Teams / Slack: the user confirmed the test message arrived
- [ ] On failure: try again · leave it out for now · save it unchecked — nothing stops Setup
- [ ] Secrets for the server typed by the user outside this chat, the server steps shown one at a time

## Confirmation (Step 3)
- [ ] Summary table shown before any file is written
- [ ] Sensitive values (tokens, passwords) shown as `•••••••` — never printed in plain text
- [ ] User asked explicit "save this configuration?" question
- [ ] Nothing written to disk without a yes

## Output (Step 4)
- [ ] Exactly one `<!-- EVYACONFIG ... -->` block emitted
- [ ] All config fields present in the JSON (empty strings for unused)
- [ ] Closing message references `/evyasys:Docs` as the next step (it also writes module knowledge — no separate command)
