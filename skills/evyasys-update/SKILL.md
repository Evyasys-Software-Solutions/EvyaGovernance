---
name: evyasys-update
description: Updates the Evyasys plugin — shows version diff, changelog highlights, always asks about compression state (update / enable / disable / keep), then guides the update one step at a time. Compression preference is saved to ~/.evyasys/settings.json and never reset by plugin updates.
trigger: /evyasys:Update
---

# evyasys:Update

Updates the Evyasys plugin and manages context compression with explicit user consent.

## What it does

1. Shows current plugin version vs latest on GitHub + changelog highlights.
2. **Always checks compression state** — reads `~/.evyasys/settings.json` and asks:
   - If enabled: Update / Keep / Disable
   - If disabled: Enable / Keep disabled
   - If not configured: Enable / Skip
3. Acts on user's compression choice (update engine, enable, disable, or leave unchanged).
4. Shows the next update step only, checks it took effect when you say done, then shows the next.

Commands always run from the version Claude Code loaded, so an old version folder left in the cache is never read. When you are already on
the latest version, Update offers to delete those old folders (asks first). Project config, credentials, docs and board artefacts are never
touched; `~/.evyasys/settings.json` is only written when the user explicitly chooses a compression action.

> **For a broken install** (commands missing after Update), run `/evyasys:Repair`.

## Compression persistence

Compression preference is stored in `~/.evyasys/settings.json`:
```json
{
  "compress": {
    "enabled": true,
    "version": "1.2.3",
    "updated_at": "2026-06-21"
  }
}
```
Plugin updates **never modify this file**. It is owned entirely by the user.

## What happens after

One step at a time, each shown after the previous one is checked:

| Step | What you run |
|---|---|
| 1 | `/plugin marketplace update EvyaGovernance` |
| 2 | In a terminal: `claude plugin update evyasys@EvyaGovernance` |
| 3 | `/reload-plugins` |
| 4 | Quit Claude Code and reopen it — a message confirms the new version |

## Usage

```
/evyasys:Update
```

No arguments needed.
