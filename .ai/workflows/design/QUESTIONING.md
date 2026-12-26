Before asking anything, follow `<plugin-ai>/core/question-routing.md`: scan the epic, story, issues, knowledge base and code first; feature, behaviour and UX questions are asked here, technical ones are left for Build.

# Questioning Strategy — Design

The goal is a design with **no unknowns**, at the lowest cost to the user. The user is usually one person iterating alone, so questions come in
**one batch per round**, each with a recommended default, and "defaults" is a valid one-word answer to a whole group.

## Rules

00. **Module and documents are never parameters.** The module comes from `kb-standard.js resolve --files <screens found> --text "<request>"` (free; ask only on `next: ask`, and when the user is unsure use `survey`, never a repository scan). The user's own documents are the ones in `inputs/` — read them before asking, ask only what they leave open.
0. **Concept read first, conclusion last.** The first message restates in 4–6 lines what you understood (goal, users, what exists, what changes, what is out) and then asks. The contract and the mockup are produced only when the functional coverage check in `question-routing.md` has no open dimension — a screen is never drawn from a guess.
1. **Code first.** After the app map, every baseline item the code already answers is shown as *"Today: <what exists> (`path:line`) — keep? (Y / change)"*, not asked.
2. **Only the applicable items.** Run `node "$EVYA_AI/../scripts/lib/design-pipeline.js" baseline --types <featureTypes>` for the list that applies to this feature
   (list, form, detail, workflow, report, dashboard). The project may have added its own items in `.evyasys/knowledge/design/baseline.json` — ask those too.
3. **Grouped, numbered, with defaults.** Present the groups in order — Purpose and users · Lists · Forms · Screen states · Data and rules · Workflow ·
   Non-functional · Integration and impact · Quality · Boundaries — skipping groups with no applicable item. Each question shows its default from the checklist.
   The user answers by number, says "defaults" for a group, or "defaults for everything else".
4. **Out of scope is an answer.** "No export" is a decision (`out`, with the reason "not needed now"), recorded — not a skipped question.
5. **Domain knowledge.** Add the questions an experienced analyst of this kind of feature would ask that the checklist lacks (rules of the business domain, regulatory
   limits, data retention, integration failure behaviour). Keep these to the few that change the design; mark them as extra items.
6. **Right size.** A small change to an existing screen gets the short list (typically 6–10 questions); a new module gets the full list. Never pad.
7. **Ask again only on a real gap.** On a revision, ask only the questions the requested change opens.

8. **Ask for their idea, not only their approval.** At a real choice show the recommended way first, one alternative, and "or tell me how you would do it". One such invitation per group is enough.

## Format

```
Before I design this, I mapped what exists. Please confirm or change (reply "defaults" to accept every default):

Purpose and users
 1. Who uses it and what outcome matters?  — suggested: <default>
Lists
 2. Sorting: today <existing behaviour> (path:line) — keep?
 3. Paging: …  — suggested: <default>
…
Extra questions from the domain
 n. …
```

When the user answers, record each answer as a decision (`in` / `out` / `default`) with a one-line reason; anything still open becomes an `openQuestion`.
