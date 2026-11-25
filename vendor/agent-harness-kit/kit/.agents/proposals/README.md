# proposals/ — lessons and rules waiting for the owner

Anything an agent learns and wants kept (a trap, a rule, a convention) is a proposal here until the owner accepts it.
An agent never writes it straight into `AGENTS.md`, a doc or `decisions/`: a session's reading of one incident is not a
rule yet. The weekly drift report lands here too.

| Folder | Holds | Written by |
|---|---|---|
| `inbox/` | one file per proposal, at most five lines, with the session that wrote it; `drift-<date>.md` reports | `workflow propose`, `workflow drift` |
| `accepted/` | proposals the owner accepted; applying one to a doc is the owner's own edit | `workflow proposals accept <file>` |
| `rejected/` | proposals the owner turned down, kept so the same idea is not proposed again | `workflow proposals reject <file>` |

```
sh .claude/scripts/workflow/workflow propose "A 409 on save means another editor saved first; reload, never retry blindly." -Session <id>
sh .claude/scripts/workflow/workflow proposals                  # list inbox, accepted and rejected
sh .claude/scripts/workflow/workflow proposals accept <file>    # or reject
```

Each step is recorded in `.agents/metrics/events.jsonl` (created, accepted, rejected), so the owner can see how many
proposals sessions write and how many hold up. `_TEMPLATE.md` shows the file shape.
