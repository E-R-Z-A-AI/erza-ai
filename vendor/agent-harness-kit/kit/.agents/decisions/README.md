# decisions/ — settled rulings, each with the condition that reopens it

A decision file states what was decided, why the obvious alternative was not taken, and **what would change
this**. Without the reopen trigger every new session can relitigate the call, which is what this folder exists
to stop. Start from `_TEMPLATE.md`; write by `../WRITING.md`.

**Human-owned.** The commit check refuses a change here unless the commit message carries an `Approved-by: <name>`
trailer, in the hook and again in CI (`commit-check -Range`). An agent that thinks a ruling is wrong or missing
writes a proposal (`workflow propose`) instead.

**Authority:** below the code, above `specs/` and the maps. Newer wins; a superseded decision keeps its file with a
banner at the top naming its replacement.

| File | Ruling | Status |
|---|---|---|
| `_TEMPLATE.md` | the shape | — |
