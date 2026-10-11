---
id: <domain>-<file>            # must equal the folder and file name, e.g. backend-handler
domain: <domain>               # must equal the folder name
applies_to: "<glob>, <glob>"   # real globs that match real files, e.g. "src/handlers/**, src/services/**"
summary: One line — what this rule covers
enforced_by: <lint rule | test | CI step | hook | manual>
forbid: <optional — a JavaScript regex, written raw (no YAML escaping), matched against each line of newly written code>
protect: <optional — glob(s) of files that must not be edited by the agent, e.g. config/appsettings.Production.json, **/*.lock>
message: <required with forbid or protect — what to do instead / why it is protected, one line>
---

# <Concern>

> One concern per file. Agents open this only when a check or review names it; the distilled version lives in the stage digest.

## The rule

> `forbid` / `message` make this a **hook-checked rule**: after every write to a file matched by `applies_to`, the guard hook tests the new text and, on a match, blocks the change and names this file.
> Use it only for patterns a regex can find reliably (a forbidden call, a raw constant, a banned import). Everything else stays a reviewed rule.

**<One sentence an agent can apply without reading anything else.>**

## ✅ Correct

```<lang>
// taken from, or faithful to, real code — cite the file
```

## ❌ Wrong

```<lang>
// the mistake this project actually has to avoid
```

## Responsibility split (only where two layers meet)

| Concern | <Layer A> | <Layer B> |
|---------|-----------|-----------|
| <what> | ✗ Never | ✅ Always |

## Evidence

Reference files that follow the rule (at least two of the same kind):
- `<path>` — <what it shows>
- `<path>` — <what it shows>

## If you break it

<What fails: build / test / review / production behaviour.>
