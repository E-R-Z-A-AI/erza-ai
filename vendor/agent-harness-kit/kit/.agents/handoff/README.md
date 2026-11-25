# handoff/ — one file per work stream

Each file is one open stream: what is waiting, on whom, and the next step. One stream, one file, so people and
agents committing in parallel never edit the same file and never meet a merge conflict here.

- **Read:** `workflow.ps1 handoff show <paths...>` prints the streams that touch those paths plus everything
  waiting on the owner. `handoff show` alone prints one line per stream. Do not open every file.
- **Write:** create or update **your** stream's file only. Never edit another stream's file; add your own.
- **Hand over:** a stream that passes a task to another agent releases it first (`workflow.ps1 tasks release
  <S-xxx/T-xxx>`); the next agent claims it (`tasks claim`), so the claim always names who works it now.
- **Close:** a finished stream is deleted (`workflow.ps1 handoff close <id>`); git keeps the history.
- **Check:** `workflow.ps1 handoff validate` (limits in `.agents/harness/context.json`).

```markdown
---
status: open            # open · waiting-owner · blocked
owner: {who answers for it}
agent: {the agent that last wrote it: HARNESS_AGENT, model, session; the session brief prints yours}
paths: [{area}/**, {other area}/**]   # [*] = everyone
next: one line, the very next step
updated: 2026-01-31
---
Up to a few lines: state, evidence, what not to redo.
```
