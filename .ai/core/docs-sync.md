# Documents follow the code

Code finds what is affected, code repairs what it can, and only sentences that need judgement reach a specialist. Never read the documents or the whole difference yourself: that is what the briefs are for.

## Before you change code

When a request may go against a written rule or decision (Evyasys says so when the person sends it, or `node "<plugin>/scripts/lib/docs-sync.js" against --text "<the request>"` lists it), ask **before** the first edit:

> **How it is now:** "<the sentence>" (`<file:line>`)
> **What would change:** <one sentence>
> **1. Change the rule** and update the documents · **2. Keep the rule** and do it another way · **3. Keep the rule, one exception**, which gets recorded
> **I recommend:** <one of them, with the reason>

A match by words is not always a conflict: when the request does not touch the rule, go on without a word. For security, data and money never assume an answer.

- **1**: make the change. A recorded decision (`D-…`) changes with `node "<plugin>/scripts/lib/arch-decide.js" change --topic <topic> --rule "<the new rule>" [--security]`; the earlier line stays as history. A rule in a document is updated in the steps below; put the answer under `agreed`.
- **3**: `arch-decide.js add --topic exception-<short-name> --rule "<what is allowed, where, and why>" [--security]`.

## After the code is changed

1. `node "<plugin>/scripts/lib/docs-sync.js" brief` prints JSON. No `packages`: nothing for a specialist; look at step 2, then finish with step 6.
2. `against`: code that goes against a rule. Ask as above, first. For **2**, correct the code and start again at step 1.
3. Spawn one `evyasys-docs-updater` for each package, **all in one message**, with the `model` the package names and this prompt only: `Brief: <the path of the brief>`. Do not paste its content.
4. Write `.evyasys/.cache/hook/docs-sync.md`: one manifest and all the blocks, unchanged:

   ```
   <!-- EVYADOCSYNC { "unchanged": { "<document>": "<the specialist's reason>" }, "agreed": { "<document>": "<what the person answered to exactly this rule, in this chat>" } } -->
   === EVYA_DOCPART: … ===
   ```

   `agreed` only when the person really answered; otherwise leave it out, and the hook asks.
5. Run the hook (`run-the-hook.md`, skill `docs-sync`). It exits 3 for each document in which a rule would change or be added: put the question to the person with the three choices and your recommendation. Answer 1 is `yes`. Answers 2 and 3 are `no`: then correct the code, or record the exception. After an exception, run `brief` and the hook once more with that document under `unchanged` and the decision's id as the reason ("exception D-012 is recorded for bulk orders"); otherwise it stays on the list.
6. Tell the person in one or two lines which documents were updated. `own` are their documents: say what no longer fits and suggest the sentence; never write it. `undescribed` is new code without a description: offer it once.

A document that was refused is written again by the same specialist (SendMessage), once. What stays open is said plainly; it is found again after the next change and in the next session.
