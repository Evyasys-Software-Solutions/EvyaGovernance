# Project Boundaries — which project owns the task

> Built from the project inventory (`docs-versions.js scan`) and the code. Read before editing a file you did not create.

## The dependency law

```
<Presentation> → <API> → <Application / Handlers> → <Infrastructure / Repositories> → <Data>
                                   ↘ <Shared: constants, models, resources> ↗
```

- A project may reference only projects to its right / below. **Never upward, never sideways between siblings.**
- <Any further law the code obeys — e.g. "business logic only in handlers", "no EF entities over the wire".>

## Need → Project

| Need | Project |
|------|---------|
| <table / column / seed> | `<project>` |
| <business rule> | `<project>` |
| <endpoint, validator> | `<project>` |

## Projects

### `<ProjectName>` — <one-line use case>
- **Path:** `<folder>`
- **Owns:** <what belongs here>
- **Never contains:** <what must not be put here, and where it goes instead>
- **Depends on:** <projects>   **Used by:** <projects>
- **Blast radius:** <module-local | shared — N call sites (measured)>

<!-- Repeat per project. Every "N call sites" / count above needs a row in docs/digests/CLAIMS.tsv. -->
