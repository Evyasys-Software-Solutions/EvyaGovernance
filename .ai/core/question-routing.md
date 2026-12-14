# Question routing — who asks what, and when

Questions are cheap early and expensive late. Each kind is asked where its answer is cheapest to use, and **only after the sources have been scanned**.

## Scan first, ask second

Before any question, read what already answers it: the epic, the story and its acceptance criteria, linked issues and bugs, the knowledge base
(`.evyasys/knowledge/index.md`, including `design/<id>/DESIGN_CONTRACT.md`), the docs under `.evyasys/docs/`, and the code. A question whose answer is
written there is never asked; it is stated as an assumption with its source ("Per EVYA-1042 AC3, …").

## Where each kind belongs

| Kind | Asked in | Examples |
|---|---|---|
| **Feature / behaviour / UX** — what the user sees and what the business rule is | **Design** (screens, mockups) or **Plan** (stories without a screen) | sorting, search, paging, roles, empty and error states, validation rules, out-of-scope boundaries |
| **Technical** — how it is built inside the existing system | **Build**, Gate 1 | which module owns it, migration, library choice, performance limits, test approach |
| **Verification** — what proves it works | **Qa** | environments, test data, credentials |

- A feature question found at Build is **not** a blocker: if the story or contract is silent, Build records an explicit assumption in the DevSummary, proceeds, and lists it
  for the product owner to confirm. It never stops a build for product intent — only for a genuine technical ambiguity it cannot resolve from the code.
- Stories or issues that **already exist** carry their questions with them: Plan and Design ask only what the existing text leaves open; Build reads the resulting contract.
- **New work** (a manual prompt, no story yet): Design or Plan asks the feature questions up front, in one batch, with a recommended answer for each; the answers are saved
  (design contract, story acceptance criteria) so Build never has to ask them again.
- Manual prompts and stories take the same road. The only difference is where the text comes from.

## Form

One batch per gate, each question with its reason and a recommended default, so the answer can be "go with your recommendations".
