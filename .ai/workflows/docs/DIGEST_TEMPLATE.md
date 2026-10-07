---
id: digest-<stage>                  # e.g. digest-backend
domain: <stage>
applies_to: "<glob>, <glob>"        # the paths this stage owns
---

# <STAGE> DIGEST

> Working memory for one stage: load this instead of every rule. Budget ≈ 5k tokens, hard cap 32,000 characters.
> Detail lives in `docs/rules/<domain>/` — open a full rule only when a check or review names it.

## HARD RULES (build-breaking)
- <Rule whose violation breaks the build, a deploy or data — one line each, with the consequence.>

## PRE-IMPLEMENTATION CHECK (mandatory)
1. <Does the thing already exist? Where do you look?>
2. <Which two existing files of the same kind do you read first?>

## OWN THESE ONLY
- `<path or glob>` — <what it holds>

## NEVER TOUCH
<Projects / folders this stage must not edit, and who owns them instead.>

## RULES (distilled — one line each)
- <Rule.> → `docs/rules/<domain>/<file>.md`

## BEFORE YOU EDIT A FILE YOU DID NOT CREATE
Check what that project forbids and how far the change reaches: `docs/architecture/project-boundaries.md`.
- **Module-local** files → the radius is that module. Proceed.
- **Shared** files (<list>) → **enumerate every call site before editing** and say so in the handoff. Measured: `<thing>` has N call sites.

<!-- Every number above must have a row in docs/digests/CLAIMS.tsv:  TYPE<TAB>LABEL<TAB>KIND<TAB>GLOB<TAB>PATTERN<TAB>EXPECT -->
