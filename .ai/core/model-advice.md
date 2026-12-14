# Model advice — suggest, never block

A plugin cannot change the model of the user's session. What it can do is tell the user when a different model would serve the next phase better, and make sure
the specialist agents run on the right model whatever the session uses.

## Rules

1. **Specialists carry their own model.** When spawning an `evyasys-*` agent, pass `model` explicitly (table in `agent-roster.md`). The session model only affects the conductor.
2. **Say it once, early.** At the start of a command, in one line, name the session model that suits the conductor's work and why:

   | Command / phase | Suggest |
   |---|---|
   | Design, Plan (judgement: questions, decisions, review) | the strongest model |
   | Build (writing code, fixing, running checks) | a strong mid-size model is enough; the reviewers already use the strongest |
   | Qa (execution, recording) | a mid-size model |
   | Docs (writing from measured facts) | a mid-size model |
   | Setup, Update, Repair, Diagnose | any model |

3. **Suggest again only at a change of kind** — for example when a Build run reaches a design question the stories left open (the strongest model decides better), or when a Plan run
   has finished the decisions and only assembles output (a smaller model is cheaper). One line, with the reason.
4. **Never stop and never wait.** Phrase it as advice ("this step benefits from …; switch with /model when convenient") and **continue the work in the same message**.
   Do not ask the user to confirm the switch and do not hold output until they do.
5. **Do not repeat** a suggestion the user ignored; do not suggest a model you cannot name accurately — say "the strongest available model" / "a mid-size model".
