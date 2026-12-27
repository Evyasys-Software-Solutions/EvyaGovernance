# Checklist: /evyasys:Plan self-review

Run silently before showing each gate's content. Fix failures — do not report them. The hook re-checks the
mechanical items (✱) with code and will reject the plan if they fail.

## Epic decision (Gate 1)
- [ ] Decision is based on the Phase 0 snapshot only — no extra board query
- [ ] Every candidate has evidence (overlapping stories/modules), not just a title match
- [ ] A Done/Closed epic was not chosen as the target
- [ ] New epic ID comes from the snapshot; rationale explains why no existing epic fits

## Stories (Gate 2 / 3)
- [ ] ✱ Every story has an epic, points (≤ 13) and a title
- [ ] Each story is a vertical slice with independent value (INVEST)
- [ ] ✱ All required sections present and non-trivial; no placeholders
- [ ] ✱ ACs labelled AC1…, Given/When/Then, independently testable, none under ~40 characters
- [ ] ACs cover happy path, validation, permissions, failure and edge behaviour
- [ ] No implementation detail in the story (no class names, tables, routes, code)
- [ ] Impacted Areas flags set correctly — a missed flag skips a downstream quality gate
- [ ] Planned from a design: every story carries `Design: <id>`, and a story that already named this design was continued, not written twice
- [ ] Out of Scope and Assumptions are explicit; nothing relies on an unrecorded guess
- [ ] Story IDs allocated sequentially from the snapshot — no collisions

## Technical analysis (Phase 5)
- [ ] Each source file was read exactly once; the inventory cites the file for every schema/contract fact
- [ ] A reference implementation was found (or "greenfield" stated) for each unit of work
- [ ] Reuse candidates were searched before proposing anything new
- [ ] Shared files and cross-story sequencing identified

## Tasks (Gate 4)
- [ ] ✱ 2–8 tasks per story; last is QA; numbered 1..N in order; each ≤ 8 h
- [ ] ✱ Every AC is covered by ≥ 1 task; every task lists the ACs it covers
- [ ] ✱ All sections required for the task's layer are present, substantive, and free of placeholders
- [ ] ✱ Data Model has columns as a table, a migration name **and** a rollback — or a reasoned N/A
- [ ] ✱ API Contract names method + route (or event/queue) — or a reasoned N/A
- [ ] ✱ Technical Guidance lists exact file paths in a table
- [ ] ✱ No code fences (except mermaid/text), no SQL, no pseudo-code
- [ ] ✱ Dependencies exist and are acyclic
- [ ] Design decisions state the rejected alternatives and the reference implementation mirrored
- [ ] Every failure mode has an exact system behaviour; security and performance are addressed
- [ ] Slices are logically complete — not "all DB / all services / all controllers"
- [ ] Shared work is written once; other stories depend on it
- [ ] QA task has Happy, Positive, Negative, Edge and Regression rows and an e2e spec path for UI ACs
- [ ] Nothing contradicts another story's contract for the same file or table

## Knowledge base
- [ ] Existing files were read first; emitted files are complete, not fragments
- [ ] Decisions record alternatives rejected; no secrets; links use story/task IDs

## Output
- [ ] Blocks in order: epics → stories → tasks → knowledge → manifest
- [ ] ✱ Manifest task order/numbering matches the `## Task N` blocks; IDs match block IDs
- [ ] ✱ Every block is terminated; nothing is truncated
