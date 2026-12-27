# Set up only what is needed, when it is needed

Setup never has to be complete before someone can work. The context pack (and `node "$EVYA_AI/../scripts/lib/setup-needs.js" check <Design|Plan|Build|Qa|Save>`) returns a `setup` list: features this command could use and this person has not set up yet. An empty list means there is nothing to say.

## Ask once, in plain words

At the start of the command, in the first message that asks something anyway — one question for each entry, never more than two in one message, `board` before the others. What is left over waits for the next command; do not send a second message for it:

> To <what they want to do> I would also need **<missing>**. Without it, <without>.
> **Set it up now** (about a minute) · **No, leave it out**

Say what they get, not what it is called: "the story appears on your team's board", not "PAT" or "credentials". Never ask for a secret outside Setup.

| Answer | What you do |
|---|---|
| Set it up now | Run the entry's `setup` command (`/evyasys:Setup board` asks only about the board), then **go on with the original work** where it stopped |
| No | `node "$EVYA_AI/../scripts/lib/setup-needs.js" decline <feature>` — it is kept on their computer, for this project and this feature. Carry on, and never bring it up again |
| "Later", or no clear answer | Carry on without it and store nothing |

## What must never happen

- **Nothing waits for Setup.** Whatever is missing is left out; everything else is done. An error in the check itself counts as "nothing missing".
- Do not ask about a feature the current work does not touch, and do not send the person through the whole of Setup for one part.
- A "no" is personal. Do not write it into the project, and do not tell the team.
- `git` is offered when it matters: by Build, and before the first start or save (`check Save`). Plan and Qa do not bring it up.
- **Design offers nothing** (its list is always empty): it only makes design documents, and starts neither Setup nor Docs.
- To switch something back on, the person runs `/evyasys:Setup <feature>` (for `docs`: `/evyasys:Docs`). A plain `/evyasys:Setup` lists it as skipped and does not ask about it again.
