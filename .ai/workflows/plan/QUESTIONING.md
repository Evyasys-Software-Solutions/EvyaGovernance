Before asking anything, follow `<plugin-ai>/core/question-routing.md`: scan the epic, story, issues, knowledge base and code first; feature and behaviour questions are asked here (Plan, or Design when a screen is involved), technical ones are left for Build.

# Questioning Strategy — /evyasys:Plan

Ask only when a missing answer **changes the plan** and nothing already loaded answers it.

## Before asking, check
1. `CONTEXT.md`, the knowledge base and the quality-gate docs.
2. The board snapshot (does an existing story already define this?).
3. The code (does it already implement or constrain this?).

If any of them answers it, do not ask. If a reasonable default exists, record it as an **Assumption** in the story instead.

## Modules are never asked

Which module a story belongs to is worked out, not asked: `node "$EVYA_AI/../scripts/lib/kb-standard.js" resolve --files <the code the story touches> --text "<epic and story title>"` — record the module in the story's header. Only `next: ask` becomes a question (one, recommended first); if the user is unsure, run `kb-standard.js survey --files <files>` (folder names only — never the whole repository) and decide as the expert, recording the choice as an assumption.

## Understand before you split

Open the first message with a 4–6 line **concept read** (goal, users, what exists today, what changes, what is out), then the questions. Walk the functional dimensions in `question-routing.md` (goal & users, flow, data, validations, calculations, business rules, linked modules, messages & history, lists, existing data, scale, boundaries): answered ones are cited, defaults are stated as assumptions, only open ones are asked. **No epic or story is drafted while a dimension is open** — one gap that changes the split, the acceptance criteria or the estimate is worth a question; a gap that does not is an assumption.

## Blocking questions, in priority order
1. Actor / role ambiguity — who performs or approves this
2. Workflow ambiguity — what happens, in what order, on failure
3. Epic boundary — is this one outcome or several
4. Data and integration — which system owns the data; what already exists
5. Non-functional — volume, latency, retention, compliance when they would change the design
6. Acceptance ambiguity — what "done" means to the business

## How to ask
- **One numbered batch per gate**, each question with a one-line reason ("this decides whether the lock is per account or per device") and a **recommended answer**, so "go with your recommendations" is a valid reply. The priority order above only orders the batch.
- Offer 2–3 concrete options with a recommendation when the space is small; otherwise ask openly.
- Never ask the user to decide a technical matter a standard already settles.
- Never ask for permission to proceed inside a phase.

## Stop asking when
Every remaining unknown is either answered by the code/docs or safe to record as an assumption.
