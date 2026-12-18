# /evyasys:Architecture — prompt

<HARD-GATE>
Nothing is written until the hook has run and the person has confirmed. This command changes no source code and never writes to `.evyasys/architecture/client/`.
</HARD-GATE>

Modes (first argument): `--scan` (default; read the structure, write the documents), `--advise` (also suggest structure, generics, queries and UI improvements and the remediation backlog), `--init` (the project has no core structure: design one that covers everything), `--check` (report only; write the scan summary, no documents).

## 1. Load once
1. `node "$EVYA_AI/../scripts/lib/context-pack.js" --command Architecture` — read in the order it lists.
2. `node "$EVYA_AI/../scripts/lib/arch-scan.js" brief` — the structure, the pillars present and missing, the findings by rule, the duplicates and the client settings. This replaces scanning the repository; open only the files it names.
3. Existing documents, in this order of authority: `client/` → the project's own architecture documents (the brief's `projectDocs`: `ARCHITECTURE.md`, `docs/architecture*`, `CONVENTIONS`, coding standards, ADRs) → `evyasys/`. A file in `client/` with the name of one of ours replaces it — do not regenerate that document. **Where the project already documents a topic, do not rewrite it:** write only what the code shows that their document does not say, open it with `Defers to <path>`, and never contradict it.
4. `RULES.md`, `REGISTRY.md` and `DECISIONS.md` are generated from the code by the hook (and by Build after every story) — **never emit them**; they update on their own unless the client set `auto_docs: off`.

## 2. Understand
State in three lines what the application is, what its structure is today (layers, module style, what is shared) and which pillars are missing. If the structure cannot be told from the brief, ask the person once (recommended answer first); never walk the whole repository.

## 3. Decide the mode's work
- **scan** — document what is: `ARCHITECTURE.md`, `CORE_SERVICES.md`, `CONVENTIONS.md`, `DATA_ACCESS.md`, `UI_THEME.md` from the code (names, constants, enums, API paths, tokens found), citing paths.
- **advise** — as scan, plus a story draft for every missing generic building block (`generics.missing` in the brief) in business language with Given / When / Then criteria, size, blocking and developer notes (the hook saves them as drafts Plan offers first), plus for every finding group in the brief the expert fix, the generic method to create (and who would use it), query and index advice, UI token / component / icon / padding / image advice, and `BACKLOG.md`.
- **init** — for each missing pillar, design it completely: folder layout, base repository / service, wrappers (HTTP, storage, mail, cache, queue, logger), constants / enums folders by level, naming table, token file (colour, spacing, radius, type, z-index, dark theme), shared table / form / modal / icon set, error type and response envelope. Say what a first module looks like. Then `BACKLOG.md` for adopting it step by step.
- **check** — no documents; the summary is the scan.
Spawn `evyasys-architect` (model `opus`) with the brief, the mode, the existing documents and the client settings; give it nothing else. Without the `Agent` tool do it inline as a reviewer who did not write the code.

## 4. Stories
Where a fix needs work that is not on the board, put it in the manifest's `stories` (title, module, why, acceptance criteria written in business terms, in the order that removes the most risk) and in `BACKLOG.md`. Tell the person they can have `/evyasys:Plan` create them.

## Output
```
<!-- EVYAARCHITECTURE { "mode": "advise", "summary": "<two sentences>", "stories": [ { "title": "Every list searches and sorts the same way", "module": "shared", "why": "people learn one behaviour and a fix is made once", "acceptance": ["Given any list When a user sorts Then the order is kept", "Given a long list When a user searches Then results appear quickly"], "size": "small", "blocking": false, "notes": { "where": "shared/", "create": ["one list engine"] } } ], "decisions": [ { "topic": "...", "choice": "...", "reason": "..." } ] } -->
=== EVYA_ARCHDOC: ARCHITECTURE.md ===
# Architecture
...
=== END_EVYA_ARCHDOC: ARCHITECTURE.md ===
```
One block per document from: `ARCHITECTURE.md`, `CORE_SERVICES.md`, `CONVENTIONS.md`, `DATA_ACCESS.md`, `UI_THEME.md`, `BACKLOG.md`. **Compact is a requirement:** a large ERP must stay readable — per-module detail belongs in the module knowledge documents, not here; every document is a page or two, tables and one-line bullets, links instead of repetition. Each opens with a `# Title`, cites real paths, and states the client's decisions first where `client/` has any. No other names are accepted.

## Final step — the hook
Follow `<plugin-ai>/core/run-the-hook.md` with skill `architecture`; ask each confirmation it prints.
