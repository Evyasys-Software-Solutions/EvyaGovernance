# Context Model

Every workflow gathers context from these sources when available — **through one call**: `scripts/lib/context-pack.js --command <Command> …` lists them in reading order with sizes, the module decision and what to skip, so no command hunts for its own sources and none reads what it does not need (Docs is the exception: it regenerates them).

Place of each source: request input → the `inputs/` folder of the design, epic or story (`scripts/lib/inputs.js`); repository context → the module knowledge under `.evyasys/knowledge/modules/`; historical context → `.evyasys/memory/`, the decision brief and the module `history.md`; delivery context → the board and `.ado-map.json`.


1. Request input
   - docs
   - wireframes
   - transcripts
   - screenshots
   - user notes

2. Repository context
   - existing code
   - nearby modules
   - shared utilities
   - naming patterns
   - current business rules

3. Historical context
   - similar stories
   - prior decisions
   - learnings
   - known exceptions

4. Delivery context
   - board status
   - linked epic
   - notification channel
   - owner
   - priority

Rule:
- business story content must remain business-first
- technical findings belong in impact analysis or implementation notes
