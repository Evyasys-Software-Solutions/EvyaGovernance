---
name: evyasys-docs-sync
description: Use this skill when code changed and the documents that describe it must follow (module knowledge, architecture, security, project documents), without any command. Runs when Evyasys reports that documents no longer match the code, after a change the user asked for in plain words, or when the user says "update the docs", "are the docs still right?", "bring the documentation up to date". Finds the affected sections in code, gives only those to small specialists in parallel, asks before a written rule changes, and keeps what a person wrote. In a project without documents it does nothing.
trigger: the documents must follow a change in the code (automatic, or in plain words)
user-invocable: false
---

# Skill: evyasys-docs-sync

Follow `<plugin-ai>/core/docs-sync.md` (`<plugin-ai>` = `${CLAUDE_PLUGIN_ROOT}/.ai`).

- It only updates documents that exist. Creating them is `/evyasys:Docs`, `/evyasys:Architecture` or `/evyasys:Security`, and only when the person asks.
- Inside `/evyasys:Build` this skill is not run: Build has the same step (Phase 6b).
- "Are the docs still right?" is answered by `docs-sync.js status` alone: no agent, nothing written.
