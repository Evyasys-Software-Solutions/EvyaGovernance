# Design checklist — self-review before you emit the output

## Fit with the existing application
- [ ] The app map was produced from the code and the UI catalog, and the design extends what exists (screens, workflow, rules)
- [ ] The mockup uses only tokens and components from `DESIGN_SYSTEM.md` / `docs/ui/COMPONENT_CATALOG.md`; anything without a catalog match is listed under `new` with the nearest pattern used
- [ ] The same job is done the same way as on existing screens (list behaviour, forms, dialogs, feedback — `docs/ui/INTERACTION_PATTERNS.md`)
- [ ] Nothing in "must not break" (the app map's invariants) is contradicted

- [ ] The look came from `design-ui.js brief` (the real theme values), not from memory or a generic style
- [ ] `matched` names what was taken (theme, components, layout), each with a real project file; the user saw it as a short "What I matched" list
- [ ] No colour, font or spacing that the project's theme does not have; a project without screens was told so plainly

## Certainty
- [ ] Every applicable baseline item has a decision with status `in`, `out` or `default`; every `out` has a reason
- [ ] About eight questions at most, each about a real choice of this feature; nothing technical and nothing the code answers was asked
- [ ] Each decision says who made it (`from`), and `code` names its file
- [ ] Domain questions beyond the checklist were asked or consciously dropped
- [ ] Every business rule has an example; every calculation has a worked value
- [ ] No open question remains — or each is in `openQuestions` with a recommended default and the status is `draft`

## Testability
- [ ] Each behaviour rule is specific enough to write a pass/fail case from, including the negative case
- [ ] Roles and permissions are explicit for every screen and action
- [ ] The "For Plan, Build and Qa" section lists acceptance themes, invariants and test notes

## Mockup
- [ ] One complete, self-contained HTML document: no external links, fonts, images, scripts or network calls
- [ ] Every state in the contract can be switched on in the page (empty, loading, error, no permission, populated)
- [ ] On a revision, only the requested change differs from the previous version, and the changelog says what changed

## Story (only when the user said yes)
- [ ] Business language throughout; acceptance criteria come from the contract and include something that goes wrong
- [ ] ID from the board snapshot; the epic only if it is on the board; points agreed; the user saw the text before it was emitted

## Output contract
- [ ] One `EVYADESIGN` manifest with `id`, `title`, `module`, `featureTypes`, `status`, `review`, `decisions`, `openQuestions`
- [ ] `status: "ready"` only if the user said so **and** the reviewer returned `READY` and nothing is open
- [ ] `CONTRACT` and `CHANGELOG` blocks are complete and terminated; the manifest sets `mockupDraft: true` when a new draft was written
