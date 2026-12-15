# /evyasys:Docs — output contract

Anything outside these shapes is rejected and nothing from it is written.

## Manifest — exactly one

```
<!-- EVYADOCS
{
  "mode": "learn | update | module | retrain",
  "project": "Project name",
  "modules": [
    { "name": "gema", "code": "GM", "entityPrefix": "TnxGema", "route": "/gema", "status": "LIVE", "summary": "Music licensing declarations for events" }
  ]
}
-->
```

`modules` lists the modules whose knowledge documents are in this output (a partial run never drops other modules from the registry).
`name` becomes the folder `knowledge/modules/<name>/` — use lower-case letters, digits, `-`, `_`.

## Documents

```
=== EVYA_DOC: <path relative to .evyasys/> ===
<content>
=== END_EVYA_DOC: <path> ===
```

| Location | Kind | Required |
|---|---|---|
| `docs/<NAME>.md`, `docs/fe/<NAME>.md`, `docs/be/<NAME>.md` | core quality-gate document | non-empty, no `[TODO]` / `[TBD]` |
| `docs/rules/<domain>/<concern>.md` | rule (`RULE_TEMPLATE.md`) | frontmatter `id` = `<domain>-<concern>`, `domain` = folder, `applies_to`; a code example |
| `docs/digests/<stage>.md` | digest (`DIGEST_TEMPLATE.md`) | frontmatter `id` = `digest-<stage>`; a `HARD RULES` section; ≤ 32,000 characters |
| `docs/digests/CLAIMS.tsv` | measured claims | 6 tab-separated columns, see below |
| `docs/architecture/project-map.md`, `project-boundaries.md` | architecture | — |
| `docs/playbooks/<task>.md` | playbook (`PLAYBOOK_TEMPLATE.md`) — becomes the skill `evyasys-play-<task>` and is listed in the root `CLAUDE.md` / `AGENTS.md` | file name = frontmatter `name` (lowercase, hyphens); `description` (when to use it); Steps, Done when; real file paths |
| `docs/directories/<real/folder/path>.md` | folder guide (`DIRECTORY_TEMPLATE.md`) — becomes a block in `<real/folder/path>/CLAUDE.md` and `AGENTS.md`; with `area: <slug>` it also becomes the agent `evyasys-area-<slug>` | frontmatter `directory` equal to the file path; the folder must exist; not `.evyasys`, `.claude`, `.git`, `node_modules` |
| `knowledge/modules/<module>/<module>.md` | module overview (`MODULE_TEMPLATE.md`) | a `Critical Business Rules — MUST NOT BREAK` section |
| `knowledge/modules/<module>/{fields,validations,calculations,business-rules,linked-modules,history,how-to-use,reuse}.md` | the module knowledge standard (`KB_MODULE_DOCS_TEMPLATE.md`) | frontmatter `module` = folder and `doc` = type; `validations`, `calculations` and `business-rules` have **Frontend** and **Backend** sections |
| `knowledge/modules/shared/…` | the same set for code that belongs to no single module (reserved name) | as above |
| `knowledge/modules/<module>/<anything>.md` | extra module material (workflows, statuses, SQL notes) | — |

**Hook-checked rules.** A rule file may add `forbid:` (a raw JavaScript regex) and `message:` to its frontmatter. The guard hook then tests every newly written line of a file matched by `applies_to` and blocks the write, naming the rule.
A rule may also add `protect:` (globs, with a `message:`): **any** write to a matching file is blocked. Independently of rules, the hook always blocks text that looks like a real credential (private keys, cloud/GitHub/Slack tokens, JWTs; a line containing `EXAMPLE` or `evyasys:allow-secret` is exempt).

**Never written by you** (the hook generates them — and the whole wiring layer: `CLAUDE.md` block, `.claude/rules`, `.claude/skills`, `.claude/agents`, `.claude/hooks`, `.claude/settings.json`): `docs/INDEX.md`, `docs/rules/README.md`, `docs/digests/README.md`, `docs/versions/*`,
`knowledge/modules/README.md`, `memory/modules-registry.md`.

Paths use forward slashes, plain names, `.md` or `.tsv` only; no `..`, no spaces.

## CLAIMS.tsv

```
# TYPE    LABEL                              KIND            GLOB                        PATTERN        EXPECT
exact     frontend: no ES6 class in modules  count-matches   src/web/module/**/*.js      ^\s*class [A-Z]   0
approx    controllers in the API             count-glob      src/api/Controllers/*.cs                      38
exact     every Index view uses col-12       count-files     src/web/Views/**/Index.cshtml   col-12        9
```

- `exact` — a hard invariant: any drift is an **error**. `approx` — a magnitude that drifts: reported as information.
- `count-matches` — total regular-expression matches (multi-line) in the files the glob matches. `count-files` — files with at least one match. `count-glob` — files the glob matches.
- No shell commands: the checker reads files itself. `PATTERN` is a JavaScript regular expression; leave it empty for `count-glob`.
