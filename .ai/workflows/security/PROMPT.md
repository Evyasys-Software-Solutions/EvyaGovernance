# /evyasys:Security — prompt

<HARD-GATE>
Nothing is written until the hook has run and the person has confirmed. This command changes no source code and never writes to `.evyasys/security/client/`.
</HARD-GATE>

Modes (first argument): `--scan` (default; read what exists, write the documents), `--advise` (also advise what is missing and draft the stories), `--init` (no security core exists: design one that covers everything), `--check` (write nothing; say whether the generated documents match the code).

## 1. Load once
1. `node "$EVYA_AI/../scripts/lib/context-pack.js" --command Security` — read in the order it lists.
2. `node "$EVYA_AI/../scripts/lib/sec-scan.js" brief` — the controls found and missing, the findings proven by pattern, the project's own security documents, the client's settings and decisions. This replaces scanning the repository; open only the files it points at.
3. Order of authority: `client/` → the project's own security documents → `evyasys/`. Read the architecture rules too (`.evyasys/architecture/evyasys/RULES.md`): controls live where the architecture puts them; where the two meet, the stricter wins.
4. `RULES.md`, `CONTROLS.md`, `RECIPES.md` and `DECISIONS.md` are generated from the code by the hook (and by Build after every story) — **never emit them**.

## 2. Understand
In three lines: what the application protects (money, personal data, tenants), how callers are identified and authorised today, and which controls are missing. Ask once only if the brief cannot tell and a wrong guess would mislead (recommended answer first) — and first check it was not decided: `node "$EVYA_AI/../scripts/lib/arch-decide.js" find --security --topic <topic>`.

## 3. Decide the mode's work
- **scan** — document what is: `SECURITY.md`, `THREATS.md`, `DATA_PROTECTION.md`, citing paths. Credit controls that exist.
- **advise** — as scan, plus `BACKLOG.md` and a story draft for each missing control that matters for this system, business language, Given / When / Then, size, blocking, developer notes.
- **init** — design the whole security core: authentication wrapper, permission policy, input schemas, output encoding, crypto and password hashing, secrets provider, rate limiter, web-edge configuration, audit service, upload guard, masking helper; folder, names, and the first story for each.
- **check** — no documents; the summary is the scan.
Spawn `evyasys-security-advisor` (model `opus`) with the brief, the mode, the existing documents and the client settings; nothing else. Without the `Agent` tool do it inline.

## 4. Decisions
When the person answers a question or states a lasting rule in plain words ("session tokens last 15 minutes"), record it at once: `node "$EVYA_AI/../scripts/lib/arch-decide.js" add --security --topic <topic> --rule "<one sentence>" [--replaces S-<rule>]`. It is shown in `RULES.md`, never asked again and never overridden by ours. A declined story: `arch-decide.js decline --security --story SEC-xxxxxx`.

## Output
```
<!-- EVYASECSTANDARD { "mode": "advise", "summary": "<two sentences>", "stories": [ { "title": "Only approvers can approve a payment", "module": "payments", "why": "a payment cannot be approved by the person who raised it", "acceptance": ["Given a payment I raised When I try to approve it Then it is refused", "Given a payment someone else raised When I have approval rights Then I can approve it"], "size": "small", "blocking": false, "notes": { "where": "core/authz", "create": ["permission check"] } } ], "decisions": [] } -->
=== EVYA_SECDOC: SECURITY.md ===
# Security
...
=== END_EVYA_SECDOC: SECURITY.md ===
```
One block per document from: `SECURITY.md`, `THREATS.md`, `DATA_PROTECTION.md`, `BACKLOG.md`. Compact is a requirement — per-module detail belongs in the module knowledge, not here.

## Final step — the hook
Follow `<plugin-ai>/core/run-the-hook.md` with skill `security`; ask each confirmation it prints.
