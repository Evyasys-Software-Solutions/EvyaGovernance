# Questioning Strategy — /evyasys:Plan

Ask only when a missing answer **changes the plan** and nothing already loaded answers it.

## Before asking, check
1. `CONTEXT.md`, the knowledge base and the quality-gate docs.
2. The board snapshot (does an existing story already define this?).
3. The code (does it already implement or constrain this?).

If any of them answers it, do not ask. If a reasonable default exists, record it as an **Assumption** in the story instead.

## Blocking questions, in priority order
1. Actor / role ambiguity — who performs or approves this
2. Workflow ambiguity — what happens, in what order, on failure
3. Epic boundary — is this one outcome or several
4. Data and integration — which system owns the data; what already exists
5. Non-functional — volume, latency, retention, compliance when they would change the design
6. Acceptance ambiguity — what "done" means to the business

## How to ask
- **One question at a time**, each with a one-line reason ("this decides whether the lock is per account or per device").
- Offer 2–3 concrete options with a recommendation when the space is small; otherwise ask openly.
- Never ask the user to decide a technical matter a standard already settles.
- Never bundle unrelated questions. Never ask for permission to proceed inside a phase.

## Stop asking when
Every remaining unknown is either answered by the code/docs or safe to record as an assumption.
