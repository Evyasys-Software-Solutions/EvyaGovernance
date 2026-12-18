# Architecture

## Client decisions (always first)
<what client/ says, verbatim in substance; "none yet" if empty>

## What exists
Stack · module style (module folders | layer-first | flat) · layers · modules (name — what it owns) · core / shared contents · pillars present / missing.

## Target structure
core/ · shared/ · modules/<module>/{controller,service,repository,dto,models,constants,tests} — dependency direction module → shared → core.

## Rules that must not break
<five to ten, each with a ✅ / ❌ example from this project>

## Module map
| Module | Owns | Depends on | Public entry |

## Decisions
| Topic | Choice | Reason |
