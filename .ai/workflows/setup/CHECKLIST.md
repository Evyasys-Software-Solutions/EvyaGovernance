# Setup Checklist

## Pre-flight
- [ ] Existing `.evyasys/project.yaml` read (if present) — user shown "what I already know" summary
- [ ] Credential validator located (`credential-validator.js`) — not found: say so once and go on without the checks
- [ ] `/evyasys:Setup <part>` asked about that part only, set `only`, and went back to the interrupted work

## PM tool selection (Step 1)
- [ ] User asked exactly once which of the 4 tools to use
- [ ] Only tool-specific fields required for the chosen tool are collected
- [ ] No re-asking for values already saved to `project.yaml`

## PM credentials (Step 1a) — skip if Local folder only
- [ ] All required fields for the chosen tool collected (Azure: org+project+PAT / JIRA: domain+key+email+token / GitHub: owner+repo+project#+token)
- [ ] Validator called immediately with the collected credentials
- [ ] Validator success message shown verbatim to user
- [ ] On failure: try again · leave it out for now · save it unchecked — nothing stops Setup

## Notification tool (Step 2)
- [ ] User asked exactly once which of the 5 channels to use
- [ ] Only channel-specific fields required for the chosen channel are collected

## Notification credentials (Step 2a) — skip if Not needed
- [ ] Validator called immediately with the collected credentials/webhook
- [ ] Test message actually sent to the channel (for Teams/Slack) — user asked to confirm it appeared
- [ ] On failure: the same three choices as for the board

## Release/PDF branding (Step 3) — optional
- [ ] User offered clear skip path
- [ ] Sensible defaults for brand colour (`#0078d4`) and output dir (`.evyasys/releases/`)

## Context compression (Step 3a)
- [ ] `~/.evyasys/settings.json` read first
- [ ] If `compress` key already set: no question asked; `compress_preference = "keep"`
- [ ] If not set: one-time Y/N question asked; preference saved to `~/.evyasys/settings.json`
- [ ] Compression choice never asked twice on the same machine

## Role and Git (Step 3b)
- [ ] Role asked once per person; saved on this computer only
- [ ] "Uses Git?" asked once; a recorded "no" is not asked again unless the user brings it up
- [ ] Detected values shown in one summary; anything not found has a default, nothing stops Setup
- [ ] Technical questions only for Developer / All
- [ ] User told that the QA and owner names are committed with the project; no token or webhook in any `git_*` field
- [ ] First time: "Quick" or "Step by step" offered; Quick asked only board, messages, role, Git summary and the server offers
- [ ] One branch for both: asked whether a merge into it is live (default no)
- [ ] The build check offered only with a detected command; required only after a green run and a yes; the pipeline scan of Aikido only on request, named as not tried by us
- [ ] Delivery automation offered only for GitHub / Azure Repos; its server steps shown one at a time; secrets typed by the user outside this chat

## Confirmation (Step 4)
- [ ] Summary table shown before any file is written
- [ ] Sensitive values (tokens, passwords) shown as `•••••••` — never printed in plain text
- [ ] User asked explicit "save this configuration?" question
- [ ] Nothing written to disk without a yes

## Output (Step 5)
- [ ] Exactly one `<!-- EVYACONFIG ... -->` block emitted
- [ ] All config fields present in the JSON (empty strings for unused)
- [ ] Closing message references `/evyasys:Docs` as the next step (it also writes module knowledge — no separate command)
