# Contributing to Evyasys

Thanks for helping! Evyasys is an open-source Claude Code plugin (MIT).

## Ways to help
- **Report a bug or ask a question** — open an [issue](https://github.com/Evyasys-Software-Solutions/EvyaGovernance/issues/new/choose). Run `/evyasys:Diagnose` first and paste its summary.
- **Suggest a feature** — describe the problem you want solved, not only the solution.
- **Send a pull request** — small, focused changes are reviewed fastest.

## Develop locally
```bash
git clone https://github.com/Evyasys-Software-Solutions/EvyaGovernance.git
cd EvyaGovernance
npm install          # only node-fetch
npm test             # node --test — must stay green
```
Use `EVYASYS_DRY_RUN=1` so nothing reaches a real board or chat while you test.

## Standards
The authoritative rules are in [CLAUDE.md](CLAUDE.md): CommonJS, `const` by default, async/await, guard clauses, single quotes, comments only for the *why*, no dead code, hooks orchestrate and `scripts/lib` does the work, every external call wrapped in `runIntegration`, `ctx.confirm` before any board or chat action, never pass Evyasys IDs to a PM tool.

## Pull request checklist
- [ ] `npm test` passes and new behaviour has a test
- [ ] No secrets, tokens or personal data in code, tests or docs
- [ ] Docs updated (README / `docs/COMMANDS.md` · `docs/CONFIGURATION.md` / the command's `SKILL.md` / `CHANGELOG.md`)
- [ ] Breaking changes called out first in the changelog entry

By contributing you agree your work is released under the [MIT license](LICENSE).
