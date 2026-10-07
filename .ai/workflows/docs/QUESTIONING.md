# Questioning Strategy — Docs

Ask little. One question per message, labelled options, a recommended default. Never ask what the code, the existing documents or the arguments answer.

1. **What to do** (only when the arguments do not say and documents already exist) — "(a) Update everything  (b) Retrain only what changed since the last run  (c) Module knowledge only  (d) Just check them".
2. **Modules** (only for `learn`, `--modules` without names, or when detection is uncertain) — show the detected list with a one-line reason each and let the user remove or add. Default: all.
3. **Domains that look unclear** (only if the code has two plausible structures) — name both and ask which is the intended one; document the intended one and list the other as refactor debt.

Do not ask about tone, length, depth or which documents to include — the manifest, the templates and the checklist decide. Do not ask the user to confirm facts the scan can prove.

```
One quick question before I write the documentation:
[question with labelled options, recommended first]
```
