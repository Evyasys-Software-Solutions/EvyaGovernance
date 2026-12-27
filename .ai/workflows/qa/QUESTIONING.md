# Questioning Strategy — Qa

Ask as little as possible: at most three questions per run (the screenshot question below is one of them, asked only when it applies), one per message, each with labelled options and a recommended default. Guided mode is the one exception: it is an explicit request to be asked, up to eight questions in one block.
Never ask what the arguments, the code, the story or `.evyasys/qa/environments.json` already answer.

1. **Mode and scope** (only if the arguments do not say) — "(a) Plan the whole application  (b) Plan these modules / one feature  (c) Run and record  (d) Sign off a story  (e) Consistency audit".
   For the whole application, list the modules you found and let the user drop some.
2. **Environment** (only if you will touch one) — list the registered environments with their write policy; default is code only, no environment.
   Ask for the **name** of the token variable (for example `QA_TOKEN`), never its value. Register a new URL with its real kind; never offer to make production writable.
3. **Playwright** (only if the user did not pass `--specs`) — "Generate specs for the automatable cases? (a) No  (b) Yes". Default No.

4. **Screenshots** (only when the run includes the E2E layer or a frontend case; never for backend work) — "Take screenshots to verify the screens? (a) Only when a test fails  (b) Yes, every test  (c) No". Default (c). Ask it **every run, before anything starts**, and **do not save the answer** (no memory entry): the next run asks again. `--screenshots on|failure|off` skips the question.
5. **Guided mode** (`/evyasys:Qa guide`, or a first run with no scenarios and no answers): `node "$EVYA_AI/../scripts/lib/qa-guide.js" pending --role qa` returns at most eight unanswered questions, each with a recommended default and what it feeds. Show them as ONE numbered block, let the person answer "defaults", and save each answer with `qa-guide.js answer --id <id> --text <answer>`. Answered questions are never asked again. For a Design or Discover conversation use `--role design`.

Outside guided mode, do not ask about browsers, flaky areas, regression scope or test data — decide from the code, prefer static rules and read-only checks, and create no data unless
the environment is a registered writable one and a case cannot be proven otherwise.

Format:
```
One quick question before I plan:
[question with labelled options, recommended first]
```
