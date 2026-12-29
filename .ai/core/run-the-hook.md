# Run the hook

Claude Code does not call `skills/evyasys-<command>/hooks.js` by itself. The hook — which validates your output,
re-verifies it, asks the final confirmation and writes artefacts, board changes and notifications — runs only when
you run it. A command that ends without this step has persisted nothing.

## Steps

1. **Write your complete output to a file** — every manifest and block the command's output contract lists, exactly as
   specified, with no prose between them — at `.evyasys/.cache/hook/<skill>.md` (`<skill>` = `design`, `plan`, `build`, `qa`, `docs`, `docs-sync`, `git`, `update`, `repair` or `diagnose`; add `--delete-result` for the last three; the runner removes the file only when the run is over, so re-running with `--answers` finds it).
   Use the Write tool; do not also print the blocks in the chat. **Setup is the exception: its output holds credentials, so it is piped on standard input (`--result -`) and never written to a file.**
2. **Run the hook** from the repository root. `<plugin>` is the directory that contains `.ai/` (the **Plugin folder** shown in the command's Step 0):

   ```
   node "<plugin>/hooks/run-skill-hook.js" <skill> --result .evyasys/.cache/hook/<skill>.md -- <the command arguments>
   ```

   Pass the arguments the user typed after the command name (story IDs, `--tests`, `--no-pr`, …) after the `--`. Show the user what it prints.
3. **Read the exit code.**
   - `0` — finished. Report the result and the next steps.
   - `3` — the hook is waiting for a confirmation. The output shows `[evyasys:confirm N]` and the question; **nothing past that question has run.**
     Put the question to the user in their own words (AskUserQuestion, yes / no). Then run the **same command again**, adding
     `--answers` with every answer so far in order, e.g. `--answers yes` and, after the next question, `--answers yes,no`. Repeat until it exits `0`.
   - Exit **4** means the hook rejected the agent's output (nothing was saved; the message says what is wrong): have the agent fix and re-emit it, then run the hook again. Do **not** close the run with `run-status.js end`.
     Never answer a confirmation yourself.
   - `1` — the hook failed; show the error. Local files are intact; fix the cause and re-run.
   - `2` — wrong usage; correct the command.
4. If the hook reports that the output was rejected or truncated, fix the output file and run the hook again — nothing was written.

Re-running is safe: the hook only does local, repeatable work before a confirmation, and asks each confirmation before the action it guards.

While the hook runs, show the progress footer (`progress-footer.md`) with phase `Hook`; after it exits 0, close the run with `run-status.js end`.
