---
name: evyasys-git
description: Use this skill when the user wants to start a task on its own branch, save or share their work, get the latest version, or asks which branch or version they are on, in plain words — "start EVYA-1042", "save my work", "get the latest", "am I up to date", "which branch am I on". Also used by Build before any code is written. Proposes the branch and where it starts from the project's own settings, asks before anything changes and about work that is still open, opens a draft pull request with the first save, never stashes, discards, forces, merges a pull request or writes to a protected branch, and in a project without Git only says so in one line.
trigger: start a task, save the work, get the latest version, or where am I (plain words)
user-invocable: false
---

# Skill: evyasys-git

Follow `<plugin-ai>/core/git-flow.md` (`<plugin-ai>` = `${CLAUDE_PLUGIN_ROOT}/.ai`): write the `EVYAGIT` block, run the hook with skill `git`, and put its questions to the user.

- One action per run: `start`, `save`, `latest` or `status`. There is no slash command for this.
- "Start EVYA-1042" always means: create the branch, then offer Build in one line. "Build EVYA-1042" is **Build** (it starts the branch itself).
- "Save my work" right after Setup needs no story: the settings get a branch of their own.
- "Save", "commit this", "push it", "share it" and "open a pull request" are all `save`. "Finish", "deliver" or "ready for QA" is **Build**: only it proves the work and marks the pull request ready.
- Never answer a confirmation for the user, and never run a state-changing git command yourself.
