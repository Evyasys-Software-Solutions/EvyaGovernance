# Checklist — /evyasys:Architecture (self-review before the output)

- [ ] I read the brief, not the repository; every claim cites a path I opened.
- [ ] Every category of the standard is covered or explicitly "not applicable" with the reason.
- [ ] `client/` decisions are stated first and nothing contradicts them; a document the client replaced is not regenerated.
- [ ] Constants, enums, API paths, tokens, icons and paddings are described as found in this project before anything is proposed.
- [ ] Every generic method proposed names who will use it (two or more places) and where it lives (shared / core).
- [ ] Query advice names the column, the index or the batch, not just "optimise".
- [ ] Missing work is in `stories` with acceptance criteria in business terms, and in `BACKLOG.md`.
- [ ] I did not emit `RULES.md`, `REGISTRY.md` or `DECISIONS.md` (generated), and where the project already documents a topic I wrote only the delta and said `Defers to <path>`.
- [ ] Each document is compact (a page or two, one-line bullets, links to module knowledge instead of repeating it).
- [ ] No source code was changed; no document outside the allowed names; no secrets.
