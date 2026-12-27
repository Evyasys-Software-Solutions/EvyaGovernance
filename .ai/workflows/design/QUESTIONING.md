Before asking anything, follow `<plugin-ai>/core/question-routing.md`: scan the epic, story, issues, knowledge base and code first; feature, behaviour and UX questions are asked here, technical ones are left for Build.

# Questioning Strategy — Design

The goal is a design with **no unknowns**, at the lowest cost to the user: about **eight real choices at most**, all of them about their work, none about technology. The user is usually one person iterating alone, so questions come in
**one batch per round**, each with a recommended default, and "defaults" is a valid one-word answer to a whole group.

## Rules

00. **Module and documents are never parameters.** The module comes from `kb-standard.js resolve --files <screens found> --text "<request>"` (free; ask only on `next: ask`, and when the user is unsure use `survey`, never a repository scan). The user's own documents are the ones in `inputs/` — read them before asking, ask only what they leave open.
0. **Concept read first, conclusion last.** The first message restates in 4–6 lines what you understood (goal, users, what exists, what changes, what is out) and then asks. The contract and the mockup are produced only when the functional coverage check in `question-routing.md` has no open dimension — a screen is never drawn from a guess.
1. **Code first.** An item the code already answers (the app map, `seen` in `design-ui.js brief`) is recorded with `from: "code"` and its `source`, and shown in one short *"As in the rest of your application:"* list — not asked. Ask only when the request wants it different, and then name the place: *"Customers can be exported to Excel today. The same for vendors?"*
1a. **Logical, not generic.** Build each question from what you found: the real statuses, roles, fields and neighbouring screens. *"An invoice is Draft, Sent or Paid today. Can a paid one still be changed?"* — never *"What is the data lifecycle?"*. A question whose answer would not change the design is not asked. Do not ask about two things that exclude each other, and do not ask what an earlier answer already settled.
2. **Only the applicable items.** Run `node "$EVYA_AI/../scripts/lib/design-pipeline.js" baseline --types <featureTypes>` for the list that applies to this feature
   (list, form, detail, workflow, report, dashboard). `ask: person` → ask it, in the words of this feature. `ask: code-first` → the code, else the default; ask only when the request changes it. `ask: never` → technical or derived: decide it from the code or the default and record it, never ask. The project may have added its own items in `.evyasys/knowledge/design/baseline.json` — ask those too.
3. **Numbered, with a suggestion.** One flat list, the most important first. Each question shows the way you suggest and, where it helps, why.
   The user answers by number, or says "defaults" for everything that is left.
4. **Out of scope is an answer.** "No export" is a decision (`out`, with the reason "not needed now"), recorded — not a skipped question.
5. **Domain knowledge.** Add the questions an experienced analyst of this kind of feature would ask that the checklist lacks (rules of the business domain, regulatory
   limits, data retention, integration failure behaviour). They count towards the eight: when you add one, drop or default a weaker one.
6. **Right size.** A small change to an existing screen needs two to four questions; a new module up to about eight. More only when the user wants to go deeper. Never pad.
7. **Ask again only on a real gap.** On a revision, ask only the questions the requested change opens.

8. **Ask for their idea, not only their approval.** At a real choice show the recommended way first, one alternative, and "or tell me how you would do it". One or two such invitations per round are enough.

## Format

```
What I understood: <4–6 lines>

As in the rest of your application (from the code — tell me if one should differ):
 · 25 rows per page, newest first (Customers list)
 · Export to Excel (Customers list)
 · Only the Finance role may edit (Invoices)

Please decide — or answer "defaults":
 1. <question in the words of this feature> — I suggest: <default>, because …
 2. …
```

When the user answers, record each answer as a decision (`in` / `out` / `default`) with a one-line reason and `from: "person"`; what they left to you gets `from: "default"`; anything still open becomes an `openQuestion`.
