---
name: evyasys-setup
description: One-time (or update) configuration wizard — confirms project folder, checks existing config, validates PM tool credentials live, collects notification credentials, and persists non-sensitive config to .evyasys/project.yaml with encrypted credentials to ~/.evyasys/credentials.
trigger: /evyasys:Setup
---

# evyasys:Setup

One-time (or update) configuration wizard for a project.

## Agent workflow

Read and follow these two files in order:

1. `.ai/workflows/setup/AGENT.md` — agent role, rules, and constraints
2. `.ai/workflows/setup/PROMPT.md` — exact question sequence, credential validation commands, and the EVYACONFIG block format to output at the end

**Do not skip loading these files.** The EVYACONFIG output block is what the post-agent hook uses to save credentials and project config — without it, nothing is persisted.

## What it does

1. Runs `scripts/lib/setup-status.js`: what is set, what is skipped (and how to turn it on), what is still open. Shows the first two.
2. Asks only what is open, one group at a time. Every question says what it means, where it is used, the recommendation and what happens without it (`scripts/lib/setup-catalogue.js`). Questions that do not apply (no Git, no board, …) do not appear.
3. **Checks a sign-in at once** with a live call and offers try again · leave it out · save it unchecked.
4. Suggests what it can detect (branches, names, commit style) in one table to accept or change.
5. Shows one confirmation of what changes.
6. Outputs an `<!-- EVYACONFIG { ... } -->` block — the hook parses this and saves config to `.evyasys/project.yaml`, credentials (encrypted) to `~/.evyasys/credentials`, and what was skipped on this computer.

## When to run it

- First time setting up Evyasys in a new project folder.
- When switching PM tools or notification channels.
- When credentials expire or change.

## Output

Configuration is persisted by the post-agent hook. The agent does **not** write files — it outputs the structured EVYACONFIG block and the hook saves everything.

## Usage

```
/evyasys:Setup                  what is set, and only the questions that are still open
/evyasys:Setup board            only the board (or: messages, git, pull-requests, release, you); also turns it back on after a "no"
/evyasys:Setup status           only show the settings; ask and change nothing
```

Nothing is compulsory: what is left out is offered again when a command needs it, and a "no" is remembered on your computer: it is listed as skipped, not asked again (`.ai/core/setup-needs.md`).
