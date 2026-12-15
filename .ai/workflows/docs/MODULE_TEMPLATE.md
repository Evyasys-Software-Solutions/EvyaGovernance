---
summary: One line — what this module is, in plain words (it becomes the module index)
module: <module>
doc: overview
updated: YYYY-MM-DD
sources: src/<module>/**, tests/<module>/**
---

# [Module Name] — Overview

> Generated and kept current by /evyasys:Docs and /evyasys:Build. This is the **hub**: read it first, then open only the document that answers your question.
> **RAG note:** every section starts with the question it answers and is complete on its own, so it can be retrieved without the rest of the file.
> The other documents of this module are described in `KB_MODULE_DOCS_TEMPLATE.md` (`fields`, `validations`, `calculations`, `business-rules`, `linked-modules`, `history`, `how-to-use`, `reuse`).

---

## Purpose

**What business problem does this module solve, for whom, and what does it produce?** 1–3 sentences a non-technical reader can follow.
Then: **Status** (LIVE / BETA / PLANNED) · **Owner** · **Route / entry point** · **Entity prefix** · **Module code** (matches `memory/modules-registry.md`).

## Terms

**Which words mean something special here?** One row per term, defined as this module uses it. Cross-module terms belong in `knowledge/glossary.md`.

| Term | Meaning in this module |
|---|---|
| [Term] | [Plain-language definition] |

## Roles

**Who uses it and what may each role do?**

| Role | View | Create | Edit | Delete | Special restrictions |
|---|---|---|---|---|---|
| [Role] | ✅ | ✅ | ✅ | ❌ | [e.g. own department only] |

## Entities

**What data does the module own?** The full field list is in `fields.md`; here only what a reader needs to orient themselves.

| Entity | What it represents | Key attributes | States |
|---|---|---|---|
| [Entity] | [Plain-language description] | [3–5 main attributes] | [Draft → Active → Archived] |

## Critical Business Rules — MUST NOT BREAK

**What must a change to this module never do?** The invariants, each with what goes wrong if it is broken. Detail and the full list are in `business-rules.md`.

### [Rule name]
- [The rule, in one sentence.]
- **If broken:** [the consequence]

## Documents

**Where is the detail?** Keep this table; the other documents of the module are linked here.

| Question | Document |
|---|---|
| What fields exist and which use case uses them? | [fields](fields.md) |
| What is checked before data is accepted (screen and server)? | [validations](validations.md) |
| How are totals and derived values worked out? | [calculations](calculations.md) |
| What decisions does the system make? | [business-rules](business-rules.md) |
| Which other modules does it touch, and how? | [linked-modules](linked-modules.md) |
| What does it log and tell the user; how did it change? | [history](history.md) |
| How do I do X? | [how-to-use](how-to-use.md) |
| What can I reuse or extend? | [reuse](reuse.md) |

## Code map (for maintainers)

> The only section that names real files and types. Everything above stays in plain language.

| Concern | Where |
|---|---|
| Controller / routes | `<path>` |
| Service / handler | `<path>` |
| Repository / data access | `<path>` |
| Entities and schema | `<path>` |
| Views / scripts | `<path>` |
| Tests | `<path>` |
