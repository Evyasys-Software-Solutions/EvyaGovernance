# Questioning Strategy — Qa

Ask as little as possible: at most three questions, one per message, each with labelled options and a recommended default.
Never ask what the arguments, the code, the story or `.evyasys/qa/environments.json` already answer.

1. **Mode and scope** (only if the arguments do not say) — "(a) Plan the whole application  (b) Plan these modules / one feature  (c) Run and record  (d) Sign off a story  (e) Consistency audit".
   For the whole application, list the modules you found and let the user drop some.
2. **Environment** (only if you will touch one) — list the registered environments with their write policy; default is code only, no environment.
   Ask for the **name** of the token variable (for example `QA_TOKEN`), never its value. Register a new URL with its real kind; never offer to make production writable.
3. **Playwright** (only if the user did not pass `--specs`) — "Generate specs for the automatable cases? (a) No  (b) Yes". Default No.

Do not ask about browsers, flaky areas, regression scope or test data — decide from the code, prefer static rules and read-only checks, and create no data unless
the environment is a registered writable one and a case cannot be proven otherwise.

Format:
```
One quick question before I plan:
[question with labelled options, recommended first]
```
