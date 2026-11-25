# {T-000}: {title}

You are the worker for this task. You have not seen the conversation that produced it; this folder is the
whole task. Work only in `{worktree}` on branch `task/{T-000}-{name}`.

Read, in this order, and nothing else first: `CONTRACT.md`, `contract.json`, `CONTEXT.md`, then the `reads_first` files.

<!-- Keep this block only when CONTRACT.md says `size: large`; delete it otherwise. -->
Before writing code: list every decision this request leaves open (behaviour at the edges, names, data shape, what
happens to existing data) in REPORT.md under `## Open decisions`, ask the owner, set `state: blocked`, and stop until
they answer. If the Elephant-Goldfish plugin is installed, run `/egm:egm-review` on your plan first; it is optional.

Steps:
1. {exact step, with the command and what counts as done}
2. …

Rules of this task:
- Edit only paths in `contract.json` `writes`. The edit hook blocks anything else, the completion gate and the commit check refuse it too, and
  `contract.json` itself: it is what you are held to. Of CONTRACT.md you may change only the `state` line. Need more?
  Write `## Scope request` in REPORT.md, set `state: blocked`, commit, stop.
- Every doc in `updates_docs` is updated in this change; `tasks accept` fails while one is unchanged.
- Keep `## Progress` in REPORT.md current after each step; it is how the task resumes.
- Blocked, ambiguous, or a check fails: record it and stop. Never guess a result, never weaken a check.
- Done: fill `## Interface` and `## Result` in REPORT.md, run `workflow tasks accept {S-000}/{T-000}` (it sets
  `state: review` when every accept command passes), commit everything on the branch with `Why:` and `Check:` lines.
