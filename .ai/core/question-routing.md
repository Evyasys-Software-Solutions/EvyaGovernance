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

## Understand first, then ask, then conclude (Design and Plan)

A design or a plan is never concluded on a guess. Before either command produces its result it goes through three steps, in this order:

1. **Concept read.** After scanning the sources, state in 4–6 lines what you understood: the goal, who uses it, what exists today (with `path:line`), what changes, what is out of scope. This is shown first, in the same message as the questions, so a misunderstanding is corrected before it costs a round of answers.
2. **Functional coverage check.** Walk the functional dimensions below and give each one a status: *answered* (cite the source), *assumed* (default, with the reason) or *open* (a question). Only open ones are asked, in one batch with recommended answers.
3. **Conclusion gate.** The result (design contract, epics and stories) is produced only when no dimension is open: every one is answered, assumed or explicitly out of scope. If an answer opens a new gap, ask only that follow-up. When the user says "defaults", every open item takes its recommended default and is recorded as an assumption.

| Functional dimension | What to settle |
|---|---|
| Goal & users | the outcome, the roles, who approves, who only views |
| Entry & flow | how the user gets there, the steps, success and failure paths, cancel / resume |
| Data | the fields, their meaning, required / optional, limits, defaults, sample values |
| Validations | every check on screen and on save, the message for each |
| Calculations | formulas, rounding, units, what is stored and what is derived |
| Business rules | statuses and transitions, permissions, limits, date and money rules, what must never happen |
| Linked modules | what it reads from or writes to other modules, and what those modules show afterwards |
| Messages & history | what is logged, audited, e-mailed or shown; wording and language |
| Lists & reports | sorting, search, paging, filters, export, empty and error states |
| Existing data | migration, effect on records already there, reports that change |
| Scale & rhythm | volume, frequency, time-sensitive behaviour, concurrency |
| Boundaries | what is explicitly not part of this |

The module knowledge base (`.evyasys/knowledge/modules/<module>/`) answers many of these before a person is asked: read the overview and the document for the dimension (`validations.md`, `business-rules.md`, `linked-modules.md`) first.

## Build — all technical questions, once, before the first line of code

Build walks the technical checklist in its `QUESTIONING.md` (module and placement, reuse and extension, data, API, frontend ↔ backend parity, security, errors and logging, performance, rollout, tests, documentation impact) and asks everything still open in **Gate 1**. After Gate 1 the run is autonomous — write, review, security, checks, knowledge — so nothing interrupts it and nothing is guessed, and the output does not get worse for lack of an answer.
