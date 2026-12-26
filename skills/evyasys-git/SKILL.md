---
name: evyasys-git
description: Use this skill when the user wants to start a task on its own branch, get the latest version, or asks which branch or version they are on, in plain words — "start EVYA-1042", "get the latest", "am I up to date", "which branch am I on". Also used by Build before any code is written. Proposes the branch and where it starts from the project's own settings, asks before anything changes, never stashes, discards or pushes, and quietly does nothing in a project without Git.
trigger: start a task, get the latest version, or where am I (plain words)
user-invocable: false
---

# Skill: evyasys-git

Follow `<plugin-ai>/core/git-flow.md` (`<plugin-ai>` = `${CLAUDE_PLUGIN_ROOT}/.ai`): write the `EVYAGIT` block, run the hook with skill `git`, and put its questions to the user.

- One action per run: `start`, `latest` or `status`. There is no slash command for this.
- "Start EVYA-1042" from someone who builds usually means **Build** (it starts the branch itself). Use this skill alone when they only want the branch.
- Never answer a confirmation for the user, and never run a state-changing git command yourself.
