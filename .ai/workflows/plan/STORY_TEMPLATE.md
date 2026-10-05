# {{STORY_ID}} — {{TITLE}}

Status: Draft / Awaiting Confirmation
Epic: {{EPIC_ID}}
Priority: {{PRIORITY}}
Module: {{MODULE}}
Owner: {{OWNER}}
Story Points: {{POINTS}}

## Business Context
{{Why this matters now, who asked, what it unblocks.}}

## Problem Statement
{{The concrete pain today, with who feels it.}}

## Objective
{{The outcome in one or two sentences. Measurable where possible.}}

## Roles
{{Each actor and what they can do in this story.}}

## Preconditions
{{State that must hold before the workflow starts.}}

## Business Workflow
{{Numbered end-to-end flow in business language, including approvals and exceptions.}}

## Business Scenarios
{{Named scenarios: normal, alternate, exception.}}

## Acceptance Criteria
- **AC1:** Given {{context}}, when {{action}}, then {{observable result}}.
- **AC2:** Given {{context}}, when {{action}}, then {{observable result}}.

> Label every criterion `AC1`, `AC2`, … — tasks map to them. Cover happy path, validation, permissions,
> failure and edge behaviour. Each criterion is independently testable and free of implementation detail.

## Dependencies
{{Other stories (by ID), teams, external systems.}}

## Breaking Changes
{{Behaviour existing users will notice, or "None".}}

## Out of Scope
{{Explicit exclusions, so nothing is assumed.}}

## Assumptions
{{Everything you assumed instead of asking. Each is a checkable statement.}}

## Open Questions
{{Non-blocking questions for the product owner, or "None".}}

## Impacted Areas

> Read by StartDev, ReviewDev, FinishDev and StartQA to load the right quality gates. A false positive loads one
> extra document; a false negative skips an entire gate.

- [ ] **Security** — auth, permissions, roles, PII, tokens, secrets
- [ ] **DB** — schema changes, migrations, new queries, seed data
- [ ] **Frontend** — components, pages, forms, navigation, visual change
- [ ] **API** — new or changed endpoints, request/response shapes, status codes
- [ ] **Performance** — hot paths, bulk operations, large datasets, response-time targets

## Confirmation
Please review and confirm before the story is pushed to the board.
