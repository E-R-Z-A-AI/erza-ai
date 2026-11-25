# tasks/ — one folder per delegated or parallel task

A task folder is the durable record of a piece of work handed to another agent or run beside other work. Work the
session that received the request can finish itself, in one area, needs no task: the completion gate covers it.

```
tasks/
  _TEMPLATE/                 CONTRACT.md · contract.json · PROMPT.md · CONTEXT.md · REPORT.md
  S-001-<scope>/SCOPE.md     the goal, the deliverable, the owner's approval, the measures
  S-001-<scope>/T-001-<task>/
     CONTRACT.md             frontmatter (below) + Goal + Out of scope + Acceptance, in prose
     contract.json           writes, accept, updates_docs: what the task is held to, which it cannot change
     PROMPT.md               the whole task for an agent that has not seen the conversation
     CONTEXT.md              verbatim excerpts under path:line, plus Traps in plain words
     REPORT.md               Progress · Open decisions · Interface · Result · Scope request · Evidence
  done/                      finished scopes, moved whole, never edited
```

Scaffold a task with `workflow tasks new S-001/T-001 "title"`: it copies `_TEMPLATE` into `S-001/T-001-<slug>/` (an existing `S-001-<scope>` folder is reused), fills the ids, title and branch name, and refuses an id that exists. Do not copy the template by hand.

**CONTRACT.md frontmatter** (inline lists only):

```yaml
id: T-001
scope: S-001
title: one sentence
state: draft | ready | claimed | active | review | done | blocked | cancelled
owner: who answers for it
worktree: {absolute path of the task's worktree}   # required from claimed on
reads_first: [.agents/specs/{name}.md, {path} §{Heading}]
needs: ["T-000: the provided item", {file}@<sha256>]   # bare id = same scope; S-002/T-000 otherwise
provides: [{the public item a dependant task reads}]
size: large                                # optional: the worker lists open decisions and asks first
context_budget: 8000                       # tokens; default .agents/harness/context.json maximumTokens
```

**contract.json**:

```json
{ "writes": ["src/feature/**", "docs/feature.md"],
  "accept": ["dotnet test tests/Feature.Tests --filter Cancel", "dotnet build -warnaserror"],
  "updates_docs": ["docs/feature.md"] }
```

A contract from before 2.0.0 keeps `writes` in the frontmatter and the commands in an ```` ```accept ```` block;
`tasks check` warns until they move to `contract.json`.

**Decide before delegating** (measured once: 78k tokens for a two-line change). Delegate only when the work writes
two or more independent areas **or** cannot finish in one session. Two tasks whose `writes` overlap run in sequence;
`writes` is never widened to let them overlap.

## Rules

- `workflow tasks check` before any task is `ready`: fields, `needs` against `provides`, `writes` overlap between open
  tasks, routed context against the budget, every `updates_docs` entry inside `writes`. It warns when every accept
  command only builds, lints or type-checks: at least one must check the goal itself.
- **What holds a task to its scope** is git state: the completion gate blocks a stop, and the commit check refuses a
  commit, that changes a file outside `writes`, changes `contract.json`, or changes `CONTRACT.md` beyond its `state`.
  The edit hook blocks a write outside `writes` before the edit lands. A worker that needs more scope writes `## Scope request` in its
  REPORT, sets `state: blocked`, and stops; the orchestrator widens `writes` from its own checkout.
- **`review` is reached through `workflow tasks accept <S-xxx/T-xxx>`**, which runs the accept commands where the
  task lives (each one a recorded check the gate trusts, and the only commands the completion gate asks for while the task is open), checks every `updates_docs` entry changed since the
  contract was first committed, and writes `## Evidence` into REPORT.md with a fingerprint of the files under
  `writes`. `tasks check` refuses a `review` task whose files changed after the pass. The record is local text;
  `tasks check -Execute`, the CI step, runs the accept commands again and writes nothing.
- **`size: large`** in CONTRACT.md: PROMPT.md asks the worker to list the decisions the request leaves open under
  `## Open decisions`, ask the owner, and wait before coding. If the Elephant-Goldfish plugin is installed, the worker
  may run `/egm:egm-review` on its plan; nothing depends on it.
- **CONTEXT.md** holds excerpts copied byte for byte under their `path:line`, never summaries, and a Traps section in
  plain words. Needing more than three files beyond it means the context is incomplete: say so in the REPORT.
- `needs` may pin a file: `{file}@<sha256>`. `tasks check` fails when the file moved since planning.
- One task, one worktree, one branch `task/T-xxx-<name>`; the worker commits there with `Why:` and `Check:` lines; the
  orchestrator merges.
- **Claims** (full profile): `workflow tasks claim <S-xxx/T-xxx>` gives the task one holder across every worktree of
  the clone, with the agent identity a launcher sets; claim again to renew, `tasks release` before handing it on.
  The first claim of a `ready` task runs the accept commands once and warns when they already pass.
- A finished scope records tokens per accepted task, merge-failure rate and targeted corrections in SCOPE.md, then
  moves to `done/`.
