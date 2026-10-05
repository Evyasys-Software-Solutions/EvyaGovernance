# Knowledge base entry formats

Files live under `.evyasys/knowledge/`. The hook replaces a file with exactly what you emit, so
**read the existing file first and emit the complete updated content**. Every file starts with an `# H1`
title and a one-line `> summary` — the generated `index.md` is built from them.

---

## `epics/{epicId}.md`

```text
# {{EPIC_ID}} — {{Epic title}}

> {{One-line summary of what this epic's design is.}}

## Architecture overview
{{How the pieces fit: components, data stores, integrations. Mermaid allowed.}}

## Story map
| Story | Outcome | Key tasks |
|---|---|---|

## Key decisions
- {{Decision}} — see `decisions.md#{{id}}`

## Open risks
- {{Risk}} — {{mitigation / owner}}
```

## `data-model.md`

```text
# Data model

> Tables and relations introduced or relied on by planned work.

## {{table}}
| Column | Type | Constraints | Introduced by |
|---|---|---|---|
Indexes: {{index → query it serves}}
Relations: {{foreign keys / ownership}}
```

## `api-contracts.md`

```text
# API contracts

> Routes and DTOs introduced or changed by planned work.

| Method | Route | Request | Response | Errors | Auth | Introduced by |
|---|---|---|---|---|---|---|
```

## `decisions.md` — one entry per significant decision

```text
## D-{{n}} — {{decision title}}
- **Date:** {{YYYY-MM-DD}}   **Stories:** {{IDs}}
- **Context:** {{forces at play}}
- **Decision:** {{what was chosen}}
- **Alternatives rejected:** {{option → reason}}
- **Consequences:** {{what this commits us to}}
```

## `glossary.md`

```text
# Glossary

> Domain terms used across stories and tasks.

- **{{Term}}** — {{definition in business language}}
```

---

Keep entries factual and short. Link to story/task IDs, never duplicate task text. Do not record secrets.
