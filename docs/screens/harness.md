# Harness

What a repository's agents keep under `.agents/`, in the order work moves: the intent, the work, the rulings, the open streams, the lessons. Read-only here; agents and the kit's `workflow.ps1` write it.

This screen exists for software projects that carry the Agent Harness Kit.

## How to use it

The harness is the project's notebook: plans, work, rulings and lessons, written down so every new chat knows them. You do not write it by hand, and ERZA never edits it. It works in three steps:

1. **Ask.** Each tab has a button such as **Write a spec with an agent**. It opens Chats with a ready request that names the kit's template; add what you want (the feature, the decision, the work) and send it. You can also ask in any chat in your own words.
2. **The agent writes it** in `.agents/`, from the kit's template (for a spec, `.agents/specs/_TEMPLATE.md`, numbered `NN-name.md`). The project's `AGENTS.md` also tells agents to record what they decide and learn while they work, so the notebook fills as work goes on.
3. **You check it here.** Specs list what each covers and whether it is built; Tasks show their contract and whether their checks passed.

A tab that says nothing yet only means no agent has written one.

### Turn a whole PRD into specs, then review them

1. On **Specs**, **Turn a PRD into specs**. Paste the PRD, or, when it is long, the full path of its file (`.md`, `.docx`, `.pdf`; a request has a length limit).
2. **Prepare the request** opens Chats with the request filled in and **separate copy** already ticked. The request puts accuracy first. The agent saves the PRD word for word as `.agents/specs/sources/PRD-<name>.md`, writes one numbered spec per capability from the kit's template, and ends every requirement and acceptance criterion with its source in the PRD; numbers, limits, names and states are copied exactly. What the PRD does not say becomes a question marked *not in the PRD*, never a guess. Before finishing it checks every PRD requirement and every spec line against the saved PRD, and ends with a coverage table that marks each requirement *exact* or *reworded* and lists what nothing covers. It writes no code. Send it.
3. When it finishes, its Inbox line **Review changes** opens the chat with each new spec file as a diff. Read the coverage table at the end of the reply; **Merge** brings the specs into your project, **Discard** throws them away.
4. Back on **Specs**, **Review the specs with another agent** fills a request for a second agent to check them line by line against the same saved PRD, changing nothing: every requirement carried with its exact meaning and numbers, every spec line with a source, acceptance criteria someone else can check, no contradiction with decisions or other specs. It quotes the PRD and the spec side by side and ends with a verdict per spec. Pick a different agent from the one that wrote them.

No agent is right every time. What makes the specs trustworthy is that every line can be traced to the PRD, a second agent checks that tracing, and nothing reaches your project until you merge it.

## Tabs

| Tab | What it shows |
|---|---|
| Specs | What the project intends to build, with each spec's status. |
| Tasks | Task contracts by state, with owner, scope, the files each may write, and its evidence. |
| Decisions | Rulings, **Settled**, **Open** or **Superseded**. |
| Handoffs | Open work streams between agents: **Open**, **Waiting owner**, **Blocked**. |
| Lessons | What was learned and should change how work is done. |
| More | The rest of the harness records. |

## Common tasks

Each of these only fills in the chat box; nothing starts until you send it.

1. Review a spec: **Specs**, pick one, **Review in a chat**.
2. Continue a task: **Tasks**, pick one, **Continue in a chat**.
3. Check a decision: **Decisions**, **Review in a chat**.
4. Take over a handoff: **Handoffs**, **Pick up in a chat**.

On **Tasks**, filter by **State**, **Owner**, **Scope** and **Evidence**. A task is accepted only through `workflow.ps1 tasks accept`, never here. A new task is scaffolded in the project with `workflow tasks new S-001/T-001 "title"` (a terminal or an agent chat runs it; **Plan a task with an agent** does the planning around it).

## What the task evidence states mean

| Word | Meaning |
|---|---|
| Fresh | The last acceptance run passed and the files it may write are unchanged since. |
| Stale | Files changed after the last passing acceptance. |
| Failed | The last acceptance run failed. |
| Missing | The task claims review or done, with no acceptance run. |
| Not tested, Unknown | Not run yet, or the report is not loaded (open the Overview to load it). |

A claim whose lease ran out reads the owner followed by ", stale": another agent may take the task over.

Setting names behind this page, for `.env` and the [Settings reference](../configuration.md): `ACC_PROMPT_LIMIT_CHARS`.
